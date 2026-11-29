import { useState } from "react";
import type { FormEvent } from "react";
import type { CollectionItem } from "../../features/collection/api/getMyCollection";
import { appConfig } from "../../shared/config/appConfig";
import { formatLamports } from "../../shared/format/formatLamports";
import type { useCollectionListing } from "./useCollectionListing";

/** 当前卡片的挂售控件和页面共用的交易流程。 / Current card's listing controls and shared transaction workflow. */
interface CollectionListingFormProps {
  /** 对应挂售入口的表单容器 ID。 / Form container ID associated with the listing button. */
  id: string;
  /** 当前钱包直接持有的收藏。 / Collectible directly held by this wallet. */
  item: CollectionItem;
  /** 钱包登录后核验的卖家公钥。 / Seller public key verified at wallet sign-in. */
  sellerWallet: string;
  /** 当前页的准备、签名和确认状态。 / Preparation, signing, and confirmation state for this page. */
  flow: ReturnType<typeof useCollectionListing>;
}

/**
 * 填报价并核对签名前的网络、支付钱包和 NFT 托管后果。 / Enter an ask and review the network, fee payer, and NFT escrow before signing.
 * @param props 目标藏品、当前钱包和挂售流程。 / Target item, active wallet, and listing workflow.
 * @returns 报价输入或可提交 Phantom 的交易预览。 / Quote field or transaction review for Phantom.
 */
export function CollectionListingForm({ id, item, sellerWallet, flow }: CollectionListingFormProps) {
  /** 从演示报价开始，由卖家最终核对或修改。 / Start with the demo ask and let the seller review or change it. */
  const [price, setPrice] = useState("0.5");
  /** 只显示当前实物的交易，其他卡片无法重复使用这笔挂单。 / Show only this item's transaction; other cards cannot reuse it. */
  const review = flow.review?.itemId === item.itemId ? flow.review : null;

  /**
   * 提交精确的 SOL 十进制输入供准备交易。 / Submit decimal SOL input for transaction preparation.
   * @param event 当前报价表单事件。 / Current quote form event.
   */
  function submitPrice(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void flow.prepare(item, price);
  }

  return (
    <section id={id} className="collection-card__trade" aria-labelledby={`${id}-title`} aria-busy={flow.stage !== null}>
      <h3 id={`${id}-title`}>{review ? "核对挂售信息" : "设置挂售价"}</h3>
      {review ? (
        <>
          <dl className="collection-listing-review">
            <div><dt>挂售价</dt><dd><strong>{formatLamports(review.priceLamports.toString())} SOL</strong></dd></div>
            <div><dt>挂单号</dt><dd>{review.prepared.listingNo}</dd></div>
            <div><dt>网络</dt><dd>{appConfig.networkLabel}</dd></div>
            <div><dt>卖家与费用支付钱包</dt><dd><code>{sellerWallet}</code></dd></div>
            <div><dt>NFT 托管账户</dt><dd><code>{review.prepared.escrowTokenAccount}</code></dd></div>
            <div><dt>网络手续费估计</dt><dd>{review.prepared.feeLamports === null
              ? "请在 Phantom 中查看"
              : `${formatLamports(review.prepared.feeLamports.toString())} SOL`}</dd></div>
          </dl>
          <p id={`${id}-custody`} className="collection-listing-custody">
            签名成功后，这枚 NFT 将转入链上托管。链上账户所需的免租金余额由卖家支付，可在 Phantom 核对。
            成交前可从「我的收藏」撤单，撤单确认后 NFT 退回钱包。
          </p>
          <div className="collection-card__actions">
            <button type="button" className="collection-button" disabled={flow.stage !== null}
              aria-describedby={`${id}-custody`} onClick={() => void flow.signAndSubmit(review)}>
              用 Phantom 签名并挂售
            </button>
            <button type="button" className="collection-button collection-button--outline" disabled={flow.stage !== null}
              onClick={flow.discardReview}>返回修改报价</button>
          </div>
        </>
      ) : (
        <form className="collection-listing-price-form" onSubmit={submitPrice}>
          <label>
            售价（SOL）
            <input type="text" inputMode="decimal" autoComplete="off" required maxLength={21}
              value={price} disabled={flow.stage !== null} onChange={(event) => setPrice(event.currentTarget.value)} />
          </label>
          <button type="submit" className="collection-button" disabled={flow.stage !== null}>核对挂售</button>
        </form>
      )}
    </section>
  );
}
