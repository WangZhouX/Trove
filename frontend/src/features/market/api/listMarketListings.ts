import { apiFetch } from "../../../shared/http/apiFetch";
import type { MarketCategory, MarketListing, MarketNetwork, MarketPageResult, MarketSort } from "../marketTypes";

/** 在售藏品筛选和分页参数。 / Listing filters and pagination arguments. */
export interface ListMarketListingsRequest {
  /** 查询的 Solana 网络。 / Solana network to query. */
  network: MarketNetwork;
  /** 省略时查全部品类。 / Omit to include all categories. */
  category?: MarketCategory;
  /** 排序、从 1 开始的页码及每页条数。 / Sort, one-based page, and page size. */
  sort: MarketSort;
  page: number;
  size: number;
}

/** 固定价挂单分页。 / Page of fixed-price listings. */
export type ListMarketListingsResponse = MarketPageResult<MarketListing>;

/**
 * 分页查询指定网络中已索引的有效挂单。 / List indexed active listings on a given network.
 * @param request 品类、排序和分页参数。 / Category, sort, and pagination arguments.
 * @param signal 页面离开或筛选变化时使用的取消信号。 / Signal to cancel on page exit or a filter change.
 * @returns 当前页的挂单和筛选总数。 / Current page of listings and the filtered total.
 */
export function listMarketListings(
  { network, category, sort, page, size }: ListMarketListingsRequest,
  signal?: AbortSignal,
): Promise<ListMarketListingsResponse> {
  const query = new URLSearchParams({ network, sort, page: String(page), size: String(size) });
  if (category) query.set("category", category);
  return apiFetch(`/api/v1/market/listings?${query}`, { signal });
}
