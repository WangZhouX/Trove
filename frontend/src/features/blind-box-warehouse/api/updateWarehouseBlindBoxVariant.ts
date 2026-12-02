import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxRarity, WarehouseBlindBoxVariant } from "../warehouseBlindBoxTypes";

/** 修改款式的部分字段，图片可用 null 清空。 / Partial variant corrections, clearing the image with null. */
export interface UpdateWarehouseBlindBoxVariantRequest {
  /** 款式名称，最多 120 字符。 / Variant title, up to 120 characters. */
  title?: string;
  /** 公开稀有度，隐藏款的详情由后端屏蔽。 / Public rarity tier, with secret details masked by the backend. */
  rarity?: WarehouseBlindBoxRarity;
  /** 可选公开图片 URI，最多 1024 字符。 / Optional public image URI, up to 1024 characters. */
  publicImageUri?: string | null;
  /** 非负整数展示顺序。 / Nonnegative display order. */
  displayOrder?: number;
}

/** 当前系列中的款式及已登记库存。 / Variant details and its registered stock within the current series. */
export type UpdateWarehouseBlindBoxVariantResponse = WarehouseBlindBoxVariant;

/**
 * 更正草稿款式已经提交的字段。 / Corrects the submitted fields on a draft variant.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param variantId 当前系列中的款式 UUID。 / Variant UUID within the current series.
 * @param request 待保存的款式字段。 / Variant fields to save.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 保存后的款式。 / Saved variant details.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function updateWarehouseBlindBoxVariant(
  token: string,
  seriesId: string,
  variantId: string,
  request: UpdateWarehouseBlindBoxVariantRequest,
  signal?: AbortSignal,
): Promise<UpdateWarehouseBlindBoxVariantResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/variants/${encodeURIComponent(variantId)}`, {
    method: "PATCH", token, body: request, signal,
  });
}
