import { apiFetch } from "../../../shared/http/apiFetch";
import type { ShipmentProgress } from "../../warehouse/fulfillmentTypes";

/** 兑换草稿的服务端状态。 / Backend states for a redemption draft. */
export type RedemptionDraftStatus = "DRAFT" | "SIGNING" | "CONFIRMED" | "FAILED" | "CANCELLED" | "EXPIRED";

/** 当前签名钱包自己的兑换记录。 / Redemption record belonging to the signed-in wallet. */
export interface RedemptionProgress {
  /** 草稿和关联实体藏品的 UUID。 / UUIDs of the draft and linked physical collectible. */
  draftId: string;
  itemId: string;
  /** 草稿当前状态与创建、更新的 ISO 时间。 / Current draft state and its creation and update ISO timestamps. */
  draftStatus: RedemptionDraftStatus;
  createdAt: string;
  updatedAt: string;
  /** 尚未最终确认时没有兑换交易签名。 / Redemption transaction signature, null until finalized. */
  receiptSignature: string | null;
  /** 建立仓库订单之前没有履约任务。 / Warehouse shipment task, null until one is created. */
  shipment: ShipmentProgress | null;
}

/** 本人兑换列表的分页参数和响应。 / Pagination request and response for the active wallet's redemptions. */
export interface MyRedemptionsRequest {
  /** 从 1 开始的页码及每页条数。 / One-based page and page size. */
  page: number;
  size: number;
}

export interface MyRedemptionsResponse extends MyRedemptionsRequest {
  /** 本页记录和符合会话范围的总记录数。 / Page rows and total records within the session scope. */
  items: RedemptionProgress[];
  total: number;
}

/**
 * 获取当前会话的钱包在对应网络上的兑换及物流状态。 / Read redemption and delivery progress in the active wallet and network.
 * @param token 当前钱包的会话令牌。 / Active wallet session token.
 * @param request 分页参数。 / Pagination arguments.
 * @param signal 取消离开页面或切换账户后的请求。 / Aborts on departure or account switching.
 * @returns 当前钱包的分页兑换记录。 / Paginated redemption records for the active wallet.
 */
export function listMyRedemptions(
  token: string,
  request: MyRedemptionsRequest,
  signal?: AbortSignal,
): Promise<MyRedemptionsResponse> {
  const query = new URLSearchParams({ page: String(request.page), size: String(request.size) });
  return apiFetch<MyRedemptionsResponse>(`/api/v1/redemptions/me?${query}`, { token, signal });
}
