import { apiFetch } from "../../../shared/http/apiFetch";
import type { BuyerBlindBoxOrder } from "../blindBoxTypes";

/** 创建或恢复一笔单盒付款的固定条款。 / Immutable terms used to create or resume a single-box payment. */
export interface PrepareBlindBoxPaymentRequest {
  /** 系列 UUID，原始购买意图的幂等 UUID 和已核对的 lamports 整数报价。 / Series UUID, original idempotency UUID, and reviewed whole-lamport price. */
  seriesId: string;
  clientRequestId: string;
  expectedPriceLamports: string;
}

/** 后端为已预留的订单协签的 Solana 交易。 / Backend co-signed Solana transaction for a reserved order. */
export interface BlindBoxPaymentTransaction {
  /** 待钱包补签的 Base64 字节，保留在页面内存。 / Base64 bytes awaiting the wallet signature, held in page memory. */
  transactionBase64: string;
  /** 区块哈希最后有效高度，采用十进制文本。 / Last valid block height of the blockhash as decimal text. */
  lastValidBlockHeight: string;
  /** 预期付款凭证 PDA 与系列收款钱包。 / Expected payment receipt PDA and series treasury wallet. */
  receiptAddress: string;
  treasuryWallet: string;
}

/** 可恢复的订单和可以继续签名的付款交易。 / Recoverable order and an optional payment transaction available for signing. */
export interface PrepareBlindBoxPaymentResponse {
  /** 当前钱包的订单。 / Order owned by the current wallet. */
  order: BuyerBlindBoxOrder;
  /** 订单已确认或不可继续支付时为空。 / Null once the order is settled or no longer payable. */
  paymentTransaction: BlindBoxPaymentTransaction | null;
}

/**
 * 系列详情点击购买或本人订单点击核对付款时，用原请求号预留或找回订单。 / Reserves or recovers one order from the series or its payment review using the same request key.
 * @param token 当前钱包和网络的会话令牌。 / Session token scoped to the current wallet and network.
 * @param request 原购买意图及买家确认的价格。 / Original checkout intent and confirmed offer.
 * @param signal 离开页面或换钱包时取消。 / Cancels on navigation or account changes.
 * @returns 原订单和待 Phantom 补签的交易。 / Original order and transaction awaiting Phantom.
 */
export function prepareBlindBoxPayment(
  token: string,
  request: PrepareBlindBoxPaymentRequest,
  signal?: AbortSignal,
): Promise<PrepareBlindBoxPaymentResponse> {
  return apiFetch("/api/v1/blind-box-orders", { method: "POST", token, body: request, signal });
}
