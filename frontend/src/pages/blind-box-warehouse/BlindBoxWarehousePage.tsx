import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { Link } from "react-router";
import { createWarehouseBlindBoxSeries } from "../../features/blind-box-warehouse/api/createWarehouseBlindBoxSeries";
import type { CreateWarehouseBlindBoxSeriesRequest } from "../../features/blind-box-warehouse/api/createWarehouseBlindBoxSeries";
import { listWarehouseBlindBoxSeries } from "../../features/blind-box-warehouse/api/listWarehouseBlindBoxSeries";
import type { WarehouseBlindBoxSeriesStatus } from "../../features/blind-box-warehouse/warehouseBlindBoxTypes";
import { checkWarehouseAccess } from "../../features/warehouse/api/checkWarehouseAccess";
import { useWalletAuth, warehouseOperatorRole } from "../../features/wallet-auth/WalletAuthProvider";
import { formatLamports } from "../../shared/format/formatLamports";
import { ApiError } from "../../shared/http/apiFetch";
import { BlindBoxWarehouseSeries } from "./BlindBoxWarehouseSeries";
import { BlindBoxWarehouseSeriesForm } from "./BlindBoxWarehouseSeriesForm";
import { seriesLabels, useWarehouseRequestError, WarehousePagination, WarehouseRequestError } from "./BlindBoxWarehouseUi";
import type { WarehousePanelScope } from "./BlindBoxWarehouseUi";
import "./styles/blind-box-warehouse.css";

/** 当前签名的仓库工作台操作身份。 / Active signed-in identity for warehouse operations. */
type ActiveSession = NonNullable<ReturnType<typeof useWalletAuth>["session"]>;

/**
 * 将盲盒奖池作为独立的仓库入口，只有后端验证过的库管员能加载内容。 / Provides a dedicated blind-box workspace gated by a verified warehouse role.
 * @returns 当前钱包的授权结果和奖池管理页面。 / Authorization feedback and prize-pool management for the active wallet.
 */
export function BlindBoxWarehousePage() {
  const { session } = useWalletAuth();
  return (
    <section className="bb-warehouse-page">
      <header className="bb-warehouse-hero">
        <div>
          <h1>盲盒奖池管理</h1>
          <p>配置款式、登记实物，复核后发布到盲盒市场。</p>
        </div>
        <Link className="bb-warehouse-link" to="/blind-box">查看盲盒市场</Link>
      </header>
      {session ? (
        <WarehouseAccess key={[session.network, session.walletAddress, session.expiresAt].join(":")} session={session} />
      ) : (
        <div className="bb-warehouse-panel">
          <p>请从顶栏连接 Phantom，并用库管员账户签名登录。</p>
        </div>
      )}
    </section>
  );
}

/**
 * 使用后端的实时授权结果。也处理普通账户直达此页和旧会话过期。 / Uses backend authorization, including direct visits by ordinary wallets and session expiry.
 * @param props.session 当前已签名会话。 / Current signed-in session.
 * @returns 权限提示或独立的库管员工作区。 / Access feedback or the operator workspace.
 */
function WarehouseAccess({ session }: { session: ActiveSession }) {
  const { expireSession } = useWalletAuth();
  const [denied, setDenied] = useState(false);
  const access = useQuery({
    queryKey: ["warehouse-access", session.walletAddress, session.network, session.expiresAt, session.roles],
    queryFn: ({ signal }) => checkWarehouseAccess(session.token, signal),
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });

  /**
   * 仅使遭拒绝的当前身份失效。 / Invalidates only the current identity whose request was refused.
   * @param error 授权检查或业务请求失败。 / Failed access check or warehouse request.
   * @returns 认证或权限是否已处理。 / Whether authentication or authorization handled the error.
   */
  const onAuthError = useCallback((error: unknown) => {
    if (!(error instanceof ApiError)) return false;
    if (error.status === 401) {
      expireSession(session.token);
      return true;
    }
    if (error.status === 403) {
      setDenied(true);
      return true;
    }
    return false;
  }, [expireSession, session.token]);
  useWarehouseRequestError(access.error, onAuthError);

  if (denied || (access.error instanceof ApiError && access.error.status === 403)) return (
    <div className="bb-warehouse-panel bb-warehouse-alert" role="alert">
      当前钱包没有仓库权限。请在 Phantom 中切换到库管员账户并重新签名登录。
    </div>
  );
  if (access.isPending || access.isFetching && !access.isFetchedAfterMount) {
    return <div className="bb-warehouse-panel"><p role="status">正在核验仓库权限…</p></div>;
  }
  if (access.isError) {
    return <div className="bb-warehouse-panel"><WarehouseRequestError error={access.error} retry={() => void access.refetch()} /></div>;
  }
  if (!session.roles.includes(warehouseOperatorRole) || access.data.walletAddress !== session.walletAddress
      || access.data.network !== session.network || !access.data.roles.includes(warehouseOperatorRole)) {
    return <div className="bb-warehouse-panel bb-warehouse-alert" role="alert">当前钱包的仓库权限发生变化，请重新签名登录。</div>;
  }

  return <WarehouseSeriesWorkspace token={session.token} queryScope={["blind-box-warehouse", session.walletAddress, session.network, session.expiresAt]}
    onAuthError={onAuthError} />;
}

