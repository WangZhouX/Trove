import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxSeriesPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxPage, WarehouseBlindBoxSeries, WarehouseBlindBoxSeriesStatus } from "../warehouseBlindBoxTypes";

/** 系列列表的分页及可选筛选。 / Pagination and optional series filters. */
export interface ListWarehouseBlindBoxSeriesRequest {
  /** 页码从 1 开始，默认第 1 页，每页默认 20 条且最多 100 条。 / One-based page defaulting to 1, with 20 rows per page by default and at most 100. */
  page?: number;
  size?: number;
  /** 不传时显示当前网络的全部系列。 / Lists all series on this network when omitted. */
  status?: WarehouseBlindBoxSeriesStatus;
}

/** 当前页系列批次和匹配总数。 / Current series page and total number of matches. */
export type ListWarehouseBlindBoxSeriesResponse = WarehouseBlindBoxPage<WarehouseBlindBoxSeries>;

/**
 * 奖池管理首页加载、筛选或翻页时读取系列批次。 / Loads series when the warehouse overview opens, filters, or pages.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param request 可选的状态与分页。 / Optional state and pagination.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 已授权网络范围内的系列分页。 / Series page scoped to the authorized network.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function listWarehouseBlindBoxSeries(
  token: string,
  request: ListWarehouseBlindBoxSeriesRequest = {},
  signal?: AbortSignal,
): Promise<ListWarehouseBlindBoxSeriesResponse> {
  /** 与后端一致的分页默认值及状态筛选。 / Pagination defaults and state filter matching the backend. */
  const query = new URLSearchParams({ page: String(request.page ?? 1), size: String(request.size ?? 20) });
  if (request.status) query.set("status", request.status);
  return apiFetch(`${warehouseBlindBoxSeriesPath}?${query}`, { token, signal });
}
