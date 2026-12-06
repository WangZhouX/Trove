import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useParams } from "react-router";
import { getTransactionReceipt } from "../../features/transactions/api/getTransactionReceipt";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { ApiError } from "../../shared/http/apiFetch";
import "./styles/receipt.css";

/** 投影时间按浏览器时区展示。 / Display indexed timestamps in the browser's time zone. */
const formatTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

/** 将交易事件映射为回执中的中文业务名称。 / Chinese business labels for indexed events in the wallet receipt. */
const eventLabels: Partial<Record<string, string>> = {
  LISTING_OPENED: "挂售藏品",
  LISTING_PRICE_CHANGED: "修改挂售价",
  LISTING_CANCELLED: "撤下挂单",
  LISTING_PURCHASED: "购买藏品",
  ITEM_REDEEMED: "兑换实物",
  BlindBoxPurchased: "购买盲盒",
  BlindBoxClaimed: "领取盲盒 NFT",
};

/**
 * 展示当前钱包可访问的最终确认交易。 / Shows a finalized transaction visible to the active wallet.
 * @returns 回执详情、登录提示或可重试的错误。 / Receipt details, a sign-in prompt, or retryable feedback.
 */
export function TransactionReceiptPage() {
  const { session, expireSession } = useWalletAuth();
  const { signature } = useParams<"signature">();
  /** 回执受参与钱包和会话网络约束。 / Receipt visibility is scoped to the participant wallet and session network. */
  const receipt = useQuery({
    queryKey: ["transaction-receipt", session?.walletAddress, session?.network, session?.expiresAt, signature],
    queryFn: session && signature
      ? ({ signal }) => getTransactionReceipt({ signature }, session.token, signal)
      : skipToken,
    retry: false,
    gcTime: 0,
  });

  useEffect(() => {
    if (session && receipt.error instanceof ApiError && receipt.error.status === 401) expireSession(session.token);
  }, [expireSession, receipt.error, session]);

  return (
    <section className="page receipt-page" aria-labelledby="receipt-page-title">
      <h1 id="receipt-page-title">交易回执</h1>
      <p>查看当前钱包参与的已索引交易。</p>
      {!session ? (
        <div className="receipt-state">请先通过顶栏连接 Phantom 并签名登录。</div>
      ) : receipt.isPending ? (
        <div className="receipt-state" role="status">正在查询交易回执…</div>
      ) : receipt.isError ? (
        <div className="receipt-state" role="alert">
          <p>{receipt.error instanceof ApiError && receipt.error.status === 404
            ? "当前钱包暂无可查看的回执。交易完成索引后，可以再试一次。"
            : "查询交易回执失败，请检查连接后重试。"}</p>
          <button type="button" className="site-wallet__button site-wallet__button--secondary"
            onClick={() => void receipt.refetch()}>重新查询</button>
        </div>
      ) : (
        <article className="receipt-state">
          <h2>已最终确认</h2>
          <div className="receipt-signature">
            <span>交易签名</span><code>{receipt.data.signature}</code>
          </div>
          <ul className="receipt-events">
            {receipt.data.events.map((event) => (
              <li key={event.eventIndex}>
                <strong>{eventLabels[event.eventType] ?? event.eventType}</strong>
                <p>{event.blockTime ? formatTime.format(new Date(event.blockTime)) : "区块时间暂缺"}</p>
                <details>
                  <summary>链上信息</summary>
                  <code>{event.programId}</code>
                  <p>事件序号 {event.eventIndex} · 区块槽 {event.slot}</p>
                </details>
              </li>
            ))}
          </ul>
        </article>
      )}
      {receipt.data?.events.some((event) => event.eventType === "ITEM_REDEEMED") ? (
        <Link className="receipt-back" to="/redemption">返回兑换进度</Link>
      ) : receipt.data?.events.some((event) => event.eventType === "BlindBoxPurchased" || event.eventType === "BlindBoxClaimed") ? (
        <Link className="receipt-back" to="/blind-box/orders">返回我的盲盒订单</Link>
      ) : (
        <Link className="receipt-back" to="/market">返回市场</Link>
      )}
    </section>
  );
}
