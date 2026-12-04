import type { ReactNode } from "react";

import { Link } from "react-router";
import type { CollectionSession } from "../../features/collection/useMyCollection";
import { getOpenMarketListing } from "../../features/market/marketItemQuery";
import type { MarketListing } from "../../features/market/marketTypes";
import { matchesListingQuote, useListingAction } from "../../features/market/useListingAction";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { appConfig } from "../../shared/config/appConfig";
import { formatLamports } from "../../shared/format/formatLamports";

/** 详情页传入的同一实物及有效挂单状态。 / The current item and active listing state from the detail page. */
interface MarketPurchaseProps {
  /** 实物 UUID，用于关联钱包的购买进度。 / Custody UUID associated with the wallet's purchase progress. */
  itemId: string;
  /** 最新有效挂单，没有时返回 null。 / Latest active listing, null when unavailable. */
  listing: MarketListing | null;
  /** 实物仍在仓库时可交易。 / Trading is available while the physical item remains in the warehouse. */
  inVault: boolean;
}

/**
 * 显示报价与对应登录入口，已登录时挂载按钱包隔离的购买流程。 / Shows the quote and sign-in action or mounts the wallet-scoped purchase workflow.
 * @param props 当前实物标识及报价。 / Current item identity and quote.
 * @returns 购买区域或不可购买状态。 / Purchase section or its unavailable state.
 */
export function MarketPurchase(props: MarketPurchaseProps) {
  const { session, stage, signIn } = useWalletAuth();
  if (session) {
    return <SignedInPurchase key={`${session.walletAddress}:${session.network}:${session.expiresAt}`}
      {...props} session={session} />;
  }

  return (
    <PurchaseQuote listing={props.listing} inVault={props.inVault}>
      <button type="button" className="market-button market-button--main" disabled={stage !== null}
        onClick={() => void signIn()}>
        {stage === null ? "连接 Phantom 后购买" : "请在 Phantom 签名登录…"}
      </button>
    </PurchaseQuote>
  );
}

/**
 * 渲染报价并承载该报价下的用户操作。 / Renders the quote and the available controls underneath it.
 * @param props 最新挂单、库存状态及钱包操作区。 / Latest active listing, custody state, and wallet controls.
 * @returns 当前挂单报价，或暂无报价的提示。 / Current quote or a message explaining why it is unavailable.
 */
function PurchaseQuote({ listing, inVault, children }: Pick<MarketPurchaseProps, "listing" | "inVault"> & {
  /** 当前钱包可见的登录、购买或卖家入口。 / Sign-in, purchase, or seller controls for this wallet. */
  children: ReactNode;
}) {
  if (!listing) {
    return <p className="market-quote__unavailable">{inVault ? "当前没有有效挂单。" : "实物已出库，暂不可购买。"}</p>;
  }

  return (
    <section className="market-quote" aria-labelledby="market-quote-heading">
      <h2 id="market-quote-heading">当前报价</h2>
      <strong className="market-price market-price--large">{formatLamports(listing.priceLamports)} <small>SOL</small></strong>
      <dl className="market-specs market-specs--stack">
        <div><dt>卖家钱包</dt><dd><code>{listing.sellerWallet}</code></dd></div>
      </dl>
      {children}
    </section>
  );
}

/**
 * 给当前会话构造购买审核，挂单售罄后仍保留回执。 / Builds the purchase review for this session and keeps receipts visible after the listing is sold.
 * @param props 当前藏品、挂单状态和买家会话。 / Current collectible, listing state, and buyer session.
 * @returns 买家审核、钱包提交确认和公开报价。 / Buyer review, wallet submission confirmation, and public quote.
 */
