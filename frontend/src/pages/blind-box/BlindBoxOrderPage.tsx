import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { getBlindBoxOrder } from "../../features/blind-box/api/getBlindBoxOrder";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { formatLamports } from "../../shared/format/formatLamports";
import { ApiError } from "../../shared/http/apiFetch";
import { formatBlindBoxTime, getBlindBoxOrderLabel } from "./blindBoxDisplay";
import { BlindBoxQueryError } from "./BlindBoxUi";
import { BlindBoxOpening } from "./BlindBoxOpening";
import { BlindBoxPaymentPanel } from "./BlindBoxPaymentPanel";
import {
  blindBoxOrderQueryKey, clearBlindBoxCheckout, rememberBlindBoxSignature, verifyBlindBoxBuyer, verifyBlindBoxOutcome,
} from "./blindBoxPaymentSession";
import "./styles/blind-box.css";

/**
 * 展示当前钱包可访问的盲盒订单与后端已索引的链上结果。 / Shows a wallet-accessible order and its indexed blockchain results.
 * @returns 订单详情、签名登录提示或安全的错误状态。 / Order details, a sign-in prompt, or safe query feedback.
 */
export function BlindBoxOrderPage() {
  const { orderId } = useParams<"orderId">();
  const { session, expireSession } = useWalletAuth();
  const queryClient = useQueryClient();

  // 订单编号不能代替鉴权，必须使用当前会话，切换身份时弃用旧查询。 / An order ID never grants access; require the active session and discard prior queries on identity change.
  const detail = useQuery({
    queryKey: blindBoxOrderQueryKey(session, orderId),
    queryFn: session && orderId
      ? async ({ signal }) => {
        /** 路由也必须与返回的本人订单一致。 / The route must also match the returned wallet-owned order. */
        const received = verifyBlindBoxBuyer(await getBlindBoxOrder(session.token, { orderId }, signal), session);
        if (received.orderId !== orderId.toLowerCase()) throw new Error("返回的订单与当前页面不一致。");
        await verifyBlindBoxOutcome(received, signal);
        return received;
      }
      : skipToken,
    retry: false,
    gcTime: 0,
    // 付款或领取待确认时定期读取后端状态，页面重新聚焦时也刷新。
    // Poll backend status while payment or claim is pending, and refresh when the page regains focus.
    refetchInterval: ({ state: { data } }) =>
      data?.status === "PENDING_PAYMENT" || data?.opening?.status === "MINT_PENDING" ? 4_000 : false,
  });

  useEffect(() => {
    if (session && detail.error instanceof ApiError && detail.error.status === 401) expireSession(session.token);
  }, [detail.error, expireSession, session]);

  const order = session ? detail.data : undefined;
  useEffect(() => {
    // 自动对账也可能结束订单，移除同一笔的本地恢复信息。
    // Background reconciliation may settle the order, so retire its local recovery pointers as well.
    if (session && order && order.status !== "PENDING_PAYMENT") {
      clearBlindBoxCheckout(session, order);
      rememberBlindBoxSignature(session, order.orderId, null);
      if (order.opening?.status === "COMPLETED") {
        rememberBlindBoxSignature(session, order.orderId, null, undefined, "claim");
        void queryClient.invalidateQueries({
          queryKey: ["buyer-blind-box-orders", "list", session.walletAddress, session.network],
        });
        void queryClient.invalidateQueries({ queryKey: ["my-collection", session.walletAddress, session.network] });
        void queryClient.invalidateQueries({ queryKey: ["market-item", session.network, order.opening.prize.itemId] });
      }
    }
  }, [order, queryClient, session]);

  return (
    <div className="blind-box-page" aria-labelledby="blind-box-order-title">
      <Link className="blind-box-back" to="/blind-box/orders">← 返回我的盲盒订单</Link>
      <header className="blind-box-page-heading">
        <h1 id="blind-box-order-title">{order?.seriesTitle ?? "盲盒订单详情"}</h1>
        {order && <span className="blind-box-badge">{getBlindBoxOrderLabel(order)}</span>}
      </header>
      {!session ? (
        <p className="blind-box-state">请先通过顶栏连接 Phantom 并签名登录。</p>
      ) : detail.isPending ? (
        <p className="blind-box-state" role="status">正在加载订单详情…</p>
      ) : detail.isError && !order ? (
        <BlindBoxQueryError error={detail.error} fetching={detail.isFetching} retry={() => void detail.refetch()}
          missing="当前钱包没有可查看的这笔订单。" fallback="订单详情加载失败，请稍后重试。" />
      ) : order && (
        <>
          <section className="blind-box-section" aria-labelledby="blind-box-order-summary-title">
            <header className="blind-box-section__heading"><h2 id="blind-box-order-summary-title">订单信息</h2></header>
            <div className="blind-box-order-summary">
              <dl className="blind-box-receipt">
                <div><dt>订单号</dt><dd><code>{order.orderId}</code></dd></div>
                <div><dt>付款钱包</dt><dd><code>{order.buyerWallet}</code></dd></div>
                <div><dt>网络</dt><dd>{order.network === "localnet" ? "Solana Localnet" : "Solana Devnet"}</dd></div>
                <div><dt>订单金额</dt><dd>{formatLamports(order.priceLamports)} SOL · {order.quantity} 盒</dd></div>
                <div><dt>创建时间</dt><dd><time dateTime={order.createdAt}>{formatBlindBoxTime(order.createdAt)}</time></dd></div>
                {order.paidAt && (
                  <div><dt>付款确认</dt><dd><time dateTime={order.paidAt}>{formatBlindBoxTime(order.paidAt)}</time></dd></div>
                )}
              </dl>
              <div className="blind-box-link-group">
                <Link className="blind-box-button blind-box-button--plain" to={`/blind-box/series/${order.seriesId}`}>查看系列</Link>
                {order.payment && <Link to={`/transactions/${order.payment.signature}`}>查看付款回执</Link>}
              </div>
            </div>
          </section>
          {order.status === "PENDING_PAYMENT" ? (
            <BlindBoxPaymentPanel key={[session.walletAddress, session.network, order.orderId].join(":")} order={order} session={session} />
          ) : (
            <section className="blind-box-section" aria-labelledby="blind-box-opening-title">
              <header className="blind-box-section__heading"><h2 id="blind-box-opening-title">开盒与领取</h2></header>
              {order.status === "PAID" ? (
                <BlindBoxOpening
                  key={[session.walletAddress, session.network, session.expiresAt, order.orderId].join(":")}
                  order={order} session={session} />
              ) : <p className="blind-box-state">这笔订单已过期。</p>}
            </section>
          )}
        </>
      )}
    </div>
  );
}
