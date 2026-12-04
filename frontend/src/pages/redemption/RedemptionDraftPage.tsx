import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import type { CollectionItem } from "../../features/collection/api/getMyCollection";
import { useMyCollection } from "../../features/collection/useMyCollection";
import type { CollectionSession } from "../../features/collection/useMyCollection";
import { createRedemptionDraft } from "../../features/redemption/api/createRedemptionDraft";
import type { CreateRedemptionDraftRequest, CreateRedemptionDraftResponse } from "../../features/redemption/api/createRedemptionDraft";
import { useWalletAuth } from "../../features/wallet-auth/WalletAuthProvider";
import { ApiError } from "../../shared/http/apiFetch";
import { RedemptionReview } from "./RedemptionReview";
import "./styles/redemption-draft.css";

/** 兑换只针对路径中的稳定藏品 UUID。 / Redemption only targets the stable item UUID in the route. */
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 与后端一致的收件资料字符上限，按 Unicode 码点计算。 / Recipient limits matching the backend, measured in Unicode code points. */
const fields = {
  recipientName: { label: "收件人姓名", maxLength: 120 },
  recipientPhone: { label: "联系电话", maxLength: 40 },
  recipientAddress: { label: "完整收件地址", maxLength: 500 },
} as const;

/** 每次打开表单开始填写，不从历史交易或页面缓存带入地址。 / Start with blank fields, without loading addresses from transactions or page caches. */
const emptyRecipient: CreateRedemptionDraftRequest = {
  recipientName: "",
  recipientPhone: "",
  recipientAddress: "",
};

/** 只展示已知的脱敏后端错误。 / Display only known, redacted backend error messages. */
const saveErrorMessages: Record<string, string> = {
  INVALID_REQUEST: "收件资料格式不正确，请检查后重试。",
  ASSET_NOT_OWNED: "当前钱包已不持有此藏品。",
  ASSET_INELIGIBLE: "藏品可能正在出售、已经兑换或当前不在库。",
  DRAFT_SIGNING: "这件藏品已有等待签名或链上确认的草稿，请查看兑换进度。",
  CONCURRENT_UPDATE: "草稿刚刚被更新，请重试。",
  OWNERSHIP_UNAVAILABLE: "暂时无法核实钱包持有状态，请稍后重试。",
  RECIPIENT_PROTECTION_UNAVAILABLE: "后端暂时无法安全保存收件资料，请稍后重试。",
};

/**
 * 校验并规范化私有表单字段。 / Validate and normalize private form fields.
 * @param raw 尚未提交的收件表单。 / Recipient fields before submission.
 * @returns 规范化后的字段或可展示的错误。 / Normalized fields or a safe error message.
 */
function validateRecipient(raw: CreateRedemptionDraftRequest) {
  const request = {
    recipientName: raw.recipientName.trim(),
    recipientPhone: raw.recipientPhone.trim(),
    recipientAddress: raw.recipientAddress.trim(),
  };

  for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
    const { label, maxLength } = fields[key];
    if (!request[key]) return { error: `请填写${label}。` } as const;
    if (Array.from(request[key]).length > maxLength) {
      return { error: `${label}最多填写 ${maxLength} 个字符。` } as const;
    }
  }

  return { request } as const;
}

/**
 * 将 ISO 时间显示为用户可读的本地时间。 / Render an ISO date as readable local time.
 * @param value 后端返回的草稿到期时间。 / Draft expiration returned by the backend.
 * @returns 本地时间，或原始 ISO 文本作为回退。 / Local time, or the supplied ISO value as fallback.
 */
function formatExpiry(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium", timeStyle: "short",
  }).format(parsed);
}

/**
 * 为已验证由当前钱包直接持有的藏品提交收件资料。 / Save a shipping draft for an item verified as directly held.
 * @param props.item 当前钱包直接持有的藏品。 / Collectible directly held by the current wallet.
 * @param props.session 绑定该钱包和网络的签名会话。 / Signed session for that wallet and network.
 * @param props.resumeDraftId 从兑换进度选中的草稿。 / Draft selected from redemption progress.
 * @returns 私有表单、保存反馈和签名前核对。 / Private form, save feedback and pre-signature review.
 */
