import { apiFetch } from "../../../shared/http/apiFetch";
import type { BlindBoxOpeningStatus, BlindBoxOrderStatus, BlindBoxPageResult, BuyerBlindBoxOrder } from "../blindBoxTypes";

/** 当前钱包盲盒订单的查询筛选。 / Query filters for the current wallet's blind-box orders. */
export interface ListBlindBoxOrdersRequest {
  /** 可选付款状态和只匹配已付款订单的开盒进度。 / Optional payment state and opening stage that matches paid orders only. */
  status?: BlindBoxOrderStatus;
  openingStatus?: BlindBoxOpeningStatus;
  /** 从 1 开始的页码及每页条数（最多 100）。 / One-based page and page size up to 100. */
  page: number;
  size: number;
}

/** 当前钱包盲盒订单的分页结果。 / Page of blind-box orders belonging to the current wallet. */
export type ListBlindBoxOrdersResponse = BlindBoxPageResult<BuyerBlindBoxOrder>;

/**
 * 打开「我的盲盒订单」、切换筛选或翻页时查询当前钱包的订单。 / Loads the signed-in wallet's orders when opening My Blind Box Orders, filtering, or paging.
 * @param token 当前钱包及网络的后端会话令牌。 / Backend session token for the current wallet and network.
 * @param request 筛选与分页参数。 / Filtering and pagination arguments.
 * @param signal 会话、筛选或页面变化时的取消信号。 / Signal to cancel on session, filter, or page changes.
 * @returns 订单、回执、已揭晓奖品、领取进度及匹配总数。 / Orders, receipts, revealed prizes, claim progress, and total matches.
 */
export function listBlindBoxOrders(
  token: string,
  { status, openingStatus, page, size }: ListBlindBoxOrdersRequest,
  signal?: AbortSignal,
): Promise<ListBlindBoxOrdersResponse> {
  const query = new URLSearchParams({ page: String(page), size: String(size) });
  if (status) query.set("status", status);
  if (openingStatus) query.set("openingStatus", openingStatus);

  // 后端从会话解析钱包和网络。 / The backend derives wallet and network from the session.
  return apiFetch(`/api/v1/blind-box-orders?${query}`, { token, signal });
}
