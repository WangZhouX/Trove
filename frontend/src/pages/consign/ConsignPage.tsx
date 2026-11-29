import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { getMyConsignment } from "../../features/consignments/api/getMyConsignment";
import { listMyConsignments } from "../../features/consignments/api/listMyConsignments";
import {
  consignmentCategoryLabels,
  consignmentIdentityKindLabels,
  consignmentStatusLabels,
} from "../../features/consignments/consignmentTypes";
import type { Consignment, ConsignmentStatus } from "../../features/consignments/consignmentTypes";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { ApiError } from "../../shared/http/apiFetch";
import { ConsignForm } from "./ConsignForm";
import { ConsignmentPhotos } from "./ConsignmentPhotos";
import "./styles/consign.css";

/** 分页大小和本地时间格式。 / Page size and localized timestamp formatting. */
const pageSize = 10;
const dateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

/** 顺利入库路径及其当前步骤，已铸造时三步均完成。 / Successful-intake path and its current step. A minted record has completed all three. */
const intakeSteps = ["登记与寄送", "收货验真", "铸造 NFT"] as const;
const activeIntakeSteps: Partial<Record<ConsignmentStatus, number>> = {
  PENDING_ARRIVAL: 0,
  RECEIVED: 1,
  APPROVED_PENDING_MINT: 2,
  MINTED: intakeSteps.length,
};

/** 寄存页面只在当前钱包已签名时加载私有资料。 / The consignment page loads private records after wallet sign-in. */
export function ConsignPage() {
  const { session } = useWalletAuth();
  // 使用钱包、网络和会话到期时间区分表单与列表，旧会话离开时直接卸载。
  // Scope the form and list by wallet, network, and session expiry so that an old session unmounts.
  const sessionKey = session && [session.walletAddress, session.network, session.expiresAt].join(":");
  return (
    <section className="page consign-page">
      <h1>寄存</h1>
      <p>提交实物信息后，可以查看仓库的收货、验收和退件进度。</p>
      {session && sessionKey ? (
        <ConsignWorkspace key={sessionKey} token={session.token} sessionKey={sessionKey} />
      ) : (
        <p className="consign-notice">请先通过顶部的 Phantom 钱包入口签名登录。</p>
      )}
    </section>
  );
}

/**
 * 同一登录会话下管理申请、分页和当前展开的详情。
 * Manages submission, pagination, and the open detail within one signed-in session.
 * @param token 已签名的短期会话令牌。 / Signed short-lived session token.
 * @param sessionKey 钱包、网络和会话版本组合的页面作用域。 / Page scope for the wallet, network, and session version.
 */
