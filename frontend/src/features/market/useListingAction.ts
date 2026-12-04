
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { CollectionSession } from "../collection/useMyCollection";
import { useWalletAuth } from "../wallet-auth/WalletAuthProvider";
import { ApiError } from "../../shared/http/apiFetch";
import type { PreparedListingTransaction } from "../../solana/listingTransaction";
import { confirmListingAction } from "./api/confirmListingAction";
import type { ConfirmListingActionResponse, ListingAction } from "./api/confirmListingAction";
import { marketItemQueryKey, recordMarketPurchase } from "./marketItemQuery";
import type { MarketListing } from "./marketTypes";

/** 每笔已广播交易最多即时检查十次，每次间隔三秒。 / Check each broadcast transaction up to ten times, three seconds apart. */
const confirmationAttempts = 10;
const confirmationInterval = 3_000;

/** 页面按钮和进度共用的业务动词。 / Action labels shared by page controls and status text. */
export const listingActionLabels: Record<ListingAction, string> = {
  CHANGE_PRICE: "改价",
  CANCEL: "撤单",
  BUY: "购买",
};

/** 卖家或买家核对的报价快照和操作。 / Quote snapshot and action under review by the seller or buyer. */
type ListingSelection = { listing: MarketListing } & (
  | { action: "CHANGE_PRICE"; newPriceLamports: bigint }
  | { action: "CANCEL" | "BUY" }
);

/** 输入绑定的未签名交易。 / Unsigned transaction bound to its review input. */
type ListingReview = ListingSelection & { prepared: PreparedListingTransaction };

/** 恢复同步所需的公开凭证，浏览器不保存交易字节或令牌。 / Public references for recovery without storing wire bytes or session tokens. */
interface PendingListingAction {
  /** 实物 UUID 和发生操作的挂单编号。 / Custody UUID and number of the listing involved. */
  itemId: string;
  listingNo: string;
  /** 需要后端核对的指令类别。 / Instruction category to verify with the backend. */
  action: ListingAction;
  /** Base58 交易签名和最后有效区块高度。 / Base58 transaction signature and last valid block height. */
  signature: string;
  lastValidBlockHeight: number;
}

/**
 * 判断当前挂单是否仍是审核过的报价。 / Checks whether the active listing still matches the reviewed quote.
 * @param reviewed 待签交易绑定的报价。 / Quote bound to the unsigned transaction.
 * @param active 页面最新读取的有效挂单。 / Latest active listing loaded by the page.
 * @returns 挂单和报价未变化时为真。 / True when the listing and quote have not changed.
 */
export function matchesListingQuote(reviewed: MarketListing, active: MarketListing | null | undefined): boolean {
  return active?.listingAddress === reviewed.listingAddress &&
    active.listingNo === reviewed.listingNo &&
    active.revision === reviewed.revision &&
    active.priceLamports === reviewed.priceLamports &&
    active.sellerWallet === reviewed.sellerWallet &&
    active.mintAddress === reviewed.mintAddress;
}

/**
 * 从当前钱包的存储键读取可恢复的公开签名。 / Loads recoverable public signatures for one wallet and network.
 * @param storageKey 网络和钱包限定的浏览器存储键。 / Browser storage key scoped to a network and wallet.
 * @returns 结构校验通过的记录。 / Records that pass validation.
 */
function readPending(storageKey: string): PendingListingAction[] {
  try {
    /** 浏览器存储由用户控制，必须校验后才能用于请求。 / Browser storage is user-controlled, so validate it before using it in a request. */
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter((value: unknown): value is PendingListingAction => {
      if (!value || typeof value !== "object") return false;
      const entry = value as Partial<PendingListingAction>;
      return typeof entry.itemId === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(entry.itemId) &&
        typeof entry.listingNo === "string" && /^[1-9]\d{0,19}$/.test(entry.listingNo) &&
        (entry.action === "CHANGE_PRICE" || entry.action === "CANCEL" || entry.action === "BUY") &&
        typeof entry.signature === "string" && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(entry.signature) &&
        typeof entry.lastValidBlockHeight === "number" && Number.isSafeInteger(entry.lastValidBlockHeight) &&
        entry.lastValidBlockHeight > 0;
    });
  } catch {
    // 禁用存储时仍可在当前页面确认交易。 / Confirmation still works on this page when browser storage is disabled.
    return [];
  }
}

/**
 * 编排改价、撤单、购买的审核、签名、广播与索引确认。 / Coordinates review, signing, broadcast, and indexing for listing actions.
 * @param session 当前钱包会话，页面在会话变化时重新挂载。 / Current wallet session, with the caller remounted when the session changes.
 * @returns 待审核交易、确认进度、回执及操作函数。 / Transaction review, progress, receipt, and workflow actions.
 */