function SignedInPurchase({ itemId, listing: publicListing, inVault, session }: MarketPurchaseProps & {
  /** 当前钱包在独立审核中使用的登录身份。 / Current wallet identity for this independent review. */
  session: CollectionSession;
}) {
  /** 进度绑定实物，防止在详情页展示另一件藏品的待确认交易。 / Scope progress to this item to avoid showing another collectible's pending transaction. */
  const flow = useListingAction(session);
  const pendingPurchases = flow.pending.filter((entry) => entry.itemId === itemId && entry.action === "BUY");
  const receipt = flow.receipt?.action === "BUY" && flow.receipt.itemId === itemId ? flow.receipt : null;
  // 回执可能先于详情缓存的渲染通知抵达，当前页面也需要用已成交编号判定报价。 / The receipt can render before the detail cache notification, so check the visible quote against the sold listing too.
  const listing = getOpenMarketListing(publicListing, receipt?.listingNo);
  const review = flow.review?.action === "BUY" && matchesListingQuote(flow.review.listing, listing) ? flow.review : null;
  const staleReview = flow.review !== null && review === null;
  const isSeller = listing?.sellerWallet === session.walletAddress;
  const busy = flow.stage !== null;

  return (
    <>
      <PurchaseQuote listing={listing} inVault={inVault}>
        {isSeller ? (
          <Link className="market-button market-button--main" to="/collection">在我的收藏管理挂单</Link>
        ) : listing && pendingPurchases.length === 0 ? (
          review ? (
            <section className="market-purchase-review" aria-labelledby="market-purchase-heading" aria-busy={busy}>
              <h3 id="market-purchase-heading">确认购买藏品</h3>
              <dl className="market-specs market-specs--stack">
                <div><dt>支付给卖家</dt><dd><strong>{formatLamports(review.listing.priceLamports)} SOL</strong></dd></div>
                <div><dt>买家钱包</dt><dd><code>{session.walletAddress}</code></dd></div>
                <div><dt>挂单号 / 报价版本</dt><dd>{review.listing.listingNo} / {review.listing.revision}</dd></div>
                <div><dt>当前网络</dt><dd>{appConfig.networkLabel}</dd></div>
                <div><dt>网络手续费估计</dt><dd>{review.prepared.feeLamports === null
                  ? "请在 Phantom 中查看"
                  : `${formatLamports(review.prepared.feeLamports.toString())} SOL`}</dd></div>
                {review.prepared.listingActionRentLamports !== undefined && review.prepared.listingActionRentLamports > 0 && (
                  <div><dt>创建链上账户所需免租金余额</dt>
                    <dd>{formatLamports(review.prepared.listingActionRentLamports.toString())} SOL</dd></div>
                )}
              </dl>
              <p id="market-purchase-effect">
                成交后，卖家收到测试 SOL，你的钱包收到 NFT，实物继续由仓库保管。若报价或挂单状态已变化，这笔购买会失败。
              </p>
              <div className="market-purchase-review__actions">
                <button type="button" className="market-button market-button--main" disabled={busy}
                  aria-describedby="market-purchase-effect"
                  onClick={() => void flow.signAndSubmit(review, listing)}>用 Phantom 签名并购买</button>
                <button type="button" className="market-button market-button--plain" disabled={busy}
                  onClick={flow.discardReview}>返回</button>
              </div>
            </section>
          ) : (
            <button type="button" className="market-button market-button--main" disabled={busy}
              onClick={() => void flow.prepare({ action: "BUY", listing })}>{staleReview ? "重新核对购买" : "核对购买"}</button>
          )
        ) : null}
      </PurchaseQuote>
      {(busy || flow.notice || staleReview || receipt || pendingPurchases.length > 0) && (
        <section className="market-purchase-progress" aria-label="购买进度">
          {flow.stage && <p role="status">{flow.stage}</p>}
          {flow.notice && <p role={flow.notice.error ? "alert" : "status"}>{flow.notice.text}</p>}
          {staleReview && <p role="status">原挂单或报价已变化，请按最新报价重新核对。</p>}
          {receipt && (
            <>
              <p role="status">购买已确认，NFT 已进入当前钱包。</p>
              <div className="market-purchase-review__actions">
                <Link className="market-button market-button--main" to="/collection">查看我的收藏</Link>
                <Link to={`/transactions/${encodeURIComponent(receipt.signature)}`}>查看交易回执</Link>
              </div>
            </>
          )}
          {pendingPurchases.map((entry) => (
            <div key={entry.signature}>
              <p>待同步购买 <code>{entry.signature}</code></p>
              <button type="button" className="market-button market-button--plain" disabled={busy}
                onClick={() => void flow.recheck(entry)}>检查购买结果</button>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
