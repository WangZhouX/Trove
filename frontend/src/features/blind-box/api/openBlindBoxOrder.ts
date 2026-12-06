import { apiFetch } from "../../../shared/http/apiFetch";
import type { BuyerBlindBoxOrder } from "../blindBoxTypes";

/** 已付款的本人订单。 / Paid order owned by the current wallet. */
export interface OpenBlindBoxOrderRequest {
  /** 已付款订单的 UUID。 / UUID of the paid order. */
  orderId: string;
}

/** 揭晓后附有固定奖品及领取状态的订单。 / Order with the fixed prize and claim state after opening. */
export type OpenBlindBoxOrderResponse = BuyerBlindBoxOrder;

/**
 * 本人订单详情点击「开盒」后，揭晓付款时分配的同一件奖品。 / Reveals the same prize allocated at payment when the buyer opens their order.
 * @param token 已登录买家的后端令牌。 / Signed-in buyer's session token.
 * @param request 本人的已付款订单 UUID。 / UUID of the buyer's paid order.
 * @param signal 会话或页面变化时取消当前请求。 / Cancels the request on session change or page exit.
 * @returns 开盒后任意次重试使用同一个奖品的订单。 / Opened order returning the same prize on every retry.
 */
export function openBlindBoxOrder(
  token: string, { orderId }: OpenBlindBoxOrderRequest, signal?: AbortSignal,
): Promise<OpenBlindBoxOrderResponse> {
  return apiFetch("/api/v1/blind-box-orders/" + encodeURIComponent(orderId) + "/open", {
    method: "POST", token, signal,
  });
}
