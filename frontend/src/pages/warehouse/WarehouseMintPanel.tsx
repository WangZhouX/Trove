import { useEffect, useRef, useState } from "react";
import type { Consignment } from "../../features/consignments/consignmentTypes";
import { prepareConsignmentMint } from "../../features/warehouse/api/prepareConsignmentMint";
import type { PrepareConsignmentMintResponse } from "../../features/warehouse/api/prepareConsignmentMint";
import { confirmConsignmentMint } from "../../features/warehouse/api/confirmConsignmentMint";
import type { ConfirmConsignmentMintResponse } from "../../features/warehouse/api/confirmConsignmentMint";
import { appConfig } from "../../shared/config/appConfig";
import type { SolanaNetwork } from "../../shared/config/appConfig";
import { ApiError } from "../../shared/http/apiFetch";

/** 已由后端验证到最终确认的铸造回执。 / Mint receipt verified and indexed at finality. */
export type MintedConsignment = Extract<ConfirmConsignmentMintResponse, { status: "MINTED" }>;

/** 有资格准备铸造的仓库单据和当前库管会话。 / Mint-ready warehouse record and active operator session. */
interface WarehouseMintPanelProps {
  /** 状态为已验收待铸造、有稳定实物 UUID 的所选单据。 / Selected approved record with a stable custody item UUID. */
  consignment: Consignment;
  /** 当前链上操作签名人和支付账户。 / Current on-chain signer and fee payer. */
  walletAddress: string;
  /** 后端钱包会话网络。 / Network bound to the backend wallet session. */
  network: SolanaNetwork;
  /** 当前库管会话的 API 令牌。 / Operator API session token. */
  token: string;
  /** 当前详情其他操作进行中时禁用本区域。 / Disable mint controls during another detail action. */
  disabled: boolean;
  /** 处理当前仓库会话的过期和权限撤销。 / Handle expiration and authorization revocation for the current session. */
  onAuthError(error: unknown): boolean;
  /** 回执确认后更新对应单据以及收藏缓存。 / Refresh the record and collection caches after confirmation. */
  onMinted(receipt: MintedConsignment): void;
}

/** 钱包提交后的公开确认索引。 / Public confirmation reference for a submitted wallet transaction. */
interface SubmittedMint {
  /** Base58 交易签名，作为后端确认查询的索引。 / Base58 transaction signature used for backend confirmation. */
  signature: string;
  /** 该交易可使用的最后区块高度。 / Last block height at which the transaction can be included. */
  lastValidBlockHeight: number;
}

/** 页面审批信息及可用的 RPC 手续费报价。 / Transaction review information and available RPC fee quote. */
interface MintReview {
  /** 经校验的后端授权交易及其关联字段。 / Validated, backend-authorized transaction and associated fields. */
  prepared: PrepareConsignmentMintResponse;
  /** 网络手续费估计，单位 lamports。不可用时为空。 / Estimated network fee in lamports. Null if unavailable. */
  feeLamports: number | null;
}

/** 每次铸造后检查最终确认的次数和间隔毫秒数。 / Finality check attempts and interval in milliseconds after submission. */
const confirmationAttempts = 8;
const confirmationIntervalMs = 3_000;
/** 链上使用整数 lamports，审批面板换算为 SOL。 / Chain values use lamports, converted to SOL in the review panel. */
const lamportsPerSol = 1_000_000_000;
const feeFormatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 9 });

/**
 * 在页面重载后读回当前库管单据的公开签名。 / Recover the operator's public transaction reference after a reload.
 * @param key 用网络、钱包地址和单据 UUID 隔离的浏览器索引。 / Browser key scoped to network, wallet, and consignment UUID.
 * @returns 可恢复的签名和有效期，浏览器禁止存储或记录有误时为空。 / Recoverable signature and lifetime, or null when unavailable or malformed.
 */
function loadSubmittedMint(key: string): SubmittedMint | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? "null") as SubmittedMint | null;
    if (!stored || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(stored.signature) ||
        !Number.isSafeInteger(stored.lastValidBlockHeight) || stored.lastValidBlockHeight <= 0) {
      return null;
    }
    return stored;
  } catch {
    return null;
  }
}

