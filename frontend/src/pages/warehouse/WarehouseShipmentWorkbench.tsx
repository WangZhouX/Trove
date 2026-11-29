import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { listWarehouseShipments } from "../../features/warehouse/api/listWarehouseShipments";
import type { WarehouseShipmentsResponse } from "../../features/warehouse/api/listWarehouseShipments";
import { recordWarehouseShipmentEvent } from "../../features/warehouse/api/recordWarehouseShipmentEvent";
import type { ShipmentEventAction } from "../../features/warehouse/api/recordWarehouseShipmentEvent";
import { formatFulfillmentTime, shipmentStatusLabels } from "../../features/warehouse/fulfillmentTypes";
import type { ShipmentStatus } from "../../features/warehouse/fulfillmentTypes";
import { ApiError } from "../../shared/http/apiFetch";
import { WarehouseShipmentDetail } from "./WarehouseShipmentDetail";

/** 发货任务列表每页条数。 / Shipment tasks per queue page. */
const pageSize = 10;

/** 通过仓库权限验证的工作台上下文。 / Workspace context after warehouse authorization. */
interface ShipmentWorkbenchProps {
  /** 当前库管会话令牌。 / Active operator session token. */
  token: string;
  /** 钱包、网络与会话有效期组成的缓存范围。 / Cache scope from wallet, network and session expiry. */
  scope: readonly string[];
  /** 统一处理失效令牌或权限不足。 / Central handling for invalid sessions or denied access. */
  onAuthError(error: unknown): boolean;
}

/**
 * 显示授权范围内的发货任务与可执行操作。 / Display authorized shipment tasks and their available actions.
 * @param props 当前库管会话令牌、缓存范围与权限处理。 / Current operator token, cache scope and permission handler.
 * @returns 仓库工作台的出库与履约区域。 / Warehouse dispatch and fulfillment view.
 */
