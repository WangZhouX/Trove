import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { listBlindBoxSeries } from "../../features/blind-box/api/listBlindBoxSeries";
import { appConfig } from "../../shared/config/appConfig";
import { formatLamports } from "../../shared/format/formatLamports";
import { availabilityLabels, readBlindBoxPage } from "./blindBoxDisplay";
import { BlindBoxCover, BlindBoxPagination, BlindBoxQueryError } from "./BlindBoxUi";
import poster from "./assets/cloud-post-poster.jpg";
import "./styles/blind-box.css";

/** 市场每页的系列数量。 / Number of series per catalog page. */
const pageSize = 9;

/**
 * 查询指定环境中的已发布或已暂停系列。 / Lists published and paused releases in the configured environment.
 * @returns 可公开访问的盲盒市场和查询状态。 / Public blind-box catalog with query feedback.
 */
export function BlindBoxPage() {
  /** 页码保存在链接中，方便返回原列表。 / Store the page in the URL so catalog navigation is reproducible. */
  const [searchParams, setSearchParams] = useSearchParams();
  const page = readBlindBoxPage(searchParams.get("page"));
  const listing = useQuery({
    queryKey: ["blind-box-series", "list", appConfig.network, page],
    queryFn: ({ signal }) => listBlindBoxSeries({ network: appConfig.network, page, size: pageSize }, signal),
    retry: false,
  });

  return (
    <div className="blind-box-page" aria-labelledby="blind-box-title">
      <Link className="blind-box-back" to="/market">← 返回市场</Link>
      <header className="blind-box-hero">
        <div className="blind-box-hero__copy">
          <h1 id="blind-box-title">盲盒市场</h1>
          <p>每盒对应一件由 Trove 仓库验收保管的实物。查看系列库存、发售价格和款式概率。</p>
          <Link className="blind-box-button blind-box-button--accent" to="/blind-box/orders">我的盲盒订单</Link>
        </div>
        <img className="blind-box-hero__photo" src={poster} alt="" />
      </header>
      <section className="blind-box-section" aria-labelledby="blind-box-list-title" aria-busy={listing.isFetching}>
        <header className="blind-box-section__heading">
          <h2 id="blind-box-list-title">已公开系列</h2>
          {listing.isSuccess && <span>{listing.data.total} 个系列</span>}
        </header>
        {listing.isPending && <p className="blind-box-state" role="status">正在加载盲盒系列…</p>}
        {listing.isError && (
          <BlindBoxQueryError error={listing.error} fetching={listing.isFetching}
            fallback="盲盒系列加载失败，请稍后重试。" retry={() => void listing.refetch()} />
        )}
        {listing.isSuccess && listing.data.items.length === 0 && (
          <p className="blind-box-state">{page === 1 ? "暂无公开系列。" : "这一页暂无系列。"}</p>
        )}
        {listing.isSuccess && listing.data.items.length > 0 && (
          <ul className="blind-box-grid">
            {listing.data.items.map((series) => (
              <li className="blind-box-card" key={series.seriesId}>
                <BlindBoxCover uri={series.publicCoverUri} alt={`${series.title}封面`} />
                <div className="blind-box-card__body">
                  <div className="blind-box-card__heading">
                    <h3>{series.title}</h3>
                    <span className="blind-box-badge" data-available={series.availability === "AVAILABLE"}>
                      {availabilityLabels[series.availability]}
                    </span>
                  </div>
                  {series.description && <p className="blind-box-card__description">{series.description}</p>}
                  <p className="blind-box-price">{formatLamports(series.priceLamports)} <small>SOL / 盒</small></p>
                  <p className="blind-box-stock">当前库存 {series.availableCount} / {series.initialTotal} 盒</p>
                  <Link className="blind-box-button blind-box-button--plain"
                    to={`/blind-box/series/${series.seriesId}`} aria-label={`查看 ${series.title}`}>
                    查看系列 <span aria-hidden="true">→</span>
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
        {listing.isSuccess && (
          <BlindBoxPagination page={page} size={pageSize} total={listing.data.total} label="盲盒系列分页"
            onPageChange={(next) => setSearchParams(next === 1 ? {} : { page: String(next) })} />
        )}
      </section>
    </div>
  );
}
