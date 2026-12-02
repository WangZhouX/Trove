import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxSeries } from "../warehouseBlindBoxTypes";

/** 系列详情只需当前网络的系列 UUID。 / Series detail requires the UUID on the session network. */
export type GetWarehouseBlindBoxSeriesRequest = string;

/** 当前网络中该系列的完整资料。 / Current series details within the session network. */
export type GetWarehouseBlindBoxSeriesResponse = WarehouseBlindBoxSeries;

/**
 * 打开系列详情或刷新后读取草稿和发售资料。 / Loads draft or sale details when opening or refreshing a series.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 当前草稿或发售中的系列资料与库存统计。 / Draft or sale details with its stock totals.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function getWarehouseBlindBoxSeries(
  token: string,
  seriesId: GetWarehouseBlindBoxSeriesRequest,
  signal?: AbortSignal,
): Promise<GetWarehouseBlindBoxSeriesResponse> {
  return apiFetch(warehouseBlindBoxPath(seriesId), { token, signal });
}
