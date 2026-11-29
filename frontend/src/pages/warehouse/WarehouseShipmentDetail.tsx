import { useState } from "react";
import type { FormEvent } from "react";
import type { ShipmentEventAction } from "../../features/warehouse/api/recordWarehouseShipmentEvent";
import { formatFulfillmentTime, shipmentStatusLabels } from "../../features/warehouse/fulfillmentTypes";
import type { ShipmentProgress } from "../../features/warehouse/fulfillmentTypes";
import { WarehouseShipmentRecipient } from "./WarehouseShipmentRecipient";

/** 可登记的非敏感异常代码。 / Non-sensitive exception codes accepted by fulfillment. */
const exceptionReasons = [
  { code: "INVENTORY_REVIEW", label: "库存待核对" },
  { code: "ADDRESS_CHECK", label: "收件地址待核对" },
  { code: "CARRIER_DELAY", label: "物流异常" },
  { code: "OTHER", label: "其他异常" },
];

/** 当前仓库任务详情的显示和动作回调。 / Display inputs and action callbacks for the current warehouse task. */
interface WarehouseShipmentDetailProps {
  /** 由后端确认的当前任务。 / Current task state supplied by the backend. */
  shipment: ShipmentProgress;
  /** 当前正在提交履约操作，表单需等候。 / An action is awaiting a response and forms should wait. */
  busy: boolean;
  /** 访问私有收件资料所用的会话令牌。 / Session token used to access private recipient details. */
  token: string;
  /** 由工作台提交这项与当前任务匹配的操作。 / Submit the operation for this task in the workspace. */
  onAction(action: ShipmentEventAction): void;
  /** 当收件资料查询失败时统一处理会话权限。 / Handle session authorization failures from recipient lookups. */
  onAuthError(error: unknown): boolean;
}

/**
 * 显示当前任务，以及后端状态允许的履约动作。 / Display the task and fulfillment actions permitted in the backend state.
 * @param props 当前任务、操作回调和私有资料访问条件。 / Current task, action callbacks, and private-details access context.
 * @returns 单笔发货任务详情。 / Details for one shipment task.
 */
export function WarehouseShipmentDetail({ shipment, busy, token, onAction, onAuthError }: WarehouseShipmentDetailProps) {
  // 这些输入仅对应当前选中的任务和当前任务状态。 / These inputs apply only to the selected record and state.
  const [carrierCode, setCarrierCode] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [reasonCode, setReasonCode] = useState("");
  const { status } = shipment;

  /**
   * 将承运商和运单号作为发货事件交给工作台。 / Send the carrier and tracking values to the workspace as a dispatch action.
   * @param event 当前发货表单事件。 / Dispatch form submit event.
   */
  function submitShipment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onAction({ type: "SHIPPED", carrierCode: carrierCode.trim(), trackingNumber: trackingNumber.trim() });
  }

  /**
   * 用户选择非敏感原因后开启履约异常状态。 / Flag the shipment after the operator selects a non-sensitive reason.
   * @param event 异常登记表单事件。 / Exception form submission.
   */
  function raiseException(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reasonCode) onAction({ type: "EXCEPTION", reasonCode });
  }

  return (
    <div className="warehouse-record">
      <div className="warehouse-record-heading">
        <h3>任务 <code>{shipment.shipmentId.slice(0, 8)}</code></h3>
        <span className="warehouse-status-label">{shipmentStatusLabels[status]}</span>
      </div>
      <dl className="warehouse-record-fields">
        <div><dt>任务编号</dt><dd><code>{shipment.shipmentId}</code></dd></div>
        <div><dt>实物编号</dt><dd><code>{shipment.itemId}</code></dd></div>
        <div><dt>任务创建</dt><dd><time dateTime={shipment.createdAt}>{formatFulfillmentTime(shipment.createdAt)}</time></dd></div>
        <div><dt>最近更新</dt><dd><time dateTime={shipment.updatedAt}>{formatFulfillmentTime(shipment.updatedAt)}</time></dd></div>
        {shipment.carrierCode && <div><dt>承运商</dt><dd>{shipment.carrierCode}</dd></div>}
        {shipment.trackingNumber && <div><dt>运单号</dt><dd><code>{shipment.trackingNumber}</code></dd></div>}
        {shipment.shippedAt && <div><dt>登记出库</dt><dd><time dateTime={shipment.shippedAt}>{formatFulfillmentTime(shipment.shippedAt)}</time></dd></div>}
        {shipment.deliveredAt && <div><dt>登记签收</dt><dd><time dateTime={shipment.deliveredAt}>{formatFulfillmentTime(shipment.deliveredAt)}</time></dd></div>}
      </dl>
      {status !== "DELIVERED" && (
        <WarehouseShipmentRecipient key={shipment.shipmentId} shipmentId={shipment.shipmentId} token={token} onAuthError={onAuthError} />
      )}
      <div className="warehouse-actions">
        {status === "READY" && (
          <form onSubmit={submitShipment}>
            <fieldset className="warehouse-action-fields" disabled={busy}>
              <legend>登记发货</legend>
              <label>承运商代码
                <input autoComplete="off" required maxLength={32} pattern={String.raw`[A-Za-z0-9._:\-]+`}
                  placeholder="例如 SF" value={carrierCode} onChange={(event) => setCarrierCode(event.currentTarget.value)} />
              </label>
              <label>运单号
                <input autoComplete="off" required maxLength={128} pattern={String.raw`[A-Za-z0-9][A-Za-z0-9 ._\-]{0,127}`}
                  placeholder="例如 DEMO-SF0101" value={trackingNumber} onChange={(event) => setTrackingNumber(event.currentTarget.value)} />
              </label>
              <button className="warehouse-button" type="submit">登记发货</button>
            </fieldset>
          </form>
        )}
        {status === "SHIPPED" && (
          <button className="warehouse-button" type="button" disabled={busy}
            onClick={() => onAction({ type: "DELIVERED" })}>登记签收</button>
        )}
        {(status === "READY" || status === "SHIPPED") && (
          <details className="warehouse-shipment-exception">
            <summary>登记异常</summary>
            <form onSubmit={raiseException}>
              <fieldset className="warehouse-action-fields" disabled={busy}>
                <label>异常原因
                  <select required value={reasonCode} onChange={(event) => setReasonCode(event.currentTarget.value)}>
                    <option value="">选择原因</option>
                    {exceptionReasons.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
                  </select>
                </label>
                <button className="warehouse-button warehouse-button--secondary" type="submit">确认异常</button>
              </fieldset>
            </form>
          </details>
        )}
        {status === "EXCEPTION" && (
          <button className="warehouse-button" type="button" disabled={busy}
            onClick={() => onAction({ type: "EXCEPTION_RESOLVED" })}>标记异常已处理</button>
        )}
      </div>
    </div>
  );
}
