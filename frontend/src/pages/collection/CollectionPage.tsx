import { useState } from "react";
import { Link } from "react-router";
import type { CollectionHolding } from "../../features/collection/api/getMyCollection";
import { useMyCollection } from "../../features/collection/useMyCollection";
import type { CollectionSession } from "../../features/collection/useMyCollection";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { formatLamports } from "../../shared/format/formatLamports";
import { CollectionItemCard } from "./CollectionItemCard";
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
function CollectionListingProgress({ flow }: { flow: ReturnType<typeof useCollectionListing> }) {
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
          <button type="button" className="collection-button collection-button--outline" disabled={flow.stage !== null}
            onClick={() => void flow.recheck(entry)}>检查挂售结果</button>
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
  const listing = useCollectionListing(session);
  const progress = <CollectionListingProgress flow={listing} />;

  /**
   * 切换当前打开的卡片，丢弃旧的未签名交易。 / Switch the open card and discard its old unsigned transaction.
   * @param itemId 刚点击挂售的实物 UUID。 / Custody UUID selected for listing.
   */
  function toggleListing(itemId: string): void {
    listing.discardReview();
    setSelectedListing((current) => current === itemId ? null : itemId);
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
            <li key={`${item.itemId}:${item.holding}:${item.activeListing?.revision ?? ""}`}>
              <CollectionItemCard item={item} sellerWallet={session.walletAddress} flow={listing}
                listingOpen={selectedListing === item.itemId} onToggleListing={toggleListing} />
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