/**
 * 只保存公开签名及区块有效期，浏览器存储不可用时由链上补查恢复。 / Store only the public signature and lifetime, with on-chain recovery when browser storage is unavailable.
 * @param key 当前库管单据的浏览器索引。 / Browser key for the operator's record.
 * @param submitted 已签名交易的公开索引，为空时清理。 / Public transaction reference, or null to clear.
 */
function storeSubmittedMint(key: string, submitted: SubmittedMint | null) {
  try {
    if (submitted) sessionStorage.setItem(key, JSON.stringify(submitted));
    else sessionStorage.removeItem(key);
  } catch {
    // 锁定存储的浏览器可通过实物登记补查，无须保存任何钱包凭证。 / With storage blocked, recover by item record without saving wallet credentials.
  }
}

/**
 * 库管员验收后审核、签名并跟踪给原寄存人铸造 NFT 的结果。 / Review, sign, and track the mint to the original depositor after warehouse inspection.
 * @param props 仓库单据、签名钱包、授权会话以及回执回调。 / Warehouse record, signing wallet, authorized session, and receipt callback.
 * @returns 单据内的铸造操作和反馈。 / Consignment mint controls and feedback.
 */
export function WarehouseMintPanel({
  consignment, walletAddress, network, token, disabled, onAuthError, onMinted,
}: WarehouseMintPanelProps) {
  /** 已稳定的实物标识及寄存人地址，钱包和网络变化时面板随工作台卸载。 / Stable custody and depositor identity; the panel unmounts with its workspace on a wallet or network change. */
  const { consignmentId, itemId, depositorWallet } = consignment;
  const storageKey = `trove:mint:${network}:${walletAddress}:${consignmentId}`;
  /** 当前审阅数据、已提交签名、操作提示和取消句柄。 / Current review, submitted signature, user feedback, and cancellation handle. */
  const [review, setReview] = useState<MintReview | null>(null);
  const [submitted, setSubmitted] = useState(() => loadSubmittedMint(storageKey));
  const [stage, setStage] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const activeRequest = useRef<AbortController | null>(null);

  // 离开单据后停止确认；若钱包仍在审批，返回后也无法广播。 / Leaving the record stops confirmation and prevents broadcast after an outstanding wallet prompt.
  useEffect(() => () => activeRequest.current?.abort(), []);

  /**
   * 按原寄存单核对准备及确认结果。 / Tie prepared transactions and confirmation results to the original consignment.
   * @param result 服务端返回的寄存单关联身份。 / Consignment identity returned by the server.
   * @throws 选定网络、单据、实物或收件钱包不一致。 / On a network, consignment, item, or recipient mismatch.
   */
  function checkRecord(result: Pick<PrepareConsignmentMintResponse, "network" | "consignmentId" | "itemId" | "recipientWallet">) {
    if (result.network !== network || result.network !== appConfig.network || result.consignmentId !== consignmentId ||
        result.itemId !== itemId || result.recipientWallet !== depositorWallet) {
      throw new Error("铸造响应与当前寄存单不一致，请刷新详情。");
    }
  }

  /**
   * 更新可恢复的已提交签名。 / Update the recoverable reference for a submitted transaction.
   * @param pending 本次签名和有效期，为空时清理。 / Current signature and lifetime, or null to clear.
   */
  function rememberSubmitted(pending: SubmittedMint | null) {
    storeSubmittedMint(storageKey, pending);
    setSubmitted(pending);
  }

  /**
   * 应用后端已核验的结果，确认中继续等待。 / Apply a verified mint result and keep waiting for pending finality.
   * @param result 本单的确认结果。 / Confirmation result for this consignment.
   * @returns 最终确认且已写入后端时为真。 / True when finalized and indexed by the backend.
   */
  function applyConfirmation(result: ConfirmConsignmentMintResponse): boolean {
    checkRecord(result);
    if (result.status !== "MINTED") return false;

    // 只有后端确认实物状态已落库才刷新成已铸造。 / Show minted only after the backend confirms the custody state was indexed.
    rememberSubmitted(null);
    onMinted(result);
    return true;
  }

  /**
   * 后端检查交易最终确认，找不到签名时支持按实物登记补查。 / Check transaction finality via the backend and recover by item record when the signature is unavailable.
   * @param signal 详情变更时用于取消请求。 / Request cancellation on record change.
   * @param pending 已知签名和有效期。 / Known signature and transaction lifetime.
   * @param attempts 本次交互允许的后端确认次数。 / Number of backend checks allowed for this interaction.
   */
  async function checkConfirmation(signal: AbortSignal, pending: SubmittedMint | null, attempts = 1) {
    setStage("正在检查链上确认…");

    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, confirmationIntervalMs));
      }
      signal.throwIfAborted();
      const result = await confirmConsignmentMint(token, consignmentId, pending ? { signature: pending.signature } : {}, signal);
      signal.throwIfAborted();
      if (applyConfirmation(result)) return;
    }

    // 过期后再查实物 PDA，避免已有另一笔铸造时仍提示重新签名。
    // Recover by item PDA after expiry before offering another signature, in case another transaction minted the item.
    if (pending) {
      const { isMintTransactionExpired } = await import("../../solana/mintTransaction");
      const expired = await isMintTransactionExpired(pending.lastValidBlockHeight).catch(() => false);
      signal.throwIfAborted();
      if (expired) {
        const result = await confirmConsignmentMint(token, consignmentId, {}, signal);
        signal.throwIfAborted();
        if (applyConfirmation(result)) return;
        rememberSubmitted(null);
        setFeedback({ message: "上一笔交易已超过有效期，可以重新准备铸造。", error: true });
        return;
      }
    }

    setFeedback({
      message: pending ? "还在等待链上最终确认，可以稍后查询同一笔交易。" : "链上暂未找到已最终确认的铸造记录。",
      error: false,
    });
  }

  /**
   * 在单据内串行执行准备、签名或确认，统一处理拒签和会话错误。 / Serialize preparation, signing, or confirmation for the record, and handle user rejection and session errors.
   * @param label 操作开始时展示的提示。 / Status message displayed when the operation starts.
   * @param action 当前交互对应的任务。 / Operation corresponding to the current interaction.
   */
  async function runOperation(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (activeRequest.current || disabled) return;
    const request = new AbortController();
    activeRequest.current = request;
    setStage(label);
    setFeedback(null);
    try {
      await action(request.signal);
    } catch (error) {
      if (request.signal.aborted || onAuthError(error)) return;
      if (error instanceof ApiError && error.code === "MINT_TRANSACTION_FAILED") {
        // 明确链上失败时，下一次准备会生成新的交易。 / After a definitive on-chain failure, preparation generates a fresh transaction.
        rememberSubmitted(null);
      }
      const rejected = typeof error === "object" && error !== null && "code" in error && error.code === 4001;
      setFeedback({
        message: rejected ? "已取消 Phantom 签名，可以重新准备铸造。" :
          error instanceof Error ? error.message : "铸造操作失败，请稍后重试。",
        error: true,
      });
    } finally {
      activeRequest.current = null;
      if (!request.signal.aborted) setStage(null);
    }
  }

  /**
   * 读取授权交易并展示给库管员审核，发现已铸造时进入补查。 / Load and disclose the authorized transaction; recover an existing mint if one is found.
   * @param signal 详情变更时用于取消请求。 / Request cancellation on record change.
   */
  async function prepareMint(signal: AbortSignal) {
    setReview(null);
    try {
      /** 交易由后端构造，工具包按需加载以保持其他页面轻量。 / The backend builds the transaction, and the SDK loads on demand to keep other routes lightweight. */
      const prepared = await prepareConsignmentMint(token, consignmentId, signal);
      checkRecord(prepared);
      const { decodeMintTransaction, quoteMintNetworkFee } = await import("../../solana/mintTransaction");
      const transaction = decodeMintTransaction(prepared, walletAddress);
      const feeLamports = await quoteMintNetworkFee(transaction).catch(() => null);
      signal.throwIfAborted();
      setReview({ prepared, feeLamports });
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "MINT_ALREADY_ON_CHAIN") throw error;
      signal.throwIfAborted();
      await checkConfirmation(signal, null);
    }
  }

  /**
   * 由 Phantom 补签后在选定 RPC 广播，使用同一签名核查结果。 / Obtain the Phantom signature, broadcast on the configured RPC, and verify the result by the same signature.
   * @param prepared 已向库管员展示的授权交易。 / Authorized transaction shown for operator review.
   * @param signal 详情变更后阻止广播或后续确认。 / Prevents broadcast or confirmation after a record change.
   */
  async function signAndSubmit(prepared: PrepareConsignmentMintResponse, signal: AbortSignal) {
    const { decodeMintTransaction, signMintTransaction, broadcastMintTransaction } = await import("../../solana/mintTransaction");
    const transaction = decodeMintTransaction(prepared, walletAddress);
    setReview(null);
    const signed = await signMintTransaction(transaction, walletAddress, signal);
    signal.throwIfAborted();

    // RPC 回执超时仍可能上链，在发送前记录可计算的签名。 / Persist the derived signature before submission, since an RPC timeout can still result in inclusion.
    const pending = { signature: signed.signature, lastValidBlockHeight: prepared.lastValidBlockHeight };
    rememberSubmitted(pending);
    setStage("正在向 Solana 提交交易…");
    try {
      await broadcastMintTransaction(signed);
    } catch {
      signal.throwIfAborted();
      setFeedback({ message: "未收到 RPC 的提交回执，正在按原签名检查。", error: false });
    }
    signal.throwIfAborted();
    await checkConfirmation(signal, pending, confirmationAttempts);
  }

  /** 正在操作时防止重复请求。 / Prevent duplicate requests while an operation is running. */
  const locked = disabled || stage !== null;
  if (!itemId) return <p role="alert">这份寄存单缺少实物编号，请刷新详情。</p>;

  return (
    <section className="warehouse-mint" aria-labelledby="warehouse-mint-title">
      <h4 id="warehouse-mint-title">铸造 NFT</h4>
      <p>库管员用 Phantom 授权，NFT 将发到原寄存钱包。</p>

      {review && (
        <dl className="warehouse-record-fields">
          <div><dt>网络</dt><dd>{appConfig.networkLabel}</dd></div>
          <div><dt>费用支付钱包</dt><dd><code>{walletAddress}</code></dd></div>
          <div><dt>接收钱包</dt><dd><code>{review.prepared.recipientWallet}</code></dd></div>
          <div><dt>NFT Mint</dt><dd><code>{review.prepared.mintAddress}</code></dd></div>
          <div><dt>网络手续费估计</dt><dd>{review.feeLamports === null ? "请在 Phantom 中查看" :
            `${feeFormatter.format(review.feeLamports / lamportsPerSol)} SOL`}</dd></div>
          <div><dt>新账户免租金余额</dt><dd>库管钱包支付，审核交易时可查看。</dd></div>
        </dl>
      )}

      {submitted && <p>已记录交易签名 <code>{submitted.signature}</code></p>}
      <div className="warehouse-mint__actions">
        {review ? (
          <>
            <button type="button" className="warehouse-button" disabled={locked} onClick={() =>
              void runOperation("请在 Phantom 查看并确认交易…", (signal) => signAndSubmit(review.prepared, signal))}>
              用 Phantom 签名并铸造
            </button>
            <button type="button" className="warehouse-button warehouse-button--secondary" disabled={locked}
              onClick={() => setReview(null)}>取消准备</button>
          </>
        ) : (
          <>
            {!submitted && <button type="button" className="warehouse-button" disabled={locked}
              onClick={() => void runOperation("正在准备铸造交易…", prepareMint)}>准备铸造</button>}
            <button type="button" className="warehouse-button warehouse-button--secondary" disabled={locked}
              onClick={() => void runOperation("正在检查链上确认…", (signal) => checkConfirmation(signal, submitted))}>
              {submitted ? "查询交易确认" : "检查链上铸造结果"}
            </button>
          </>
        )}
      </div>
      {stage && <p role="status">{stage}</p>}
      {feedback && <p className="warehouse-feedback" role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
    </section>
  );
}
