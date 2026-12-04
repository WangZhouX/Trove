import { apiFetch } from "../../../shared/http/apiFetch";

/** 已广播时提交公开签名，重新找回交易时可省略。 / Include the public signature after broadcast or omit it when recovering the transaction. */
export interface ConfirmRedemptionTransactionRequest {
  /** 钱包交易的 Base58 签名。 / Base58 signature of the wallet transaction. */
  signature?: string;
}

/** 兑换核对的阶段，PENDING 对应 HTTP 202。 / Verification stage, with PENDING returned as HTTP 202. */
export interface ConfirmRedemptionTransactionResponse {
  /** 正在核对的草稿 UUID。 / UUID of the draft being verified. */
  draftId: string;
  /** 交易、草稿和履约的权威确认结果。 / Authoritative status of the transaction, draft, and fulfillment. */
  status: "DRAFT" | "PENDING" | "CONFIRMED" | "EXPIRED" | "FAILED";
  /** 最近核对的公开签名、已确认的发货任务与链上凭证。 / Checked public signature, finalized shipment task, and on-chain receipt. */
  signature?: string | null;
  shipmentId?: string | null;
  receiptAddress?: string | null;
}

/**
 * 等待后端按当前草稿核对最终确认并投影履约任务。 / Ask the backend to verify finality and project fulfillment for the current draft.
 * @param token 当前持有人的钱包会话。 / Active wallet session of the holder.
 * @param draftId 正在确认的草稿 UUID。 / UUID of the draft being confirmed.
 * @param request 原签名或空对象，由服务端派生凭证找回。 / Original signature or an empty object to recover through the derived receipt.
 * @param signal 离开页面或切换钱包时取消查询。 / Cancels the request on exit or wallet switch.
 * @returns 最终或待确认结果。 / Finalized or pending confirmation result.
 */
export function confirmRedemptionTransaction(
  token: string, draftId: string, request: ConfirmRedemptionTransactionRequest, signal: AbortSignal,
): Promise<ConfirmRedemptionTransactionResponse> {
  return apiFetch(`/api/v1/redemption-drafts/${encodeURIComponent(draftId)}/confirmation`, {
    method: "POST", token, body: request, signal,
  });
}
