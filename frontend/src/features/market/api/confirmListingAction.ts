
import type { SolanaNetwork } from "../../../shared/config/appConfig";
import { apiFetch } from "../../../shared/http/apiFetch";

/** 需要独立最终确认的挂单操作。 / Listing actions that require independent finality checks. */
export type ListingAction = "CHANGE_PRICE" | "CANCEL" | "BUY";

/** 钱包广播交易后交给后端核对的公开凭证。 / Public proof sent to the backend after wallet submission. */
export interface ConfirmListingActionRequest {
  /** 交易所属网络，必须与登录会话一致。 / Transaction network, which must match the login session. */
  network: SolanaNetwork;
  /** 页面发起的改价、撤单或购买。 / Price change, cancellation, or purchase started by the page. */
  action: ListingAction;
  /** 挂单编号，十进制整数文本。 / Listing number as an exact decimal string. */
  listingNo: string;
  /** 钱包返回的 Base58 交易签名。 / Base58 transaction signature returned by the wallet. */
  signature: string;
}

/** 后端独立核对交易并更新索引后的状态。 / Backend result after checking the transaction and updating the index. */
export interface ConfirmListingActionResponse extends ConfirmListingActionRequest {
  /** 挂单对应的仓库实物 UUID。 / Warehouse item UUID for the listing. */
  itemId: string;
  /** 待最终确认、确认成功或链上执行失败。 / Pending finality, confirmed and indexed, or failed on chain. */
  status: "PENDING" | "CONFIRMED" | "FAILED";
  /** 交易确认后返回挂单 PDA，其他状态可为空。 / Confirmed listing PDA, nullable for other states. */
  listingAddress: string | null;
  /** 操作后的挂单价格与版本，以十进制文本保留全部精度。 / Exact decimal strings for the listing price and revision after the action. */
  priceLamports: string | null;
  revision: string | null;
  /** 已索引的交易内事件序号，确认前为空。 / Indexed event ordinal within the transaction, null before confirmation. */
  eventIndex: number | null;
}

/**
 * 收藏或藏品详情在 Phantom 提交后查询最终确认，重试沿用同一签名。 / Collection or item detail checks finality after Phantom submission, reusing the same signature on retry.
 * @param token 发起账户的短期会话令牌。 / Short-lived session token for the initiating wallet.
 * @param itemId 当前藏品 UUID。 / Current collectible UUID.
 * @param request 待校验的公开链上凭证。 / Public chain proof to verify.
 * @param signal 离开页面或切换账户时取消查询。 / Cancels when leaving the route or changing accounts.
 * @returns 本次操作的链上确认与索引状态。 / On-chain finality and indexing state for this action.
 */
export function confirmListingAction(
  token: string,
  itemId: string,
  request: ConfirmListingActionRequest,
  signal?: AbortSignal,
): Promise<ConfirmListingActionResponse> {
  return apiFetch(`/api/v1/items/${encodeURIComponent(itemId)}/listing-action-confirmation`, {
    method: "POST",
    body: request,
    token,
    signal,
  });
}
