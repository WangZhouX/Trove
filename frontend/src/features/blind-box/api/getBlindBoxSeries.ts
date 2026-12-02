import { apiFetch } from "../../../shared/http/apiFetch";
import type { SolanaNetwork } from "../../../shared/config/appConfig";
import type { BlindBoxSeriesDetail } from "../blindBoxTypes";

/** 单一公开发售系列的查询参数。 / Arguments for loading one public release. */
export interface GetBlindBoxSeriesRequest {
  /** 系列 UUID 和当前浏览网络。 / Release UUID and the network being browsed. */
  seriesId: string;
  network: SolanaNetwork;
}

/** 公开详情，包含脱敏款式与发布件数。 / Public details with sanitized variants and initial unit counts. */
export type GetBlindBoxSeriesResponse = BlindBoxSeriesDetail;

/**
 * 打开系列详情或刷新库存时查询公开奖池。 / Loads the public prize pool when opening release details or refreshing stock.
 * @param request 系列与网络。 / Release and network.
 * @param signal 离开详情或切换系列时的取消信号。 / Signal to cancel on detail exit or release change.
 * @returns 公开售价、可用性及脱敏款式。 / Public price, availability, and sanitized variants.
 */
export function getBlindBoxSeries(
  { seriesId, network }: GetBlindBoxSeriesRequest,
  signal?: AbortSignal,
): Promise<GetBlindBoxSeriesResponse> {
  const query = new URLSearchParams({ network });
  return apiFetch(`/api/v1/blind-box-series/${encodeURIComponent(seriesId)}?${query}`, { signal });
}