export function WarehouseShipmentWorkbench({ token, scope, onAuthError }: ShipmentWorkbenchProps) {
  const client = useQueryClient();
  const [status, setStatus] = useState<ShipmentStatus | "">("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  // 同一会话内，相同任务和操作内容的失败重试复用事件键。 / Reuse the event key for a failed retry with the same task and action in this session.
  const pendingEventKeys = useRef(new Map<string, string>());
  const scopeKey = ["warehouse-shipments", ...scope] as const;
  const queueKey = [...scopeKey, page, status] as const;
  const queue = useQuery({
    queryKey: queueKey,
    queryFn: ({ signal }) => listWarehouseShipments(token, { page, size: pageSize, status: status || undefined }, signal),
    retry: false,
    gcTime: 0,
  });
  const shipment = queue.isError ? undefined : queue.data?.items.find((item) => item.shipmentId === selectedId);

  useEffect(() => {
    if (queue.error) onAuthError(queue.error);
  }, [onAuthError, queue.error]);

  // 未返回的事件请求在离开区域或切换钱包时作废。 / Cancel pending event responses when leaving this view or switching wallets.
  useEffect(() => () => inFlight.current?.abort(), []);

  /**
   * 提交当前任务的操作并展示服务端确认的物流变化。 / Submit an action and show the shipment update acknowledged by the backend.
   * @param action 当前状态允许的发货、签收或异常动作。 / Dispatch, delivery or exception action permitted in the current state.
   */
  async function submitEvent(action: ShipmentEventAction) {
    if (!shipment || inFlight.current) return;
    const shipmentId = shipment.shipmentId;
    const identity = JSON.stringify([shipmentId, action]);
    const eventKey = pendingEventKeys.current.get(identity) ?? crypto.randomUUID();
    pendingEventKeys.current.set(identity, eventKey);
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await recordWarehouseShipmentEvent(token, shipmentId, { ...action, eventKey }, controller.signal);
      if (controller.signal.aborted) return;
      pendingEventKeys.current.delete(identity);
      // 从写入结果更新当前页，随后由后端查询校正顺序和总数。 / Apply the write result to the current page and refetch to reconcile order and count.
      const remainsVisible = !status || status === result.shipment.status;
      client.setQueryData<WarehouseShipmentsResponse>(queueKey, (current) => current && {
        ...current,
        items: remainsVisible
          ? current.items.map((item) => item.shipmentId === shipmentId ? result.shipment : item)
          : current.items.filter((item) => item.shipmentId !== shipmentId),
        total: remainsVisible ? current.total : Math.max(0, current.total - 1),
      });
      if (!remainsVisible) setSelectedId(null);
      setFeedback({ message: `任务已更新为「${shipmentStatusLabels[result.shipment.status]}」。`, error: false });
      void client.invalidateQueries({ queryKey: scopeKey });
    } catch (error) {
      if (controller.signal.aborted || onAuthError(error)) return;
      setFeedback({ message: error instanceof ApiError ? error.message : "操作失败，可以用相同内容重试。", error: true });
      // 其他库管员推进状态后，以后端最新状态重新决定是否可操作。 / Recheck the current operations after another operator advances the task.
      if (error instanceof ApiError && error.status === 409) {
        void client.invalidateQueries({ queryKey: scopeKey });
      }
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  /**
   * 翻页时取消旧任务的选择，使私有收件资料同时收起。 / Clear the prior selection and any revealed recipient details when changing pages.
   * @param nextPage 从 1 开始的目标页。 / Destination one-based page.
   */
  function changePage(nextPage: number) {
    setSelectedId(null);
    setFeedback(null);
    setPage(nextPage);
  }

  return (
    <div className="warehouse-workbench warehouse-fulfillment">
      <section className="warehouse-queue" aria-labelledby="warehouse-shipment-queue-title">
        <h2 id="warehouse-shipment-queue-title">发货任务</h2>
        <div className="warehouse-toolbar">
          <label className="warehouse-filter">按履约状态筛选
            <select value={status} disabled={busy} onChange={(event) => {
              setStatus(event.currentTarget.value as ShipmentStatus | "");
              changePage(1);
            }}>
              <option value="">全部状态</option>
              {Object.entries(shipmentStatusLabels).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
          <button type="button" className="warehouse-button warehouse-button--secondary" disabled={busy || queue.isFetching}
            onClick={() => void queue.refetch()}>刷新任务</button>
        </div>
        {queue.isPending && <p role="status">正在加载发货任务…</p>}
        {queue.isError && <p role="alert">{queue.error instanceof ApiError ? queue.error.message : "发货任务加载失败，请刷新重试。"}</p>}
        {queue.data && !queue.isError && (
          <>
            {queue.data.items.length === 0 ? (
              <div className="warehouse-fulfillment__empty">
                <p>{status || page > 1 ? "当前条件下没有发货任务。" : "暂无发货任务。"}</p>
                {!status && page === 1 && <p>仓库任务在实物兑换链上最终确认后生成。</p>}
              </div>
            ) : (
              <ul className="warehouse-list">
                {queue.data.items.map((task) => (
                  <li key={task.shipmentId}>
                    <button type="button" className="warehouse-row" disabled={busy || queue.isFetching}
                      aria-pressed={selectedId === task.shipmentId} onClick={() => {
                        setSelectedId(task.shipmentId);
                        setFeedback(null);
                      }}>
                      <span><strong>任务 {task.shipmentId.slice(0, 8)}</strong><small>{formatFulfillmentTime(task.createdAt)}</small></span>
                      <span className="warehouse-status-label">{shipmentStatusLabels[task.status]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {(queue.data.total > pageSize || page > 1) && (
              <nav className="warehouse-pagination" aria-label="发货任务分页">
                <button type="button" className="warehouse-button warehouse-button--secondary" disabled={busy || page <= 1 || queue.isFetching}
                  onClick={() => changePage(page - 1)}>上一页</button>
                <span>第 {page} 页 · 共 {queue.data.total} 项</span>
                <button type="button" className="warehouse-button warehouse-button--secondary" disabled={busy || page * pageSize >= queue.data.total || queue.isFetching}
                  onClick={() => changePage(page + 1)}>下一页</button>
              </nav>
            )}
          </>
        )}
      </section>
      <section className="warehouse-detail" aria-labelledby="warehouse-shipment-detail-title">
        <h2 id="warehouse-shipment-detail-title">履约详情</h2>
        {shipment ? (
          <WarehouseShipmentDetail key={`${shipment.shipmentId}:${shipment.status}`} shipment={shipment} busy={busy}
            token={token} onAuthError={onAuthError} onAction={(action) => void submitEvent(action)} />
        ) : (
          <p>选择发货任务可查看运单和可用操作。</p>
        )}
        {feedback && <p className="warehouse-feedback" role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
      </section>
    </div>
  );
}
