import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { getMarketItem } from "../../features/market/api/getMarketItem";
import { listMarketItemSales } from "../../features/market/api/listMarketItemSales";
import type { MarketItemSale } from "../../features/market/api/listMarketItemSales";
import { marketCategoryLabels } from "../../features/market/marketTypes";
import type { MarketListing } from "../../features/market/marketTypes";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { appConfig } from "../../shared/config/appConfig";
import { formatLamports } from "../../shared/format/formatLamports";
import { ApiError } from "../../shared/http/apiFetch";
import { MarketCover } from "./MarketCover";
import { MarketPagination } from "./MarketPagination";
import "./styles/market.css";

/** 成交分页大小及本地显示格式。 / Sale page size and localized timestamps. */
const salesPageSize = 10;
const dateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

/**
 * 根据藏品路由加载当前网络的公开详情。 / Loads public item details on the current network from the route.
 * @returns 藏品详情和分页成交记录。 / Collectible details and paginated sales.
 */
export function ItemDetailPage() {
  const { itemId } = useParams<{ itemId: string }>();
  const { state } = useLocation();
  const fromCollection = state?.fromCollection === true;
  const marketSearch = typeof state?.marketSearch === "string" ? state.marketSearch : "";
  return (
    <div className="trove-market">
      <Link className="market-back" to={fromCollection ? "/collection" : { pathname: "/market", search: marketSearch }}>
        <span aria-hidden="true">←</span> {fromCollection ? "返回我的收藏" : "返回市场"}
      </Link>
      {itemId ? (
        <ItemDetail key={itemId} itemId={itemId} />
      ) : (
        <div className="market-state"><h1>未找到藏品</h1></div>
      )}
    </div>
  );
}

/**
 * 查询单件藏品并在 ID 变化时重新建立报价和记录状态。 / Reads a single item and resets quote and history when its ID changes.
 * @param props 当前仓库实物编号。 / Current warehouse item ID.
 * @returns 详情查询状态或实物与交易资料。 / Query state or the physical and trading details.
 */
function ItemDetail({ itemId }: { itemId: string }) {
  const item = useQuery({
    queryKey: ["market-item", appConfig.network, itemId],
    queryFn: ({ signal }) => getMarketItem({ network: appConfig.network, itemId }, signal),
    retry: false,
  });

  if (item.isPending) return <p className="market-state" role="status">正在加载藏品详情…</p>;
  if (item.isError) {
    const missing = item.error instanceof ApiError && item.error.status === 404;
    return (
      <section className="market-state market-state--error">
        <h1>{missing ? "未找到藏品" : "藏品详情加载失败"}</h1>
        <p role="alert">{item.error instanceof ApiError ? item.error.message : "请检查网络后重试。"}</p>
        {missing ? (
          <Link className="market-button market-button--plain" to="/market">浏览市场</Link>
        ) : (
          <button className="market-button market-button--plain" type="button"
            disabled={item.isFetching} onClick={() => void item.refetch()}>重试</button>
        )}
      </section>
    );
  }

  const detail = item.data;
  const inVault = detail.custodyState === "IN_VAULT";
  const listing = inVault ? detail.activeListing : null;
  return (
    <>
      <section className="market-detail" aria-labelledby="market-detail-title">
        <MarketCover title={detail.title} coverUri={detail.coverUri} priority />
        <div className="market-detail__body">
          <header className="market-detail__heading">
            <span className="market-category">{marketCategoryLabels[detail.category]}</span>
            <h1 id="market-detail-title">{detail.title}</h1>
            <p>{detail.verifiedCondition}</p>
          </header>
          <dl className="market-specs">
            <div><dt>实物状态</dt><dd>{inVault ? "仓库保管中" : "实物已出库"}</dd></div>
            <div><dt>实物编号</dt><dd><code>{detail.itemId}</code></dd></div>
          </dl>
          <details className="market-record">
            <summary>链上记录</summary>
            <dl className="market-specs market-specs--stack">
              <div><dt>NFT Mint</dt><dd><code>{detail.mintAddress}</code></dd></div>
              <div><dt>实物记录地址</dt><dd><code>{detail.itemRecordAddress}</code></dd></div>
              <div><dt>集合 Mint</dt><dd><code>{detail.collectionMintAddress}</code></dd></div>
            </dl>
          </details>
          {listing ? (
            <ActiveQuote key={`${listing.listingAddress}:${listing.revision}:${listing.priceLamports}`} listing={listing} />
          ) : (
            <p className="market-quote__unavailable">{inVault ? "当前没有有效挂单。" : "实物已出库，暂不可购买。"}</p>
          )}
        </div>
      </section>
      <ItemSales itemId={detail.itemId} />
    </>
  );
}

/**
 * 显示后端的当前有效报价及购买预览，不发起签名。 / Shows the current backend quote and a purchase preview without starting signing.
 * @param props 后端确认的有效挂单。 / Active listing returned by the backend.
 * @returns 当前报价、卖家和适用的下一步。 / Current quote, seller, and applicable next step.
 */
