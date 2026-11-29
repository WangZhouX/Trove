import { apiFetch } from "../../../shared/http/apiFetch";
import type { MarketNetwork, MarketPageResult } from "../marketTypes";

/** 已确认成交记录的查询范围。 / Query scope for finalized sale history. */
export interface ListMarketItemSalesRequest {
  /** Solana 网络和仓库实物 UUID。 / Solana network and warehouse item UUID. */
  network: MarketNetwork;
  itemId: string;
  /** 从 1 开始的页码和每页数量。 / One-based page and page size. */
  page: number;
  size: number;
}

/** 后端已索引的成交事件。 / Indexed sale event from the backend. */
export interface MarketItemSale {
  /** 挂单号、成交序号和报价版本，均为十进制文本。 / Listing ID, sale sequence, and quote revision, all as decimal strings. */
  listingNo: string;
  saleNo: string;
  listingRevision: string;
  /** 首次成交或转售。 / First sale or resale. */
  saleType: "PRIMARY" | "RESALE";
  /** 链上买卖双方的 Base58 钱包公钥。 / Base58 public keys of both trading wallets. */
  sellerWallet: string;
  buyerWallet: string;
  /** 不含网络费的成交报价，lamports 十进制文本。 / Sale price excluding network fees, as a decimal lamport string. */
  priceLamports: string;
  /** 最终确认交易的签名及交易内事件序号。 / Finalized transaction signature and event index. */
  signature: string;
  eventIndex: number;
  /** ISO 区块时间，未提供时为 null。 / ISO block time, null when unavailable. */
  blockTime: string | null;
}

/** 按成交序号倒序的分页响应。 / Page in descending sale sequence order. */
export type ListMarketItemSalesResponse = MarketPageResult<MarketItemSale>;

/**
 * 分页查询藏品的已确认成交历史。 / List a collectible's finalized sale history.
 * @param request 藏品、网络及分页参数。 / Collectible, network, and pagination arguments.
 * @param signal 查询取消信号。 / Query cancellation signal.
 * @returns 当前页的成交记录和总数。 / Current page of sale records and total.
 */
export function listMarketItemSales(
  { network, itemId, page, size }: ListMarketItemSalesRequest,
  signal?: AbortSignal,
): Promise<ListMarketItemSalesResponse> {
  const query = new URLSearchParams({ network, page: String(page), size: String(size) });
  return apiFetch(`/api/v1/items/${encodeURIComponent(itemId)}/sales?${query}`, { signal });
}
