import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";

/** 用所属系列和库存 UUID 定位一件实物。 / Selects one physical item by series and stock UUIDs. */
export interface DeleteWarehouseBlindBoxInventoryRequest {
  /** 关联的系列和库存记录 UUID。 / Associated series and stock record UUIDs. */
  seriesId: string;
  inventoryId: string;
}

/** 移出成功返回 HTTP 204。 / Successful removal returns HTTP 204. */
export type DeleteWarehouseBlindBoxInventoryResponse = void;

/**
 * 确认移出草稿奖池后解除库存关联并保留已验收实物档案。 / Detaches draft stock after confirmation and retains its accepted custody record.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param inventoryId 此系列的库存记录 UUID。 / Stock record UUID within the series.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 成功时无响应体。 / No response body on success.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function deleteWarehouseBlindBoxInventory(
  token: string,
  seriesId: DeleteWarehouseBlindBoxInventoryRequest["seriesId"],
  inventoryId: DeleteWarehouseBlindBoxInventoryRequest["inventoryId"],
  signal?: AbortSignal,
): Promise<DeleteWarehouseBlindBoxInventoryResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/inventory/${encodeURIComponent(inventoryId)}`, { method: "DELETE", token, signal });
}
