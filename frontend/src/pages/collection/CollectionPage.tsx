import { useState } from "react";
import { Link } from "react-router";
import type { CollectionHolding, CollectionItem } from "../../features/collection/api/getMyCollection";
import { useMyCollection } from "../../features/collection/useMyCollection";
import type { CollectionSession } from "../../features/collection/useMyCollection";
import { listingActionLabels, matchesListingQuote, useListingAction } from "../../features/market/useListingAction";
import type { ListingActionFlow } from "../../features/market/useListingAction";
import type { MarketListing } from "../../features/market/marketTypes";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { formatLamports } from "../../shared/format/formatLamports";
import { CollectionItemCard } from "./CollectionItemCard";
import type { SellerListingAction } from "./CollectionListingActionForm";
import { useCollectionListing } from "./useCollectionListing";
import "./styles/collection.css";

/** 收藏页可按直接持有或托管展示。 / Filter collection items by direct ownership or escrow. */
const collectionFilters = [
  { value: "ALL", label: "全部藏品" },
  { value: "HELD", label: "已持有" },
  { value: "LISTED", label: "出售中" },
] as const;

/**
 * 在收藏目录之外保留待同步交易，即使 NFT 已离开钱包也能恢复。 / Keeps recoverable transactions outside the catalog, including after escrow moves the NFT.
 * @param props.flow 当前钱包的挂售进度和已签名记录。 / Active wallet's listing progress and signed references.
 * @returns 单笔完成回执及可重试的待确认交易。 / A completed receipt and pending confirmation controls.
 */
function CollectionListingProgress({ flow, tradingBusy }: {
  flow: ReturnType<typeof useCollectionListing>;
  /** 卖家改价、撤单或恢复购买时暂不可检查挂售。 / Disable listing checks while changing, cancelling, or recovering a purchase. */
  tradingBusy: boolean;
}) {
  if (!flow.stage && !flow.notice && !flow.receipt && flow.pending.length === 0) return null;

  /** 最终确认的报价以整数转换，回执链接只对 Devnet 开放。 / Convert finalized atomic price exactly; Explorer links target Devnet. */
  const receipt = flow.receipt;

  return (
    <section className="collection-listing-status" aria-label="挂售进度">
      {flow.stage && <p role="status">{flow.stage}</p>}
      {flow.notice && <p role={flow.notice.error ? "alert" : "status"}>{flow.notice.text}</p>}
      {receipt && (
        <div className="collection-listing-ticket">
          <p role="status">挂售已确认，市场报价 {formatLamports(receipt.priceLamports)} SOL。</p>
          <Link to="/market" className="collection-button collection-button--outline">查看市场报价</Link>
          {receipt.network === "devnet" && (
            <a href={`https://explorer.solana.com/tx/${encodeURIComponent(receipt.signature)}?cluster=devnet`}
              target="_blank" rel="noreferrer">查看链上回执</a>
          )}
        </div>
      )}
      {flow.pending.map((entry) => (
        <div key={entry.signature} className="collection-listing-ticket">
          <p>待同步挂售 <code>{entry.signature}</code></p>
          <button type="button" className="collection-button collection-button--outline" disabled={flow.stage !== null || tradingBusy}
            onClick={() => void flow.recheck(entry)}>检查挂售结果</button>
        </div>
      ))}
    </section>
  );
}

/**
 * 展示卖家挂单操作回执。收藏暂时消失或筛选结果变化时仍可恢复交易。
 * Shows seller action receipts and keeps recovery available while a collectible is absent or filtered out.
 * @param props.flow 当前钱包的操作进度、回执与公开待确认签名。 / Current wallet action progress, receipt and public pending signatures.
 * @param props.openingBusy 本页正在准备、签署或确认挂售。 / This page is preparing, signing, or confirming a listing opening.
 * @returns 已确认操作回执或待同步入口。 / Finalized action receipt or pending confirmation controls.
 */
