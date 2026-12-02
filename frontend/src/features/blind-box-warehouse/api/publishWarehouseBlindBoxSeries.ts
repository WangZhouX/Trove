import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxSeries } from "../warehouseBlindBoxTypes";

/** 发售动作仅使用当前网络的系列 UUID。 / The sale action only uses the series UUID on the current network. */
export type PublishWarehouseBlindBoxSeriesRequest = string;

/** 发售动作完成后的系列及库存统计。 / Series state and stock totals after the sale action. */
export type PublishWarehouseBlindBoxSeriesResponse = WarehouseBlindBoxSeries;

/**
 * 复核售价、库存和概率后发布，后端冻结初始件数及发售条款。 / Publishes after price, stock, and odds review, freezing initial counts and sale terms.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 新发布系列及冻结的库存总数。 / Published series and frozen initial stock count.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function publishWarehouseBlindBoxSeries(
  token: string,
  seriesId: PublishWarehouseBlindBoxSeriesRequest,
  signal?: AbortSignal,
): Promise<PublishWarehouseBlindBoxSeriesResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/publish`, { method: "POST", token, signal });
}
