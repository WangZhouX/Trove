import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxOrder } from "../warehouseBlindBoxTypes";

/** 用系列和订单 UUID 定位一笔库管可见的订单。 / Identifies an operator-visible order by series and order UUIDs. */
export interface GetWarehouseBlindBoxOrderRequest {
  /** 当前系列 UUID 和该系列内的订单 UUID。 / Current series UUID and order UUID in that series. */
  seriesId: string;
  orderId: string;
}

/** 后端核验当前网络和系列后的订单详情。 / Order details after backend network and series verification. */
export type GetWarehouseBlindBoxOrderResponse = WarehouseBlindBoxOrder;

/**
 * 库管打开选中订单时核对付款、开盒及领取结果。 / Loads payment, reveal, and claim details when the operator opens an order.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param orderId 此系列内的订单 UUID。 / Order UUID within the series.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 相应订单及已索引的付款凭证和奖品进度。 / Selected order with indexed payment proof and prize progress.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function getWarehouseBlindBoxOrder(
  token: string,
  seriesId: GetWarehouseBlindBoxOrderRequest["seriesId"],
  orderId: GetWarehouseBlindBoxOrderRequest["orderId"],
  signal?: AbortSignal,
): Promise<GetWarehouseBlindBoxOrderResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/orders/${encodeURIComponent(orderId)}`, { token, signal });
}
