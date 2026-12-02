import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import type { CreateWarehouseBlindBoxSeriesRequest } from "../../features/blind-box-warehouse/api/createWarehouseBlindBoxSeries";
import { getWarehouseBlindBoxSeries } from "../../features/blind-box-warehouse/api/getWarehouseBlindBoxSeries";
import { listWarehouseBlindBoxVariants } from "../../features/blind-box-warehouse/api/listWarehouseBlindBoxVariants";
import { pauseWarehouseBlindBoxSeries } from "../../features/blind-box-warehouse/api/pauseWarehouseBlindBoxSeries";
import { publishWarehouseBlindBoxSeries } from "../../features/blind-box-warehouse/api/publishWarehouseBlindBoxSeries";
import { resumeWarehouseBlindBoxSeries } from "../../features/blind-box-warehouse/api/resumeWarehouseBlindBoxSeries";
import { updateWarehouseBlindBoxSeries } from "../../features/blind-box-warehouse/api/updateWarehouseBlindBoxSeries";
import { formatLamports } from "../../shared/format/formatLamports";
import { BlindBoxWarehouseInventory } from "./BlindBoxWarehouseInventory";
import { BlindBoxWarehouseOrders } from "./BlindBoxWarehouseOrders";
import { BlindBoxWarehousePreview } from "./BlindBoxWarehousePreview";
import { BlindBoxWarehouseSeriesForm } from "./BlindBoxWarehouseSeriesForm";
import { seriesLabels, useWarehouseRequestError, WarehouseRequestError } from "./BlindBoxWarehouseUi";
import type { WarehousePanelScope } from "./BlindBoxWarehouseUi";
import { BlindBoxWarehouseVariants } from "./BlindBoxWarehouseVariants";

/** 已登录工作台中可查看的系列区域。 / Areas available within the signed-in release workspace. */
const seriesSections = {
  overview: "系列资料",
  variants: "款式",
  inventory: "实物库存",
  preview: "发布复核",
  orders: "系列订单",
} as const;

/** 系列区域标识，不依赖显示语言。 / Release area identifiers independent of labels. */
type SeriesSection = keyof typeof seriesSections;

/** 保存草稿及发售状态操作的输入。 / Inputs for draft edits and sale transitions. */
type SeriesAction =
  | { kind: "save"; request: CreateWarehouseBlindBoxSeriesRequest }
  | { kind: "publish" | "pause" | "resume" };

/** 单个系列及其缓存和访问权限。 / One release, its cache scope, and access rights. */
interface SeriesWorkspaceProps extends WarehousePanelScope {
  /** 当前查看的系列 UUID。 / UUID of the open release. */
  seriesId: string;
}

/**
 * 展示一个系列的完整奖池工作流，草稿才可编辑实物。 / Shows one release workflow, with stock edits limited to drafts.
 * @param props 当前仓库会话、缓存作用域和系列 UUID。 / Current warehouse session, cache scope, and release UUID.
 * @returns 系列摘要、相应工作区及发售状态操作。 / Release summary, active workspace, and sale-state operations.
 */
