import { apiFetch } from "../../../shared/http/apiFetch";

/** 单笔任务的收件资料，仅供当前库管会话核对。 / Recipient details for one task, visible only to the active operator. */
export interface WarehouseShipmentRecipient {
  /** 私有收件人姓名、联系电话和完整地址。 / Private recipient name, contact phone and full address. */
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
}

/**
 * 在库管员主动查看时加载单笔收件资料。 / Fetch details when an operator explicitly reveals the recipient.
 * @param token 当前已验证的库管会话令牌。 / Verified operator session token.
 * @param shipmentId 当前任务的 UUID。 / Active task UUID.
 * @param signal 隐藏资料、切换任务或切换身份时取消。 / Aborts when details are hidden or the task or identity changes.
 * @returns 当前任务的私有收件资料。 / Private recipient details for the current task.
 */
export function getWarehouseShipmentRecipient(
  token: string,
  shipmentId: string,
  signal?: AbortSignal,
): Promise<WarehouseShipmentRecipient> {
  return apiFetch<WarehouseShipmentRecipient>(
    `/api/v1/warehouse/shipments/${encodeURIComponent(shipmentId)}/recipient`,
    { token, signal },
  );
}
