import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxSeries } from "../warehouseBlindBoxTypes";

/** 发售动作仅使用当前网络的系列 UUID。 / The sale action only uses the series UUID on the current network. */
export type PauseWarehouseBlindBoxSeriesRequest = string;

/** 发售动作完成后的系列及库存统计。 / Series state and stock totals after the sale action. */
export type PauseWarehouseBlindBoxSeriesResponse = WarehouseBlindBoxSeries;

/**
 * 暂停发售并关闭新订单入口，已有付款授权由后端继续核对。 / Pauses new orders while the backend continues reconciling existing payment authorizations.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 当前系列的暂停状态。 / Current paused state of the series.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function pauseWarehouseBlindBoxSeries(
  token: string,
  seriesId: PauseWarehouseBlindBoxSeriesRequest,
  signal?: AbortSignal,
): Promise<PauseWarehouseBlindBoxSeriesResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/pause`, { method: "POST", token, signal });
}
