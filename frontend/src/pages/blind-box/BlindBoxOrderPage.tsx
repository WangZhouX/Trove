import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { getBlindBoxOrder } from "../../features/blind-box/api/getBlindBoxOrder";
import type { BuyerBlindBoxOrder } from "../../features/blind-box/blindBoxTypes";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { formatLamports } from "../../shared/format/formatLamports";
import { ApiError } from "../../shared/http/apiFetch";
import { formatBlindBoxTime, getBlindBoxOrderLabel, rarityLabels } from "./blindBoxDisplay";
import { BlindBoxCover, BlindBoxQueryError } from "./BlindBoxUi";
import "./styles/blind-box.css";

/**
 * 展示订单当前的揭晓结果或下一步状态。 / Displays the revealed prize or the current outstanding step.
 * @param props 当前钱包的真实订单。 / The current wallet's real order.
 * @returns 订单进度或奖品和相关回执入口。 / Order progress or prize details and receipt links.
 */
function BlindBoxOpening({ order }: { order: BuyerBlindBoxOrder }) {
  /** 未开盒订单没有奖品数据，页面按状态提供准确提示。 / An unopened order has no prize data, so show feedback based on its state. */
  const opening = order.opening;
  if (!opening) {
    const note = order.status === "EXPIRED" ? "这笔订单已过期。"
      : order.status === "PENDING_PAYMENT" ? "这笔订单尚未确认付款。盲盒支付暂未开放。"
      : "这笔订单已付款。前端开盒操作暂未开放。";
    return <p className="blind-box-state">{note}</p>;
  }

  const { prize } = opening;
  return (
    <article className="blind-box-prize">
      <BlindBoxCover uri={prize.publicImageUri} alt={prize.title} fallback="暂无奖品图片" />
      <div className="blind-box-prize__body">
        <div className="blind-box-card__heading">
          <h3>{prize.title}</h3>
          <span className="blind-box-badge">{rarityLabels[prize.rarity]}</span>
        </div>
        <p>{prize.category === "CARD" ? "收藏卡" : "潮玩"}</p>
        <p>开盒时间 <time dateTime={opening.openedAt}>{formatBlindBoxTime(opening.openedAt)}</time></p>
        {opening.status === "COMPLETED" ? (
          <>
            {opening.completedAt && (
              <p>领取时间 <time dateTime={opening.completedAt}>{formatBlindBoxTime(opening.completedAt)}</time></p>
            )}
            <div className="blind-box-link-group">
              <Link className="blind-box-button blind-box-button--plain" to={`/market/${prize.itemId}`}>查看藏品</Link>
              {opening.mintSignature && (
                <Link to={`/transactions/${opening.mintSignature}`}>查看领取回执</Link>
              )}
            </div>
          </>
        ) : (
          <>
            {opening.lastErrorCode === "BLIND_BOX_TRANSACTION_FAILED" && <p role="status">上一次领取交易失败。</p>}
            <p>奖品已揭晓。链上 NFT 领取暂未开放。</p>
          </>
        )}
      </div>
    </article>
  );
}

/**
 * 展示当前钱包可访问的盲盒订单与后端已索引的链上结果。 / Shows a wallet-accessible order and its indexed blockchain results.
 * @returns 订单详情、签名登录提示或安全的错误状态。 / Order details, a sign-in prompt, or safe query feedback.
 */
export function BlindBoxOrderPage() {
  const { orderId } = useParams<"orderId">();
  const { session, expireSession } = useWalletAuth();

  // 订单编号不能代替鉴权，必须使用当前会话，切换身份时弃用旧查询。 / An order ID never grants access; require the active session and discard prior queries on identity change.
  const detail = useQuery({
    queryKey: ["buyer-blind-box-orders", "detail", session?.walletAddress, session?.network, session?.expiresAt, orderId],
    queryFn: session && orderId ? ({ signal }) => getBlindBoxOrder(session.token, { orderId }, signal) : skipToken,
    retry: false,
    gcTime: 0,
  });

  useEffect(() => {
    if (session && detail.error instanceof ApiError && detail.error.status === 401) expireSession(session.token);
  }, [detail.error, expireSession, session]);

  const order = session ? detail.data : undefined;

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
      ) : detail.isError ? (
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
          <section className="blind-box-section" aria-labelledby="blind-box-opening-title">
            <header className="blind-box-section__heading"><h2 id="blind-box-opening-title">开盒与领取</h2></header>
            <BlindBoxOpening order={order} />
          </section>
        </>
      )}
    </div>
  );
}
