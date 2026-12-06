import type { PrepareBlindBoxPaymentRequest } from "../../features/blind-box/api/prepareBlindBoxPayment";
import type { BuyerBlindBoxOrder } from "../../features/blind-box/blindBoxTypes";
import type { CreateWalletSessionResponse } from "../../features/wallet-auth/api/createWalletSession";

/** 订单恢复所使用的钱包会话。 / Wallet session used for checkout recovery. */
export type BlindBoxWalletSession = CreateWalletSessionResponse;

/** 请求重试所需的公开报价、请求号和已发现的订单号。 / Public offer, idempotency key, and optional order ID needed for retry. */
export interface BlindBoxCheckoutIntent extends PrepareBlindBoxPaymentRequest {
  /** 下单响应尚未返回时为空。 / Absent until the checkout response returns. */
  orderId?: string;
}

/** RPC 不确定时保留的公开签名与其有效截止高度。 / Public signature and expiry height retained while RPC outcome is uncertain. */
export interface PendingBlindBoxSignature {
  /** 已签名的 Base58 交易签名。 / Signed transaction's Base58 signature. */
  signature: string;
  /** 十进制区块高度，用于重新准备原订单。 / Decimal block height used when resuming the original order. */
  lastValidBlockHeight: string;
}

/** 同一订单上分开恢复付款与领取签名。 / Recover payment and claim signatures separately for each order. */
type BlindBoxSignatureKind = "payment" | "claim";

/** UUID、正整数和 Solana 交易签名的文本约束。 / Text formats for UUIDs, positive integers, and Solana signatures. */
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const positive = /^[1-9]\d{0,19}$/;
const signature = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

/** 浏览器禁止存储时，只用当前应用内存恢复操作。 / Recover in app memory when the browser blocks storage. */
const temporary = new Map<string, string>();

/**
 * 读取浏览器中的公开恢复记录。 / Reads a public recovery record.
 * @param key 已按钱包、网络和业务编号隔离的键。 / Key scoped to wallet, network, and business identifier.
 * @returns 解析结果或空。 / Parsed value or null.
 */
function read<T>(key: string): Partial<T> | null {
  const fallback = temporary.get(key);
  try {
    return JSON.parse(fallback ?? localStorage.getItem(key) ?? "null") as Partial<T> | null;
  } catch {
    return null;
  }
}

/**
 * 保存公开恢复信息，协签字节、令牌和私人数据仍留在内存。 / Stores public recovery values, leaving co-signed bytes, tokens, and private details in memory.
 * @param key 钱包、网络和业务限定的存储键。 / Key scoped to wallet, network, and business identifier.
 * @param value 允许保存的公开字段。 / Public fields allowed in storage.
 */
function write(key: string, value: BlindBoxCheckoutIntent | PendingBlindBoxSignature): void {
  const serialized = JSON.stringify(value);
  try {
    localStorage.setItem(key, serialized);
    temporary.delete(key);
  } catch {
    temporary.set(key, serialized);
  }
}

/**
 * 删除已用完的公开恢复记录。 / Removes a finished public recovery record.
 * @param key 钱包、网络和业务限定的存储键。 / Key scoped to wallet, network, and business identifier.
 */
function remove(key: string): void {
  temporary.delete(key);
  try { localStorage.removeItem(key); } catch { /* 浏览器禁止存储。 / Browser blocks storage. */ }
}

/**
 * 按钱包和网络范围保存购买意图，不共享旧钱包订单。 / Scopes checkout intent by wallet and network to avoid sharing other wallets' orders.
 * @param session 当前钱包会话。 / Current wallet session.
 * @param seriesId 系列 UUID。 / Series UUID.
 * @returns 购买意图的恢复键。 / Checkout recovery key.
 */
function checkoutKey(session: BlindBoxWalletSession, seriesId: string): string {
  return ["trove:blind-box:checkout", session.network, session.walletAddress, seriesId].join(":");
}

/**
 * 按钱包、网络和付款订单隔离公开签名。 / Scopes public signatures by wallet, network, and payment order.
 * @param session 当前钱包会话。 / Current wallet session.
 * @param orderId 付款订单 UUID。 / Payment order UUID.
 * @param kind 付款或领取。 / Payment or claim.
 * @returns 当前操作的签名恢复键。 / Signature recovery key for the operation.
 */
