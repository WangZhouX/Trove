import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxInventory } from "../warehouseBlindBoxTypes";

/** 只更新提供的可改字段，实物唯一凭据按仓库验收规则管理。 / Updates the submitted editable fields, with the physical identity governed by inspection rules. */
export interface UpdateWarehouseBlindBoxInventoryRequest {
  /** 同一系列内的新款式 UUID，省略时保留原款式。 / New variant UUID within the series, preserving the current one if omitted. */
  variantId?: string;
  /** 验收后的实物名称和品相，各最多 120 字符。 / Verified physical title and condition, up to 120 characters each. */
  displayTitle?: string;
  verifiedCondition?: string;
  /** 内部仓位，最多 100 字符。 / Internal warehouse location, up to 100 characters. */
  warehouseLocation?: string;
  /** 可公开展示的图片 URI，最多 1024 字符。 / Optional public image URI, up to 1024 characters. */
  publicImageUri?: string | null;
}

/** 当前库管会话范围内的库存记录和验收信息。 / Stock record and inspection details in the operator's session scope. */
export type UpdateWarehouseBlindBoxInventoryResponse = WarehouseBlindBoxInventory;

/**
 * 保存草稿库存的款式和验收资料更正。 / Saves changes to a draft stock record's variant or inspection details.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param inventoryId 此系列的库存记录 UUID。 / Stock record UUID within the series.
 * @param request 要保存的更正字段，公开图可以用 null 清空。 / Corrected fields, with null clearing the public image.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 更新后的库存详情。 / Updated stock record.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function updateWarehouseBlindBoxInventory(
  token: string,
  seriesId: string,
  inventoryId: string,
  request: UpdateWarehouseBlindBoxInventoryRequest,
  signal?: AbortSignal,
): Promise<UpdateWarehouseBlindBoxInventoryResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/inventory/${encodeURIComponent(inventoryId)}`, {
    method: "PATCH", token, body: request, signal,
  });
}
