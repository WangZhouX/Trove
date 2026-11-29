import { apiFetch } from "../../../shared/http/apiFetch";
import type { ShipmentProgress, ShipmentStatus } from "../fulfillmentTypes";

/** 仓库发货队列的筛选条件。 / Filters for the warehouse shipment queue. */
export interface WarehouseShipmentsRequest {
  /** 从 1 开始的页码及每页条数。 / One-based page and number of rows per page. */
  page: number;
  size: number;
  /** 省略时查询所有履约状态。 / All shipment states when omitted. */
  status?: ShipmentStatus;
}

/** 当前页仓库任务和分页总数。 / One page of shipments and its total count. */
export interface WarehouseShipmentsResponse {
  /** 本页任务与后端返回的分页元信息。 / Page rows and server-provided pagination metadata. */
  items: ShipmentProgress[];
  page: number;
  size: number;
  total: number;
}

/**
 * 查询当前库管身份与网络的发货任务。 / Load shipment tasks for the active operator and network.
 * @param token 当前已验证会话的令牌。 / Verified session token.
 * @param request 状态与分页过滤条件。 / State and pagination filters.
 * @param signal 页面或身份变化时取消请求。 / Aborts on a page or identity change.
 * @returns 授权范围内的单页仓库任务。 / Page of shipments in the authorized scope.
 */
export function listWarehouseShipments(
  token: string,
  request: WarehouseShipmentsRequest,
  signal?: AbortSignal,
): Promise<WarehouseShipmentsResponse> {
  const query = new URLSearchParams({ page: String(request.page), size: String(request.size) });
  if (request.status) query.set("status", request.status);
  return apiFetch<WarehouseShipmentsResponse>(`/api/v1/warehouse/shipments?${query}`, { token, signal });
}
