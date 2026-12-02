import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxInventory, WarehouseBlindBoxInventoryStatus, WarehouseBlindBoxPage } from "../warehouseBlindBoxTypes";

/** 库存的分页及可选过滤条件。 / Pagination and optional stock filters. */
export interface ListWarehouseBlindBoxInventoryRequest {
  /** 从 1 开始的页码及每页大小，分别默认为 1 和 20，最多 100 条。 / One-based page and size, defaulting to 1 and 20, capped at 100 rows. */
  page?: number;
  size?: number;
  /** 传入时只显示指定款式或状态。 / Restricts results to the given variant or status when provided. */
  variantId?: string;
  status?: WarehouseBlindBoxInventoryStatus;
}

/** 当前页库存资料及满足筛选的总数。 / Current inventory page and total matching rows. */
export type ListWarehouseBlindBoxInventoryResponse = WarehouseBlindBoxPage<WarehouseBlindBoxInventory>;

/**
 * 打开逐件库存、筛选或翻页时读取奖池实物。 / Loads physical stock when inventory opens, filters, or pages.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param request 页码、款式和状态筛选。 / Pagination, variant, and state filters.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 当前系列的实物分页及库管可见的验收资料。 / Physical stock page and operator-visible inspection data for this series.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function listWarehouseBlindBoxInventory(
  token: string,
  seriesId: string,
  request: ListWarehouseBlindBoxInventoryRequest = {},
  signal?: AbortSignal,
): Promise<ListWarehouseBlindBoxInventoryResponse> {
  /** 仅传递明确选中的款式和状态。 / Send only explicitly selected variant and status filters. */
  const query = new URLSearchParams({ page: String(request.page ?? 1), size: String(request.size ?? 20) });
  if (request.variantId) query.set("variantId", request.variantId);
  if (request.status) query.set("status", request.status);
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/inventory?${query}`, { token, signal });
}
