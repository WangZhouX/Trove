import { useEffect, useRef, useState } from "react";
import { getWarehouseShipmentRecipient } from "../../features/warehouse/api/getWarehouseShipmentRecipient";
import type { WarehouseShipmentRecipient as Recipient } from "../../features/warehouse/api/getWarehouseShipmentRecipient";
import { ApiError } from "../../shared/http/apiFetch";

/** 单笔履约任务的授权查看条件。 / Authorized viewing context for one shipment. */
interface RecipientProps {
  /** 当前已验证的库管会话令牌。 / Verified operator session token. */
  token: string;
  /** 当前选中任务的 UUID。 / Selected shipment UUID. */
  shipmentId: string;
  /** 将 401 或 403 交给工作台统一处理。 / Let the workspace handle 401 or 403. */
  onAuthError(error: unknown): boolean;
}

/**
 * 只在操作员主动点击后读取并显示单笔收件资料。 / Fetch and show recipient details only after an explicit operator action.
 * @param props 任务 UUID、当前令牌和授权错误处理。 / Task UUID, current token and authorization error handling.
 * @returns 可主动查看和关闭的私有资料区。 / An explicitly revealed and dismissible private details panel.
 */
export function WarehouseShipmentRecipient({ token, shipmentId, onAuthError }: RecipientProps) {
  // 私有资料只保存在当前挂载实例的内存，隐藏后立即清除。 / Keep private details in the mounted instance only and clear them when hidden.
  const [open, setOpen] = useState(false);
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const inFlight = useRef<AbortController | null>(null);

  // 切换任务、流程或钱包时卸载本区域并取消旧请求。 / Unmount this panel and cancel the prior request on task, workspace or wallet changes.
  useEffect(() => () => inFlight.current?.abort(), []);

  /**
   * 隐藏时取消当前读取并清除资料。 / Cancel in-flight reads and clear details when hidden.
   */
  function hideRecipient() {
    inFlight.current?.abort();
    inFlight.current = null;
    setLoading(false);
    setOpen(false);
    setRecipient(null);
    setError(null);
  }

  /**
   * 读取这一个任务的收件信息。 / Load recipient information for this task only.
   */
  async function revealRecipient() {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setOpen(true);
    setLoading(true);
    setError(null);
    try {
      const details = await getWarehouseShipmentRecipient(token, shipmentId, controller.signal);
      if (!controller.signal.aborted) setRecipient(details);
    } catch (failure) {
      if (controller.signal.aborted || onAuthError(failure)) return;
      setError(failure instanceof ApiError ? failure.message : "暂时无法读取收件资料。");
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
  }

  return (
    <div className="warehouse-recipient">
      <button type="button" className="warehouse-button warehouse-button--secondary" aria-expanded={open}
        onClick={open ? hideRecipient : () => void revealRecipient()}>
        {open ? "隐藏收件资料" : "查看收件资料"}
      </button>
      {open && <div className="warehouse-recipient__panel">
        {loading && <p role="status">正在读取收件资料…</p>}
        {error && <>
          <p role="alert">{error}</p>
          <button type="button" className="warehouse-button warehouse-button--secondary" disabled={loading}
            onClick={() => void revealRecipient()}>重试读取</button>
        </>}
        {recipient && (
          <dl className="warehouse-record-fields">
            <div><dt>收件人</dt><dd>{recipient.recipientName}</dd></div>
            <div><dt>联系电话</dt><dd>{recipient.recipientPhone}</dd></div>
            <div className="warehouse-recipient__address"><dt>收件地址</dt><dd>{recipient.recipientAddress}</dd></div>
          </dl>
        )}
      </div>}
    </div>
  );
}
