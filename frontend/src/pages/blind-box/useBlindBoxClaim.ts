import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { confirmBlindBoxClaim } from "../../features/blind-box/api/confirmBlindBoxClaim";
import { openBlindBoxOrder } from "../../features/blind-box/api/openBlindBoxOrder";
import { prepareBlindBoxClaim } from "../../features/blind-box/api/prepareBlindBoxClaim";
import type { BlindBoxClaimTransaction } from "../../features/blind-box/api/prepareBlindBoxClaim";
import type { BuyerBlindBoxOrder } from "../../features/blind-box/blindBoxTypes";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { ApiError } from "../../shared/http/apiFetch";
import {
  blindBoxOrderQueryKey, readBlindBoxSignature, rememberBlindBoxSignature, verifyBlindBoxOpening, verifyBlindBoxOutcome,
} from "./blindBoxPaymentSession";
import type { BlindBoxWalletSession, PendingBlindBoxSignature } from "./blindBoxPaymentSession";

/**
 * 管理同一已付款订单的开盒、Phantom 领取和恢复。 / Manages reveal, Phantom claim, and recovery for the same paid order.
 * @param order 当前买家的已核验订单。 / Current buyer's verified order.
 * @param session 与页面和订单一致的会话。 / Active session matching the page and order.
 * @returns 开盒及领取状态和明确的用户操作。 / Reveal and claim state with explicit buyer actions.
 */
