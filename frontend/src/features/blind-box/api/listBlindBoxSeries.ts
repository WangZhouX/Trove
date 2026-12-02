import { apiFetch } from "../../../shared/http/apiFetch";
import type { SolanaNetwork } from "../../../shared/config/appConfig";
import type { BlindBoxPageResult, BlindBoxSeriesSummary } from "../blindBoxTypes";

/** 查询公开发售系列的参数。 / Arguments for listing published releases. */
export interface ListBlindBoxSeriesRequest {
  /** 浏览网络、从 1 开始的页码、每页条数（最多 100）。 / Network, one-based page number, and page size up to 100. */
  network: SolanaNetwork;
  page: number;
  size: number;
}

/** 公开发售系列分页。 / Page of releases visible to the public. */
export type ListBlindBoxSeriesResponse = BlindBoxPageResult<BlindBoxSeriesSummary>;

/**
 * 打开盲盒市场或翻页时查询指定网络的公开系列。 / Lists public releases for a network when opening or paging the blind-box market.
 * @param request 网络与分页参数。 / Network and pagination arguments.
 * @param signal 切页或离开页面时的取消信号。 / Signal to cancel on page change or exit.
 * @returns 当前页的系列售价、库存、发售状态和总数。 / Release prices, stock, sale states, and total for the current page.
 */
export function listBlindBoxSeries(
  { network, page, size }: ListBlindBoxSeriesRequest,
  signal?: AbortSignal,
): Promise<ListBlindBoxSeriesResponse> {
  const query = new URLSearchParams({ network, page: String(page), size: String(size) });
  return apiFetch(`/api/v1/blind-box-series?${query}`, { signal });
}
