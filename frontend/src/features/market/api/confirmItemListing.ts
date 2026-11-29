import type { SolanaNetwork } from "../../../shared/config/appConfig";
import { apiFetch } from "../../../shared/http/apiFetch";

/** 查询已提交的挂售交易或按藏品恢复。 / Find a submitted listing transaction or recover it by collectible. */
export interface ConfirmItemListingRequest {
  /** 可选的公开 Base58 签名。省略时按链上挂单地址查询。 / Optional public Base58 signature. Omit to look up the on-chain listing. */
  signature?: string;
  /** 本次挂单编号，首笔可省略。 / Listing number for this opening, optional for the first. */
  listingNo?: string;
}

/** 两种响应共用会话网络、实物 UUID 与确认状态。 / Shared session network and custody UUID for both confirmation states. */
interface ListingConfirmationScope {
  /** 会话的 Solana 网络。 / Solana network of the wallet session. */
  network: SolanaNetwork;
  /** 被挂售的实物 UUID。 / Custody UUID of the listed collectible. */
  itemId: string;
}

/** 后端核对链上最终确认并索引后的挂售状态。 / Listing status independently verified and indexed by the backend. */
export type ConfirmItemListingResponse = ListingConfirmationScope & (
  | {
    /** 该交易仍在等待最终确认或尚未发现挂单。 / Transaction not yet finalized or listing not yet found. */
    status: "PENDING";
    /** 若客户端提供过签名，后端可能返回原签名。 / Original transaction signature when known. */
    signature: string | null;
    /** 最终确认后才返回链上地址、报价和版本。 / On-chain addresses, quote, and revision are known after finalization. */
    listingAddress: null;
    escrowTokenAccount: null;
    priceLamports: null;
    listingNo: null;
    revision: null;
  }
  | {
    /** 链上最终确认且已进入市场和收藏查询。 / Finalized on-chain and indexed for Market and Collection reads. */
    status: "LISTED";
    /** 交易签名和链上挂单地址。 / Transaction signature and on-chain listing PDA. */
    signature: string;
    listingAddress: string;
    /** 实际持有 NFT 的链上托管代币账户。 / On-chain token account holding the escrowed NFT. */
    escrowTokenAccount: string;
    /** 原子单位报价、挂单号和版本，以十进制文本避免舍入。 / Atomic price, listing number, and revision as exact decimals. */
    priceLamports: string;
    listingNo: string;
    revision: string;
  }
);

/**
 * 收藏页在钱包提交后同步挂单，刷新后可按藏品补查。 / Sync a submitted wallet listing or recover from the item after reload.
 * @param token 当前卖家会话令牌。 / Current seller session token.
 * @param itemId 挂售藏品的实物 UUID。 / Custody UUID of the listed collectible.
 * @param body 公开签名或用于恢复的空对象。 / Public signature or an empty object for recovery.
 * @param signal 离开当前页面或切换钱包后取消请求。 / Cancels when leaving the page or switching wallets.
 * @returns 后端最终确认和市场索引状态。 / Backend finality and market indexing state.
 */
export function confirmItemListing(
  token: string,
  itemId: string,
  body: ConfirmItemListingRequest,
  signal?: AbortSignal,
): Promise<ConfirmItemListingResponse> {
  return apiFetch(`/api/v1/items/${encodeURIComponent(itemId)}/listing-confirmation`, {
    method: "POST",
    body,
    token,
    signal,
  });
}
