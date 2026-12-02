import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxInventory } from "../warehouseBlindBoxTypes";

/** 用所属系列和库存 UUID 定位一件实物。 / Selects one physical item by series and stock UUIDs. */
export interface GetWarehouseBlindBoxInventoryRequest {
  /** 关联的系列和库存记录 UUID。 / Associated series and stock record UUIDs. */
  seriesId: string;
  inventoryId: string;
}

/** 当前库管会话范围内的库存记录和验收信息。 / Stock record and inspection details in the operator's session scope. */
export type GetWarehouseBlindBoxInventoryResponse = WarehouseBlindBoxInventory;

/**
 * 在逐件库存中打开选中实物的验收详情。 / Opens inspection details for a selected inventory item.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param inventoryId 此系列的库存记录 UUID。 / Stock record UUID within the series.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 当前库存的私有核验资料。 / Private verification data for the chosen stock.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function getWarehouseBlindBoxInventory(
  token: string,
  seriesId: GetWarehouseBlindBoxInventoryRequest["seriesId"],
  inventoryId: GetWarehouseBlindBoxInventoryRequest["inventoryId"],
  signal?: AbortSignal,
): Promise<GetWarehouseBlindBoxInventoryResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/inventory/${encodeURIComponent(inventoryId)}`, { token, signal });
}
