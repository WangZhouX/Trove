import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { confirmBlindBoxPayment } from "../../features/blind-box/api/confirmBlindBoxPayment";
import { prepareBlindBoxPayment } from "../../features/blind-box/api/prepareBlindBoxPayment";
import type { BlindBoxPaymentTransaction } from "../../features/blind-box/api/prepareBlindBoxPayment";
import type { BuyerBlindBoxOrder } from "../../features/blind-box/blindBoxTypes";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { appConfig } from "../../shared/config/appConfig";
import { formatLamports } from "../../shared/format/formatLamports";
import { ApiError } from "../../shared/http/apiFetch";
import {
  blindBoxOrderQueryKey, clearBlindBoxCheckout, readBlindBoxSignature, rememberBlindBoxSignature, verifyBlindBoxBuyer,
} from "./blindBoxPaymentSession";
import type { BlindBoxWalletSession, PendingBlindBoxSignature } from "./blindBoxPaymentSession";

/**
 * 在订单详情核对、签名与同步同一笔盲盒付款。 / Reviews, signs, and reconciles the same blind-box payment in the order detail.
 * @param props 身份限定的本人待付款订单和钱包会话。 / Wallet-scoped pending order and active session.
 * @returns 付款审核、处理中或可恢复状态。 / Payment review, progress, or recovery controls.
 */