function signatureKey(session: BlindBoxWalletSession, orderId: string, kind: BlindBoxSignatureKind): string {
  return ["trove:blind-box", kind, session.network, session.walletAddress, orderId].join(":");
}

/**
 * 找回同系列尚在处理的购买请求。 / Finds the checkout for a series still in progress.
 * @param session 当前钱包会话。 / Current wallet session.
 * @param seriesId 系列 UUID。 / Series UUID.
 * @returns 有效请求号和原报价，找不到时为空。 / Valid original request and quote, or null.
 */
export function readBlindBoxCheckout(session: BlindBoxWalletSession, seriesId: string): BlindBoxCheckoutIntent | null {
  const found = read<BlindBoxCheckoutIntent>(checkoutKey(session, seriesId));
  if (found?.seriesId !== seriesId || typeof found.clientRequestId !== "string" || !uuid.test(found.clientRequestId) ||
      typeof found.expectedPriceLamports !== "string" || !positive.test(found.expectedPriceLamports)) return null;

  /** 只恢复白名单字段，原始 JSON 不传入 HTTP 请求。 / Restore only allowed fields and never send raw stored JSON to HTTP. */
  const { clientRequestId, expectedPriceLamports, orderId } = found;
  return { seriesId, clientRequestId, expectedPriceLamports, orderId: typeof orderId === "string" && uuid.test(orderId) ? orderId : undefined };
}

/**
 * 保存原请求号，让响应丢失后不会再次预留库存。 / Saves the original request key so a lost response does not reserve a second box.
 * @param session 当前钱包会话。 / Current wallet session.
 * @param intent 公开购买请求与已知订单号。 / Public checkout request and known order ID.
 */
export function rememberBlindBoxCheckout(session: BlindBoxWalletSession, intent: BlindBoxCheckoutIntent): void {
  write(checkoutKey(session, intent.seriesId), intent);
}

/**
 * 仅清除刚结束的购买请求。 / Clears only the checkout that just reached a terminal state.
 * @param session 当前会话。 / Current session.
 * @param intent 已完成的系列和请求号。 / Settled series and request key.
 */
export function clearBlindBoxCheckout(
  session: BlindBoxWalletSession, intent: Pick<BlindBoxCheckoutIntent, "seriesId" | "clientRequestId">,
): void {
  if (readBlindBoxCheckout(session, intent.seriesId)?.clientRequestId === intent.clientRequestId) {
    remove(checkoutKey(session, intent.seriesId));
  }
}

/**
 * 找回原订单尚需确认的公开签名。 / Finds the original order's public signature awaiting confirmation.
 * @param session 当前钱包会话。 / Current wallet session.
 * @param orderId 付款订单 UUID。 / Payment order UUID.
 * @param kind 要找回的交易类型，默认为付款。 / Transaction type to recover, defaulting to payment.
 * @returns 签名和截止区块高度，找不到时为空。 / Signature and deadline block height, or null.
 */
export function readBlindBoxSignature(
  session: BlindBoxWalletSession, orderId: string, kind: BlindBoxSignatureKind = "payment",
): PendingBlindBoxSignature | null {
  const found = read<PendingBlindBoxSignature>(signatureKey(session, orderId, kind));
  return typeof found?.signature === "string" && signature.test(found.signature) &&
    typeof found.lastValidBlockHeight === "string" && positive.test(found.lastValidBlockHeight)
    ? { signature: found.signature, lastValidBlockHeight: found.lastValidBlockHeight } : null;
}

/**
 * 保存公开签名或清除已同步的同一签名。 / Saves a public signature or clears the same reconciled signature.
 * @param session 当前钱包会话。 / Current wallet session.
 * @param orderId 付款订单 UUID。 / Payment order UUID.
 * @param value 新签名，清除时为空。 / New signature, or null to clear.
 * @param checkedSignature 已核对的签名，省略时表示当前操作已终结。 / Checked signature, omitted when the operation has settled.
 * @param kind 交易类型，默认为付款。 / Transaction type, defaulting to payment.
 */
export function rememberBlindBoxSignature(
  session: BlindBoxWalletSession, orderId: string, value: PendingBlindBoxSignature | null, checkedSignature?: string,
  kind: BlindBoxSignatureKind = "payment",
): void {
  const key = signatureKey(session, orderId, kind);
  if (value) write(key, value);
  else if (!checkedSignature || readBlindBoxSignature(session, orderId, kind)?.signature === checkedSignature) remove(key);
}

