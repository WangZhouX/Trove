import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxSeries } from "../warehouseBlindBoxTypes";

/** 草稿变更，省略字段不改动，公开说明和封面可用 null 清空。 / Draft edits, preserving omitted fields and clearing description or cover with null. */
export interface UpdateWarehouseBlindBoxSeriesRequest {
  /** 系列名称，最多 120 字符。 / Series title, up to 120 characters. */
  title?: string;
  /** 每盒价格，以正整数 lamports 的十进制字符串传递。 / Price per box as a decimal string of positive whole lamports. */
  priceLamports?: string;
  /** 可选公开简介，最多 500 字符。 / Optional public description, up to 500 characters. */
  description?: string | null;
  /** 可选公开封面 URI，最多 1024 字符。 / Optional public cover URI, up to 1024 characters. */
  publicCoverUri?: string | null;
}

/** 当前网络中该系列的完整资料。 / Current series details within the session network. */
export type UpdateWarehouseBlindBoxSeriesResponse = WarehouseBlindBoxSeries;

/**
 * 保存草稿中本次修改的系列资料。 / Saves the submitted changes to a draft series.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param request 要保存的草稿字段。 / Draft fields to save.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 最新系列草稿。 / Updated series draft.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function updateWarehouseBlindBoxSeries(
  token: string,
  seriesId: string,
  request: UpdateWarehouseBlindBoxSeriesRequest,
  signal?: AbortSignal,
): Promise<UpdateWarehouseBlindBoxSeriesResponse> {
  return apiFetch(warehouseBlindBoxPath(seriesId), { method: "PATCH", token, body: request, signal });
}