export function BlindBoxPaymentPanel({ order, session }: { order: BuyerBlindBoxOrder; session: BlindBoxWalletSession }) {
  const queryClient = useQueryClient();
  const { expireSession } = useWalletAuth();

  /** 交易字节仅保留在审核期间，签名与最后有效高度可用于恢复。 / Keep transaction bytes only during review, and retain the signature and height for recovery. */
  const [prepared, setPrepared] = useState<BlindBoxPaymentTransaction | null>(null);
  const [pending, setPending] = useState(() => readBlindBoxSignature(session, order.orderId));
  const [stage, setStage] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);

  /**
   * 把已核验的同一订单写入详情缓存，防止滞后 GET 覆盖付款确认。 / Updates the exact order cache after backend verification so a stale GET cannot override settlement.
   * @param next 后端返回的同一订单状态。 / Backend state for the same order.
   * @param signal 旧页面或会话取消后停止处理。 / Stops stale page or session processing after cancellation.
   */
  async function updateOrder(next: BuyerBlindBoxOrder, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    verifyBlindBoxBuyer(next, session);
    if (next.orderId !== order.orderId || next.seriesId !== order.seriesId ||
        next.clientRequestId !== order.clientRequestId || next.priceLamports !== order.priceLamports ||
        next.expiresAtSlot !== order.expiresAtSlot) {
      throw new Error("返回的付款订单已改变，请重新打开订单。");
    }

    /** 先取消当前详情读请求，保留订单新状态。 / Cancel outstanding detail reads before writing the updated order state. */
    const queryKey = blindBoxOrderQueryKey(session, order.orderId);
    await queryClient.cancelQueries({ queryKey, exact: true });
    signal.throwIfAborted();
    queryClient.setQueryData<BuyerBlindBoxOrder>(queryKey, (current) =>
      current && current.status !== "PENDING_PAYMENT" ? current : next);

    if (next.status !== "PENDING_PAYMENT") {
      rememberBlindBoxSignature(session, order.orderId, null);
      clearBlindBoxCheckout(session, order);
      void queryClient.invalidateQueries({ queryKey: ["blind-box-series"] });
      void queryClient.invalidateQueries({
        queryKey: ["buyer-blind-box-orders", "list", session.walletAddress, session.network],
      });
    }
  }

  /**
   * 查询原签名或唯一凭证。 / Checks the original signature or deterministic receipt.
   * @param known 已广播的公开签名，如果未知则由后端按凭证找回。 / Known public signature, or null for recovery by the receipt.
   * @param signal 离开页面时停止当前请求。 / Stops the request on page exit.
   * @returns 后端核验后的状态。 / State verified by the backend.
   */
  async function reconcile(known: PendingBlindBoxSignature | null, signal: AbortSignal): Promise<BuyerBlindBoxOrder> {
    try {
      const next = await confirmBlindBoxPayment(session.token, order.orderId, known ? { signature: known.signature } : {}, signal);
      await updateOrder(next, signal);
      return next;
    } catch (error) {
      // 已明确失败的同一签名可重试。网络错误仍保留原签名。
      // A definitively failed signature can be retried. Keep the recovery signature after network errors.
      if (known && !signal.aborted && error instanceof ApiError && error.code === "BLIND_BOX_TRANSACTION_FAILED") {
        rememberBlindBoxSignature(session, order.orderId, null, known.signature);
        setPending(readBlindBoxSignature(session, order.orderId));
      }
      throw error;
    }
  }

  /**
   * 串行执行显式操作，并把服务器或钱包结果限制在当前会话。 / Runs explicit actions serially and keeps server and wallet results in the active session.
   * @param label 当前步骤文案。 / In-progress step label.
   * @param action 接收当前取消信号的操作。 / Action receiving the active abort signal.
   */
  async function run(label: string, action: (signal: AbortSignal) => Promise<void>): Promise<void> {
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
        text: declined ? "已取消 Phantom 签名，可继续同一订单。"
          : error instanceof ApiError ? error.message
            : "暂时无法核对或提交付款，请查询原付款状态后重试。",
      });
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        if (!controller.signal.aborted) setStage(null);
      }
    }
  }

  /**
   * 核对同一订单，区块哈希过期后允许重新准备。 / Reconciles the same order and allows refreshing after its prior blockhash expires.
   * @param signal 当前操作取消信号。 / Abort signal of the active operation.
   * @returns 订单是否仍可请求一份签名交易。 / Whether the order can request a signable transaction.
   */
  async function checkPending(signal: AbortSignal): Promise<boolean> {
    const known = readBlindBoxSignature(session, order.orderId) ?? pending;
    const next = await reconcile(known, signal);
    if (next.status !== "PENDING_PAYMENT") return false;

    if (known) {
      const { isBlindBoxPaymentBlockhashExpired } = await import("../../solana/blindBoxPaymentTransaction");
      const expired = await isBlindBoxPaymentBlockhashExpired(known.lastValidBlockHeight);
      signal.throwIfAborted();
      if (!expired) {
        setPending(known);
        setNotice({ error: false, text: "已保存原交易签名，正在等待付款最终确认。" });
        return false;
      }
      rememberBlindBoxSignature(session, order.orderId, null, known.signature);
      const newer = readBlindBoxSignature(session, order.orderId);
      setPending(newer);
      return newer === null;
    }
    return true;
  }

  /** 使用订单上的原请求号恢复付款授权，不增加库存占用。 / Recover authorization with the original request key without holding more stock. */
  function prepare(): Promise<void> {
    return run("正在核对付款…", async (signal) => {
      setPrepared(null);
      if (!await checkPending(signal)) return;
      const response = await prepareBlindBoxPayment(session.token, {
        seriesId: order.seriesId,
        clientRequestId: order.clientRequestId,
        expectedPriceLamports: order.priceLamports,
      }, signal);
      await updateOrder(response.order, signal);
      if (response.order.status !== "PENDING_PAYMENT") return;
      if (!response.paymentTransaction) {
        setNotice({ error: false, text: "暂时无法继续签名，请先查询原付款。" });
        return;
      }

      // 审核页显示的收款方必须与唯一付款指令一致。
      // The review's displayed treasury must match the only payment instruction in the transaction.
      const { decodeBlindBoxPayment } = await import("../../solana/blindBoxPaymentTransaction");
      signal.throwIfAborted();
      decodeBlindBoxPayment(response.paymentTransaction, order);
      setPrepared(response.paymentTransaction);
    });
  }

  /** 只有点击钱包审核后才签名，保存公开签名后广播。 / Sign only on explicit wallet approval and save the public signature before broadcast. */
  function pay(): Promise<void> {
    return run("等待 Phantom 签名…", async (signal) => {
      if (!prepared) return;
      if (readBlindBoxSignature(session, order.orderId) ?? pending) {
        setPrepared(null);
        await checkPending(signal);
        return;
      }
      const { signBlindBoxPayment, broadcastBlindBoxPayment } = await import("../../solana/blindBoxPaymentTransaction");
      signal.throwIfAborted();
      const signed = await signBlindBoxPayment(prepared, order, signal);
      signal.throwIfAborted();

      /** 提交暂时断开也能核验同一签名，避免另开付款。 / Retain the same signature even if submission disconnects, so recovery does not start another payment. */
      const known = { signature: signed.signature, lastValidBlockHeight: prepared.lastValidBlockHeight };
      rememberBlindBoxSignature(session, order.orderId, known);
      setPending(known);
      setPrepared(null);
      setStage("正在提交付款…");
      try {
        await broadcastBlindBoxPayment(signed, order.buyerWallet, signal);
      } catch {
        if (!signal.aborted) {
          setNotice({ error: false, text: "已保存交易签名，提交结果尚未核实。可继续查询原付款。" });
        }
        return;
      }
      setStage("正在查询链上确认…");
      const confirmed = await reconcile(known, signal);
      if (confirmed.status === "PENDING_PAYMENT") {
        setNotice({ error: false, text: "付款已提交，最终确认后订单将显示「可开盒」。" });
      }
    });
  }

  /** 明确重查原付款，不请求付款签名。 / Check the original payment without requesting a new signature. */
  function check(): Promise<void> {
    return run("正在查询原付款…", async (signal) => {
      if (await checkPending(signal)) {
        setNotice({ error: false, text: "暂未查到已确认付款，可以继续同一笔订单。" });
      }
    });
  }

  return (
    <section className="blind-box-section blind-box-payment" aria-labelledby="blind-box-payment-title" aria-busy={stage !== null}>
      <header className="blind-box-section__heading"><h2 id="blind-box-payment-title">盲盒付款</h2></header>
      {prepared && (
        <dl className="blind-box-receipt">
          <div><dt>付款金额</dt><dd>{formatLamports(order.priceLamports)} 测试 SOL · 1 盒</dd></div>
          <div><dt>网络</dt><dd>{appConfig.networkLabel}</dd></div>
          <div><dt>收款钱包</dt><dd><code>{prepared.treasuryWallet}</code></dd></div>
        </dl>
      )}
      {stage && <p role="status">{stage}</p>}
      {notice && <p className="blind-box-payment-note" role={notice.error ? "alert" : "status"}>{notice.text}</p>}
      {pending && !stage && !notice && <p role="status">正在等待原付款确认。</p>}
      {prepared && <p>在 Phantom 核对金额、网络手续费和付款凭证账户所需的 SOL。</p>}
      <div className="blind-box-link-group">
        {prepared ? (
          <>
            <button type="button" className="blind-box-button" disabled={stage !== null} onClick={() => void pay()}>在 Phantom 中支付</button>
            <button type="button" className="blind-box-button blind-box-button--plain" disabled={stage !== null}
              onClick={() => setPrepared(null)}>返回</button>
          </>
        ) : !pending && (
          <button type="button" className="blind-box-button" disabled={stage !== null} onClick={() => void prepare()}>核对付款</button>
        )}
        <button type="button" className="blind-box-button blind-box-button--plain" disabled={stage !== null}
          onClick={() => void check()}>查询原付款</button>
      </div>
    </section>
  );
}
