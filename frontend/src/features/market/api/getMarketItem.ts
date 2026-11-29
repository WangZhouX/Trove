import { apiFetch } from "../../../shared/http/apiFetch";
import type { MarketCategory, MarketListing, MarketNetwork } from "../marketTypes";

/** 公开藏品详情的查询范围。 / Query scope for public collectible details. */
export interface GetMarketItemRequest {
  /** Solana 网络和仓库实物 UUID。 / Solana network and warehouse item UUID. */
  network: MarketNetwork;
  itemId: string;
}

/** 含实物归属状态、链上地址和有效挂单的公开信息。 / Public information with custody state, on-chain addresses, and an active listing. */
export interface GetMarketItemResponse {
  /** 仓库核验的实物标识、分类、公开名称和品相。 / Warehouse-verified item ID, category, public title, and condition. */
  itemId: string;
  category: MarketCategory;
  title: string;
  verifiedCondition: string;
  /** 公开封面，未设置时为 null。 / Public cover, null when unset. */
  coverUri: string | null;
  /** NFT Mint、链上实物记录及 Trove 集合地址。 / NFT mint, on-chain item record, and Trove collection addresses. */
  mintAddress: string;
  itemRecordAddress: string;
  collectionMintAddress: string;
  /** 实物在库或已出库。 / Whether the physical item is still in storage or has been dispatched. */
  custodyState: "IN_VAULT" | "SHIPPED_OUT";
  /** 有效挂单，未挂售时为 null。 / Active listing, null when unlisted. */
  activeListing: MarketListing | null;
}

/**
 * 查询载明实物品相、NFT 和当前报价的藏品详情。 / Load public physical condition, NFT data, and the current quote.
 * @param request 要查询的藏品和网络。 / Collectible and network to query.
 * @param signal 离开详情或换藏品时取消查询。 / Signal to cancel when leaving or switching items.
 * @returns 公开详情。 / Public collectible details.
 */
export function getMarketItem(
  { network, itemId }: GetMarketItemRequest,
  signal?: AbortSignal,
): Promise<GetMarketItemResponse> {
  const query = new URLSearchParams({ network });
  return apiFetch(`/api/v1/items/${encodeURIComponent(itemId)}?${query}`, { signal });
}
