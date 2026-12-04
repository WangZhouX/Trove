import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { listMyRedemptions } from "../../features/redemption/api/listMyRedemptions";
import type { RedemptionDraftStatus, RedemptionProgress } from "../../features/redemption/api/listMyRedemptions";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { formatFulfillmentTime, shipmentStatusLabels } from "../../features/warehouse/fulfillmentTypes";
import { ApiError } from "../../shared/http/apiFetch";
import { useRedemptionExecution } from "./useRedemptionExecution";
import "./styles/redemption-progress.css";

/** 兑换记录列表每页条数。 / Number of redemption records per page. */
const pageSize = 10;

/** 尚未建立履约任务的兑换状态说明。 / Redemption labels before a shipment task is available. */
const draftLabels: Record<RedemptionDraftStatus, string> = {
  DRAFT: "草稿 · 待签名",
  SIGNING: "签名或链上确认中",
  CONFIRMED: "已兑换 · 等待仓库任务",
  FAILED: "兑换失败",
  CANCELLED: "已取消",
  EXPIRED: "草稿已过期",
};

/** 签名登录会话，查询缓存只使用钱包、网络与会话有效期。 / Signed-in session; cache keys use only wallet, network and session expiry. */
type ActiveSession = NonNullable<ReturnType<typeof useWalletAuth>["session"]>;

/**
 * 使用服务端提供的记录绘制进度和可用链接。 / Render progress and valid links from a backend record.
 * @param props.session 与记录匹配的授权会话。 / Authenticated session matching the record.
 * @param props.record 当前钱包的单笔兑换记录。 / One of the active wallet's redemption records.
 * @returns 兑换凭证和仓库进展摘要。 / Redemption receipt and shipment progress summary.
 */
function RedemptionCard({ record, session }: { record: RedemptionProgress; session: ActiveSession }) {
  /** 恢复操作只使用当前会话和这条非私密草稿记录。 / Resume using only the active session and this public draft record. */
  const recovery = useRedemptionExecution(session, { draftId: record.draftId, itemId: record.itemId });
  const canResume = record.draftStatus === "DRAFT" || record.draftStatus === "SIGNING";
  const reviewUrl = "/redemption/new/" + record.itemId + "?draftId=" + record.draftId;
  const newDraftUrl = "/redemption/new/" + record.itemId;
  const shipment = record.shipment;
  const milestones = [
    { label: "兑换确认", complete: record.draftStatus === "CONFIRMED" },
    { label: "实物出库", complete: Boolean(shipment?.shippedAt) },
    { label: "签收", complete: Boolean(shipment?.deliveredAt) },
  ];
  const status = shipment ? shipmentStatusLabels[shipment.status] : draftLabels[record.draftStatus];

  return (
    <article className="redemption-card">
      <div className="redemption-card__title">
        <h3>兑换单 <code>{record.draftId.slice(0, 8)}</code></h3>
        <span className={`redemption-card__status${shipment?.status === "EXCEPTION" ? " redemption-card__status--exception" : ""}`}>
          {status}
        </span>
      </div>
      <ol className="redemption-card__milestones" aria-label="兑换与发货节点">
        {milestones.map(({ label, complete }) => (
          <li key={label} className="redemption-card__milestone" data-complete={complete}>
            {label} · {complete ? "已完成" : "未完成"}
          </li>
        ))}
      </ol>
      <dl className="redemption-card__metadata">
        <div><dt>藏品编号</dt><dd><code>{record.itemId}</code></dd></div>
        <div><dt>最近更新</dt><dd><time dateTime={shipment?.updatedAt ?? record.updatedAt}>{formatFulfillmentTime(shipment?.updatedAt ?? record.updatedAt)}</time></dd></div>
        {shipment?.carrierCode && <div><dt>承运商</dt><dd>{shipment.carrierCode}</dd></div>}
        {shipment?.trackingNumber && <div><dt>运单号</dt><dd><code>{shipment.trackingNumber}</code></dd></div>}
        {shipment?.shippedAt && <div><dt>发货时间</dt><dd><time dateTime={shipment.shippedAt}>{formatFulfillmentTime(shipment.shippedAt)}</time></dd></div>}
        {shipment?.deliveredAt && <div><dt>签收时间</dt><dd><time dateTime={shipment.deliveredAt}>{formatFulfillmentTime(shipment.deliveredAt)}</time></dd></div>}
        {record.receiptSignature && <div className="redemption-card__signature"><dt>兑换交易签名</dt><dd><Link to={`/transactions/${encodeURIComponent(record.receiptSignature)}`}><code>{record.receiptSignature}</code></Link></dd></div>}
      </dl>
      <div className="redemption-card__links">
        <Link to={`/market/${record.itemId}`}>查看藏品</Link>
        {canResume && !recovery.signature && recovery.stage === null && <Link to={reviewUrl}>继续签名</Link>}
        {record.draftStatus === "DRAFT" && !recovery.signature && recovery.stage === null
          && <Link to={newDraftUrl}>重新填写收件资料</Link>}
        {(record.draftStatus === "EXPIRED" || record.draftStatus === "FAILED")
          && <Link to={newDraftUrl}>重新申请兑换</Link>}
        {canResume && (
          <button type="button" className="redemption-progress__button" disabled={recovery.stage !== null}
            onClick={() => void recovery.check()}>
            {recovery.stage ? "正在查询…" : "查询链上确认"}
          </button>
        )}
      </div>
      {recovery.notice && <p className="redemption-card__feedback" role={recovery.notice.error ? "alert" : "status"}>{recovery.notice.text}</p>}
    </article>
  );
}

