import { apiFetch } from "../../../shared/http/apiFetch";

/** 「兑换实物」收件表单提交的私有资料。 / Private shipping details submitted by the Redeem Item form. */
export interface CreateRedemptionDraftRequest {
  /** 收件人姓名，最多 120 个 Unicode 码点。 / Recipient name, up to 120 Unicode code points. */
  recipientName: string;
  /** 联系电话，最多 40 个 Unicode 码点。 / Contact phone, up to 40 Unicode code points. */
  recipientPhone: string;
  /** 完整地址，最多 500 个 Unicode 码点。 / Full shipping address, up to 500 Unicode code points. */
  recipientAddress: string;
}

/** 保存后的草稿摘要。 / Summary returned after saving a redemption draft. */
export interface CreateRedemptionDraftResponse {
  /** 新建或已更新的草稿 UUID。 / UUID of the created or updated draft. */
  draftId: string;
  /** 与当前钱包会话绑定的链上网络。 / Solana network bound to the current wallet session. */
  network: string;
  /** 待兑换的实体藏品 UUID。 / UUID of the physical collectible to redeem. */
  itemId: string;
  /** 已保存成功，等待后续签名。 / Saved successfully and awaiting a future signature. */
  status: "DRAFT";
  /** 以 ISO 8601 表示的草稿到期时间。 / Draft expiration as an ISO 8601 timestamp. */
  expiresAt: string;
}

/**
 * 为当前钱包持有的实物藏品保存收件草稿。 / Save a shipping draft for a physical item held by the current wallet.
 * @param token 当前钱包的短期会话令牌。 / Short-lived session token for the current wallet.
 * @param itemId URL 中的稳定实物 UUID。 / Stable physical-item UUID from the route.
 * @param request 仅在本次保存中发送的收件资料。 / Recipient data sent only for this save.
 * @param signal 离开表单或会话变化时取消请求。 / Cancels the request on navigation or a session change.
 * @returns 已创建或更新的私有草稿摘要。 / Summary of the created or updated private draft.
 */
export function createRedemptionDraft(
  token: string,
  itemId: string,
  request: CreateRedemptionDraftRequest,
  signal?: AbortSignal,
): Promise<CreateRedemptionDraftResponse> {
  return apiFetch(`/api/v1/items/${encodeURIComponent(itemId)}/redemption-drafts`, {
    method: "POST",
    body: request,
    token,
    signal,
  });
}