/**
 * 拒绝不属于当前会话的订单或未经核验的付款状态。 / Rejects orders outside the session and payment states lacking a verified receipt.
 * @param order 后端返回的订单。 / Order returned by the backend.
 * @param session 当前钱包会话。 / Current wallet session.
 * @returns 原订单，仅当所有校验通过。 / Original order after validation.
 */
export function verifyBlindBoxBuyer(order: BuyerBlindBoxOrder, session: BlindBoxWalletSession): BuyerBlindBoxOrder {
  if (order.network !== session.network || order.buyerWallet !== session.walletAddress || order.quantity !== 1 ||
      typeof order.orderId !== "string" || !uuid.test(order.orderId) ||
      !["PENDING_PAYMENT", "PAID", "EXPIRED"].includes(order.status) ||
      (order.status === "PAID" && (!order.payment || !signature.test(order.payment.signature)))) {
    throw new Error("订单与当前钱包不一致或付款信息不完整。");
  }
  return order;
}

/**
 * 核对已揭晓奖品和最终 NFT，保证详情读取与主动领取使用同一个验证规则。 / Applies the same revealed-prize and finalized NFT checks to detail reads and claim actions.
 * @param order 当前后端订单。 / Current backend order.
 * @param signal 账户或页面变化后取消本次核对。 / Cancels verification if the wallet or page changes.
 */
export async function verifyBlindBoxOutcome(order: BuyerBlindBoxOrder, signal: AbortSignal): Promise<void> {
  const opening = order.opening;
  if (!opening) return;
  const { prize } = opening;
  if (order.status !== "PAID" || !["MINT_PENDING", "COMPLETED"].includes(opening.status) ||
      !uuid.test(prize.itemId) || !uuid.test(prize.variantId)) {
    throw new Error("返回的开盒结果与当前订单不一致。");
  }
  if (opening.status === "COMPLETED") {
    const { blindBoxClaimMintAddress } = await import("../../solana/blindBoxClaimTransaction");
    signal.throwIfAborted();
    if (opening.mintAddress !== blindBoxClaimMintAddress(prize.itemId) ||
        !opening.mintSignature || !signature.test(opening.mintSignature)) {
      throw new Error("领取的 NFT Mint 或签名与原奖品不符。");
    }
  }
}

/**
 * 验证领取响应沿用当前付款和已揭晓奖品。 / Verifies that a claim response matches the settled payment and revealed prize.
 * @param current 当前会话已核验的已付款订单。 / Current session's verified paid order.
 * @param next 开盒或领取接口返回的订单。 / Order returned by the reveal or claim endpoint.
 * @param session 当前买家钱包与网络。 / Current buyer wallet and network.
 */
export function verifyBlindBoxOpening(current: BuyerBlindBoxOrder, next: BuyerBlindBoxOrder, session: BlindBoxWalletSession): void {
  verifyBlindBoxBuyer(next, session);

  /** 已付款订单和已经揭晓的奖品都以原业务编号为准。 / A settled order and a revealed prize keep their original identifiers. */
  const prize = current.opening?.prize;
  const opening = next.opening;
  if (next.status !== "PAID" || next.orderId !== current.orderId || next.seriesId !== current.seriesId ||
      next.clientRequestId !== current.clientRequestId || next.priceLamports !== current.priceLamports ||
      next.expiresAtSlot !== current.expiresAtSlot || next.payment?.signature !== current.payment?.signature ||
      next.payment?.receiptAddress !== current.payment?.receiptAddress || !opening ||
      (prize && (opening.prize.itemId !== prize.itemId || opening.prize.variantId !== prize.variantId ||
        opening.prize.title !== prize.title || opening.prize.rarity !== prize.rarity || opening.prize.category !== prize.category))) {
    throw new Error("返回的奖品或领取结果与当前订单不一致。");
  }
}

/**
 * 本人订单查询、写入和刷新共用同一隔离键。 / Shares one identity-scoped key for reading, writing, and refreshing a wallet-owned order.
 * @param session 当前钱包，未登录时为空。 / Current wallet, or null when signed out.
 * @param orderId 订单 UUID。 / Order UUID.
 * @returns 订单详情缓存键。 / Order detail cache key.
 */
export function blindBoxOrderQueryKey(session: BlindBoxWalletSession | null, orderId: string | undefined) {
  return ["buyer-blind-box-orders", "detail", session?.walletAddress, session?.network, session?.expiresAt, orderId] as const;
}
