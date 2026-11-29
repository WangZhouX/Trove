import { apiFetch } from "../../../shared/http/apiFetch";
import type { ShipmentProgress } from "../fulfillmentTypes";

/** 由库管员触发的履约操作。 / Fulfillment actions initiated by the warehouse operator. */
export type ShipmentEventAction =
  | { type: "SHIPPED"; carrierCode: string; trackingNumber: string }
  | { type: "DELIVERED" }
  | { type: "EXCEPTION"; reasonCode: string }
  | { type: "EXCEPTION_RESOLVED" };

/** 库管员登记履约操作的请求，重试同一操作时复用幂等键。 / Warehouse event request with a stable key across retries of the same action. */
export type WarehouseShipmentEventRequest = ShipmentEventAction & { eventKey: string };

/** 后端确认后的最新任务与事件。 / Updated shipment and event acknowledged by the backend. */
export interface WarehouseShipmentEventResponse {
  /** 最新任务摘要。 / Latest task summary. */
  shipment: ShipmentProgress;
  /** 已保存的幂等键、动作类型及首次登记时间。 / Stored event key, action type and original recorded ISO timestamp. */
  eventKey: string;
  eventType: ShipmentEventAction["type"];
  occurredAt: string;
}

/**
 * 登记一项出库、签收或异常处理操作。 / Record one dispatch, delivery, or exception action.
 * @param token 当前库管会话令牌。 / Active operator session token.
 * @param shipmentId 目标发货任务 UUID。 / Target shipment task UUID.
 * @param request 本次动作、适用字段及重试键。 / Action, applicable fields and retry key.
 * @param signal 切换账户或离开页面时取消请求。 / Aborts on account change or page departure.
 * @returns 后端确认后的真实发货任务。 / Shipment state acknowledged by the backend.
 */
export function recordWarehouseShipmentEvent(
  token: string,
  shipmentId: string,
  request: WarehouseShipmentEventRequest,
  signal?: AbortSignal,
): Promise<WarehouseShipmentEventResponse> {
  return apiFetch<WarehouseShipmentEventResponse>(
    `/api/v1/warehouse/shipments/${encodeURIComponent(shipmentId)}/events`,
    { method: "POST", token, body: request, signal },
  );
}