function CollectionActionProgress({ flow, openingBusy }: { flow: ListingActionFlow; openingBusy: boolean }) {
  /** 收藏页保留跨路由的已签名购买恢复入口。 / Collection also restores signed purchases left behind on their details routes. */
  const { stage, notice, receipt, pending } = flow;
  if (!stage && !notice && !receipt && pending.length === 0) return null;

  return (
    <section className="collection-listing-status" aria-label="市场交易进度">
      {stage && <p role="status">{stage}</p>}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
      {receipt && (
        <div className="collection-listing-ticket">
          <p role="status">
            {receipt.action === "CHANGE_PRICE" && (
              receipt.priceLamports === null ? "改价已确认。" : `改价已确认，新报价 ${formatLamports(receipt.priceLamports)} SOL。`
            )}
            {receipt.action === "CANCEL" && "撤单已确认，NFT 已退回钱包。"}
            {receipt.action === "BUY" && "购买已确认，NFT 已进入钱包。"}
          </p>
          <Link to={`/transactions/${encodeURIComponent(receipt.signature)}`}>查看交易回执</Link>
        </div>
      )}
      {pending.map((entry) => (
        <div key={entry.signature} className="collection-listing-ticket">
          <p>待同步{listingActionLabels[entry.action]} <code>{entry.signature}</code></p>
          <button type="button" className="collection-button collection-button--outline" disabled={!!stage || openingBusy}
            onClick={() => void flow.recheck(entry)}>检查{listingActionLabels[entry.action]}结果</button>
        </div>
      ))}
    </section>
  );
}

/**
 * 查询并展示当前钱包的藏品。 / Load and display collectibles for the signed-in wallet.
 * @param props.session 当前有效的钱包会话。 / Current authenticated wallet session.
 * @returns 加载状态、请求反馈或可筛选的收藏。 / Load state, request feedback, or filterable collection.
 */