function ConsignWorkspace({ token, sessionKey }: { token: string; sessionKey: string }) {
  const { expireSession } = useWalletAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<ConsignmentStatus | "">("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const listKey = ["my-consignment-list", sessionKey];
  const detailKey = ["my-consignment-detail", sessionKey];
  const list = useQuery({
    queryKey: [...listKey, status, page],
    queryFn: ({ signal }) => listMyConsignments(token, { status: status || undefined, page, size: pageSize }, signal),
    retry: false,
    gcTime: 0,
  });
  const detail = useQuery({
    queryKey: [...detailKey, selectedId],
    queryFn: selectedId === null ? skipToken : ({ signal }) => getMyConsignment(token, selectedId, signal),
    retry: false,
    gcTime: 0,
  });

  /**
   * 清理仍在使用的过期会话。 / Clear the expired session if it is still active.
   * @param error 当前寄存详情或照片请求的错误。 / Error from the active record or photo request.
   * @returns 是否已处理为会话失效。 / Whether the error was handled as session expiration.
   */
  const handleAuthError = useCallback((error: unknown): boolean => {
    if (!(error instanceof ApiError) || error.status !== 401) return false;
    expireSession(token);
    return true;
  }, [expireSession, token]);

  useEffect(() => {
    if (list.error && handleAuthError(list.error)) return;
    if (detail.error) handleAuthError(detail.error);
  }, [detail.error, handleAuthError, list.error]);

  /**
   * 申请成功后回到未筛选的第一页，展开后端返回的单据。
   * After submission, reset to the unfiltered first page and open the returned record.
   * @param consignment 已保存的寄存单。 / Persisted consignment.
   */
  function onCreated(consignment: Consignment) {
    void queryClient.invalidateQueries({ queryKey: listKey });
    setStatus("");
    setPage(1);
    setSelectedId(consignment.consignmentId);
  }

  const total = list.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="consign-layout">
      <ConsignForm token={token} onCreated={onCreated} />
      <section className="consign-panel" aria-labelledby="my-consignments-title">
        <div className="consign-section-heading">
          <h2 id="my-consignments-title">我的寄存</h2>
          <button className="site-wallet__button site-wallet__button--secondary" type="button"
            disabled={list.isFetching} onClick={() => {
              void list.refetch();
              if (selectedId) void detail.refetch();
            }}>
            刷新
          </button>
        </div>
        <label className="consign-field">
          <span>寄存状态</span>
          <select value={status} onChange={(event) => {
            setStatus(event.target.value as ConsignmentStatus | "");
            setPage(1);
            setSelectedId(null);
          }}>
            <option value="">全部状态</option>
            {Object.entries(consignmentStatusLabels).map(([value, label]) =>
              <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {list.isPending ? <p role="status">正在加载寄存申请…</p> : null}
        {list.isError ? <p role="alert" className="consign-error">{queryError(list.error, "寄存列表加载失败。")}</p> : null}
        {list.data && !list.isError && total === 0 ? <p>这个状态下暂无寄存申请。</p> : null}
        {list.data && !list.isError && total > 0 ? (
          <>
            <ul className="consign-list">
              {list.data.items.map((row) => (
                <li key={row.consignmentId} className="consign-row">
                  <div>
                    <strong>{row.submittedTitle}</strong>
                    <p>{consignmentCategoryLabels[row.category]} · {formatTime(row.createdAt)}</p>
                  </div>
                  <span className="consign-status">{consignmentStatusLabels[row.status]}</span>
                  <button type="button" className="consign-link-button" aria-expanded={selectedId === row.consignmentId}
                    onClick={() => setSelectedId(selectedId === row.consignmentId ? null : row.consignmentId)}>
                    {selectedId === row.consignmentId ? "收起详情" : "查看详情"}
                  </button>
                </li>
              ))}
            </ul>
            <div className="consign-pagination">
              <button className="site-wallet__button site-wallet__button--secondary" type="button"
                disabled={page <= 1 || list.isFetching} onClick={() => {
                  setPage((value) => value - 1);
                  setSelectedId(null);
                }}>上一页</button>
              <p>第 {page} / {pageCount} 页 · 共 {total} 条</p>
              <button className="site-wallet__button site-wallet__button--secondary" type="button"
                disabled={page >= pageCount || list.isFetching} onClick={() => {
                  setPage((value) => value + 1);
                  setSelectedId(null);
                }}>下一页</button>
            </div>
          </>
        ) : null}
        {selectedId && detail.isPending ? <p role="status">正在加载寄存详情…</p> : null}
        {selectedId && detail.isError ? (
          <p role="alert" className="consign-error">{queryError(detail.error, "寄存详情加载失败。")}</p>
        ) : null}
        {selectedId && detail.data && !detail.isError ? (
          <ConsignmentDetail key={detail.data.consignmentId} record={detail.data} token={token}
            sessionScope={sessionKey} onAuthError={handleAuthError} />
        ) : null}
      </section>
    </div>
  );
}

interface ConsignmentDetailProps {
  /** 已由后端校验归属的寄存详情。 / Consignment detail verified by the backend. */
  record: Consignment;
  /** 当前钱包会话令牌，仅随接口请求发送。 / Active wallet session token, only sent in API requests. */
  token: string;
  /** 钱包、网络和会话有效期构成的查询范围。 / Query scope made up of wallet, network, and session expiry. */
  sessionScope: string;
  /** 当前会话的 401 处理。 / Handler for a 401 under the active session. */
  onAuthError(error: unknown): boolean;
}

/**
 * 展示当前钱包有权查看的寄存资料、进度和私有照片。
 * Show the active wallet's consignment data, progress, and private photos.
 * @param props 单据、会话和认证错误处理。 / Consignment, session, and authentication error handler.
 */
function ConsignmentDetail({ record, token, sessionScope, onAuthError }: ConsignmentDetailProps) {
  const inbound = [record.inboundCarrier, record.inboundTrackingNumber].filter(Boolean).join(" · ");
  const activeStep = activeIntakeSteps[record.status];
  return (
    <section className="consign-detail" aria-label="寄存申请详情">
      <div className="consign-section-heading">
        <h3>{record.submittedTitle}</h3>
        <span className="consign-status">{consignmentStatusLabels[record.status]}</span>
      </div>
      {activeStep !== undefined && (
        <ol className="consign-steps" aria-label="寄存步骤">
          {intakeSteps.map((step, index) => (
            <li key={step} data-completed={index < activeStep} aria-current={index === activeStep ? "step" : undefined}>
              {step}
            </li>
          ))}
        </ol>
      )}
      <dl>
        <dt>寄存单号</dt><dd><code>{record.consignmentId}</code></dd>
        <dt>品相描述</dt><dd>{record.submittedCondition}</dd>
        <dt>{consignmentIdentityKindLabels[record.identityKind]}</dt>
        <dd>{record.identityIssuer} · {record.identityNumber}</dd>
        <dt>提交时间</dt><dd>{formatTime(record.createdAt)}</dd>
        {inbound ? <><dt>寄入物流</dt><dd>{inbound}</dd></> : null}
        {record.receivedAt ? <><dt>收货时间</dt><dd>{formatTime(record.receivedAt)}</dd></> : null}
        {record.reviewedAt ? <><dt>验收时间</dt><dd>{formatTime(record.reviewedAt)}</dd></> : null}
        {record.rejectionReason ? <><dt>驳回原因</dt><dd>{record.rejectionReason}</dd></> : null}
        {record.returnedAt ? <><dt>退回时间</dt><dd>{formatTime(record.returnedAt)}</dd></> : null}
        {record.returnTrackingNumber ? <><dt>退件运单号</dt><dd>{record.returnTrackingNumber}</dd></> : null}
        {record.itemId ? <><dt>实物编号</dt><dd><code>{record.itemId}</code></dd></> : null}
      </dl>
      {record.status === "APPROVED_PENDING_MINT" && (
        <p className="consign-next-step">藏品已入库。下一步由仓库铸造 NFT，到账后可在「我的收藏」查看。</p>
      )}
      {record.status === "MINTED" && (
        <p className="consign-next-step"><Link to="/collection">前往我的收藏</Link></p>
      )}
      <ConsignmentPhotos consignmentId={record.consignmentId} token={token} sessionScope={sessionScope}
        access="owner" canUpload={record.status === "PENDING_ARRIVAL"} onAuthError={onAuthError} />
    </section>
  );
}

/**
 * 将 API 的时间字符串转换为本地显示。 / Format the API timestamp for local display.
 * @param value 后端返回的 ISO 时间。 / ISO timestamp returned by the backend.
 * @returns 本地时间文字。 / Local timestamp text.
 */
function formatTime(value: string): string {
  return dateTime.format(new Date(value));
}

/**
 * 显示后端业务提示或页面自己的简明错误。 / Show a business response or the page's fallback error.
 * @param error 查询错误。 / Query error.
 * @param fallback 网络错误的显示文字。 / Message for a network failure.
 * @returns 页面提示。 / User-facing feedback.
 */
function queryError(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}