function ActiveQuote({ listing }: { listing: MarketListing }) {
  const { session } = useWalletAuth();
  const isSeller = session?.walletAddress === listing.sellerWallet;
  return (
    <section className="market-quote" aria-labelledby="market-quote-heading">
      <h2 id="market-quote-heading">当前报价</h2>
      <strong className="market-price market-price--large">{formatLamports(listing.priceLamports)} <small>SOL</small></strong>
      <dl className="market-specs market-specs--stack">
        <div><dt>卖家钱包</dt><dd><code>{listing.sellerWallet}</code></dd></div>
      </dl>
      {isSeller ? (
        <Link className="market-button market-button--main" to="/collection">在我的收藏查看挂单</Link>
      ) : (
        <details className="market-quote__preview">
          <summary>预览购买</summary>
          <dl className="market-specs market-specs--stack">
            <div><dt>付款钱包</dt><dd>{session ? <code>{session.walletAddress}</code> : "登录后可核对"}</dd></div>
            <div><dt>挂单号 / 版本</dt><dd>{listing.listingNo} / {listing.revision}</dd></div>
            <div><dt>网络费用</dt><dd>签名前由钱包确认</dd></div>
          </dl>
          <p>链上购买待接入。此处可核对报价，签名和付款将在交易开放后进行。</p>
        </details>
      )}
    </section>
  );
}

/**
 * 分页展示已索引的首售和转售。 / Pages indexed primary and resale records.
 * @param props 该藏品的实物 UUID。 / Collectible's physical item UUID.
 * @returns 记录列表及加载、失败和空状态。 / Sale list and loading, failure, and empty states.
 */
function ItemSales({ itemId }: { itemId: string }) {
  const [page, setPage] = useState(1);
  const { session } = useWalletAuth();
  const sales = useQuery({
    queryKey: ["market-item-sales", appConfig.network, itemId, page],
    queryFn: ({ signal }) => listMarketItemSales({
      network: appConfig.network,
      itemId,
      page,
      size: salesPageSize,
    }, signal),
    retry: false,
  });
  return (
    <section className="market-sales" aria-labelledby="market-sales-heading">
      <h2 id="market-sales-heading">已确认成交</h2>
      <div aria-busy={sales.isFetching}>
        {sales.isPending ? <p className="market-state" role="status">正在加载成交记录…</p> : null}
        {sales.isError ? (
          <div className="market-state market-state--error">
            <p role="alert">{sales.error instanceof ApiError ? sales.error.message : "成交记录加载失败。"}</p>
            <button className="market-button market-button--plain" type="button"
              disabled={sales.isFetching} onClick={() => void sales.refetch()}>重试</button>
          </div>
        ) : null}
        {sales.isSuccess ? (
          <>
            {sales.data.items.length === 0 ? (
              <p className="market-state">{page === 1 ? "这件藏品暂时没有已确认成交。" : "本页没有成交记录。"}</p>
            ) : (
              <ol className="market-sales__list">
                {sales.data.items.map((sale) => (
                  <SaleRow key={`${sale.signature}:${sale.eventIndex}`} sale={sale} walletAddress={session?.walletAddress} />
                ))}
              </ol>
            )}
            <MarketPagination page={page} size={salesPageSize} total={sales.data.total} label="成交记录分页"
              onPageChange={setPage} />
          </>
        ) : null}
      </div>
    </section>
  );
}

/**
 * 为成交事件显示类型、金额、地址和签名。 / Shows sale type, price, wallet addresses, and signature.
 * @param props 已确认成交及已登录的钱包地址。 / Finalized sale and the signed-in wallet address.
 * @returns 成交记录列表条目。 / Sale history list item.
 */
function SaleRow({ sale, walletAddress }: { sale: MarketItemSale; walletAddress?: string }) {
  const date = sale.blockTime ? new Date(sale.blockTime) : null;
  const hasTime = !!date && !Number.isNaN(date.getTime());
  // 只有本次成交的买卖双方可查看站内回执。 / Only the buyer and seller in this sale can view the in-app receipt.
  const showReceipt = walletAddress === sale.sellerWallet || walletAddress === sale.buyerWallet;
  return (
    <li className="market-sale">
      <div className="market-sale__heading">
        <strong>{sale.saleType === "PRIMARY" ? "首次成交" : "转售"} · 第 {sale.saleNo} 次成交</strong>
        {hasTime ? <time dateTime={sale.blockTime ?? undefined}>{dateTime.format(date)}</time> : null}
        <span className="market-price">{formatLamports(sale.priceLamports)} <small>SOL</small></span>
      </div>
      <dl className="market-specs">
        <div><dt>卖家</dt><dd><code>{sale.sellerWallet}</code></dd></div>
        <div><dt>买家</dt><dd><code>{sale.buyerWallet}</code></dd></div>
        <div className="market-specs__wide">
          <dt>交易签名</dt>
          <dd><code>{sale.signature}</code></dd>
          {showReceipt ? (
            <dd><Link to={`/transactions/${encodeURIComponent(sale.signature)}`}>查看交易回执</Link></dd>
          ) : null}
        </div>
      </dl>
    </li>
  );
}
