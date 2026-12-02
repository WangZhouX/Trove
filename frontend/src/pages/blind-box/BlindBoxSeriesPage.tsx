import { skipToken, useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { getBlindBoxSeries } from "../../features/blind-box/api/getBlindBoxSeries";
import { appConfig } from "../../shared/config/appConfig";
import { formatLamports } from "../../shared/format/formatLamports";
import { availabilityLabels, formatBlindBoxProbability, rarityLabels } from "./blindBoxDisplay";
import { BlindBoxCover, BlindBoxQueryError } from "./BlindBoxUi";
import "./styles/blind-box.css";

/**
 * 展示已公开系列、库存和发售时的款式分布。 / Shows a public release, stock, and launch odds by variant.
 * @returns 公共详情、加载中或不可访问状态。 / Public detail, loading, or unavailable state.
 */
export function BlindBoxSeriesPage() {
  /** 详情查询和公开系列列表使用同一环境。 / Use the same environment as the public catalog. */
  const { seriesId } = useParams<"seriesId">();
  const detail = useQuery({
    queryKey: ["blind-box-series", "detail", appConfig.network, seriesId],
    queryFn: seriesId ? ({ signal }) => getBlindBoxSeries({ network: appConfig.network, seriesId }, signal) : skipToken,
    retry: false,
  });
  const series = detail.data;

  return (
    <div className="blind-box-page" aria-labelledby="blind-box-series-title">
      <Link className="blind-box-back" to="/blind-box">← 返回盲盒市场</Link>
      {!series && <h1 id="blind-box-series-title">盲盒系列</h1>}
      {detail.isPending && <p className="blind-box-state" role="status">正在加载盲盒系列…</p>}
      {detail.isError && (
        <BlindBoxQueryError error={detail.error} fetching={detail.isFetching}
          missing="这个系列暂不可查看。" fallback="系列详情加载失败，请稍后重试。" retry={() => void detail.refetch()} />
      )}
      {series && (
        <>
          <header className="blind-box-hero blind-box-hero--detail">
            <div className="blind-box-hero__copy">
              <span className="blind-box-badge" data-available={series.availability === "AVAILABLE"}>
                {availabilityLabels[series.availability]}
              </span>
              <h1 id="blind-box-series-title">{series.title}</h1>
              {series.description && <p>{series.description}</p>}
              <dl className="blind-box-facts">
                <div><dt>每盒价格</dt><dd>{formatLamports(series.priceLamports)} <small>SOL</small></dd></div>
                <div><dt>当前库存</dt><dd>{series.availableCount} / {series.initialTotal} <small>盒</small></dd></div>
              </dl>
              <div className="blind-box-detail-actions">
                <p>盲盒购买暂未开放。</p>
                <Link className="blind-box-button blind-box-button--accent" to="/blind-box/orders">我的盲盒订单</Link>
              </div>
            </div>
            <BlindBoxCover uri={series.publicCoverUri} alt={`${series.title}封面`} priority />
          </header>
          <section className="blind-box-section" aria-labelledby="blind-box-variants-title">
            <header className="blind-box-section__heading">
              <h2 id="blind-box-variants-title">款式与初始概率</h2>
              <span>{series.variants.length} 款</span>
            </header>
            <p className="blind-box-section__note">初始概率按发售时的实物件数计算。</p>
            {series.variants.length === 0 ? (
              <p className="blind-box-state">暂无公开款式。</p>
            ) : (
              <ul className="blind-box-grid blind-box-grid--variants">
                {series.variants.map((variant) => (
                  <li className="blind-box-card" key={variant.variantId}>
                    {/* 仅使用接口已公开的名称和图片，隐藏款的真实资料留待开盒。 / Render only the public title and image; secret prize details stay concealed until reveal. */}
                    <BlindBoxCover uri={variant.publicImageUri} alt={variant.title}
                      fallback={variant.rarity === "SECRET" ? "隐藏款 · 开盒揭晓" : "暂无款式图片"} />
                    <div className="blind-box-card__body">
                      <div className="blind-box-card__heading">
                        <h3>{variant.title}</h3>
                        <span className="blind-box-badge">{rarityLabels[variant.rarity]}</span>
                      </div>
                      <p className="blind-box-stock">
                        初始概率 {formatBlindBoxProbability(variant.initialQuantity, series.initialTotal)} · 共 {variant.initialQuantity} 件
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
