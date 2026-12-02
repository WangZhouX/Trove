import { apiFetch } from "../../../shared/http/apiFetch";
import type { BuyerBlindBoxOrder } from "../blindBoxTypes";

/** 当前钱包单笔盲盒订单的查询参数。 / Arguments for one blind-box order owned by the current wallet. */
export interface GetBlindBoxOrderRequest {
  /** 当前查看的订单 UUID。 / UUID of the order being viewed. */
  orderId: string;
}

/** 当前钱包有权限读取的订单详情。 / Order details the current wallet has permission to read. */
export type GetBlindBoxOrderResponse = BuyerBlindBoxOrder;

/**
 * 打开订单详情或重新查询进度时，读取当前钱包的订单。 / Loads an order belonging to the signed-in wallet on opening or refreshing its details.
 * @param token 当前钱包及网络的后端会话令牌。 / Backend session token for the current wallet and network.
 * @param request 当前订单。 / Selected order.
 * @param signal 会话变化或离开详情时的取消信号。 / Signal to cancel on session change or detail exit.
 * @returns 当前订单及已入库的付款和开盒信息。 / Order and indexed payment and opening information.
 */
export function getBlindBoxOrder(
  token: string,
  { orderId }: GetBlindBoxOrderRequest,
  signal?: AbortSignal,
): Promise<GetBlindBoxOrderResponse> {
  return apiFetch(`/api/v1/blind-box-orders/${encodeURIComponent(orderId)}`, { token, signal });
}
