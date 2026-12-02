import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";

/** 删除款式时要定位所属系列和款式。 / Identifies the series and variant for removal. */
export interface DeleteWarehouseBlindBoxVariantRequest {
  /** 所属系列与待删除款式 UUID。 / Parent series and removable variant UUIDs. */
  seriesId: string;
  variantId: string;
}

/** 删除成功返回 HTTP 204。 / Successful removal returns HTTP 204. */
export type DeleteWarehouseBlindBoxVariantResponse = void;

/**
 * 确认后删除草稿中尚无库存的款式。 / Removes an unstocked draft variant after confirmation.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param variantId 当前系列中的款式 UUID。 / Variant UUID within the current series.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 完成时无响应体。 / No response body on success.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function deleteWarehouseBlindBoxVariant(
  token: string,
  seriesId: DeleteWarehouseBlindBoxVariantRequest["seriesId"],
  variantId: DeleteWarehouseBlindBoxVariantRequest["variantId"],
  signal?: AbortSignal,
): Promise<DeleteWarehouseBlindBoxVariantResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/variants/${encodeURIComponent(variantId)}`, {
    method: "DELETE", token, signal,
  });
}
