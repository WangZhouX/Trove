/** 公开市场 API 接受的网络值。 / Network values accepted by the public market API. */
export type MarketNetwork = "devnet" | "localnet";

/** 后端支持的实物分类和挂单排序。 / Backend-supported physical categories and listing sorts. */
export type MarketCategory = "CARD" | "TOY";
export type MarketSort = "NEWEST" | "PRICE_ASC" | "PRICE_DESC";

/** 按后端品类代码展示标签。 / Labels keyed by backend category. */
export const marketCategoryLabels: Record<MarketCategory, string> = {
  CARD: "收藏卡",
  TOY: "潮玩",
};

/** 后端返回的 1 起始分页。 / A one-based page returned by the backend. */
export interface MarketPageResult<T> {
  /** 当前页的记录。 / Entries on the current page. */
  items: T[];
  /** 以 1 开始的页码、每页条数及筛选后的总数。 / One-based page, page size, and filtered total. */
  page: number;
  size: number;
  total: number;
}

/** 后端提供的有效挂单和公开实物信息。 / Active listing and public physical-item information. */
export interface MarketListing {
  /** 由仓库生成的实物 UUID、品类、标题及核验品相。 / Warehouse item UUID, category, public title, and verified condition. */
  itemId: string;
  category: MarketCategory;
  title: string;
  verifiedCondition: string;
  /** 已审核的公开封面，未设置时为 null。 / Approved public cover, null when unset. */
  coverUri: string | null;
  /** NFT、挂单和卖家的 Base58 地址。 / Base58 addresses of the NFT mint, listing PDA, and seller. */
  mintAddress: string;
  listingAddress: string;
  sellerWallet: string;
  /** 挂单编号、报价版本、lamports 均保留十进制字符串。 / Listing number, quote revision, and lamports remain decimal strings. */
  listingNo: string;
  revision: string;
  priceLamports: string;
  /** 最近索引更新时间，ISO 时间。 / Most recent indexed update as an ISO timestamp. */
  updatedAt: string;
}