export function BlindBoxWarehouseSeries({ token, queryScope, onAuthError, seriesId }: SeriesWorkspaceProps) {
  const client = useQueryClient();
  const [section, setSection] = useState<SeriesSection>("overview");
  const [notice, setNotice] = useState("");
  const summary = useQuery({
    queryKey: [...queryScope, "detail", seriesId],
    queryFn: ({ signal }) => getWarehouseBlindBoxSeries(token, seriesId, signal),
    retry: false,
  });
  const variants = useQuery({
    queryKey: [...queryScope, "variants", seriesId],
    queryFn: ({ signal }) => listWarehouseBlindBoxVariants(token, seriesId, signal),
    enabled: summary.isSuccess && (section === "variants" || section === "inventory"),
    retry: false,
  });
  useWarehouseRequestError(summary.error ?? variants.error, onAuthError);

  /** 草稿修改后刷新清单、详情、每款件数和公开复核。 / Refreshes list, details, counts, and publication review after draft edits. */
  async function refreshSeries() {
    await Promise.all([
      client.invalidateQueries({ queryKey: [...queryScope, "list"] }),
      client.invalidateQueries({ queryKey: [...queryScope, "detail", seriesId] }),
      client.invalidateQueries({ queryKey: [...queryScope, "variants", seriesId] }),
      client.invalidateQueries({ queryKey: [...queryScope, "preview", seriesId] }),
    ]);
  }

  const mutation = useMutation({
    mutationFn: (action: SeriesAction) => {
      switch (action.kind) {
        case "save":
          return updateWarehouseBlindBoxSeries(token, seriesId, action.request);
        case "publish":
          return publishWarehouseBlindBoxSeries(token, seriesId);
        case "pause":
          return pauseWarehouseBlindBoxSeries(token, seriesId);
        case "resume":
          return resumeWarehouseBlindBoxSeries(token, seriesId);
      }
    },
    onError: onAuthError,
    onSuccess: async (_result, action) => {
      // 发布结束后返回系列资料。复核仅服务草稿，因此离开后再刷新查询。 / Leave draft-only review before invalidating after publication.
      if (action.kind === "publish") setSection("overview");
      setNotice({
        save: "系列资料已保存。",
        publish: "系列已发布，买家可以在盲盒市场看到它。",
        pause: "发售已暂停。",
        resume: "发售已恢复。",
      }[action.kind]);
      await Promise.all([
        refreshSeries(),
        action.kind !== "save" && client.invalidateQueries({ queryKey: ["blind-box-series"] }),
      ]);
    },
  });

  /**
   * 清除上次提交的消息并执行当前状态动作。 / Clears prior feedback and starts the requested action.
   * @param action 当前系列的保存、发布、暂停或恢复动作。 / Save, publish, pause, or resume action for this release.
   */
  function execute(action: SeriesAction) {
    if (mutation.isPending) return;
    setNotice("");
    mutation.mutate(action);
  }

  /**
   * 切换标签时清理本区域的写入结果。 / Clears action feedback when opening another area.
   * @param next 将展示的区域。 / Area to display.
   */
  function openSection(next: SeriesSection) {
    mutation.reset();
    setNotice("");
    setSection(next);
  }

  if (summary.isPending) return <div className="bb-warehouse-panel"><p role="status">正在加载系列资料…</p></div>;
  if (summary.isError) return <div className="bb-warehouse-panel">
    <WarehouseRequestError error={summary.error} retry={() => void summary.refetch()} />
  </div>;

  const series = summary.data;
  const draft = series.status === "DRAFT";
  // 发布后复核接口不可用，切换状态时自然返回资料区域。 / Review is draft-only, so a published series falls back to its overview.
  const activeSection = section === "preview" && !draft ? "overview" : section;
  const overviewError = mutation.isError && mutation.variables.kind !== "publish" ? mutation.error : null;

  return (
    <div className="bb-warehouse-workspace">
      <section className="bb-warehouse-panel bb-warehouse-summary">
        <div className="bb-warehouse-panel-heading">
          <div><span className={"bb-warehouse-status bb-warehouse-status--" + series.status.toLowerCase()}>{seriesLabels[series.status]}</span>
            <h2>{series.title}</h2></div>
          {!draft && <Link className="bb-warehouse-link" to={"/blind-box/series/" + series.seriesId}>查看买家页面</Link>}
        </div>
        <dl className="bb-warehouse-metrics">
          <div><dt>每盒售价</dt><dd>{formatLamports(series.priceLamports)} SOL</dd></div>
          <div><dt>登记实物</dt><dd>{series.inventoryCount} 件</dd></div>
          {!draft && <div><dt>当前可售</dt><dd>{series.availableCount} 盒</dd></div>}
        </dl>
        <nav className="bb-warehouse-tabs" aria-label="奖池管理区域">
          {(Object.entries(seriesSections) as [SeriesSection, string][]).filter(([value]) => value !== "preview" || draft)
            .map(([value, label]) => (
              <button type="button" key={value} aria-pressed={activeSection === value} disabled={mutation.isPending}
                onClick={() => openSection(value)}>{label}</button>
            ))}
        </nav>
      </section>
      {notice && <p className="bb-warehouse-notice" role="status">{notice}</p>}
      {activeSection === "overview" && (
        <section className="bb-warehouse-panel">
          <div className="bb-warehouse-panel-heading">
            <div>
              <h3>系列资料</h3>
              <p>{draft ? "先核对系列名称与售价，再新增款式和实物。" : "系列已经发布。可暂停或恢复发售。"}</p>
            </div>
          </div>
          {draft ? (
            <BlindBoxWarehouseSeriesForm key={series.updatedAt} series={series} pending={mutation.isPending} error={overviewError}
              onSave={(request) => execute({ kind: "save", request })} />
          ) : (
            <>
              {series.description && <p>{series.description}</p>}
              <dl className="bb-warehouse-metrics">
                <div><dt>初始总数</dt><dd>{series.initialTotal} 盒</dd></div>
                <div><dt>收款公钥</dt><dd>{series.treasuryWallet}</dd></div>
              </dl>
              {overviewError && <WarehouseRequestError error={overviewError} />}
              <div className="bb-warehouse-actions">
                {series.status === "PUBLISHED" ? (
                  <button type="button" disabled={mutation.isPending} onClick={() => execute({ kind: "pause" })}>暂停发售</button>
                ) : (
                  <button type="button" className="bb-warehouse-primary" disabled={mutation.isPending}
                    onClick={() => execute({ kind: "resume" })}>恢复发售</button>
                )}
              </div>
            </>
          )}
        </section>
      )}
      {(activeSection === "variants" || activeSection === "inventory") && variants.isPending && <p role="status">正在加载款式…</p>}
      {(activeSection === "variants" || activeSection === "inventory") && variants.isError
        && <WarehouseRequestError error={variants.error} retry={() => void variants.refetch()} />}
      {activeSection === "variants" && variants.isSuccess && (
        <BlindBoxWarehouseVariants token={token} seriesId={seriesId} variants={variants.data} editable={draft}
          locked={mutation.isPending} onAuthError={onAuthError} onChanged={refreshSeries} />
      )}
      {activeSection === "inventory" && variants.isSuccess && (
        <BlindBoxWarehouseInventory key={seriesId} token={token} seriesId={seriesId}
          variants={variants.data} editable={draft} queryScope={queryScope} locked={mutation.isPending}
          onAuthError={onAuthError} onChanged={refreshSeries} />
      )}
      {activeSection === "preview" && draft && (
        <BlindBoxWarehousePreview token={token} seriesId={seriesId} queryScope={queryScope} onAuthError={onAuthError}
          publishing={mutation.isPending} publishError={mutation.error} onPublish={() => execute({ kind: "publish" })} />
      )}
      {activeSection === "orders" && (
        <BlindBoxWarehouseOrders token={token} seriesId={seriesId} queryScope={queryScope} onAuthError={onAuthError} />
      )}
    </div>
  );
}
