import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxRarity, WarehouseBlindBoxVariant } from "../warehouseBlindBoxTypes";

/** 新增草稿款式表单。 / Form for a new draft variant. */
export interface CreateWarehouseBlindBoxVariantRequest {
  /** 款式名称，最多 120 字符。 / Variant title, up to 120 characters. */
  title: string;
  /** 公开稀有度，隐藏款的详情由后端屏蔽。 / Public rarity tier, with secret details masked by the backend. */
  rarity: WarehouseBlindBoxRarity;
  /** 可选公开图片 URI，最多 1024 字符。 / Optional public image URI, up to 1024 characters. */
  publicImageUri?: string | null;
  /** 非负整数展示顺序，新增时默认 0。 / Nonnegative display order with a creation default of zero. */
  displayOrder?: number;
}

/** 当前系列中的款式及已登记库存。 / Variant details and its registered stock within the current series. */
export type CreateWarehouseBlindBoxVariantResponse = WarehouseBlindBoxVariant;

/**
 * 向系列草稿添加可用于登记实物的款式。 / Adds a variant to a draft series for physical item intake.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param request 待保存的款式字段。 / Variant fields to save.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 保存后的款式。 / Saved variant details.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function createWarehouseBlindBoxVariant(
  token: string,
  seriesId: string,
  request: CreateWarehouseBlindBoxVariantRequest,
  signal?: AbortSignal,
): Promise<CreateWarehouseBlindBoxVariantResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/variants`, {
    method: "POST", token, body: request, signal,
  });
}
