import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { previewWarehouseBlindBoxSeries } from "../../features/blind-box-warehouse/api/previewWarehouseBlindBoxSeries";
import type { PreviewWarehouseBlindBoxSeriesResponse } from "../../features/blind-box-warehouse/api/previewWarehouseBlindBoxSeries";
import { formatLamports } from "../../shared/format/formatLamports";
import { rarityLabels, useWarehouseRequestError, WarehouseRequestError } from "./BlindBoxWarehouseUi";
import type { WarehousePanelScope } from "./BlindBoxWarehouseUi";

/** 将上架校验的原因变为库管员可处理的提示。 / Maps publication blockers to a warehouse action. */
const blockers: Record<string, string> = {
  BLIND_BOX_EMPTY_POOL: "先新增款式，再登记可发售的实物。",
  BLIND_BOX_EMPTY_VARIANT: "有款式尚未登记实物。请为每款补齐库存，或移除未使用的款式。",
  BLIND_BOX_INELIGIBLE_ITEM: "有实物已离库、已分配或已绑定 NFT。请到实物库存核对。",
};

/** 发布时显示后端决定的公开快照，后台仍检查最新库存。 / Shows the backend's public snapshot while publication rechecks current stock. */
interface PreviewProps extends WarehousePanelScope {
  /** 需要复核的草稿 UUID。 / Draft UUID to review. */
  seriesId: string;
  /** 发布请求是否仍在处理。 / Whether the publish request is pending. */
  publishing: boolean;
  /** 已提交发布后收到的错误。 / Error from a submitted publish request. */
  publishError: unknown;
  /** 提交当前系列发布请求。 / Submits publication of the current release. */
  onPublish(): void;
}

/**
 * 核对发布后可见的售价、库存、款式和概率。 / Reviews the price, stock, variants, and odds that buyers will see.
 * @param props 当前草稿、仓库会话与发布动作。 / Current draft, warehouse session, and publication action.
 * @returns 后端公开预览、阻塞原因和确认入口。 / Public preview, release blockers, and confirmation controls.
 */
export function BlindBoxWarehousePreview({ token, queryScope, onAuthError, seriesId, publishing, publishError, onPublish }: PreviewProps) {
  // 确认与当前响应绑定。售价或库存变化后，需要再次核对。 / Acknowledgment applies to this response and resets when terms or stock change.
  const [reviewed, setReviewed] = useState<PreviewWarehouseBlindBoxSeriesResponse | null>(null);
  const preview = useQuery({
    queryKey: [...queryScope, "preview", seriesId],
    queryFn: ({ signal }) => previewWarehouseBlindBoxSeries(token, seriesId, signal),
    retry: false,
    refetchOnMount: "always",
  });
  useWarehouseRequestError(preview.error, onAuthError);

  if (preview.isPending) return <p role="status">正在复核发售资料与在库实物…</p>;
  if (preview.isError) return <WarehouseRequestError error={preview.error} retry={() => void preview.refetch()} />;

  const { series, publishable, blockingCodes } = preview.data;
  return (
    <section className="bb-warehouse-panel">
      <div className="bb-warehouse-panel-heading">
        <div>
          <h3>发布复核</h3>
          <p>以下内容会展示给买家。发布后售价、入池实物和初始概率将锁定。</p>
        </div>
        <button type="button" disabled={preview.isFetching || publishing} onClick={() => void preview.refetch()}>刷新复核</button>
      </div>
      <div className="bb-warehouse-preview-card">
        <h4>{series.title}</h4>
        {series.description && <p>{series.description}</p>}
        <dl className="bb-warehouse-metrics">
          <div><dt>售价</dt><dd>{formatLamports(series.priceLamports)} SOL</dd></div>
          <div><dt>发售总数</dt><dd>{series.initialTotal} 盒</dd></div>
        </dl>
      </div>
      {series.variants.length > 0 && (
        <ul className="bb-warehouse-list">
          {series.variants.map((entry) => {
            // 概率来自库存分子与总量，标签旁显示精确件数以便复核。 / Show exact counts alongside odds derived from stock.
            const chance = series.initialTotal > 0
              ? (entry.initialQuantity / series.initialTotal).toLocaleString("zh-CN", {
                style: "percent",
                maximumFractionDigits: 4,
              })
              : "—";
            return (
              <li className="bb-warehouse-row" key={entry.variantId}>
                <div><strong>{entry.title}</strong><p>{rarityLabels[entry.rarity]}</p></div>
                <span>{chance} · {entry.initialQuantity} 件</span>
              </li>
            );
          })}
        </ul>
      )}
      {blockingCodes.length > 0 && (
        <div className="bb-warehouse-alert" role="status">
          <strong>发布前需要处理</strong>
          <ul>
            {blockingCodes.map((code) => <li key={code}>{blockers[code] ?? "有一项发布条件未满足，请刷新并检查库存。"}</li>)}
          </ul>
        </div>
      )}
      {Boolean(publishError) && <WarehouseRequestError error={publishError} />}
      {publishable && (
        <label className="bb-warehouse-check">
          <input type="checkbox" checked={reviewed === preview.data} disabled={publishing || preview.isFetching}
            onChange={(event) => setReviewed(event.target.checked ? preview.data : null)} />
          已核对售价、实物件数和各款初始概率
        </label>
      )}
      <div className="bb-warehouse-actions">
        <button type="button" className="bb-warehouse-primary"
          disabled={!publishable || reviewed !== preview.data || preview.isFetching || publishing}
          onClick={onPublish}>
          {publishing ? "正在发布…" : "发布系列"}
        </button>
      </div>
    </section>
  );
}
