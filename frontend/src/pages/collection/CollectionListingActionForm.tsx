
import { useState } from "react";
import type { FormEvent } from "react";
import { listingActionLabels, matchesListingQuote } from "../../features/market/useListingAction";
import type { ListingActionFlow } from "../../features/market/useListingAction";
import type { MarketListing } from "../../features/market/marketTypes";
import { appConfig } from "../../shared/config/appConfig";
import { formatLamports } from "../../shared/format/formatLamports";
import { parseListingPrice } from "./useCollectionListing";

/** 已挂售藏品允许卖家改价或撤单。 / A listed collectible allows the seller to change its price or cancel. */
export type SellerListingAction = "CHANGE_PRICE" | "CANCEL";

/** 卖家对单个托管挂单的操作面板。 / Seller control panel for a single escrowed listing. */
interface CollectionListingActionFormProps {
  /** 入口按钮指向的容器 ID。 / Container ID referenced by the entry button. */
  id: string;
  /** 最新索引的卖家有效挂单。 / Seller's latest indexed active listing. */
  listing: MarketListing;
  /** 当前打开的卖家操作，由卡片切换。 / Seller action selected on this card. */
  action: SellerListingAction;
  /** 同页共享的准备、签名和确认流程。 / Review, signing, and finality workflow shared on the page. */
  flow: ListingActionFlow;
}

/**
 * 显示卖家改价输入或撤单影响，并在钱包签名前核对具体交易。 / Shows seller price input or cancellation effects and reviews the transaction before wallet signing.
 * @param props 托管挂单、入口动作和页面操作状态。 / Escrowed listing, requested action, and workflow state.
 * @returns 改价或撤单确认区域。 / Price change or cancellation review section.
 */
export function CollectionListingActionForm({ id, listing, action, flow }: CollectionListingActionFormProps) {
  /** 输入初始值取自当前有效报价，保留最多九位小数。 / Start from the current exact active quote, with up to nine decimals. */
  const [price, setPrice] = useState(() => formatLamports(listing.priceLamports));
  const [inputError, setInputError] = useState<string | null>(null);

  /** 只有与卡片、操作和链上版本一致的交易才呈现签名入口。 / Show signing only for the matching card, action, and listing revision. */
  const currentPrice = formatLamports(listing.priceLamports);
  const candidate = flow.review;
  const review = candidate && candidate.action === action && matchesListingQuote(candidate.listing, listing) ? candidate : null;
  const label = listingActionLabels[action];
  const waiting = flow.stage !== null;

  /**
   * 使用已挂牌信息准备改价或撤单，先校验新的整数报价。 / Prepare an update or cancellation for this listing after validating the new atomic ask.
   * @param event 表单提交事件。 / Form submit event.
   */
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setInputError(null);
    if (action === "CANCEL") {
      void flow.prepare({ action, listing });
      return;
    }
    try {
      const newPriceLamports = parseListingPrice(price);
      if (newPriceLamports.toString() === listing.priceLamports) {
        setInputError("新报价与当前价格相同。");
        return;
      }
      void flow.prepare({ action, listing, newPriceLamports });
    } catch (error) {
      setInputError(error instanceof Error ? error.message : "请输入有效的 SOL 报价。");
    }
  }

  return (
    <section id={id} className="collection-card__trade" aria-labelledby={`${id}-title`} aria-busy={waiting}>
      <h3 id={`${id}-title`}>{review ? `核对${label}` : action === "CHANGE_PRICE" ? "修改挂售价" : "撤下挂单"}</h3>
      {review ? (
        <>
          <dl className="collection-listing-review">
            <div><dt>当前报价</dt><dd>{currentPrice} SOL</dd></div>
            {review.action === "CHANGE_PRICE" && (
              <div><dt>新报价</dt><dd><strong>{formatLamports(review.newPriceLamports.toString())} SOL</strong></dd></div>
            )}
            <div><dt>挂单号 / 报价版本</dt><dd>{listing.listingNo} / {listing.revision}</dd></div>
            <div><dt>当前网络</dt><dd>{appConfig.networkLabel}</dd></div>
            <div><dt>卖家与费用支付钱包</dt><dd><code>{listing.sellerWallet}</code></dd></div>
            <div><dt>网络手续费估计</dt><dd>{review.prepared.feeLamports === null
              ? "请在 Phantom 中查看"
              : `${formatLamports(review.prepared.feeLamports.toString())} SOL`}</dd></div>
            {review.prepared.listingActionRentLamports !== undefined && review.prepared.listingActionRentLamports > 0 && (
              <div><dt>创建链上账户所需免租金余额</dt>
                <dd>{formatLamports(review.prepared.listingActionRentLamports.toString())} SOL</dd></div>
            )}
          </dl>
          <p id={`${id}-effect`} className="collection-listing-custody">
            {action === "CHANGE_PRICE" ? "确认后市场按新价格展示，NFT 继续托管。" :
              "确认后挂单从市场移除，NFT 会退回当前卖家钱包，实物仍在仓库。若挂单已经成交，撤单将失败。"}
          </p>
          <div className="collection-card__actions">
            <button type="button" className="collection-button" disabled={waiting} aria-describedby={`${id}-effect`}
              onClick={() => void flow.signAndSubmit(review, listing)}>用 Phantom 签名并{label}</button>
            <button type="button" className="collection-button collection-button--outline" disabled={waiting}
              onClick={flow.discardReview}>返回</button>
          </div>
        </>
      ) : (
        <form className="collection-listing-price-form" onSubmit={submit}>
          {action === "CHANGE_PRICE" ? (
            <label>
              新报价（SOL）
              <input type="text" inputMode="decimal" autoComplete="off" required maxLength={21} value={price} disabled={waiting}
                aria-invalid={!!inputError} aria-describedby={inputError ? `${id}-error` : undefined}
                onChange={(event) => { setPrice(event.currentTarget.value); setInputError(null); }} />
            </label>
          ) : <p>撤单后 NFT 退回你的钱包，你可以重新挂售。</p>}
          {inputError && <p id={`${id}-error`} role="alert">{inputError}</p>}
          <button type="submit" className="collection-button" disabled={waiting}>核对{label}</button>
        </form>
      )}
    </section>
  );
}
