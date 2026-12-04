import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { CollectionSession } from "../../features/collection/useMyCollection";
import { confirmRedemptionTransaction } from "../../features/redemption/api/confirmRedemptionTransaction";
import type { ConfirmRedemptionTransactionResponse } from "../../features/redemption/api/confirmRedemptionTransaction";
import { prepareRedemptionTransaction } from "../../features/redemption/api/prepareRedemptionTransaction";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { ApiError } from "../../shared/http/apiFetch";

/** 接收的 Base58 交易签名与页面签名轮询设置，间隔单位为毫秒。 / Accepted Base58 signature and automatic confirmation polling settings, interval in milliseconds. */
const signaturePattern = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
const confirmationAttempts = 7;
const confirmationInterval = 3_000;

/** 后端确认状态对应用户下一步。 / User-facing next step for each backend confirmation status. */
const confirmationMessages = {
  DRAFT: "草稿可以继续签署。",
  PENDING: "正在等待链上最终确认。可以离开页面，稍后用同一草稿复查。",
  CONFIRMED: "链上兑换已确认，发货任务已创建。",
  EXPIRED: "草稿已过期。请重新填写收件资料。",
  FAILED: "交易未完成兑换。如仍持有 NFT，可重新发起兑换。",
} as const;

/** 仅映射已知业务错误，避免在页面展示 RPC 原文或私有资料。 / Only map known errors to keep raw RPC detail and private data out of the UI. */
const executionErrors: Record<string, string> = {
  DRAFT_NOT_FOUND: "找不到当前钱包的兑换草稿。",
  DRAFT_NOT_SIGNABLE: "当前草稿无法签署，请先查询链上确认。",
  ASSET_INELIGIBLE: "藏品可能仍在出售、已兑换或不在库。",
  ASSET_NOT_OWNED: "当前钱包未持有这枚 NFT。若已提交兑换，请查询链上确认。",
  ALREADY_REDEEMED: "这件藏品已有链上兑换凭证，请查询链上确认。",
  CHAIN_MISMATCH: "交易与这次兑换不符，请退出并重新打开兑换进度。",
  CONCURRENT_UPDATE: "兑换状态刚发生变化，请先查询链上确认。",
  CHAIN_UNAVAILABLE: "暂时无法连接兑换服务，请稍后查询链上确认。",
  OWNERSHIP_UNAVAILABLE: "暂时无法核实钱包持有状态，请稍后重试。",
};

/**
 * 只从匹配钱包、网络和草稿的存储键读取公开签名。 / Read only the public signature under the matching wallet, network, and draft storage key.
 * @param key 钱包、网络、草稿限定的浏览器存储键。 / Browser storage key scoped to wallet, network, and draft.
 * @returns 通过格式校验的公开签名，或空。 / Validly formatted public signature, or null.
 */
function readSignature(key: string): string | null {
  try {
    const signature = localStorage.getItem(key);
    return signature && signaturePattern.test(signature) ? signature : null;
  } catch {
    // 禁用存储仍可用页面内存，刷新后由后端按凭证找回。 / Use page memory if storage is disabled and recover via the receipt after refresh.
    return null;
  }
}

/**
 * 让最终确认轮询在离开页面或切换钱包时立即停止。 / Stop the finality polling delay promptly after navigation or wallet changes.
 * @param signal 当前请求的中止信号。 / Abort signal for the active request.
 * @returns 三秒后完成或中止的等待。 / Delay that resolves in three seconds or rejects on abort.
 */