function SignedInCollection({ session }: { session: CollectionSession }) {
  /** 根据当前钱包的选择过滤已加载藏品。 / Filter loaded collectibles using the active wallet's selection. */
  const [filter, setFilter] = useState<CollectionHolding | "ALL">("ALL");
  const collection = useMyCollection(session);
  /** 只在一张卡片编辑报价，同时保留脱离列表也可核查的链上进度。 / Edit one quote at a time, with progress recoverable outside the catalog. */
  const [selectedListing, setSelectedListing] = useState<string | null>(null);
  /** 只有报价版本未变化的对应卡片继续展示操作面板。 / Keep the matching card open only while its quote revision is unchanged. */
  const [selectedAction, setSelectedAction] = useState<{ listing: MarketListing; action: SellerListingAction } | null>(null);
  const listing = useCollectionListing(session);
  const trade = useListingAction(session);
  const progress = (
    <>
      <CollectionListingProgress flow={listing} tradingBusy={trade.stage !== null} />
      <CollectionActionProgress flow={trade} openingBusy={listing.stage !== null} />
    </>
  );

  /**
   * 切换当前打开的卡片，丢弃旧的未签名交易。 / Switch the open card and discard its old unsigned transaction.
   * @param itemId 刚点击挂售的实物 UUID。 / Custody UUID selected for listing.
   */
  function toggleListing(itemId: string): void {
    listing.discardReview();
    trade.discardReview();
    setSelectedAction(null);
    setSelectedListing((current) => current === itemId ? null : itemId);
  }

  /**
   * 切换另一笔挂单或操作，关闭未签名的旧审核交易。 / Switch the active listing or action and discard the old unsigned review.
   * @param item 卖家当前展示的藏品。 / Collectible currently shown to the seller.
   * @param action 选中的改价或撤单操作。 / Selected price change or cancellation.
   */
  function toggleAction(item: CollectionItem, action: SellerListingAction): void {
    const activeListing = item.activeListing;
    if (!activeListing) return;
    listing.discardReview();
    trade.discardReview();
    setSelectedListing(null);
    setSelectedAction((current) =>
      current && current.action === action && matchesListingQuote(current.listing, activeListing)
        ? null : { listing: activeListing, action });
  }

  if (collection.isPending) {
    return <>
      {progress}
      <section className="collection-state" aria-busy="true"><p role="status">正在查询钱包藏品…</p></section>
    </>;
  }

  if (collection.isError) {
    return (
      <>
        {progress}
        <section className="collection-state" aria-labelledby="collection-error">
          <h2 id="collection-error">暂时无法读取收藏</h2>
          <p role="alert">请稍后重试。钱包持有和市场托管记录会重新核对。</p>
          <button type="button" className="collection-button" disabled={collection.isFetching}
            onClick={() => void collection.refetch()}>
            {collection.isFetching ? "正在查询…" : "重试查询"}
          </button>
        </section>
      </>
    );
  }

  const items = collection.data.items;
  const listedCount = items.filter((item) => item.holding === "LISTED").length;
  const counts = { ALL: items.length, HELD: items.length - listedCount, LISTED: listedCount };
  const shownItems = filter === "ALL" ? items : items.filter((item) => item.holding === filter);

  return (
    <section className="collection-catalog" aria-label="我的藏品">
      {progress}
      <div className="collection-toolbar">
        <div className="collection-filters" aria-label="按持有状态筛选" role="group">
          {collectionFilters.map(({ label, value }) => (
            <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {label} <span>{counts[value]}</span>
            </button>
          ))}
        </div>
        <button type="button" className="collection-button collection-button--outline"
          onClick={() => void collection.refetch()} disabled={collection.isFetching}>
          {collection.isFetching ? "刷新中…" : "刷新收藏"}
        </button>
      </div>

      {items.length === 0 ? (
        <section className="collection-state" aria-labelledby="collection-empty">
          <h2 id="collection-empty">这个钱包还没有 Trove 藏品</h2>
          <p>入库铸造或市场交易完成后，藏品会在这里显示。</p>
          <div className="collection-state__actions">
            <Link className="collection-button" to="/market">浏览市场</Link>
            <Link className="collection-button collection-button--outline" to="/consign">申请寄存</Link>
          </div>
        </section>
      ) : shownItems.length === 0 ? (
        <section className="collection-state" aria-labelledby="collection-filter-empty">
          <h2 id="collection-filter-empty">当前筛选没有藏品</h2>
          <button type="button" className="collection-button collection-button--outline"
            onClick={() => setFilter("ALL")}>查看全部藏品</button>
        </section>
      ) : (
        <ul className="collection-grid">
          {shownItems.map((item) => (
            <li key={`${item.itemId}:${item.holding}:${item.activeListing?.listingAddress ?? ""}:${item.activeListing?.revision ?? ""}`}>
              <CollectionItemCard item={item} sellerWallet={session.walletAddress} flow={listing} trade={trade}
                listingOpen={selectedListing === item.itemId} onToggleListing={toggleListing} onToggleAction={toggleAction}
                activeAction={selectedAction && matchesListingQuote(selectedAction.listing, item.activeListing)
                  ? selectedAction.action : null} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * 收藏页入口，只在钱包签名会话建立后显示用户数据。 / Collection route showing private wallet data only after signed login.
 * @returns 真实收藏列表或钱包登录入口。 / Actual collection or wallet sign-in action.
 */
export function CollectionPage() {
  const { session, stage, signIn } = useWalletAuth();

  return (
    <section className="collection-page" aria-labelledby="collection-title">
      <header className="collection-hero">
        <div>
          <h1 id="collection-title">我的收藏</h1>
          <p>查看钱包里持有的 Trove 藏品，以及正在市场出售的藏品。</p>
        </div>
        <div className="collection-hero__art" aria-hidden="true"><i /><i /></div>
      </header>

      {session ? (
        <SignedInCollection key={`${session.walletAddress}:${session.network}:${session.expiresAt}`} session={session} />
      ) : (
        <section className="collection-state" aria-labelledby="collection-sign-in">
          <h2 id="collection-sign-in">连接钱包后查看收藏</h2>
          <p>用 Phantom 签名登录，读取当前钱包的持有和托管记录。</p>
          <div className="collection-state__actions">
            <button type="button" className="collection-button" disabled={stage !== null} onClick={() => void signIn()}>
              {stage ? "登录中…" : "连接 Phantom"}
            </button>
            <Link to="/market" className="collection-button collection-button--outline">浏览市场</Link>
          </div>
        </section>
      )}
    </section>
  );
}
