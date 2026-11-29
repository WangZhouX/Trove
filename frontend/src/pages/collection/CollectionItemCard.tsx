import { useState } from "react";
import { Link } from "react-router";
import type { CollectionItem } from "../../features/collection/api/getMyCollection";
import type { ListingActionFlow } from "../../features/market/useListingAction";
import { formatLamports } from "../../shared/format/formatLamports";

import { CollectionListingActionForm } from "./CollectionListingActionForm";
import type { SellerListingAction } from "./CollectionListingActionForm";
import { CollectionListingForm } from "./CollectionListingForm";
import type { useCollectionListing } from "./useCollectionListing";

/** 藏品卡片及收藏页共用的挂牌操作。 / Collectible card and listing controls shared by the Collection page. */
interface CollectionItemCardProps {
  /** 当前钱包的持有或托管藏品。 / A held or escrowed collectible from the active wallet. */
  item: CollectionItem;
  /** 已签名会话的卖家钱包。 / Seller wallet from the signed session. */
  sellerWallet: string;
  /** 此卡片的报价编辑器是否打开。 / Whether this card's quote editor is open. */
  listingOpen: boolean;
  /** 收藏页共享的挂售与有效挂单操作。 / Shared listing-opening and active-listing workflows for Collection. */
  flow: ReturnType<typeof useCollectionListing>;
  trade: ListingActionFlow;
  /** 当前卡片打开的卖家操作，未打开时为 null。 / Open seller action on this card, or null when closed. */
  activeAction: SellerListingAction | null;
  /** 切换本卡挂售表单。 / Toggles the listing form for the specified collectible.
   * @param itemId 收藏实物 UUID。 / Collectible's physical UUID.
   */
  onToggleListing(itemId: string): void;
  /** 切换本卡改价或撤单表单。 / Toggles price change or cancellation on this collectible.
   * @param item 当前重新核对的卡片。 / Card to review.
   * @param action 本次卖家动作。 / Seller action being selected.
   */
  onToggleAction(item: CollectionItem, action: SellerListingAction): void;
}

/**
 * 只加载能作为公开图片访问的 HTTP(S) 封面。 / Loads only public HTTP(S) cover images.
 * @param coverUri 后端返回的公开封面，可为空。 / Public cover from the backend, nullable.
 * @returns 合法的公开地址，或用于展示无封面时的空值。 / Valid public URL, or null to show the fallback.
 */
function publicCoverUrl(coverUri: string | null): string | null {
  if (!coverUri) return null;
  try {
    const url = new URL(coverUri);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) {
      return url.href;
    }
  } catch {
    // 非法地址与缺失封面使用同一回退样式。 / Invalid and missing URLs share the same fallback.
  }
  return null;
}

/**
 * 展示真实公开封面，加载失败时保留藏品种类。 / Show the actual public cover with a category fallback.
 * @param props.item 收藏列表中的藏品与封面。 / Collectible and its cover from the collection response.
 * @returns 公开藏品封面或缺图占位。 / Public collectible image or missing-image state.
 */
