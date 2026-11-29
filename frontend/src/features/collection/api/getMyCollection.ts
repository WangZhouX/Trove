import type { MarketCategory, MarketListing } from "../../market/marketTypes";
import { apiFetch } from "../../../shared/http/apiFetch";

/** 收藏查询的身份和取消参数。 / Identity and cancellation for the collection request. */
export interface GetMyCollectionRequest {
  /** 当前钱包内存中的 Bearer 会话。 / Current wallet's in-memory bearer session. */
  token: string;
  /** 页面离开或会话变化时取消请求。 / Cancels the request when the page or session changes. */
  signal?: AbortSignal;
}

/** 钱包直接持有或已记录为托管出售。 / Direct wallet holding or indexed escrow for sale. */
export type CollectionHolding = "HELD" | "LISTED";

/** 当前钱包收藏列表的一件公开藏品。 / One public item in the current wallet's collection. */
export interface CollectionItem {
  /** 实物藏品的稳定 UUID。 / Stable UUID of the physical collectible. */
  itemId: string;
  /** 收藏卡或潮玩。 / Collectible card or art toy. */
  category: MarketCategory;
  /** 仓库核验后的公开名称和品相。 / Warehouse-verified public title and condition. */
  title: string;
  verifiedCondition: string;
  /** 可公开封面地址，未设置时为空。 / Public cover URI, null when unset. */
  coverUri: string | null;
  /** NFT Mint 的 Base58 地址。 / Base58 public key of the NFT mint. */
  mintAddress: string;
  /** 当前持有来源。 / Current holding source. */
  holding: CollectionHolding;
  /** 托管时对应的有效挂单。 / Active listing when the collectible is held in escrow. */
  activeListing: MarketListing | null;
  /** 钱包直接持有时可使用的下一挂单编号，托管中返回 null。 / Next opening number for direct holdings, null while escrowed. */
  nextListingNo: string | null;
}

/** 会话钱包的直接持有和托管记录。 / The session wallet's direct holdings and escrow records. */
export interface GetMyCollectionResponse {
  /** 按服务端顺序返回的收藏。 / Collectibles in service-defined order. */
  items: CollectionItem[];
  /** 核对直接持有的最终确认槽位，以十进制文本保留精度。 / Finalized ownership slot as an exact decimal string. */
  finalizedSlot: string;
}

/**
 * 在收藏页或兑换表单打开时读取当前钱包的藏品。 / Loads the current wallet's items for Collection or Redeem Item.
 * @param request 会话凭证和可选的取消信号。 / Session token and optional cancellation signal.
 * @returns 最终确认的直接持有与索引托管藏品。 / Finalized direct holdings and indexed escrow.
 */
export function getMyCollection({ token, signal }: GetMyCollectionRequest): Promise<GetMyCollectionResponse> {
  return apiFetch("/api/v1/collection/me", { token, signal });
}
