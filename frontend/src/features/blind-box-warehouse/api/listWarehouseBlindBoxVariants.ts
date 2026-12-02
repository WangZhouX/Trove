import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxVariant } from "../warehouseBlindBoxTypes";

/** 读取款式列表时提供所属系列 UUID。 / Variants are selected by their parent series UUID. */
export type ListWarehouseBlindBoxVariantsRequest = string;

/** 按展示顺序排列的款式及库存。 / Display-ordered variants and their stock. */
export type ListWarehouseBlindBoxVariantsResponse = WarehouseBlindBoxVariant[];

/**
 * 打开款式配置和实物登记时加载所属系列款式。 / Loads variants when opening variant configuration or physical item intake.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 库管可见的款式列表。 / Operator-visible variants for this series.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function listWarehouseBlindBoxVariants(
  token: string,
  seriesId: ListWarehouseBlindBoxVariantsRequest,
  signal?: AbortSignal,
): Promise<ListWarehouseBlindBoxVariantsResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/variants`, { token, signal });
}
