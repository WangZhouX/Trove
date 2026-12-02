import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxSeriesPath } from "./warehouseBlindBoxPath";
import type { WarehouseBlindBoxSeries } from "../warehouseBlindBoxTypes";

/** 新建草稿的系列名称、售价和公开资料。 / Draft series title, price, and public details. */
export interface CreateWarehouseBlindBoxSeriesRequest {
  /** 系列名称，最多 120 字符。 / Series title, up to 120 characters. */
  title: string;
  /** 每盒价格，以正整数 lamports 的十进制字符串传递。 / Price per box as a decimal string of positive whole lamports. */
  priceLamports: string;
  /** 可选公开简介，最多 500 字符。 / Optional public description, up to 500 characters. */
  description?: string | null;
  /** 可选公开封面 URI，最多 1024 字符。 / Optional public cover URI, up to 1024 characters. */
  publicCoverUri?: string | null;
}

/** 当前网络中该系列的完整资料。 / Current series details within the session network. */
export type CreateWarehouseBlindBoxSeriesResponse = WarehouseBlindBoxSeries;

/**
 * 保存系列基本资料后创建草稿，网络和收款钱包由后端确定。 / Saves the series basics as a draft, using the network and treasury selected by the backend.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param request 系列草稿表单。 / Series draft form.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 新建草稿，包含后续管理需要的系列编号。 / New draft with the series ID needed for further operations.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function createWarehouseBlindBoxSeries(
  token: string,
  request: CreateWarehouseBlindBoxSeriesRequest,
  signal?: AbortSignal,
): Promise<CreateWarehouseBlindBoxSeriesResponse> {
  return apiFetch(warehouseBlindBoxSeriesPath, { method: "POST", token, body: request, signal });
}
