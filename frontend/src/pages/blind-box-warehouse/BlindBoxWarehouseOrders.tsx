import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { getWarehouseBlindBoxOrder } from "../../features/blind-box-warehouse/api/getWarehouseBlindBoxOrder";
import { listWarehouseBlindBoxOrders } from "../../features/blind-box-warehouse/api/listWarehouseBlindBoxOrders";
import type { WarehouseBlindBoxOrder, WarehouseBlindBoxOrderStatus } from "../../features/blind-box-warehouse/warehouseBlindBoxTypes";
import { formatLamports } from "../../shared/format/formatLamports";
import { rarityLabels, useWarehouseRequestError, WarehousePagination, WarehouseRequestError } from "./BlindBoxWarehouseUi";
import type { WarehousePanelScope } from "./BlindBoxWarehouseUi";

/** 库管员查看的是单个系列的私有订单，区分分页与详情。 / Private order views are limited to a single release. */
interface WarehouseOrdersProps extends WarehousePanelScope {
  /** 当前系列 UUID。 / UUID of the current release. */
  seriesId: string;
}

/** 付款状态可单独筛选，已付款状态进一步按开盒记录显示。 / Filter payment state independently and display reveal progress for paid orders. */
const orderLabels: Record<WarehouseBlindBoxOrderStatus, string> = {
  PENDING_PAYMENT: "待付款",
  PAID: "已付款",
  EXPIRED: "已过期",
};

/**
 * 根据付款和开盒记录计算当前可解释的进度。 / Uses payment and opening records to describe an order's current progress.
 * @param order 后端返回的库管订单。 / Warehouse order from the backend.
 * @returns 包含领取进度的订单状态。 / Order status including claim progress.
 */
function orderLabel(order: WarehouseBlindBoxOrder): string {
  if (order.status !== "PAID") return orderLabels[order.status];
  if (!order.opening) return "已付款 · 待开盒";
  return order.opening.status === "COMPLETED" ? "已领取" : "已开盒 · 待领取";
}

/**
 * 读取系列订单并在同一页面查看后端同步的奖品和回执。 / Lists a release's orders and inspects indexed prizes and receipts in place.
 * @param props 有仓库权限的会话和系列 UUID。 / Warehouse-authorized session and release UUID.
 * @returns 订单筛选、分页和所选详情。 / Order filters, paging, and selected details.
 */
export function BlindBoxWarehouseOrders({ token, queryScope, onAuthError, seriesId }: WarehouseOrdersProps) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<WarehouseBlindBoxOrderStatus | "">("");
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null);
  const list = useQuery({
    queryKey: [...queryScope, "orders", seriesId, page, status],
    queryFn: ({ signal }) => listWarehouseBlindBoxOrders(token, seriesId, { page, size: 10, status: status || undefined }, signal),
    retry: false,
  });
  useWarehouseRequestError(list.error, onAuthError);

  return (
    <section className="bb-warehouse-panel">
      <div className="bb-warehouse-panel-heading">
        <div>
          <h3>系列订单</h3>
          <p>查看买家付款、开盒和 NFT 领取进度。</p>
        </div>
        <label>订单状态
          <select value={status} onChange={(event) => {
            setStatus(event.target.value as WarehouseBlindBoxOrderStatus | "");
            setPage(1);
            setSelectedOrder(null);
          }}>
            <option value="">全部</option>
            {Object.entries(orderLabels).map(([code, label]) => <option value={code} key={code}>{label}</option>)}
          </select>
        </label>
      </div>
      {list.isPending && <p role="status">正在查询订单…</p>}
      {list.isError && <WarehouseRequestError error={list.error} retry={() => void list.refetch()} />}
      {list.isSuccess && (
        <>
          {list.data.items.length === 0 ? <p className="bb-warehouse-empty">当前筛选没有订单。</p> : (
            <ul className="bb-warehouse-list">
              {list.data.items.map((row) => (
                <li className="bb-warehouse-row" key={row.orderId}>
                  <div><strong>{orderLabel(row)}</strong><p>{row.orderId}</p></div>
                  <div className="bb-warehouse-actions">
                    <span>{formatLamports(row.priceLamports)} SOL</span>
                    <button type="button" aria-expanded={selectedOrder === row.orderId}
                      onClick={() => setSelectedOrder(selectedOrder === row.orderId ? null : row.orderId)}>{selectedOrder === row.orderId ? "收起" : "查看"}</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <WarehousePagination page={list.data.page} size={list.data.size} total={list.data.total} setPage={(next) => {
            setSelectedOrder(null);
            setPage(next);
          }} />
          {selectedOrder && <WarehouseOrderDetail token={token} queryScope={queryScope}
            onAuthError={onAuthError} seriesId={seriesId} orderId={selectedOrder} />}
        </>
      )}
    </section>
  );
}

/**
 * 展示当前订单详情，开盒前服务端不会返回实物。 / Shows a private order, whose prize is returned only after opening.
 * @param props.orderId 所选订单的 UUID。 / UUID of the selected order.
 * @param props 作用域和系列信息。 / Scope and release information.
 * @returns 已核验的订单明细。 / Verified order details.
 */
function WarehouseOrderDetail({ token, queryScope, onAuthError, seriesId, orderId }: WarehouseOrdersProps & { orderId: string }) {
  const detail = useQuery({
    queryKey: [...queryScope, "order", seriesId, orderId],
    queryFn: ({ signal }) => getWarehouseBlindBoxOrder(token, seriesId, orderId, signal),
    retry: false,
  });
  useWarehouseRequestError(detail.error, onAuthError);
  if (detail.isPending) return <p role="status">正在加载订单详情…</p>;
  if (detail.isError) return <WarehouseRequestError error={detail.error} retry={() => void detail.refetch()} />;

  const order = detail.data;
  return (
    <section className="bb-warehouse-preview-card">
      <h4>订单详情</h4>
      <dl className="bb-warehouse-metrics">
        <div><dt>买家钱包</dt><dd>{order.buyerWallet}</dd></div>
        <div><dt>进度</dt><dd>{orderLabel(order)}</dd></div>
        <div><dt>付款交易</dt><dd>{order.payment?.signature ?? (order.status === "EXPIRED" ? "付款已过期" : "等待付款核验")}</dd></div>
        <div><dt>奖品</dt><dd>{order.opening ? order.opening.prize.title + " · " + rarityLabels[order.opening.prize.rarity] : (order.status === "PAID" ? "尚未开盒" : "未分配奖品")}</dd></div>
        {order.opening?.mintAddress && <div><dt>NFT Mint</dt><dd>{order.opening.mintAddress}</dd></div>}
      </dl>
    </section>
  );
}