export function useListingAction(session: CollectionSession) {
  /** 打开过的交易按网络和签名钱包隔离，换钱包后无法混用。 / Separate recoverable transactions by cluster and signing wallet. */
  const storageKey = `trove:listing-actions:${session.network}:${session.walletAddress}`;
  const queryClient = useQueryClient();
  const { expireSession } = useWalletAuth();
  const [pending, setPending] = useState(() => readPending(storageKey));
  const [review, setReview] = useState<ListingReview | null>(null);
  const [receipt, setReceipt] = useState<ConfirmListingActionResponse | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);

  /**
   * 刷新报价、成交记录和当前钱包收藏。 / Refresh public quotes, sales history, and the active wallet collection.
   * @param itemId 受操作影响的实物 UUID。 / Custody UUID affected by the action.
   */
  function refresh(itemId: string): void {
    void queryClient.invalidateQueries({ queryKey: ["market-listings", session.network] });
    void queryClient.invalidateQueries({ queryKey: marketItemQueryKey({ network: session.network, itemId }) });
    void queryClient.invalidateQueries({ queryKey: ["market-item-sales", session.network, itemId] });
    void queryClient.invalidateQueries({ queryKey: ["my-collection", session.walletAddress, session.network] });
  }

  /**
   * 添加或清除一笔公开签名，保留其他标签页的不同交易。 / Store or remove one public signature while retaining other tabs' transactions.
   * @param entry 已签名交易的公开凭证。 / Public reference to the signed transaction.
   * @param keep 是否仍需等待同步。 / Whether confirmation is still outstanding.
   */
  function remember(entry: PendingListingAction, keep: boolean): void {
    const entries = new Map([...pending, ...readPending(storageKey)].map((value) => [value.signature, value]));
    if (keep) entries.set(entry.signature, entry);
    else entries.delete(entry.signature);
    const next = [...entries.values()];
    setPending(next);
    try {
      if (next.length > 0) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch {
      // 当前页面继续保留签名。 / Keep the signature in the active page.
    }
  }

  /**
   * 串行运行页面操作，并在换钱包或离开页面后中止后续处理。 / Run one action at a time and stop processing after account or route changes.
   * @param label 当前操作步骤。 / Label for the current operation.
   * @param task 受取消信号控制的操作。 / Task controlled by an abort signal.
   */
  async function run(label: string, task: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setStage(label);
    setNotice(null);
    setReceipt(null);
    try {
      await task(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        expireSession(session.token);
        return;
      }
      const rejected = error !== null && typeof error === "object" && "code" in error && error.code === 4001;
      setNotice({ error: true, text: rejected ? "已取消 Phantom 签名。" :
        error instanceof Error ? error.message : "交易操作失败，请稍后重试。" });
    } finally {
      running.current = null;
      if (!controller.signal.aborted) setStage(null);
    }
  }

  /**
   * 用同一签名确认并应用已索引结果，未知结果保留为待查。 / Check and apply the indexed result for the same signature, retaining unknown outcomes for retry.
   * @param entry 待确认交易的公开凭证。 / Public reference for the unconfirmed transaction.
   * @param signal 当前页面请求的取消信号。 / Cancellation signal for the active page request.
   * @param attempts 本次交互最多查询的次数。 / Maximum checks for the current interaction.
   */
  async function checkPending(entry: PendingListingAction, signal: AbortSignal, attempts: number): Promise<void> {
    const label = listingActionLabels[entry.action];
    setStage(`正在确认${label}交易…`);
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, confirmationInterval));
      if (await queryResult(entry, signal)) return;
    }

    // 清理过期签名前再次查询后端，避免漏掉刚完成最终确认的交易。
    // Check the backend again before clearing an expired signature to catch newly finalized transactions.
    const { isListingTransactionExpired } = await import("../../solana/listingTransaction");
    const expired = await isListingTransactionExpired(entry.lastValidBlockHeight).catch(() => false);
    signal.throwIfAborted();
    if (expired) {
      if (await queryResult(entry, signal)) return;
      remember(entry, false);
      refresh(entry.itemId);
      setNotice({ error: true, text: "上一笔交易已过期，请重新查看当前挂单。" });
      return;
    }
    setNotice({ error: false, text: "签名已记录，仍在等待最终确认。可以继续查询这笔交易。" });
  }

  /**
   * 校对响应是否属于同一签名，然后登记已完成的结果。 / Verify the response is for the same signature and record a terminal result.
   * @param entry 当前钱包要确认的公开交易。 / Public transaction the active wallet is confirming.
   * @param signal 当前会话的取消信号。 / Cancellation signal for the active session.
   * @returns 后端已确认执行成功或失败时为真。 / True when the backend has verified success or failure.
   */
  async function queryResult(entry: PendingListingAction, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted();
    const result = await confirmListingAction(session.token, entry.itemId, {
      network: session.network, action: entry.action, listingNo: entry.listingNo, signature: entry.signature,
    }, signal);
    signal.throwIfAborted();
    if (result.network !== session.network || result.itemId !== entry.itemId ||
        result.action !== entry.action || result.listingNo !== entry.listingNo || result.signature !== entry.signature) {
      throw new Error("交易回执与当前签名、挂单或网络不一致。");
    }
    if (result.status === "PENDING") return false;
    if (result.status !== "CONFIRMED" && result.status !== "FAILED") {
      throw new Error("暂时无法读取交易确认状态，请用原签名重试。");
    }

    if (result.status === "CONFIRMED" && result.action === "BUY") {
      // 在公布购买结果前关闭旧报价，避免后台刷新期间重新开放购买。 / Close the old quote before displaying confirmation so background refresh cannot reopen it.
      await recordMarketPurchase(queryClient, result);
      signal.throwIfAborted();
    }
    remember(entry, false);
    refresh(entry.itemId);
    if (result.status === "FAILED") {
      setNotice({ error: true, text: `链上${listingActionLabels[entry.action]}执行失败，请重新查看当前挂单。` });
    } else {
      setReceipt(result);
    }
    return true;
  }

  /**
   * 读取链上挂单并构建报价绑定的未签名交易。 / Reads the on-chain listing and builds an unsigned quote-bound transaction.
   * @param selection 页面已显示的挂单和选中的操作。 / Displayed listing and selected action.
   */
  function prepare(selection: ListingSelection): Promise<void> {
    const { action, listing } = selection;
    if (pending.some((entry) => entry.itemId === listing.itemId)) return Promise.resolve();
    return run(`正在准备${listingActionLabels[action]}交易…`, async (signal) => {
      setReview(null);
      const input = {
        network: session.network,
        walletAddress: session.walletAddress,
        itemId: listing.itemId,
        mintAddress: listing.mintAddress,
        sellerWallet: listing.sellerWallet,
        listingNo: BigInt(listing.listingNo),
        expectedRevision: BigInt(listing.revision),
        expectedPriceLamports: BigInt(listing.priceLamports),
      };
      try {
        const { prepareListingActionTransaction } = await import("../../solana/listingTransaction");
        const prepared = await prepareListingActionTransaction(action === "CHANGE_PRICE"
          ? { ...input, action, newPriceLamports: selection.newPriceLamports }
          : { ...input, action }, signal);
        signal.throwIfAborted();
        if (prepared.listingAddress !== listing.listingAddress || prepared.listingNo !== listing.listingNo) {
          throw new Error("链上挂单与页面报价不一致，请刷新后重新核对。");
        }
        setReview({ ...selection, prepared });
      } catch (error) {
        if (!signal.aborted) refresh(listing.itemId);
        throw error;
      }
    });
  }

  /**
   * 使用当前钱包签署已审核的原始交易，并在广播前记录公开签名。 / Signs the reviewed original transaction with the active wallet and records its public signature before broadcast.
   * @param selected 已向用户展示的未签名审核交易。 / Unsigned review already shown to the user.
   * @param active 页面上最新的有效报价。 / Latest active quote shown on the page.
   */
  function signAndSubmit(selected: ListingReview, active: MarketListing): Promise<void> {
    return run("请在 Phantom 查看并确认交易…", async (signal) => {
      if (!matchesListingQuote(selected.listing, active)) {
        setReview(null);
        throw new Error("挂单已变化，请重新核对当前报价。");
      }
      const { signListingTransaction, broadcastListingTransaction, ListingPreflightError } = await import("../../solana/listingTransaction");
      const signed = await signListingTransaction(selected.prepared, session.walletAddress, signal);
      signal.throwIfAborted();
      const entry = {
        itemId: selected.listing.itemId,
        action: selected.action,
        listingNo: selected.listing.listingNo,
        signature: signed.signature,
        lastValidBlockHeight: selected.prepared.lastValidBlockHeight,
      };

      // 节点超时可能发生在已接收交易之后，此时仍须用原签名查询。
      // An RPC timeout can occur after acceptance, so continue checking with the same signature.
      remember(entry, true);
      setReview(null);
      setStage("正在向 Solana 提交交易…");
      try {
        await broadcastListingTransaction(signed);
      } catch (error) {
        signal.throwIfAborted();
        // 预检已拒绝时更新报价，传输超时则仍用原签名查询。
        // Refresh the quote on definite rejection and keep checking the original signature on transport failure.
        if (error instanceof ListingPreflightError) {
          remember(entry, false);
          refresh(entry.itemId);
          throw error;
        }
        setNotice({ error: false, text: "未收到节点回执，正在用原始签名查询结果。" });
      }
      signal.throwIfAborted();
      await checkPending(entry, signal, confirmationAttempts);
    });
  }

  /**
   * 手动重查当前钱包已保存的原签名。 / Manually checks the original saved signature for the current wallet.
   * @param entry 公开交易凭证。 / Public transaction reference.
   */
  function recheck(entry: PendingListingAction): Promise<void> {
    return run("正在查询交易回执…", (signal) => checkPending(entry, signal, 1));
  }

  /** 关闭页面内的未签名审核。 / Discards an unsigned review before leaving it. */
  function discardReview(): void {
    setReview(null);
    setNotice(null);
  }

  return { pending, review, receipt, stage, notice, prepare, signAndSubmit, recheck, discardReview };
}

/** 页面消费的挂单操作状态和方法。 / Listing action state and methods consumed by pages. */
export type ListingActionFlow = ReturnType<typeof useListingAction>;
