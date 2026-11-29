import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CollectionItem } from "../../features/collection/api/getMyCollection";
import type { CollectionSession } from "../../features/collection/useMyCollection";
import { confirmItemListing } from "../../features/market/api/confirmItemListing";
import type { ConfirmItemListingResponse } from "../../features/market/api/confirmItemListing";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { ApiError } from "../../shared/http/apiFetch";
import type { PreparedListingTransaction } from "../../solana/listingTransaction";

/** 铸造后持有人可签署的正整数报价范围，单位为 lamports。 / Positive quote range for owners after minting, in lamports. */
const lamportsPerSol = 1_000_000_000n;
const maxLamports = 18_446_744_073_709_551_615n;

/** 确认查询最多十次，每次间隔三秒。 / At most ten finality checks, three seconds apart. */
const confirmationAttempts = 10;
const confirmationIntervalMs = 3_000;

/** 一次已签名挂售的公开引用，可在重新进入收藏时恢复。 / A public reference to a signed listing recoverable when returning to Collection. */
interface PendingListing {
  /** 实物 UUID 与已签名交易的公开签名。 / Custody UUID and public signature of the signed transaction. */
  itemId: string;
  signature: string;
  /** 本次挂单编号，旧签名记录未保存时按首笔挂单处理。 / Listing number for this opening, with older records defaulting to the first. */
  listingNo?: string;
  /** 区块哈希有效的最后区块高度。 / Final block height for the transaction blockhash. */
  lastValidBlockHeight: number;
}

/** 最终确认且可从市场查询的新挂单。 / A finalized new listing available to market reads. */
type ListedReceipt = Extract<ConfirmItemListingResponse, { status: "LISTED" }>;

/** 用户在签名前核对的藏品、报价和待签交易。 / Collectible, quote, and unsigned transaction the user reviews before signing. */
interface ListingReview {
  /** 绑定当前卡片的实物 UUID 和已经转换的报价。 / Current card's custody UUID and its converted quote. */
  itemId: string;
  priceLamports: bigint;
  /** 托管地址、网络费用和待签交易。 / Escrow address, network fee, and unsigned transaction. */
  prepared: PreparedListingTransaction;
}

/**
 * 精确读取最多九位小数的 SOL，转换为 Rust u64 报价。
 * Parse SOL with at most nine decimals into the exact Rust u64 ask.
 * @param value 页面原始输入。 / Original input text from the collection card.
 * @returns 原子单位报价。 / Ask in atomic units.
 * @throws 小数位过多、非正数、格式错误或超出链上范围。 / For excess decimals, nonpositive amounts, bad format, or an on-chain overflow.
 */
export function parseListingPrice(value: string): bigint {
  /** 限制长度后仅接受普通十进制，避免科学记数法、浮点舍入和超长输入。 / Restrict length and use ordinary decimals, avoiding exponent notation, rounding, and oversized inputs. */
  const input = value.trim();
  if (!/^\d{1,11}(?:\.\d{1,9})?$/.test(input)) {
    throw new Error("请输入大于 0 的 SOL 报价，最多 9 位小数。");
  }

  const [whole, fraction = ""] = input.split(".");
  const lamports = BigInt(whole) * lamportsPerSol + BigInt(fraction.padEnd(9, "0"));
  if (lamports <= 0n || lamports > maxLamports) {
    throw new Error("报价超出链上范围，请调整 SOL 金额。");
  }
  return lamports;
}

/**
 * 读取当前钱包和网络的公开签名恢复记录。 / Read public signature recovery records scoped by wallet and network.
 * @param key 按钱包和网络划分的本地公开数据键。 / Browser key scoped to the public wallet and cluster.
 * @returns 校验通过的签名引用。 / Validated references to signed transactions.
 */
function readPending(key: string): PendingListing[] {
  try {
    /** 存储只包含公开字段，用户可清理或编辑，读取时仍校验结构。 / Browser storage is user-editable, so validate the shape of its public fields. */
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(value)) return [];

    return value.filter((entry: PendingListing | null): entry is PendingListing =>
      entry !== null && typeof entry === "object" &&
      typeof entry.itemId === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(entry.itemId) &&
      typeof entry.signature === "string" && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(entry.signature) &&
      (entry.listingNo === undefined || typeof entry.listingNo === "string" && /^[1-9]\d{0,19}$/.test(entry.listingNo)) &&
      Number.isSafeInteger(entry.lastValidBlockHeight) && entry.lastValidBlockHeight > 0);
  } catch {
    // 浏览器禁用存储时，当前页面仍保留已提交记录。 / The current page still retains its submitted references when storage is unavailable.
    return [];
  }
}

/**
 * 编排收藏页的挂售审阅、卖家签名、最终确认与列表刷新。 / Coordinates listing review, seller signing, finality, and list refresh in Collection.
 * @param session 当前页已签名的钱包会话，钱包或网络变化时父层重新挂载。 / Current signed session. The parent remounts on a wallet or cluster change.
 * @returns 表单状态、可恢复的签名、结果和执行动作。 / Form state, recoverable signatures, results, and workflow actions.
 */