export function useBlindBoxClaim(order: BuyerBlindBoxOrder, session: BlindBoxWalletSession) {
  const queryClient = useQueryClient();
  const { expireSession } = useWalletAuth();

  /** 审核字节与操作信号随页面销毁，公开签名可在同一个钱包恢复。 / Review bytes and actions end with the page; the public signature is recoverable by the same wallet. */
  const [prepared, setPrepared] = useState<BlindBoxClaimTransaction | null>(null);
  const [pending, setPending] = useState(() => readBlindBoxSignature(session, order.orderId, "claim"));
  const [stage, setStage] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);

  // 后台查询也可能先发现领取成功，取消仍等待签名的旧授权。
  // A background read may find a completed claim first; cancel any older authorization still awaiting a signature.
  const openingStatus = order.opening?.status;
  useEffect(() => {
    if (openingStatus === "COMPLETED") operation.current?.abort();
  }, [openingStatus]);

  /**
   * 核对原订单及最终 Mint，再更新订单。 / Verifies the original order and finalized Mint before updating the order.
   * @param next 后端核验的同一订单。 / Backend-verified state for the same order.
   * @param signal 当前页面的取消信号。 / Active page abort signal.
   */
  async function updateOrder(next: BuyerBlindBoxOrder, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    verifyBlindBoxOpening(order, next, session);
    await verifyBlindBoxOutcome(next, signal);

    /** 先取消进行中的 GET，保留刚返回的新状态。 / Cancel a pending GET before storing the new response. */
    const queryKey = blindBoxOrderQueryKey(session, order.orderId);
    await queryClient.cancelQueries({ queryKey, exact: true });
    signal.throwIfAborted();
    queryClient.setQueryData<BuyerBlindBoxOrder>(queryKey, (current) =>
      current?.opening?.status === "COMPLETED" ? current : next);
    void queryClient.invalidateQueries({
      queryKey: ["buyer-blind-box-orders", "list", session.walletAddress, session.network],
    });
  }

  /**
   * 串行处理明确的买家操作，切换页面后忽略旧钱包返回。 / Serializes explicit actions and drops results from the previous wallet after page changes.
   * @param label 操作中的状态文案。 / In-progress status label.
   * @param fallback 非业务异常时展示的提示。 / Notice for errors without a business code.
   * @param action 可取消的异步操作。 / Cancellable asynchronous action.
   */
  async function run(label: string, fallback: string, action: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setStage(label);
    setNotice(null);
    try {
      await action(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        expireSession(session.token);
        return;
      }
      const declined = error && typeof error === "object" && "code" in error && error.code === 4001;
      setNotice({
        error: !declined,
        text: declined ? "已取消 Phantom 签名，仍可继续领取这件奖品。"
          : error instanceof ApiError ? error.message : fallback,
      });
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        if (!controller.signal.aborted) setStage(null);
      }
    }
  }

  /**
   * 查询原领取签名，未知签名时按唯一链上凭证恢复。 / Checks the original claim signature or recovers the deterministic receipt with an unknown signature.
   * @param known 已保存的公开签名，未知时为空。 / Stored public signature, or null when unknown.
   * @param signal 当前页面的取消信号。 / Active page abort signal.
   * @returns 当前领取进度。 / Current claim progress.
   */
  async function reconcile(known: PendingBlindBoxSignature | null, signal: AbortSignal): Promise<BuyerBlindBoxOrder> {
    try {
      const next = await confirmBlindBoxClaim(session.token, order.orderId, known ? { signature: known.signature } : {}, signal);
      await updateOrder(next, signal);
      return next;
    } catch (error) {
      // 明确失败时移除同一个签名。遇到网络问题时保留恢复记录。
      // Remove the matching signature after a definitive failure. Keep recovery information after a network error.
      if (known && !signal.aborted && error instanceof ApiError && error.code === "BLIND_BOX_TRANSACTION_FAILED") {
        rememberBlindBoxSignature(session, order.orderId, null, known.signature, "claim");
        setPending(readBlindBoxSignature(session, order.orderId, "claim"));
      }
      throw error;
    }
  }

  /**
   * 检查旧领取是否仍在有效期，避免给同一个订单并发签名。 / Checks whether an earlier claim is still valid to avoid concurrent signing for the same order.
   * @param signal 当前页面的取消信号。 / Active page abort signal.
   * @returns 核对后当前订单是否允许重新准备。 / Whether the order may prepare a fresh transaction after reconciliation.
   */
  async function checkPending(signal: AbortSignal): Promise<boolean> {
    const known = readBlindBoxSignature(session, order.orderId, "claim");
    const next = await reconcile(known, signal);
    if (next.opening?.status !== "MINT_PENDING") return false;
    if (!known) {
      setPending(null);
      return true;
    }

    const { isBlindBoxClaimBlockhashExpired } = await import("../../solana/blindBoxClaimTransaction");
    const expired = await isBlindBoxClaimBlockhashExpired(known.lastValidBlockHeight);
    signal.throwIfAborted();
    if (!expired) {
      setPending(known);
      setNotice({ error: false, text: "已保存原交易签名，正在等待领取最终确认。" });
      return false;
    }

    /** 旧签名过期以后仍用原订单、原奖品和领取凭证，避免重抽。 / Keep the same order, prize, and receipt after expiry, so the prize never rerolls. */
    rememberBlindBoxSignature(session, order.orderId, null, known.signature, "claim");
    const newer = readBlindBoxSignature(session, order.orderId, "claim");
    setPending(newer);
    return newer === null;
  }

  /** 同一个订单重复开盒返回同一件奖品。 / Repeating the reveal on the same order returns the same prize. */
  function open(): Promise<void> {
    return run("正在揭晓奖品…", "暂时无法确认开盒结果，请在这笔订单上重试。", async (signal) => {
      const next = await openBlindBoxOrder(session.token, { orderId: order.orderId }, signal);
      await updateOrder(next, signal);
    });
  }

  /** 先查链上旧凭证，再审核后端协签的领取交易。 / Check any prior receipt before reviewing the backend's co-signed claim transaction. */
  function prepare(): Promise<void> {
    return run("正在核对领取…", "暂时无法准备领取，请在此订单重试。", async (signal) => {
      setPrepared(null);
      if (!await checkPending(signal)) return;
      const response = await prepareBlindBoxClaim(session.token, { orderId: order.orderId }, signal);
      await updateOrder(response.order, signal);
      if (response.order.opening?.status !== "MINT_PENDING") return;
      if (!response.claimTransaction) {
        setNotice({ error: false, text: "领取已有处理记录，请查询原领取。" });
        return;
      }

      const { decodeBlindBoxClaim } = await import("../../solana/blindBoxClaimTransaction");
      signal.throwIfAborted();
      decodeBlindBoxClaim(response.claimTransaction, response.order);
      setPrepared(response.claimTransaction);
    });
  }

  /** 只有点击 Phantom 按钮才签名，广播前保留公开签名。 / Request Phantom approval only on click and store the public signature before broadcast. */
  function claim(): Promise<void> {
    return run("等待 Phantom 签名…", "暂时无法提交领取，请核对当前钱包后重试。", async (signal) => {
      if (!prepared) return;
      if (readBlindBoxSignature(session, order.orderId, "claim")) {
        setPrepared(null);
        await checkPending(signal);
        return;
      }
      const { signBlindBoxClaim, broadcastBlindBoxClaim } = await import("../../solana/blindBoxClaimTransaction");
      signal.throwIfAborted();
      const signed = await signBlindBoxClaim(prepared, order, signal);
      signal.throwIfAborted();

      /** 钱包切换取消旧页面的领取广播；已提交的签名仍可由原钱包核对。 / Switching wallets cancels stale submission; the original wallet can reconcile a submitted signature. */
      const known = { signature: signed.signature, lastValidBlockHeight: prepared.lastValidBlockHeight };
      rememberBlindBoxSignature(session, order.orderId, known, undefined, "claim");
      setPending(known);
      setPrepared(null);
      setStage("正在提交领取…");
      try {
        await broadcastBlindBoxClaim(signed, order.buyerWallet, signal);
      } catch {
        if (!signal.aborted) {
          setNotice({ error: false, text: "已保存交易签名，提交结果尚未核实。可查询原领取。" });
        }
        return;
      }
      signal.throwIfAborted();
      setStage("正在查询链上确认…");
      const confirmed = await reconcile(known, signal);
      if (confirmed.opening?.status === "MINT_PENDING") {
        setNotice({ error: false, text: "领取已提交，最终确认后可在「我的收藏」查看 NFT。" });
      }
    });
  }

  /** 用户重查原领取，未获得有效签名时也可用凭证恢复。 / Lets the buyer reconcile the original claim even if only its receipt is available. */
  function check(): Promise<void> {
    return run("正在查询原领取…", "暂时无法查询原领取，请稍后重试。", async (signal) => {
      setPrepared(null);
      if (await checkPending(signal)) {
        setNotice({ error: false, text: "暂未查到已确认领取，可以继续领取这件奖品。" });
      }
    });
  }

  /** 关闭审核而保留开盒结果。 / Closes transaction review and keeps the revealed prize. */
  function cancelReview(): void {
    setPrepared(null);
  }

  return { prepared, pending, notice, stage, open, prepare, claim, check, cancelReview };
}