function RedemptionDraftForm({ item, session, resumeDraftId }: {
  item: CollectionItem;
  session: CollectionSession;
  resumeDraftId: string | null;
}) {
  const { expireSession } = useWalletAuth();
  const queryClient = useQueryClient();

  /** 表单仅保存在当前组件内存，草稿摘要来自后端。 / Form values live only in the current component; the summary comes from the backend. */
  const [recipient, setRecipient] = useState(emptyRecipient);
  const [saved, setSaved] = useState<CreateRedemptionDraftResponse | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** 本次保存或从进度页恢复的草稿标识。 / Current draft saved here or resumed from progress. */
  const activeDraftId = saved?.draftId ?? resumeDraftId;
  /** 当前保存的取消信号也阻止同一表单的并发提交。 / The active abort controller also prevents parallel form saves. */
  const pendingSave = useRef<AbortController | null>(null);

  /** 显示核对步骤后移动焦点。 / Focus the review heading once it is displayed. */
  const savedHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => pendingSave.current?.abort(), []);
  useEffect(() => {
    if (activeDraftId) savedHeading.current?.focus();
  }, [activeDraftId]);

  /**
   * 更新本次表单中的一个字段。 / Update one field in the current form.
   * @param name 收件资料字段。 / Recipient field.
   * @param value 尚未提交的值。 / Unsubmitted value.
   */
  function updateRecipient(name: keyof CreateRedemptionDraftRequest, value: string) {
    setRecipient((current) => ({ ...current, [name]: value }));
  }

  /**
   * 保存表单并清空本地的收件人输入。 / Save the form and clear local recipient input.
   * @param event 用户触发的表单提交事件。 / User-submitted form event.
   */
  async function submitDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingSave.current) return;

    const validation = validateRecipient(recipient);
    if (!validation.request) {
      setMessage(validation.error);
      return;
    }

    // 不将收件信息写入查询缓存，也不自动重试私有表单。 / Keep recipient details out of the query cache and avoid automatic writes.
    const controller = new AbortController();
    pendingSave.current = controller;
    setSaving(true);
    setMessage(null);

    try {
      const draft = await createRedemptionDraft(session.token, item.itemId, validation.request, controller.signal);
      if (controller.signal.aborted) return;

      // 在当前会话和藏品都匹配时才展示保存成功。 / Show success only when the item's identity and session network match.
      if (draft.itemId !== item.itemId || draft.network !== session.network || draft.status !== "DRAFT") {
        setMessage("草稿信息与当前藏品不一致，请在兑换进度中核对。");
        return;
      }

      setSaved(draft);
      setRecipient(emptyRecipient);
      void queryClient.invalidateQueries({
        queryKey: ["my-redemptions", session.walletAddress, session.network, session.expiresAt],
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        expireSession(session.token);
        return;
      }

      const code = error instanceof ApiError ? error.code : undefined;
      setMessage((code && Object.hasOwn(saveErrorMessages, code) && saveErrorMessages[code])
        || "暂时无法保存兑换草稿，请稍后重试。");
    } finally {
      pendingSave.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <div className="redemption-draft__layout">
      <section className="redemption-draft__panel" aria-labelledby="recipient-heading">
        {activeDraftId ? (
          <>
            <h2 id="recipient-heading" ref={savedHeading} tabIndex={-1}>核对并签名兑换</h2>
            <p>{saved ? "收件资料已保存。链上确认后，仓库会收到发货任务。" : "核对藏品和钱包后，继续处理这份兑换草稿。"}</p>
            {saved && <p>草稿到期时间 <time dateTime={saved.expiresAt}>{formatExpiry(saved.expiresAt)}</time></p>}
            <RedemptionReview key={activeDraftId} item={item} session={session} draftId={activeDraftId}
              onEdit={saved ? () => setSaved(null) : undefined} />
          </>
        ) : (
          <>
            <h2 id="recipient-heading">收件资料</h2>
            <p id="recipient-privacy">资料会由后端加密保存，用于兑换确认后的发货核对。</p>
            <form className="redemption-draft__form" autoComplete="off" onSubmit={submitDraft}
              aria-describedby="redemption-item recipient-privacy" aria-busy={saving}>
              <fieldset disabled={saving}>
                <div className="redemption-draft__name-phone">
                  <label>{fields.recipientName.label}
                    <input type="text" name="recipientName" required maxLength={fields.recipientName.maxLength * 2}
                      value={recipient.recipientName} onChange={(event) => updateRecipient("recipientName", event.target.value)} />
                  </label>
                  <label>{fields.recipientPhone.label}
                    <input type="tel" name="recipientPhone" required maxLength={fields.recipientPhone.maxLength * 2}
                      value={recipient.recipientPhone} onChange={(event) => updateRecipient("recipientPhone", event.target.value)} />
                  </label>
                </div>
                <label>{fields.recipientAddress.label}
                  <textarea name="recipientAddress" required rows={4} maxLength={fields.recipientAddress.maxLength * 2}
                    placeholder="省、市、区县、街道和详细门牌号"
                    value={recipient.recipientAddress} onChange={(event) => updateRecipient("recipientAddress", event.target.value)} />
                </label>
              </fieldset>

              {message && <p className="redemption-draft__error" role="alert">{message}</p>}
              <div className="redemption-draft__actions">
                <button type="submit" className="redemption-draft__button" disabled={saving}>
                  {saving ? "正在保存…" : "保存兑换草稿"}
                </button>
                <Link to="/redemption" className="redemption-draft__button redemption-draft__button--outline">查看已有草稿</Link>
              </div>
            </form>
          </>
        )}
      </section>

      <aside className="redemption-draft__summary" aria-labelledby="redemption-item">
        <p className="redemption-draft__summary-label">待兑换藏品</p>
        <h2 id="redemption-item">{item.title}</h2>
        <p>{item.verifiedCondition}</p>
        <ol className="redemption-draft__steps" aria-label="实物兑换流程">
          <li aria-current={activeDraftId ? undefined : "step"}>填写收件资料</li>
          <li aria-current={activeDraftId ? "step" : undefined}>使用钱包签名兑换</li>
          <li>仓库发货</li>
        </ol>
        <p className="redemption-draft__hint">链上兑换确认后，NFT 会被销毁，无法再出售或重复兑换。</p>
      </aside>
    </div>
  );
}