function waitForConfirmation(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, confirmationInterval);
    function abort() {
      window.clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** 路由和当前收藏限定的公开兑换信息。 / Public redemption identity scoped by the route and current collection. */
interface RedemptionTarget {
  /** 当前草稿 UUID 和仓库实物 UUID。 / Current draft UUID and custody item UUID. */
  draftId: string;
  itemId: string;
}

/**
 * 负责钱包补签、提交以及安全重查同一笔兑换。 / Coordinate wallet signing, broadcast, and safe recovery of the same redemption.
 * @param session 当前钱包与网络会话，调用者在会话切换时重新挂载。 / Active wallet and network session, with caller remounted on changes.
 * @param target 当前草稿及实物 UUID。 / Current draft and physical-item UUIDs.
 * @returns 兑换状态、签名与重查操作。 / Redemption status plus signing and verification actions.
 */
export function useRedemptionExecution(session: CollectionSession, target: RedemptionTarget) {
  const { expireSession } = useWalletAuth();
  const client = useQueryClient();

  /** 仅保存公开签名。草稿号存在键名中，收件资料及完整交易保留在内存。 / Store only the public signature. The key includes the draft ID, while recipient data and transaction bytes stay in memory. */
  const storageKey = `trove:redemption:${session.network}:${session.walletAddress}:${target.draftId}`;
  const [signature, setSignature] = useState(() => readSignature(storageKey));
  const [result, setResult] = useState<ConfirmRedemptionTransactionResponse | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);

  /**
   * 保存可复查的签名，清理时保留其它标签页刚写入的不同签名。 / Store the recovery signature and avoid clearing a different signature just written by another tab.
   * @param next 仍需确认的签名，清除时为空。 / Signature still awaiting verification, or null to clear.
   * @param checked 确认接口刚核对过的签名。 / Signature just checked by the confirmation endpoint.
   */
  function remember(next: string | null, checked?: string) {
    setSignature(next);
    try {
      if (next) localStorage.setItem(storageKey, next);
      else if (readSignature(storageKey) === (checked ?? signature)) localStorage.removeItem(storageKey);
    } catch {
      // 存储不可写时，当前组件仍保留签名。 / Keep the signature in the component when storage is unavailable.
    }
  }

  /**
   * 核对一次最终确认服务并同步界面。 / Check finality once and synchronize visible state.
   * @param pending 已签名则传公开签名，恢复丢失签名时传空。 / Public signature when available, otherwise recover from the receipt.
   * @param signal 切换会话时取消后续处理。 / Cancels processing on session changes.
   * @returns 确认接口核验后的草稿状态。 / Draft status verified by the confirmation endpoint.
   */
  async function reconcile(pending: string | null, signal: AbortSignal) {
    const confirmed = await confirmRedemptionTransaction(
      session.token, target.draftId, pending ? { signature: pending } : {}, signal,
    );
    signal.throwIfAborted();
    if (confirmed.draftId !== target.draftId || !Object.hasOwn(confirmationMessages, confirmed.status) ||
        (confirmed.status === "CONFIRMED" && (!confirmed.shipmentId || !confirmed.receiptAddress ||
          !confirmed.signature || !signaturePattern.test(confirmed.signature)))) {
      throw new Error("兑换确认结果不完整，请在兑换进度重新查询。");
    }
    setResult(confirmed);
    if (confirmed.status !== "PENDING") {
      remember(null, pending ?? undefined);
      void client.invalidateQueries({ queryKey: ["my-redemptions", session.walletAddress, session.network] });
    }
    if (confirmed.status === "CONFIRMED") {
      // 将收藏标为失效，保留当前兑换成功视图，返回收藏时再读取链上持有状态。
      // Invalidate holdings without replacing the success view; refetch when the holder returns to My Collection.
      void client.invalidateQueries({
        queryKey: ["my-collection", session.walletAddress, session.network], refetchType: "inactive",
      });
      void client.invalidateQueries({ queryKey: ["market-item", session.network, target.itemId] });
      void client.invalidateQueries({ queryKey: ["market-listings", session.network] });
      void client.invalidateQueries({ queryKey: ["warehouse-shipments"] });
    }
    return confirmed.status;
  }

  /**
   * 在当前草稿上串行运行一个显式操作，取消后不再提交或刷新旧会话状态。 / Run one explicit action per visible draft and stop using stale session state after cancellation.
   * @param busyLabel 当前步骤显示给用户的说明。 / Description of the current step.
   * @param action 操作本身和对应的取消信号。 / Operation with its cancellation signal.
   */
  async function run(busyLabel: string, action: (signal: AbortSignal) => Promise<void>) {
    if (running.current) return;

    const controller = new AbortController();
    running.current = controller;
    setStage(busyLabel);
    setNotice(null);
    try {
      await action(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        expireSession(session.token);
        return;
      }

      /** Phantom 拒签由公开错误码区分，其余只显示已知脱敏信息。 / Identify Phantom rejection by its public code and otherwise present known redacted messages. */
      const rejected = Boolean(error && typeof error === "object" && "code" in error && error.code === 4001);
      const code = error instanceof ApiError ? error.code : undefined;
      setNotice({
        error: !rejected,
        text: rejected ? "已取消 Phantom 签名，可以继续使用这份草稿。"
          : (code && Object.hasOwn(executionErrors, code) ? executionErrors[code]
            : "暂时无法完成操作，请检查 Phantom，并在兑换进度中查询链上确认。"),
      });
    } finally {
      running.current = null;
      if (!controller.signal.aborted) setStage(null);
    }
  }

  /**
   * 仅在用户确认销毁后才请求协签。 / Request a co-signed transaction only after the user confirms the burn.
   * @param mintAddress 收藏列表核验过的 NFT Mint 地址。 / NFT mint verified by the wallet collection lookup.
   */
  function sign(mintAddress: string) {
    return run("准备兑换交易…", async (signal) => {
      // 发现原签名时转为查询，避免并发标签页触发另一笔兑换。
      // If an existing signature is found, check it instead of requesting another redemption from a competing tab.
      const previous = readSignature(storageKey) ?? signature;
      if (previous) {
        setSignature(previous);
        await reconcile(previous, signal);
        return;
      }

      // 新的签名授权开始后，之前查到的可编辑状态不能继续展示。
      // Starting a new authorization invalidates a previously displayed editable status.
      setResult(null);
      const prepared = await prepareRedemptionTransaction(session.token, target.draftId, signal);
      const { signRedemptionTransaction, broadcastRedemptionTransaction } = await import("../../solana/redemptionTransaction");
      signal.throwIfAborted();
      setStage("等待 Phantom 签名…");
      const signed = await signRedemptionTransaction(prepared, {
        ...target, network: session.network, walletAddress: session.walletAddress, mintAddress,
      }, signal);
      signal.throwIfAborted();

      // 先保存签名再发往 RPC。即使浏览器关闭或响应超时，下一次仍可核对原交易。
      // Save the signature before submission so a browser exit or RPC timeout cannot lose the recovery reference.
      remember(signed.signature);
      setStage("正在广播兑换交易…");
      try {
        await broadcastRedemptionTransaction(signed, session.walletAddress, signal);
      } catch {
        if (!signal.aborted) setNotice({
          error: false, text: "已保留签名，广播结果尚未确定。请查询原交易的链上确认。",
        });
        return;
      }
      signal.throwIfAborted();

      setStage("等待链上最终确认…");
      for (let attempt = 0; attempt < confirmationAttempts; attempt += 1) {
        if (await reconcile(signed.signature, signal) !== "PENDING") return;
        if (attempt + 1 < confirmationAttempts) await waitForConfirmation(signal);
      }
    });
  }

  /** 用浏览器中的原签名或后端的唯一凭证地址恢复兑换。 / Recover via the original browser signature or the backend's unique receipt address. */
  function check() {
    return run("查询链上确认…", async (signal) => {
      await reconcile(readSignature(storageKey) ?? signature, signal);
    });
  }

  return {
    sign, check, signature, stage,
    status: result?.status ?? null, receipt: result?.status === "CONFIRMED" ? result : null,
    notice: notice ?? (result ? {
      text: confirmationMessages[result.status], error: result.status === "FAILED" || result.status === "EXPIRED",
    } : null),
  };
}
