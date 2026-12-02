import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { listBlindBoxOrders } from "../../features/blind-box/api/listBlindBoxOrders";
import type { ListBlindBoxOrdersRequest } from "../../features/blind-box/api/listBlindBoxOrders";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { formatLamports } from "../../shared/format/formatLamports";
import { ApiError } from "../../shared/http/apiFetch";
import { formatBlindBoxTime, getBlindBoxOrderLabel, readBlindBoxPage } from "./blindBoxDisplay";
import { BlindBoxPagination, BlindBoxQueryError } from "./BlindBoxUi";
import "./styles/blind-box.css";

/** 界面状态映射到 API 的付款和开盒筛选，页码从 1 起。 / Map UI states to payment and reveal filters, using one-based pages. */
const filters = {
  all: { label: "全部", request: {} },
  pending: { label: "待付款", request: { status: "PENDING_PAYMENT" } },
  unopened: { label: "待开盒", request: { openingStatus: "UNOPENED" } },
  claim: { label: "待领取", request: { openingStatus: "MINT_PENDING" } },
  completed: { label: "已领取", request: { openingStatus: "COMPLETED" } },
  expired: { label: "已过期", request: { status: "EXPIRED" } },
} as const satisfies Record<string, {
  label: string;
  request: Pick<ListBlindBoxOrdersRequest, "status" | "openingStatus">;
}>;
type OrderFilter = keyof typeof filters;
const pageSize = 10;

/**
 * 解析 URL 上可分享的筛选，忽略未知状态。 / Resolves a shareable URL filter and ignores unknown statuses.
 * @param value URL 的 filter 参数。 / URL filter parameter.
 * @returns 有效筛选键。 / Valid filter key.
 */
function readFilter(value: string | null): OrderFilter {
  return value && Object.hasOwn(filters, value) ? value as OrderFilter : "all";
}

/**
 * 查看当前签名钱包的盲盒订单与领取进度。 / Lists the signed-in wallet's blind-box orders and delivery progress.
 * @returns 带分页和状态筛选的私有列表。 / Private order list with pagination and state filters.
 */
export function BlindBoxOrdersPage() {
  const { session, expireSession } = useWalletAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = readFilter(searchParams.get("filter"));
  const page = readBlindBoxPage(searchParams.get("page"));

  // 只有签名会话可发出请求，查询按钱包、网络和会话生命周期隔离。 / Require a signed session and isolate the query by wallet, network, and session lifetime.
  const orders = useQuery({
    queryKey: ["buyer-blind-box-orders", "list", session?.walletAddress, session?.network, session?.expiresAt, filter, page],
    queryFn: session
      ? ({ signal }) => listBlindBoxOrders(session.token, { ...filters[filter].request, page, size: pageSize }, signal)
      : skipToken,
    retry: false,
    gcTime: 0,
  });

  useEffect(() => {
    if (session && orders.error instanceof ApiError && orders.error.status === 401) expireSession(session.token);
  }, [expireSession, orders.error, session]);

  /**
   * 保存查询状态，切换订单状态时从第 1 页开始。 / Stores query state and resets to page one when the filter changes.
   * @param nextFilter 选择的订单状态。 / Selected order filter.
   * @param nextPage 目标页码，默认第 1 页。 / Target page, defaulting to page one.
   */
  function browse(nextFilter: OrderFilter, nextPage = 1) {
    const next = new URLSearchParams();
    if (nextFilter !== "all") next.set("filter", nextFilter);
    if (nextPage > 1) next.set("page", String(nextPage));
    setSearchParams(next);
  }

  return (
    <div className="blind-box-page" aria-labelledby="blind-box-orders-title">
      <Link className="blind-box-back" to="/blind-box">← 返回盲盒市场</Link>
      <header className="blind-box-page-heading">
        <h1 id="blind-box-orders-title">我的盲盒订单</h1>
        <p>查看当前钱包的付款、开盒和 NFT 领取进度。</p>
      </header>
      {!session ? (
        <p className="blind-box-state">请先通过顶栏连接 Phantom 并签名登录。</p>
      ) : (
        <section className="blind-box-section" aria-label="盲盒订单列表" aria-busy={orders.isFetching}>
          <div className="blind-box-toolbar">
            <label htmlFor="blind-box-order-filter">订单状态</label>
            <select id="blind-box-order-filter" value={filter}
              onChange={(event) => browse(readFilter(event.target.value))}>
              {Object.entries(filters).map(([value, option]) => (
                <option key={value} value={value}>{option.label}</option>
              ))}
            </select>
            {orders.isSuccess && <span>{orders.data.total} 笔订单</span>}
          </div>
          {orders.isPending && <p className="blind-box-state" role="status">正在加载订单…</p>}
          {orders.isError && (
            <BlindBoxQueryError error={orders.error} fetching={orders.isFetching} retry={() => void orders.refetch()}
              fallback="订单加载失败，请稍后重试。" />
          )}
          {orders.isSuccess && orders.data.items.length === 0 && (
            <div className="blind-box-state">
              <p>{filter === "all" ? "当前钱包暂无盲盒订单。" : "没有符合此状态的订单。"}</p>
              {filter === "all" && <Link className="blind-box-back" to="/blind-box">浏览盲盒市场</Link>}
            </div>
          )}
          {orders.isSuccess && orders.data.items.length > 0 && (
            <ul className="blind-box-orders">
              {orders.data.items.map((order) => (
                <li key={order.orderId} className="blind-box-order-row">
                  <div>
                    <h2>{order.seriesTitle}</h2>
                    <p className="blind-box-meta">
                      <time dateTime={order.createdAt}>{formatBlindBoxTime(order.createdAt)}</time>
                      <span>订单 {order.orderId.slice(0, 8)}</span>
                    </p>
                  </div>
                  <span className="blind-box-badge">{getBlindBoxOrderLabel(order)}</span>
                  <p className="blind-box-price">{formatLamports(order.priceLamports)} <small>SOL</small></p>
                  <Link className="blind-box-button blind-box-button--plain"
                    to={`/blind-box/orders/${order.orderId}`}
                    aria-label={`查看 ${order.seriesTitle} 订单 ${order.orderId.slice(0, 8)}`}>
                    查看订单 <span aria-hidden="true">→</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {orders.isSuccess && (
            <BlindBoxPagination page={page} size={pageSize} total={orders.data.total} label="盲盒订单分页"
              onPageChange={(nextPage) => browse(filter, nextPage)} />
          )}
        </section>
      )}
    </div>
  );
}
