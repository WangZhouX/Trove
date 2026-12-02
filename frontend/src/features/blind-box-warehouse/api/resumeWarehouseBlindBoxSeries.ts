import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxSeries } from "../warehouseBlindBoxTypes";

/** 发售动作仅使用当前网络的系列 UUID。 / The sale action only uses the series UUID on the current network. */
export type ResumeWarehouseBlindBoxSeriesRequest = string;

/** 发售动作完成后的系列及库存统计。 / Series state and stock totals after the sale action. */
export type ResumeWarehouseBlindBoxSeriesResponse = WarehouseBlindBoxSeries;

/**
 * 按原发售条款恢复暂停的系列。 / Resumes a paused series under its original sale terms.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 恢复后的系列和可售库存。 / Resumed series and sellable stock.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function resumeWarehouseBlindBoxSeries(
  token: string,
  seriesId: ResumeWarehouseBlindBoxSeriesRequest,
  signal?: AbortSignal,
): Promise<ResumeWarehouseBlindBoxSeriesResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/resume`, { method: "POST", token, signal });
}
