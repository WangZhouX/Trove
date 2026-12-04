import { queryOptions, replaceEqualDeep } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { getMarketItem } from "./api/getMarketItem";
import type { GetMarketItemRequest, GetMarketItemResponse } from "./api/getMarketItem";
import type { MarketListing } from "./marketTypes";

/** 公开详情缓存与本页面确认的最近成交挂单。 / Cached public detail and the latest purchase confirmed in this client. */
interface CachedMarketItem extends GetMarketItemResponse {
  /** 已成交挂单的单调递增编号，十进制文本。 / Monotonically increasing number of a completed listing, as decimal text. */
  confirmedPurchaseListingNo?: string;
}

/**
 * 按交易网络和实物限定详情缓存。 / Scopes the detail cache to a network and physical item.
 * @param request 公开详情的网络与实物 UUID。 / Network and physical UUID identifying the public detail.
 * @returns 读取、确认和刷新共用的查询键。 / Query key shared by reads, confirmation, and refresh.
 */
export function marketItemQueryKey({ network, itemId }: GetMarketItemRequest) {
  return ["market-item", network, itemId] as const;
}

/**
 * 按已确认成交的编号过滤旧报价。 / Filters obsolete quotes using the confirmed purchase's listing number.
 * @param listing 当前公开详情提供的挂单，未挂售时为 null。 / Listing in the public detail, or null when unlisted.
 * @param soldListingNo 已成交的十进制挂单编号，尚无已知成交时为 undefined。 / Decimal number of the sold listing, or undefined if none is known.
 * @returns 可展示的报价，已结束时为 null。 / Quote available for display, or null when closed.
 */
export function getOpenMarketListing(listing: MarketListing | null, soldListingNo: string | undefined): MarketListing | null {
  // 挂单编号只能递增，已成交的编号及更早的报价都无效。 / Listing numbers only increase, so the sold number and older ones are invalid.
  return listing && soldListingNo !== undefined && BigInt(listing.listingNo) <= BigInt(soldListingNo) ? null : listing;
}

/**
 * 保留已确认成交，过滤迟到的旧报价。 / Retains confirmed purchases and filters late, obsolete quotes.
 * @param previous 详情缓存中的原快照。 / Previous snapshot in the detail cache.
 * @param incoming 刷新或成交确认写入的新快照。 / Snapshot from a refresh or confirmed purchase.
 * @returns 包含最新有效报价和已确认挂单编号的快照。 / Snapshot with the latest valid quote and confirmed listing number.
 */
function mergeMarketItem(previous: CachedMarketItem | undefined, incoming: CachedMarketItem): CachedMarketItem {
  /** 明确写入的确认结果优先，详情接口的刷新沿用已确认记录。 / Explicit confirmations take precedence and detail responses retain the known result. */
  const confirmedPurchaseListingNo = incoming.confirmedPurchaseListingNo ?? previous?.confirmedPurchaseListingNo;
  const activeListing = getOpenMarketListing(incoming.activeListing, confirmedPurchaseListingNo);
  return replaceEqualDeep(previous, { ...incoming, activeListing, confirmedPurchaseListingNo });
}

/**
 * 读取公开详情，并在更新缓存时校验报价是否仍有效。 / Loads public detail and checks that its quote is still current when updating the cache.
 * @param request 公开详情的网络与实物 UUID。 / Network and physical UUID of the public detail.
 * @returns 详情查询与报价合并配置。 / Detail query and quote merge options.
 */
export function marketItemQuery(request: GetMarketItemRequest) {
  return queryOptions({
    queryKey: marketItemQueryKey(request),
    queryFn: ({ signal }): Promise<CachedMarketItem> => getMarketItem(request, signal),
    // 此查询键只缓存公开详情快照，TanStack 将新旧值作为 unknown 传入。 / This key stores only public detail snapshots and TanStack passes both values as unknown.
    structuralSharing: (previous, incoming) =>
      mergeMarketItem(previous as CachedMarketItem | undefined, incoming as CachedMarketItem),
    retry: false,
  });
}

/**
 * 后端最终确认成交后关闭旧报价，并允许后续编号的挂单。 / Closes a quote only after backend-confirmed purchase and allows later listing numbers.
 * @param queryClient 当前应用的查询缓存。 / Query cache of the current application.
 * @param purchase 已确认挂单的网络、实物 UUID 与十进制挂单编号。 / Network, item UUID, and decimal listing number of the confirmed purchase.
 */
export async function recordMarketPurchase(
  queryClient: QueryClient,
  purchase: GetMarketItemRequest & { listingNo: string },
): Promise<void> {
  /** 只变更这件实物在当前网络下的公开详情。 / Update only this item's detail on the confirmed network. */
  const queryKey = marketItemQueryKey(purchase);

  // 先取消成交前发出的详情查询，以免请求取消时恢复旧缓存。 / Cancel pre-confirmation reads first so cancellation cannot roll back the new cache state.
  await queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.setQueryData<CachedMarketItem>(queryKey, (detail) => {
    if (!detail || (detail.confirmedPurchaseListingNo !== undefined &&
      BigInt(detail.confirmedPurchaseListingNo) >= BigInt(purchase.listingNo))) return detail;
    return { ...detail, confirmedPurchaseListingNo: purchase.listingNo };
  });
}
