import { apiFetch } from "../../../shared/http/apiFetch";
import type { BuyerBlindBoxOrder } from "../blindBoxTypes";

/** 刚广播或待找回付款的公开交易定位信息。 / Public transaction pointer for newly broadcast or recoverable payment. */
export interface ConfirmBlindBoxPaymentRequest {
  /** Phantom 的 Base58 交易签名，丢失时可按订单凭证反查。 / Base58 Phantom signature, or omission for order receipt recovery. */
  signature?: string;
}

/** 最新的本人订单及最终确认后的付款回执。 / Latest wallet-owned order with its receipt once finalized. */
export type ConfirmBlindBoxPaymentResponse = BuyerBlindBoxOrder;

/**
 * 在订单详情广播付款后或继续付款前核对同一订单的链上状态。 / Reconciles the same on-chain payment after broadcast or before resuming an order.
 * @param token 当前钱包和网络的会话令牌。 / Session token for the current wallet and network.
 * @param orderId 本人订单 UUID。 / Wallet-owned order UUID.
 * @param request 公开签名或按订单凭证恢复的空对象。 / Public signature or empty object for receipt recovery.
 * @param signal 离开页面或切换会话时取消。 / Cancels on navigation or session changes.
 * @returns 处理中、最终已付款或已过期的订单。 / Pending, finalized paid, or expired order.
 */
export function confirmBlindBoxPayment(
  token: string,
  orderId: string,
  request: ConfirmBlindBoxPaymentRequest,
  signal?: AbortSignal,
): Promise<ConfirmBlindBoxPaymentResponse> {
  return apiFetch("/api/v1/blind-box-orders/" + encodeURIComponent(orderId) + "/confirm-payment", {
    method: "POST", token, body: request, signal,
  });
}
