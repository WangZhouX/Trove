import { apiFetch } from "../../../shared/http/apiFetch";
import { warehouseBlindBoxPath } from "./warehouseBlindBoxPath";
import type { BlindBoxSeriesDetail } from "../../blind-box/blindBoxTypes";

/** 预览仅接受当前网络的草稿系列 UUID。 / Preview requires a draft series UUID on the current network. */
export type PreviewWarehouseBlindBoxSeriesRequest = string;

/** 草稿的买家视角预览及当前发布条件。 / Buyer-facing preview of the draft and its publication checks. */
export interface PreviewWarehouseBlindBoxSeriesResponse {
  /** 按草稿库存计算数量及概率的公开视图，发布前没有发布时间。 / Public view with counts for calculating odds from draft stock and no publication time yet. */
  series: Omit<BlindBoxSeriesDetail, "status" | "publishedAt"> & { status: "DRAFT"; publishedAt: null };
  /** 所有发布条件是否通过，以及尚未满足的稳定业务码。 / Whether all checks pass and the stable codes of unmet conditions. */
  publishable: boolean;
  blockingCodes: string[];
}

/**
 * 复核发布时读取买家视角的资料和阻止发布的检查结果。 / Loads buyer-facing details and publication blockers during the release review.
 * @param token 当前已验证的库管钱包会话令牌。 / Verified wallet session token of the current operator.
 * @param seriesId 当前网络的系列 UUID。 / Series UUID on the current network.
 * @param signal 取消本次 HTTP 请求的可选信号。 / Optional signal to abort this HTTP request.
 * @returns 隐藏款已脱敏的买家预览和服务端发布条件。 / Buyer preview with concealed secret details and server-side publication checks.
 * @throws 后端拒绝操作时抛出 ApiError。 / Throws ApiError if the backend rejects the operation.
 */
export function previewWarehouseBlindBoxSeries(
  token: string,
  seriesId: PreviewWarehouseBlindBoxSeriesRequest,
  signal?: AbortSignal,
): Promise<PreviewWarehouseBlindBoxSeriesResponse> {
  return apiFetch(`${warehouseBlindBoxPath(seriesId)}/preview`, { token, signal });
}
