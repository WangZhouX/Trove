import { apiFetch } from "../../../shared/http/apiFetch";
import type { BuyerBlindBoxOrder } from "../blindBoxTypes";

/** 原领取交易的公开定位数据。 / Public locator for the original claim. */
export interface ConfirmBlindBoxClaimRequest {
  /** Phantom 的 Base58 签名，缺失时按原奖品的确定性凭证恢复。 / Base58 Phantom signature, or omission for deterministic prize receipt recovery. */
  signature?: string;
}

/** 领取处理中或链上最终确认后的订单。 / Order while claiming is pending or after chain finality. */
export type ConfirmBlindBoxClaimResponse = BuyerBlindBoxOrder;

/**
 * 订单详情在广播领取交易后，或用户找回原领取时核对链上记录。 / Checks chain finality after a claim is broadcast or resumed from its order detail.
 * @param token 当前买家的后端令牌。 / Current buyer's backend session token.
 * @param orderId 同一领取订单的 UUID。 / UUID of the same claim order.
 * @param request 公开签名或按凭证恢复的空对象。 / Public signature or empty object for receipt-based recovery.
 * @param signal 钱包、会话或页面变化时取消。 / Cancels on wallet, session, or page changes.
 * @returns 原订单和已验证的领取状态。 / Original order and its verified claim state.
 */
export function confirmBlindBoxClaim(
  token: string, orderId: string, request: ConfirmBlindBoxClaimRequest, signal?: AbortSignal,
): Promise<ConfirmBlindBoxClaimResponse> {
  return apiFetch("/api/v1/blind-box-orders/" + encodeURIComponent(orderId) + "/confirm-claim", {
    method: "POST", token, body: request, signal,
  });
}