/**
 * 确认地址中的藏品仍由当前会话钱包持有，再开放私有表单。 / Recheck ownership in the active session before displaying private inputs.
 * @param props.itemId 归一化的实物 UUID。 / Normalized physical-item UUID.
 * @param props.session 当前签名登录身份。 / Current signed-in identity.
 * @param props.resumeDraftId 从进度页继续签署的草稿。 / Draft resumed from the progress page.
 * @returns 藏品核对结果、错误或兑换表单。 / Item eligibility state, error feedback, or the draft form.
 */
function SignedInDraft({ itemId, session, resumeDraftId }: {
  itemId: string;
  session: CollectionSession;
  resumeDraftId: string | null;
}) {
  const collection = useMyCollection(session);

  if (collection.isPending) return <p className="redemption-draft__panel" role="status">正在核对藏品持有状态…</p>;
  if (collection.isError) {
    return (
      <div className="redemption-draft__panel">
        <p role="alert">暂时无法核对收藏，请重试。</p>
        <button type="button" className="redemption-draft__button" disabled={collection.isFetching}
          onClick={() => void collection.refetch()}>重试核对</button>
      </div>
    );
  }

  const item = collection.data.items.find((entry) => entry.itemId === itemId);
  if (item?.holding !== "HELD") {
    return (
      <div className="redemption-draft__panel">
        <p role="status">{item?.holding === "LISTED"
          ? "这件藏品正在托管出售。请先撤单并取回 NFT，再申请兑换。"
          : "当前钱包未持有这件藏品。"}</p>
        <div className="redemption-draft__actions">
          <Link to="/collection" className="redemption-draft__button redemption-draft__button--outline">返回我的收藏</Link>
          <Link to="/redemption" className="redemption-draft__button">查看兑换进度</Link>
        </div>
      </div>
    );
  }

  return <RedemptionDraftForm item={item} session={session} resumeDraftId={resumeDraftId} />;
}

/**
 * 收藏页的兑换实物入口。 / Redeem Item route opened from My Collection.
 * @returns 绑定当前钱包的兑换页面。 / Wallet-scoped physical redemption page.
 */
export function RedemptionDraftPage() {
  const { itemId } = useParams<{ itemId: string }>();
  const [searchParams] = useSearchParams();
  /** 草稿从进度页恢复，签名前仍校验钱包、网络与藏品。 / Resuming a draft still requires wallet, network and item checks before signing. */
  const requestedDraft = searchParams.get("draftId");
  const resumeDraftId = requestedDraft && uuidPattern.test(requestedDraft) ? requestedDraft.toLowerCase() : null;
  const { session, stage, signIn } = useWalletAuth();
  const validItemId = itemId && uuidPattern.test(itemId) ? itemId.toLowerCase() : null;

  return (
    <section className="redemption-draft" aria-labelledby="redemption-draft-title">
      <Link to="/collection" className="redemption-draft__back">返回我的收藏</Link>
      <header className="redemption-draft__heading">
        <h1 id="redemption-draft-title">兑换实物</h1>
        <p>为持有的藏品保存私有收件资料，兑换后的处理状态可在「兑换进度」查询。</p>
      </header>

      {!validItemId ? (
        <p className="redemption-draft__panel" role="alert">无法识别这件藏品。请从「我的收藏」打开兑换。</p>
      ) : requestedDraft !== null && !resumeDraftId ? (
        <div className="redemption-draft__panel">
          <p role="alert">无法识别兑换草稿。</p>
          <Link to="/redemption" className="redemption-draft__button">查看兑换进度</Link>
        </div>
      ) : !session ? (
        <div className="redemption-draft__panel">
          <h2>请用持有藏品的钱包登录</h2>
          <p>签名登录后，将核对当前钱包的藏品持有状态。</p>
          <button type="button" className="redemption-draft__button" disabled={stage !== null}
            onClick={() => void signIn()}>{stage ? "登录中…" : "连接 Phantom"}</button>
        </div>
      ) : (
        <SignedInDraft key={[session.walletAddress, session.network, session.expiresAt, validItemId, resumeDraftId].join(":")}
          itemId={validItemId} session={session} resumeDraftId={resumeDraftId} />
      )}
    </section>
  );
}
