import { PublicKey, SendTransactionError, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { appConfig } from "../shared/config/appConfig";
import type { SolanaNetwork } from "../shared/config/appConfig";
import { getPhantomProvider } from "./phantom";
import {
  associatedAccount, associatedTokenProgram, buildListingTransaction, firstListingNumber, itemSeed,
  listingConnection as connection, listingData, listingKey, maxListingValue, readListing, tokenProgram, verifyListingNetwork,
} from "./listingWire";
import type { PreparedListingTransaction } from "./listingWire";

export { prepareListingActionTransaction } from "./listingActionTransaction";
export type { ListingActionInput } from "./listingActionTransaction";
export type { PreparedListingTransaction } from "./listingWire";

/** 首笔与后续挂售的 Anchor 指令标识。 / Anchor discriminators for the first and subsequent listings. */
const listDiscriminator = Uint8Array.of(174, 245, 22, 211, 228, 103, 121, 13);
const relistDiscriminator = Uint8Array.of(9, 59, 173, 214, 18, 157, 36, 183);
/** 挂售需要创建挂单和托管账户，提前指定计算量。 / Compute limit for opening a listing that creates its escrow. */
const listingComputeUnitLimit = 80_000;

/** 由收藏页提交的挂售参数。 / Listing inputs from the collection page. */
interface ListingInput {
  /** 当前收藏会话网络。 / Network of the active collection session. */
  network: SolanaNetwork;
  /** 实物的 UUID，以原始字节派生链上账户。 / Custody item UUID, used as raw bytes in PDA derivation. */
  itemId: string;
  /** 当前账户持有的 NFT Mint 公钥。 / Mint of the NFT held by the account. */
  mintAddress: string;
  /** 当前签名账户和费用支付账户公钥。 / Seller and fee payer public key. */
  sellerWallet: string;
  /** 挂售价的整数 lamports。 / Asking price in integer lamports. */
  priceLamports: bigint;
  /** 下一笔挂单编号，首笔调用缺省为 1。 / Next listing number, defaulting to 1 for a first listing. */
  listingNo?: bigint;
}

/** Phantom 签署的挂售交易，保留原始字节以供提交。 / Phantom-signed listing and its unchanged wire bytes. */
interface SignedListingTransaction {
  /** 费用支付人的 Base58 交易签名。 / Base58 transaction signature of the fee payer. */
  signature: string;
  /** 已核验签名的交易字节，仅存在内存中。 / Signature-verified transaction bytes held only in memory. */
  bytes: Uint8Array;
}

/** Solana RPC 解析后用于核对持有者和余额的字段。 / Fields returned by parsed RPC for ownership and balance validation. */
interface ParsedTokenHolding {
  /** 解析的账户类型，预期为经典代币账户。 / Parsed account type, expected to describe a classic token account. */
  type?: string;
  /** 核对用的 Mint、持有人、状态和原始余额。 / Mint, owner, state and raw balance for validation. */
  info?: {
    mint?: string;
    owner?: string;
    state?: string;
    tokenAmount?: { amount?: string; decimals?: number };
  };
}

/**
 * 按当前持有人、实物和报价构造一笔未签名挂售交易。
 * Construct an unsigned listing transaction for the holder, item and asking price.
 * @param input 会话网络、实物 UUID、Mint、卖家公钥和整数报价。 / Session network, item UUID, mint, seller address and integer price.
 * @param signal 切到账户或离开页面后停止准备。 / Abort preparation when switching accounts or leaving the page.
 * @returns 供卖家审核的交易、有效期、托管地址和网络费估计。 / Transaction, lifetime, escrow address and fee quote for seller review.
 * @throws 网络、报价、NFT 持有状态无效或链上 RPC 不可用。 / On an invalid network, price, NFT holding, or unavailable RPC.
 */
export async function prepareListingTransaction(
  input: ListingInput,
  signal: AbortSignal,
): Promise<PreparedListingTransaction> {
  const number = input.listingNo ?? firstListingNumber;
  if (input.network !== appConfig.network || input.priceLamports < 1n || input.priceLamports > maxListingValue ||
      number < firstListingNumber || number > maxListingValue) {
    throw new Error("挂售网络或报价无效，请检查后重试。");
  }

  /** 卖家、Mint 和 Trove 程序使用当前会话与前端配置的公钥。 / Seller, mint and program keys are drawn from the session and app configuration. */
  const seller = new PublicKey(input.sellerWallet);
  const mint = new PublicKey(input.mintAddress);
  const program = new PublicKey(appConfig.troveProgramId);
  const seed = itemSeed(input.itemId);

  signal.throwIfAborted();
  const [genesisHash, holdings] = await Promise.all([
    connection.getGenesisHash(),
    connection.getParsedTokenAccountsByOwner(seller, { mint }),
  ]);
  signal.throwIfAborted();

  verifyListingNetwork(input.network, genesisHash);

  // 查询当前钱包持有的一枚 NFT，允许使用此钱包的普通 SPL 账户。
  // Select a directly held NFT, including holdings in an ordinary SPL token account.
  const holding = holdings.value.find(({ account }) => {
    const parsed = account.data.parsed as ParsedTokenHolding | null;
    const info = parsed?.info;
    return account.owner.equals(tokenProgram) && parsed?.type === "account" &&
      info?.mint === input.mintAddress && info.owner === input.sellerWallet && info.state === "initialized" &&
      info.tokenAmount?.amount === "1" && info.tokenAmount.decimals === 0;
  });
  if (!holding) throw new Error("当前钱包没有可挂售的这枚 NFT，请刷新收藏。");

  /** 原首笔指令保留，后续挂单需传入前一笔已终止的挂单。 / Keep the original opening instruction and provide the previous terminal listing for a relist. */
  const [itemRecord] = PublicKey.findProgramAddressSync([new TextEncoder().encode("item"), seed], program);
  const listing = listingKey(program, seed, number);
  const escrow = associatedAccount(listing, mint);
  const previous = number === firstListingNumber ? null : listingKey(program, seed, number - 1n);
  if (previous) {
    const [previousAccount, newAccount] = await connection.getMultipleAccountsInfo([previous, listing]);
    const old = readListing(previousAccount, program, seed, mint, number - 1n);
    // 新 PDA 可以提前转入 SOL，只有已分配数据的账户才占用新编号。
    // A prefunded PDA may hold SOL. Only an allocated account consumes the new sequence number.
    if (old.active || newAccount?.data.length) throw new Error("挂单序号已更新，请刷新收藏后重试。");
  }

  const instruction = new TransactionInstruction({
    programId: program,
    data: previous
      ? listingData(relistDiscriminator, seed, number, input.priceLamports)
      : listingData(listDiscriminator, seed, input.priceLamports),
    keys: [
      { pubkey: seller, isSigner: true, isWritable: true },
      { pubkey: itemRecord, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: holding.pubkey, isSigner: false, isWritable: true },
      { pubkey: listing, isSigner: false, isWritable: true },
      { pubkey: escrow, isSigner: false, isWritable: true },
      { pubkey: tokenProgram, isSigner: false, isWritable: false },
      { pubkey: associatedTokenProgram, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ...(previous ? [{ pubkey: previous, isSigner: false, isWritable: false }] : []),
    ],
  });
  return buildListingTransaction(seller, instruction, listingComputeUnitLimit, number, listing, escrow, signal);
}

/**
 * 请求 Phantom 对当前钱包审核的原始市场交易签名。 / Request Phantom to sign the wallet's reviewed market transaction unchanged.
 * @param prepared 当前审核的未签名交易及有效期。 / Unsigned transaction under review and its lifetime.
 * @param walletAddress 当前会话的签名人和费用支付人地址。 / Signer and fee payer in the current session.
 * @param signal 切换账户或结束页面操作期间禁止继续签名或提交。 / Prevent signing or submission after a wallet switch or unmount.
 * @returns 已校验签名的交易和其 Base58 回执索引。 / Verified transaction and Base58 receipt reference.
 * @throws 交易过期、账户切换、拒签或钱包改变原文。 / On expiration, account changes, rejection, or a changed message.
 */
export async function signListingTransaction(
  prepared: PreparedListingTransaction,
  walletAddress: string,
  signal: AbortSignal,
): Promise<SignedListingTransaction> {
  signal.throwIfAborted();
  const provider = getPhantomProvider();
  const { transaction } = prepared;
  if (!provider?.signTransaction || provider.publicKey?.toString() !== walletAddress ||
      transaction.feePayer?.toBase58() !== walletAddress) {
    throw new Error("请用当前操作账户连接 Phantom。");
  }

  /** 保存审核过的原文，并在弹窗前用当前 RPC 核对区块哈希。 / Preserve the reviewed message and verify the blockhash on the configured RPC. */
  const originalMessage = transaction.serializeMessage();
  const blockhash = transaction.recentBlockhash;
  if (!blockhash || !(await connection.isBlockhashValid(blockhash)).value) {
    throw new Error("市场交易已过期，请重新核对。");
  }
  signal.throwIfAborted();
  if (provider.publicKey?.toString() !== walletAddress) throw new Error("钱包已切换，请重新登录。");

  const signed = await provider.signTransaction(transaction);
  signal.throwIfAborted();
  if (provider.publicKey?.toString() !== walletAddress) throw new Error("签名期间切换了钱包，请重新登录。");

  // 序列化前确认交易消息未被替换，且当前操作钱包为唯一签名人。
  // Ensure the wallet returned the same message and sole actor signature before serialization.
  const signature = signed.signature;
  if (!signature || signed.signatures.length !== 1 || !signed.serializeMessage().equals(originalMessage)) {
    throw new Error("Phantom 返回的交易内容或签名与交易审核不一致。");
  }

  return { signature: bs58.encode(signature), bytes: signed.serialize() };
}

/** 节点预检已明确拒绝交易，可以刷新状态后重新操作。 / An explicit preflight rejection allows the UI to refresh and retry. */
export class ListingPreflightError extends Error {}

/**
 * 将明确的链上预检错误翻译成页面提示。 / Convert explicit preflight failures to market messages.
 * @param error RPC 调用抛出的错误。 / Error from the RPC request.
 * @returns 可直接重试的预检提示，提交不确定时返回空。 / Definite rejection message, or null when submission is uncertain.
 */
function preflightMessage(error: unknown): string | null {
  if (!(error instanceof SendTransactionError)) return null;
  const { message, logs } = error.transactionError;
  if (!/^transaction simulation failed:/i.test(message)) return null;
  const details = [message, ...(logs ?? [])].join("\n");
  if (/ListingInactive/.test(details)) return "这笔挂单已结束，请刷新查看最新状态。";
  if (/StaleListing(Revision|Price)/.test(details)) return "挂单报价已变化，请按当前报价重新核对。";
  if (/insufficient (funds|lamports)/i.test(details)) return "钱包的 SOL 不足以支付交易、账户免租金余额或手续费。";
  return /error processing instruction/i.test(message) ? "链上预检未通过，请刷新挂单并核对当前网络和余额。" : null;
}

/**
 * 向当前网络广播已经校验的钱包交易。 / Broadcast the verified wallet transaction to the configured cluster.
 * @param signed Phantom 签署并核验后的交易。 / Verified Phantom-signed transaction.
 * @throws RPC 拒绝提交或返回签名不符。 / On RPC rejection or an unexpected transaction signature.
 */
export async function broadcastListingTransaction(signed: SignedListingTransaction): Promise<void> {
  try {
    const signature = await connection.sendRawTransaction(signed.bytes, { maxRetries: 3, preflightCommitment: "confirmed" });
    if (signature !== signed.signature) throw new Error("RPC 返回的签名与已签名交易不符。");
  } catch (error) {
    const message = preflightMessage(error);
    if (message) throw new ListingPreflightError(message);
    throw error;
  }
}

/**
 * 查询最终确认的链上高度是否越过该交易的有效期。 / Check whether finalized chain height has passed this transaction's lifetime.
 * @param lastValidBlockHeight 交易可被纳入链上的最后区块高度。 / Last block height at which the transaction was eligible for inclusion.
 * @returns 最终确认高度超过有效期时返回真。 / True once finalized height has passed the lifetime.
 */
export async function isListingTransactionExpired(lastValidBlockHeight: number): Promise<boolean> {
  return (await connection.getBlockHeight("finalized")) > lastValidBlockHeight;
}