/**
 * 浏览系列列表，打开新建草稿或已有系列。 / Lists releases and opens a new draft or existing release.
 * @param props 通过验证的钱包作用域和权限处理。 / Verified wallet scope and access handler.
 * @returns 盲盒系列导航和当前工作区。 / Release navigation and selected workspace.
 */
function WarehouseSeriesWorkspace({ token, queryScope, onAuthError }: WarehousePanelScope) {
  /** null 为未选，new 为新建，其余为系列 UUID。 / null is unselected, new creates, and other values are release UUIDs. */
  const [current, setCurrent] = useState<string | null>(null);
  const [status, setStatus] = useState<WarehouseBlindBoxSeriesStatus | "">("");
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: [...queryScope, "list", page, status],
    queryFn: ({ signal }) => listWarehouseBlindBoxSeries(token, { page, size: 10, status: status || undefined }, signal),
    retry: false,
  });
  useWarehouseRequestError(list.error, onAuthError);

  return (
    <div className="bb-warehouse-layout">
      <aside className="bb-warehouse-panel bb-warehouse-selector" aria-label="系列列表">
        <div className="bb-warehouse-panel-heading">
          <h2>盲盒系列</h2>
          <button className="bb-warehouse-primary" type="button" onClick={() => setCurrent("new")}>新建系列</button>
        </div>
        <label>发售状态
          <select value={status} onChange={(event) => {
            setStatus(event.target.value as WarehouseBlindBoxSeriesStatus | "");
            setPage(1);
          }}>
            <option value="">全部</option>
            {Object.entries(seriesLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {list.isPending && <p role="status">正在加载系列…</p>}
        {list.isError && <WarehouseRequestError error={list.error} retry={() => void list.refetch()} />}
        {list.isSuccess && (
          <>
            {list.data.items.length === 0 ? <p className="bb-warehouse-empty">当前筛选没有系列。</p> : (
              <ul className="bb-warehouse-series-list">
                {list.data.items.map((row) => (
                  <li key={row.seriesId}>
                    <button type="button" aria-pressed={current === row.seriesId} onClick={() => setCurrent(row.seriesId)}>
                      <strong>{row.title}</strong>
                      <span>{seriesLabels[row.status]} · {formatLamports(row.priceLamports)} SOL</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <WarehousePagination page={list.data.page} size={list.data.size} total={list.data.total} setPage={setPage} />
          </>
        )}
      </aside>
      {current === "new" ? (
        <WarehouseNewDraft token={token} queryScope={queryScope} onAuthError={onAuthError} onCreated={(seriesId) => {
          setStatus("");
          setPage(1);
          setCurrent(seriesId);
        }} />
      ) : current ? (
        <BlindBoxWarehouseSeries key={current} token={token} queryScope={queryScope} onAuthError={onAuthError} seriesId={current} />
      ) : (
        <div className="bb-warehouse-panel bb-warehouse-unselected"><p>从列表选择一个系列，或新建系列草稿。</p></div>
      )}
    </div>
  );
}

/**
 * 创建系列后自动打开草稿。收款公钥由后端按会话网络填写。 / Opens a newly created draft. The backend selects its treasury for the session network.
 * @param props 当前会话以及聚焦新系列的回调。 / Active session and callback to focus the new release.
 * @returns 新草稿表单。 / New draft form.
 */
function WarehouseNewDraft({ token, queryScope, onAuthError, onCreated }: WarehousePanelScope & { onCreated(seriesId: string): void }) {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: (request: CreateWarehouseBlindBoxSeriesRequest) => createWarehouseBlindBoxSeries(token, request),
    onError: onAuthError,
    onSuccess: async (series) => {
      await client.invalidateQueries({ queryKey: [...queryScope, "list"] });
      onCreated(series.seriesId);
    },
  });

  return (
    <section className="bb-warehouse-panel">
      <div className="bb-warehouse-panel-heading">
        <div><h2>新建系列</h2><p>草稿仅库管员可见。保存后可以开始配置奖池。</p></div>
      </div>
      <BlindBoxWarehouseSeriesForm pending={mutation.isPending} error={mutation.error} onSave={mutation.mutate} />
    </section>
  );
}
