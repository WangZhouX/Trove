import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { listMarketListings } from "../../features/market/api/listMarketListings";
import { marketCategoryLabels } from "../../features/market/marketTypes";
import type { MarketCategory, MarketListing, MarketSort } from "../../features/market/marketTypes";
import { appConfig } from "../../shared/config/appConfig";
import { formatLamports } from "../../shared/format/formatLamports";
import { ApiError } from "../../shared/http/apiFetch";
import { MarketCover } from "./MarketCover";
import { MarketPagination } from "./MarketPagination";
import "./styles/market.css";

/** 支持的市场筛选、本页数量及排序标签。 / Displayed filters, page size, and sort labels. */
const categories = [
  { value: "ALL", label: "全部" },
  { value: "CARD", label: "收藏卡" },
  { value: "TOY", label: "潮玩" },
] as const;
type MarketFilter = MarketCategory | "ALL";
const pageSize = 12;
const sorts: Record<MarketSort, string> = {
  NEWEST: "最近更新",
  PRICE_ASC: "价格从低到高",
  PRICE_DESC: "价格从高到低",
};

/**
 * 渲染可直接访问和分享的真实市场列表。 / Renders the live, shareable marketplace listing.
 * @returns 含分类、排序、分页与查询状态的市场页面。 / Market page with filters, sorting, paging, and query states.
 */
export function MarketPage() {
  // 筛选和页面位置放进 URL，进详情后能回到同一列表。 / Keep filters and page in the URL when navigating to item details.
  const [searchParams, setSearchParams] = useSearchParams();
  const { search } = useLocation();
  const catalogHeading = useRef<HTMLHeadingElement>(null);
  const categoryParam = searchParams.get("category");
  const category = categoryParam === "CARD" || categoryParam === "TOY" ? categoryParam : "ALL";
  const sortParam = searchParams.get("sort");
  const sort = sortParam === "PRICE_ASC" || sortParam === "PRICE_DESC" ? sortParam : "NEWEST";
  const pageParam = Number(searchParams.get("page"));
  // 服务端页码为正 int，缺失、非整数和超出范围统一回到第一页。 / The server uses positive int pages; default invalid inputs to page one.
  const page = Number.isInteger(pageParam) && pageParam > 0 && pageParam <= 2_147_483_647 ? pageParam : 1;

  const listing = useQuery({
    queryKey: ["market-listings", appConfig.network, category, sort, page],
    queryFn: ({ signal }) => listMarketListings({
      network: appConfig.network,
      category: category === "ALL" ? undefined : category,
      sort,
      page,
      size: pageSize,
    }, signal),
    retry: false,
    staleTime: 15_000,
  });

  /**
   * 保存筛选状态，换品类或排序后从第一页查询。 / Store filter state and return to page one on filter changes.
   * @param nextCategory 用户选择的品类。 / Category selected by the user.
   * @param nextSort 用户选择的排序。 / Sort selected by the user.
   * @param nextPage 目标页码，默认第 1 页。 / Target page, defaulting to page one.
   */
  function browse(nextCategory: MarketFilter, nextSort: MarketSort, nextPage = 1) {
    const next = new URLSearchParams();
    if (nextCategory !== "ALL") next.set("category", nextCategory);
    if (nextSort !== "NEWEST") next.set("sort", nextSort);
    if (nextPage > 1) next.set("page", String(nextPage));
    setSearchParams(next);
  }

  return (
    <div className="trove-market">
      <section className="market-hero" aria-labelledby="market-title">
        <div className="market-hero__content">
          <h1 id="market-title">实体收藏品市场</h1>
          <p>选购收藏卡与潮玩。实物由仓库验收保管，持有对应 NFT 即可继续转售或申请兑换。</p>
          <Link className="market-button market-button--accent" to="/blind-box">
            逛盲盒系列 <span aria-hidden="true">↗</span>
          </Link>
        </div>
        <button type="button" className="market-hero__category" aria-label="浏览收藏卡" onClick={() => {
          browse("CARD", sort);
          catalogHeading.current?.focus();
        }}>
          <span>浏览收藏卡 <span aria-hidden="true">→</span></span>
        </button>
      </section>

      <section className="market-catalog" aria-labelledby="market-catalog-title">
        <div className="market-catalog__heading">
          <h2 id="market-catalog-title" ref={catalogHeading} tabIndex={-1}>在售藏品</h2>
          {listing.isSuccess ? <span className="market-catalog__count">{listing.data.total} 件</span> : null}
        </div>
        <div className="market-toolbar">
          <div className="market-filters" role="group" aria-label="藏品品类">
            {categories.map(({ value, label }) => (
              <button key={value} className="market-filter" type="button" aria-pressed={category === value}
                onClick={() => browse(value, sort)}>
                {label}
              </button>
            ))}
          </div>
          <label className="market-sort">
            <span>排序</span>
            <select value={sort} onChange={(event) => browse(category, event.target.value as MarketSort)}>
              {Object.entries(sorts).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
          </label>
        </div>
        <div aria-busy={listing.isFetching}>
          {listing.isPending ? <p className="market-state" role="status">正在加载市场挂单…</p> : null}
          {listing.isError ? (
            <div className="market-state market-state--error">
              <p role="alert">{listing.error instanceof ApiError ? listing.error.message : "市场加载失败，请稍后重试。"}</p>
              <button className="market-button market-button--plain" type="button"
                disabled={listing.isFetching} onClick={() => void listing.refetch()}>重试</button>
            </div>
          ) : null}
          {listing.isSuccess && listing.data.items.length === 0 ? (
            <div className="market-state">
              <h3>{page > 1 ? "本页暂无在售藏品" : category === "ALL" ? "暂时没有在售藏品" : "这个品类暂时没有在售藏品"}</h3>
              {page > 1 || category !== "ALL" ? (
                <button className="market-button market-button--plain" type="button"
                  onClick={() => browse("ALL", sort)}>查看全部藏品</button>
              ) : <p>寄存的实物完成验收、铸造并挂售后，会出现在这里。</p>}
            </div>
          ) : null}
          {listing.isSuccess && listing.data.items.length > 0 ? (
            <ul className="market-list">
              {listing.data.items.map((item) => <MarketTile listing={item} marketSearch={search} key={item.itemId} />)}
            </ul>
          ) : null}
        </div>
        {listing.isSuccess ? (
          <MarketPagination page={page} size={pageSize} total={listing.data.total} label="市场分页"
            onPageChange={(nextPage) => browse(category, sort, nextPage)} />
        ) : null}
      </section>
    </div>
  );
}

/**
 * 展示一件已索引挂单，把当前筛选位置传入详情的返回入口。
 * Shows an indexed listing and passes the current filters to the item view's back action.
 * @param props 在售藏品及市场 URL 中的筛选参数。 / Active collectible and market URL filter parameters.
 * @returns 可打开详情的挂单卡片。 / Linked listing card.
 */
function MarketTile({ listing, marketSearch }: { listing: MarketListing; marketSearch: string }) {
  return (
    <li>
      <Link className="market-tile" to={`/market/${encodeURIComponent(listing.itemId)}`} state={{ marketSearch }}>
        <MarketCover title={listing.title} coverUri={listing.coverUri} />
        <div className="market-tile__body">
          <span className="market-category">{marketCategoryLabels[listing.category]}</span>
          <h3>{listing.title}</h3>
          <p>{listing.verifiedCondition}</p>
          <strong className="market-price">{formatLamports(listing.priceLamports)} <small>SOL</small></strong>
        </div>
      </Link>
    </li>
  );
}