export function useCollectionListing(session: CollectionSession) {
  /** 以公开网络和钱包隔离恢复记录，查询客户端刷新对应读模型。 / Scope recovery by public cluster and wallet, and refresh the matching query models. */
  const storageKey = `trove:listings:${session.network}:${session.walletAddress}`;
  const queryClient = useQueryClient();
  const { expireSession } = useWalletAuth();

  /** 公共回执和操作状态分别保存，切换会话或离开页面时中止正在排队的交易。 / Keep public receipts and operation status separate; cancel in-flight workflow when the page or session changes. */
  const [pending, setPending] = useState(() => readPending(storageKey));
  const [review, setReview] = useState<ListingReview | null>(null);
  const [receipt, setReceipt] = useState<ListedReceipt | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);

  /**
   * 保存或清理一个实物的公开签名，保留其他标签页写入的记录。 / Store or clear this item's public signature while retaining references added by other tabs.
   * @param itemId 当前实物 UUID。 / Current custody UUID.
   * @param entry 待确认记录或确认后清理的空值。 / Pending reference, or null after resolution.
   */
  function remember(itemId: string, entry: PendingListing | null): void {
    /** 合并当前页面与浏览器最新记录，避免替换其他实物的签名。 / Merge page and browser references to preserve other collectibles' signatures. */
    const byId = new Map([...pending, ...readPending(storageKey)].map((value) => [value.itemId, value]));
    if (entry) byId.set(itemId, entry);
    else byId.delete(itemId);
    const next = [...byId.values()];
    setPending(next);
    try {
      if (next.length) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch {
      // 存储权限影响刷新后的恢复能力，当前页面保留同一签名。 / Storage restrictions affect recovery after reload; the current page retains the same signature.
    }
  }

  /**
   * 应用后端已索引的回执，并刷新市场、藏品详情、当前钱包收藏。 / Apply the indexed receipt and refresh Market, item detail, and this wallet's collection.
   * @param expectedItemId 客户端正在处理的实物 UUID。 / Custody UUID being processed locally.
   * @param expectedListingNo 当前准备或恢复的挂单编号。 / Number of the listing being prepared or recovered.
   * @param response 后端挂售状态。 / Listing confirmation from the backend.
   * @returns 已验证并索引成功时为真。 / True once verified and indexed.
   */
  function applyConfirmation(expectedItemId: string, expectedListingNo: string, response: ConfirmItemListingResponse): boolean {
    if (response.itemId !== expectedItemId || response.network !== session.network) {
      throw new Error("挂售回执与当前藏品或网络不一致。");
    }
    if (response.status === "PENDING") return false;
    if (response.listingNo !== expectedListingNo) throw new Error("挂售回执与本次挂单编号不一致。");

    // 只有后端完成最终确认和索引，收藏才切换为出售中。 / Switch to listed only after the backend verifies finality and indexes the listing.
    remember(expectedItemId, null);
    setReview(null);
    setReceipt(response);
    void queryClient.invalidateQueries({ queryKey: ["market-listings", session.network] });
    void queryClient.invalidateQueries({ queryKey: ["market-item", session.network, expectedItemId] });
    void queryClient.invalidateQueries({ queryKey: ["my-collection", session.walletAddress, session.network] });
    return true;
  }

  /**
   * 串行运行准备、签名或确认操作，统一处理拒签和会话中断。
   * Serialize preparation, signing, or checking and handle wallet rejection and auth interruption.
   * @param label 页面当前步骤的描述。 / Visible label of the current step.
   * @param action 可被当前会话中止的异步操作。 / Async step cancellable by the active session.
   */
  async function run(label: string, action: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (running.current) return;
    /** 离开页面、换钱包时丢弃上一任务的结果。 / Drop a prior task's results on navigation or wallet switch. */
    const request = new AbortController();
    running.current = request;
    setStage(label);
    setNotice(null);

    try {
      await action(request.signal);
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        expireSession(session.token);
        return;
      }
      const rejected = typeof error === "object" && error !== null && "code" in error && error.code === 4001;
      setNotice({
        text: rejected ? "已取消 Phantom 签名，可重新核对挂售。"
          : error instanceof Error ? error.message : "挂售操作失败，请稍后重试。",
        error: true,
      });
    } finally {
      running.current = null;
      if (!request.signal.aborted) setStage(null);
    }
  }

  /**
   * 查询同一签名直到最终确认，必要时从确定性的挂单账户恢复。
   * Check the same signature until finalized and recover from the deterministic listing when needed.
   * @param entry 已签名且可能已交给 RPC 的公开引用。 / Public reference to a signed transaction that may have reached RPC.
   * @param signal 取消当前页离开或钱包切换后的查询。 / Cancels checks after navigation or wallet changes.
   * @param attempts 当前交互内的查询次数。 / Checks during the current interaction.
   */
  async function checkPending(entry: PendingListing, signal: AbortSignal, attempts: number): Promise<void> {
    setStage("正在等待链上最终确认…");
    /** 明确失败的签名与未知回执区分，后者仍可能上链。 / Distinguish a definitively failed signature from an unknown receipt that can still land. */
    let failed = false;
    const listingNo = entry.listingNo ?? "1";
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, confirmationIntervalMs));
      signal.throwIfAborted();

      try {
        const result = await confirmItemListing(session.token, entry.itemId, { signature: entry.signature, listingNo }, signal);
        signal.throwIfAborted();
        if (applyConfirmation(entry.itemId, listingNo, result)) return;
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "LISTING_TRANSACTION_FAILED") throw error;
        failed = true;
        break;
      }
    }

    const { isListingTransactionExpired } = await import("../../solana/listingTransaction");
    const expired = !failed && await isListingTransactionExpired(entry.lastValidBlockHeight).catch(() => false);
    signal.throwIfAborted();
    if (failed || expired) {
      // 签名已失败或过期时，再查询实际挂单，处理同一实物在其他标签页成功的情况。
      // Check the actual listing after failure or expiry in case another tab successfully listed the same item.
      const result = await confirmItemListing(session.token, entry.itemId, { listingNo }, signal);
      signal.throwIfAborted();
      if (applyConfirmation(entry.itemId, listingNo, result)) return;
      remember(entry.itemId, null);
      setNotice({
        text: failed ? "链上挂售执行失败，可以重新准备交易。" : "上一笔挂售交易已过期，可以重新准备交易。",
        error: true,
      });
      return;
    }

    setNotice({ text: "挂售签名已记录，仍在等待链上最终确认。可继续查询这笔交易。", error: false });
  }

  /**
   * 核对并准备一个持有中藏品的链上挂售。 / Reviews and prepares an on-chain listing of a held collectible.
   * @param item 当前会话的持有中藏品。 / Held collectible from the active wallet session.
   * @param input 用户填写的 SOL 十进制报价。 / Decimal SOL quote from the form.
   */
  function prepare(item: CollectionItem, input: string): Promise<void> {
    return run("正在准备挂售交易…", async (signal) => {
      /** 以精确整数准备交易；先补查上次是否已经上链。 / Prepare an exact integer quote after checking for a previously completed listing. */
      const priceLamports = parseListingPrice(input);
      // 正常由后端提供下一编号，旧收藏响应里的未挂售藏品仍可提交首笔。
      // Use the next number from the backend, or the first number for an older unlisted response.
      const listingNo = item.nextListingNo ?? "1";
      const recovered = await confirmItemListing(session.token, item.itemId, { listingNo }, signal);
      signal.throwIfAborted();
      if (applyConfirmation(item.itemId, listingNo, recovered)) return;

      const { prepareListingTransaction } = await import("../../solana/listingTransaction");
      const prepared = await prepareListingTransaction({
        network: session.network,
        itemId: item.itemId,
        mintAddress: item.mintAddress,
        sellerWallet: session.walletAddress,
        listingNo: BigInt(listingNo),
        priceLamports,
      }, signal);
      signal.throwIfAborted();
      setReview({ itemId: item.itemId, priceLamports, prepared });
    });
  }

  /**
   * 请求卖家签署已审核的交易并广播，提交前保存公开签名用于恢复。 / Get the seller's signature for the reviewed transaction, record it, and broadcast.
   * @param selected 当前卡片已审核的交易。 / Reviewed transaction of the current card.
   */
  function signAndSubmit(selected: ListingReview): Promise<void> {
    return run("请在 Phantom 查看并确认交易…", async (signal) => {
      const { signListingTransaction, broadcastListingTransaction } = await import("../../solana/listingTransaction");
      const signed = await signListingTransaction(selected.prepared, session.walletAddress, signal);
      signal.throwIfAborted();

      // 即使节点响应超时，已签交易也可能被接收，因此先保存其签名，再检查最终结果。
      // A signed transaction can land despite an RPC timeout, so persist its signature before checking finality.
      const entry = {
        itemId: selected.itemId,
        signature: signed.signature,
        listingNo: selected.prepared.listingNo,
        lastValidBlockHeight: selected.prepared.lastValidBlockHeight,
      };
      remember(entry.itemId, entry);
      setReview(null);
      setStage("正在向 Solana 提交挂售…");
      try {
        await broadcastListingTransaction(signed);
      } catch {
        signal.throwIfAborted();
        setNotice({ text: "未收到节点回执，正在用原始签名核对链上结果。", error: false });
      }
      signal.throwIfAborted();
      await checkPending(entry, signal, confirmationAttempts);
    });
  }

  /**
   * 手动恢复已经签名的挂售，收藏卡片因链上托管暂时消失时也可查询。
   * Manually recover a signed listing, including when the card is temporarily absent due to escrow.
   * @param entry 从浏览器恢复的公开签名记录。 / Public transaction reference restored from the browser.
   */
  function recheck(entry: PendingListing): Promise<void> {
    return run("正在查询链上挂售…", (signal) => checkPending(entry, signal, 1));
  }

  /** 清除关闭或修改报价时的未签名预览。 / Discard an unsigned review when closing it or changing the price. */
  function discardReview(): void {
    setReview(null);
    setNotice(null);
  }

  return { pending, review, receipt, stage, notice, prepare, signAndSubmit, recheck, discardReview };
}