function CollectionCover({ item }: { item: CollectionItem }) {
  /** 封面缺失或加载失败时使用同一视觉。 / Use the same visual for missing or failed images. */
  const [failed, setFailed] = useState(false);
  const source = publicCoverUrl(item.coverUri);

  if (source && !failed) {
    return (
      <img
        className="collection-card__image"
        src={source}
        alt={item.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <div className={`collection-card__placeholder collection-card__placeholder--${item.category.toLowerCase()}`}>
      <span className="collection-card__silhouette" aria-hidden="true" />
      <span>暂无公开封面</span>
    </div>
  );
}

/**
 * 展示持有或托管藏品，并根据状态提供对应操作。 / Show a held or escrowed item with its applicable actions.
 * @param props 当前藏品、已登录钱包和用于挂售的页面流程。 / Collectible, signed-in wallet, and page-level listing workflow.
 * @returns 藏品资料、详情和适用的交易或兑换入口。 / Collectible data, detail link and applicable trade or redemption actions.
 */
export function CollectionItemCard({
  item, sellerWallet, listingOpen, flow, trade, activeAction, onToggleListing, onToggleAction,
}: CollectionItemCardProps) {
  /** 卡片身份、托管报价和待确认状态。 / Card identity, escrow ask, and pending confirmation state. */
  const listed = item.holding === "LISTED";
  const category = item.category === "CARD" ? "收藏卡" : "潮玩";
  const itemPath = encodeURIComponent(item.itemId);
  const price = item.activeListing ? formatLamports(item.activeListing.priceLamports) : null;
  const listingFormId = `collection-trade-${item.itemId}`;
  const awaitingListing = flow.pending.some((entry) => entry.itemId === item.itemId);
  const awaitingAction = trade.pending.some((entry) => entry.itemId === item.itemId);
  const busy = flow.stage !== null || trade.stage !== null;
  const editingListing = !listed && !awaitingListing && !awaitingAction && listingOpen;
  const manageableListing = item.activeListing?.sellerWallet === sellerWallet ? item.activeListing : null;

  return (
    <article className="collection-card">
      <Link className="collection-card__media" to={`/market/${itemPath}`} state={{ fromCollection: true }}
        aria-label={`查看${item.title}详情`}>
        <CollectionCover key={item.coverUri ?? ""} item={item} />
      </Link>

      <div className="collection-card__details">
        <div className="collection-card__meta">
          <span>{category}</span>
          <span className={listed ? "collection-pill collection-pill--listed" : "collection-pill"}>
            {listed ? "出售中" : "已持有"}
          </span>
        </div>
        <h2><Link to={`/market/${itemPath}`} state={{ fromCollection: true }}>{item.title}</Link></h2>
        <p className="collection-card__condition">{item.verifiedCondition}</p>
        {listed && price !== null && (
          <p className="collection-card__quote"><span>当前挂售价</span> <strong>{price} SOL</strong></p>
        )}

        {listed ? (
          <>
            <p className="collection-card__operation">NFT 正在链上托管，实物继续由仓库保管。</p>
            {awaitingAction ? (
              <p className="collection-card__operation">交易已签名，请在上方查看确认进度。</p>
            ) : manageableListing && (
              <div className="collection-card__actions">
                <button type="button" className="collection-button collection-button--outline"
                  aria-expanded={activeAction === "CHANGE_PRICE"}
                  aria-controls={activeAction === "CHANGE_PRICE" ? listingFormId : undefined}
                  disabled={busy} onClick={() => onToggleAction(item, "CHANGE_PRICE")}>改价</button>
                <button type="button" className="collection-button collection-button--outline"
                  aria-expanded={activeAction === "CANCEL"}
                  aria-controls={activeAction === "CANCEL" ? listingFormId : undefined}
                  disabled={busy} onClick={() => onToggleAction(item, "CANCEL")}>撤单</button>
              </div>
            )}
            {activeAction && manageableListing && !awaitingAction && (
              <CollectionListingActionForm key={activeAction} id={listingFormId} listing={manageableListing}
                action={activeAction} flow={trade} />
            )}
          </>
        ) : awaitingListing || awaitingAction ? (
          <p className="collection-card__operation">交易已签名，请在上方查看确认进度。</p>
        ) : (
          <div className="collection-card__actions">
            <button type="button" aria-expanded={editingListing} aria-controls={editingListing ? listingFormId : undefined}
              disabled={busy} onClick={() => onToggleListing(item.itemId)}
              className="collection-button collection-button--outline">挂售</button>
            <Link to={`/redemption/new/${itemPath}`} className="collection-button">兑换实物</Link>
          </div>
        )}
        {editingListing && <CollectionListingForm id={listingFormId} item={item} sellerWallet={sellerWallet} flow={flow} />}
      </div>
    </article>
  );
}
