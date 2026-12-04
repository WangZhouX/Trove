import { useState } from "react";
import { Link } from "react-router";
import type { CollectionItem } from "../../features/collection/api/getMyCollection";
import type { CollectionSession } from "../../features/collection/useMyCollection";
import { useRedemptionExecution } from "./useRedemptionExecution";

/**
 * 核对藏品和钱包，获得明确的销毁同意后开放签名。 / Review the collectible and wallet, enabling signing after explicit burn acknowledgement.
 * @param props.item 当前钱包所直接持有的已验收藏品。 / Accepted collectible held directly by the current wallet.
 * @param props.session 当前签名会话。 / Active signed wallet session.
 * @param props.draftId 已保存草稿的 UUID。 / UUID of the saved draft.
 * @param props.onEdit 本次新建且未进入签名时可回到收件页。 / Reopens delivery fields before signing a newly saved draft.
 * @returns 协签、原交易恢复及确认结果。 / Co-signing, original transaction recovery, and confirmed result.
 */
export function RedemptionReview({ item, session, draftId, onEdit }: {
  item: CollectionItem;
  session: CollectionSession;
  draftId: string;
  onEdit?: () => void;
}) {
  const action = useRedemptionExecution(session, { draftId, itemId: item.itemId });

  /** 每次签署均需重新核对销毁同意，签名后收件资料冻结。 / Require a fresh burn acknowledgement per signature and freeze recipient details when signing starts. */
  const [consent, setConsent] = useState(false);
  const [started, setStarted] = useState(false);
  const terminal = action.status === "CONFIRMED" || action.status === "EXPIRED" || action.status === "FAILED";
  const canSign = !terminal && !action.signature;

  return (
    <div className="redemption-review" aria-busy={action.stage !== null}>
      <dl className="redemption-review__details">
        <dt>草稿编号</dt><dd><code>{draftId}</code></dd>
        <dt>签名钱包</dt><dd><code>{session.walletAddress}</code></dd>
        <dt>NFT Mint</dt><dd><code>{item.mintAddress}</code></dd>
        <dt>网络</dt><dd>{session.network === "devnet" ? "Solana Devnet" : "Solana Localnet"}</dd>
      </dl>
      {canSign && (
        <>
          <div className="redemption-review__warning" id="burn-warning">
            <strong>链上销毁不可撤销</strong>
            <p>兑换确认后，这枚 NFT 无法转售或再次兑换。模拟运费为 0，钱包会预览网络费用和兑换凭证的账户租金。</p>
          </div>
          <label className="redemption-review__consent">
            <input type="checkbox" checked={consent} disabled={action.stage !== null}
              onChange={(event) => setConsent(event.target.checked)} aria-describedby="burn-warning" />
            <span>我确认销毁这枚 NFT，并申请仓库寄出对应藏品。</span>
          </label>
        </>
      )}

      {action.stage && <p role="status">{action.stage}</p>}
      {action.notice && (
        <p className={action.notice.error ? "redemption-draft__error" : undefined}
          role={action.notice.error ? "alert" : "status"}>{action.notice.text}</p>
      )}
      {action.receipt?.signature && (
        <Link to={`/transactions/${encodeURIComponent(action.receipt.signature)}`}>查看链上交易回执</Link>
      )}

      <div className="redemption-draft__actions">
        {canSign && (
          <button type="button" className="redemption-draft__button" disabled={!consent || action.stage !== null}
            onClick={() => {
              setStarted(true);
              setConsent(false);
              void action.sign(item.mintAddress);
            }}>确认兑换并在 Phantom 签名</button>
        )}
        {!terminal && (
          <button type="button" className="redemption-draft__button redemption-draft__button--outline"
            disabled={action.stage !== null} onClick={() => void action.check()}>查询链上确认</button>
        )}
        {onEdit && !action.signature && action.stage === null &&
          ((!started && !terminal) || action.status === "DRAFT" || action.status === "EXPIRED" || action.status === "FAILED") && (
            <button type="button" className="redemption-draft__button redemption-draft__button--outline"
              onClick={onEdit}>重新填写收件资料</button>
          )}
        {!onEdit && (action.status === "EXPIRED" || action.status === "FAILED") && (
          <Link className="redemption-draft__button" to={"/redemption/new/" + item.itemId}>重新申请兑换</Link>
        )}
        <Link className="redemption-draft__button redemption-draft__button--outline" to="/redemption">查看兑换进度</Link>
      </div>
    </div>
  );
}