/**
 * 按当前钱包身份查询和分页显示兑换进度。 / Query and paginate redemption progress for the active wallet identity.
 * @param session 已完成认证的钱包会话。 / Authenticated wallet session.
 * @returns 当前身份的兑换列表。 / Redemption list for that identity.
 */
function WalletRedemptions({ session }: { session: ActiveSession }) {
  const { expireSession } = useWalletAuth();
  const [page, setPage] = useState(1);
  const records = useQuery({
    queryKey: ["my-redemptions", session.walletAddress, session.network, session.expiresAt, page],
    queryFn: ({ signal }) => listMyRedemptions(session.token, { page, size: pageSize }, signal),
    retry: false,
    gcTime: 0,
  });

  // 只清除返回 401 的原会话，避免迟到响应影响新账号。 / Expire only the rejected session so a late response cannot affect a new wallet.
  useEffect(() => {
    if (records.error instanceof ApiError && records.error.status === 401) expireSession(session.token);
  }, [expireSession, records.error, session.token]);

  return (
    <section className="redemption-progress" aria-labelledby="redemption-records-title">
      <div className="redemption-progress__toolbar">
        <h2 id="redemption-records-title">我的兑换记录</h2>
        <button className="redemption-progress__button" type="button" disabled={records.isFetching}
          onClick={() => void records.refetch()}>刷新</button>
      </div>
      {records.isPending && <p role="status">正在加载兑换记录…</p>}
      {records.isError && (
        <div className="redemption-progress__state">
          <p role="alert">{records.error instanceof ApiError ? records.error.message : "暂时无法读取兑换记录。"}</p>
          <button className="redemption-progress__button" type="button" disabled={records.isFetching}
            onClick={() => void records.refetch()}>重试</button>
        </div>
      )}
      {records.data && !records.isError && (
        <>
          {records.data.items.length > 0 ? (
            <ul className="redemption-cards">
              {records.data.items.map((record) => <li key={record.draftId}><RedemptionCard record={record} session={session} /></li>)}
            </ul>
          ) : (
            <div className="redemption-progress__state">
              <strong>{records.data.total === 0 ? "暂无兑换记录" : "当前页没有兑换记录"}</strong>
              {records.data.total === 0 && <Link to="/collection">前往我的收藏</Link>}
            </div>
          )}
          {records.data.total > pageSize || page > 1 ? (
            <nav className="redemption-progress__pagination" aria-label="兑换记录分页">
              <button className="redemption-progress__button" type="button" disabled={page <= 1 || records.isFetching}
                onClick={() => setPage(page - 1)}>上一页</button>
              <span>第 {page} 页 · 共 {records.data.total} 条</span>
              <button className="redemption-progress__button" type="button" disabled={page * pageSize >= records.data.total || records.isFetching}
                onClick={() => setPage(page + 1)}>下一页</button>
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * 显示当前签名钱包的兑换和配送进度。 / Show redemption and shipment progress for the signed-in wallet.
 * @returns 需要钱包登录的兑换进度页。 / Redemption progress page gated by wallet sign-in.
 */
export function RedemptionPage() {
  const { session } = useWalletAuth();

  return (
    <section className="page redemption-page">
      <header className="redemption-page__intro">
        <h1>兑换进度</h1>
        <p>查看兑换草稿、链上确认和实物配送状态。</p>
      </header>
      {session ? (
        <WalletRedemptions key={`${session.walletAddress}:${session.network}:${session.expiresAt}`} session={session} />
      ) : (
        <div className="redemption-progress__state"><p>通过顶栏连接 Phantom 并签名登录，即可查看这个钱包的兑换记录。</p></div>
      )}
    </section>
  );
}
