import { Link } from "react-router";
import type { BuyerBlindBoxOrder } from "../../features/blind-box/blindBoxTypes";
import { appConfig } from "../../shared/config/appConfig";
import { BlindBoxCover } from "./BlindBoxUi";
import { formatBlindBoxTime, rarityLabels } from "./blindBoxDisplay";
import type { BlindBoxWalletSession } from "./blindBoxPaymentSession";
import { useBlindBoxClaim } from "./useBlindBoxClaim";

/**
 * 展示本人订单的开盒、领取与回执入口。 / Displays reveal, claim, and receipt actions for the buyer's own order.
 * @param props 已付款订单及对应的已签名钱包会话。 / Paid order and its signed-in wallet session.
 * @returns 可开盒、待领取或已完成的详情。 / Ready-to-open, awaiting claim, or completed views.
 */
export function BlindBoxOpening({ order, session }: { order: BuyerBlindBoxOrder; session: BlindBoxWalletSession }) {
  /** 已付款且未开盒时奖品只存在于仓库侧，开盒后才显示。 / Before reveal the prize stays warehouse-side, and is only displayed after opening. */
  const opening = order.opening;
  const flow = useBlindBoxClaim(order, session);
  const busy = flow.stage !== null;

  /** 开盒和领取共享一个状态提示区域，钱包操作期间不会重复发送请求。 / Open and claim share status feedback and suppress repeat requests during wallet actions. */
  const feedback = (
    <>
      {flow.stage && <p role="status">{flow.stage}</p>}
      {flow.notice && <p className="blind-box-payment-note" role={flow.notice.error ? "alert" : "status"}>{flow.notice.text}</p>}
    </>
  );

  if (!opening) {
    return (
      <div className="blind-box-state blind-box-opening-actions" aria-busy={busy}>
        <p>付款已确认。开盒后可查看抽中的奖品，并领取对应的 NFT。</p>
        {feedback}
        <button type="button" className="blind-box-button" disabled={busy} onClick={() => void flow.open()}>开盒</button>
      </div>
    );
  }

  /** 奖品身份在开盒时确定，后续审核和收藏都显示同一件。 / Reveal fixes the prize identity, which stays the same in review and collection. */
  const { prize } = opening;
  return (
    <article className="blind-box-prize" aria-busy={busy}>
      <BlindBoxCover uri={prize.publicImageUri} alt={prize.title} fallback="暂无奖品图片" />
      <div className="blind-box-prize__body">
        <div className="blind-box-card__heading">
          <h3>{prize.title}</h3>
          <span className="blind-box-badge">{rarityLabels[prize.rarity]}</span>
        </div>
        <p>{prize.category === "CARD" ? "收藏卡" : "潮玩"}</p>
        <p>开盒时间 <time dateTime={opening.openedAt}>{formatBlindBoxTime(opening.openedAt)}</time></p>
        {opening.status === "COMPLETED" ? (
          <>
            {opening.completedAt && (
              <p>领取时间 <time dateTime={opening.completedAt}>{formatBlindBoxTime(opening.completedAt)}</time></p>
            )}
            {opening.mintAddress && (
              <dl className="blind-box-receipt"><div><dt>NFT Mint</dt><dd><code>{opening.mintAddress}</code></dd></div></dl>
            )}
            <div className="blind-box-link-group">
              <Link className="blind-box-button" to="/collection">查看我的收藏</Link>
              <Link className="blind-box-button blind-box-button--plain" to={"/market/" + prize.itemId}>查看藏品</Link>
              {opening.mintSignature && (
                <Link to={"/transactions/" + opening.mintSignature}>查看领取回执</Link>
              )}
            </div>
          </>
        ) : (
          <div className="blind-box-opening-actions">
            {flow.prepared ? (
              <>
                <dl className="blind-box-receipt">
                  <div><dt>网络</dt><dd>{appConfig.networkLabel}</dd></div>
                  <div><dt>NFT 接收钱包</dt><dd><code>{flow.prepared.recipientWallet}</code></dd></div>
                  <div><dt>预期 NFT Mint</dt><dd><code>{flow.prepared.expectedMintAddress}</code></dd></div>
                </dl>
                <p>Phantom 会显示网络手续费和铸造账户所需的 SOL。</p>
              </>
            ) : opening.lastErrorCode === "BLIND_BOX_TRANSACTION_FAILED" && !flow.notice && !flow.stage ? (
              <p role="status">上一次领取交易失败，可以重试领取原奖品。</p>
            ) : null}
            {feedback}
            {flow.pending && !flow.stage && !flow.notice && <p role="status">正在等待原领取确认。</p>}
            <div className="blind-box-link-group">
              {flow.prepared ? (
                <>
                  <button type="button" className="blind-box-button" disabled={busy}
                    onClick={() => void flow.claim()}>在 Phantom 中签名领取</button>
                  <button type="button" className="blind-box-button blind-box-button--plain" disabled={busy}
                    onClick={flow.cancelReview}>返回</button>
                </>
              ) : !flow.pending && (
                <button type="button" className="blind-box-button" disabled={busy}
                  onClick={() => void flow.prepare()}>领取 NFT</button>
              )}
              <button type="button" className="blind-box-button blind-box-button--plain" disabled={busy}
                onClick={() => void flow.check()}>查询原领取</button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
