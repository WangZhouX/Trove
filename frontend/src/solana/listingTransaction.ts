import { ComputeBudgetProgram, Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { appConfig } from "../shared/config/appConfig";
import type { SolanaNetwork } from "../shared/config/appConfig";
import { getPhantomProvider } from "./phantom";

/** 链上挂售使用经典 SPL Token 和关联代币账户程序。 / Listings use the classic SPL Token and associated token account programs. */
const tokenProgram = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const associatedTokenProgram = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

/** Devnet 的完整创世哈希及另外两个公共网络的标识前缀。 / Full Devnet genesis hash and identifiers for the other public clusters. */
const devnetGenesisHash = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const otherPublicGenesisPrefixes = ["5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z"];

/** Anchor 指令标识、首笔挂单序号及链上报价上限。 / Anchor discriminator, first listing number and on-chain price ceiling. */
const listDiscriminator = Uint8Array.of(174, 245, 22, 211, 228, 103, 121, 13);
const firstListingNumber = 1n;
const maxPriceLamports = (1n << 64n) - 1n;

/** 覆盖创建托管账户所需的计算量。 / Budget for a listing that creates its escrow account. */
const listingComputeUnitLimit = 80_000;
/** 每个计算单元支付的优先费，单位为微 lamport。 / Priority price in micro-lamports per compute unit. */
const listingComputeUnitPrice = 100;

/** 挂售交易固定使用页面配置的 RPC，避免钱包应用接管提交网络。 / Listing transactions use the configured RPC for submission. */
const connection = new Connection(appConfig.solanaRpcUrl, "confirmed");

/** 由收藏页提交的首笔挂售参数。 / First-listing inputs from the collection page. */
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
}

/** 展示审核所需的未签名交易及其链上账户。 / Unsigned transaction and its on-chain accounts for review. */
export interface PreparedListingTransaction {
  /** Phantom 待审、由卖家作为唯一签名人的交易。 / Transaction for Phantom review with the seller as sole signer. */
  transaction: Transaction;
  /** 此交易区块哈希的最后可用高度。 / Last valid block height for the transaction's blockhash. */
  lastValidBlockHeight: number;
  /** Trove 挂单 PDA 公钥。 / Trove listing PDA. */
  listingAddress: string;
  /** 用于持有 NFT 的挂单托管账户。 / Listing escrow token account that will hold the NFT. */
  escrowTokenAccount: string;
  /** 网络手续费估计，单位 lamports，报价暂不可用时为空。 / Network fee in lamports, null when a quote is unavailable. */
  feeLamports: number | null;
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
 * 将标准 UUID 转为 Anchor 使用的 16 字节。 / Convert a standard UUID to its 16-byte Anchor representation.
 * @param itemId 收藏实物 UUID。 / Custody item UUID.
 * @returns UUID 的原始字节，顺序与文本表示一致。 / Raw UUID bytes in the order shown by the text representation.
 * @throws 实物 UUID 格式错误。 / If the item UUID is invalid.
 */
function itemSeed(itemId: string): Uint8Array {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(itemId)) {
    throw new Error("藏品编号无效，请刷新收藏。");
  }

  const hex = itemId.replaceAll("-", "");
  return Uint8Array.from({ length: 16 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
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
  if (input.network !== appConfig.network || input.priceLamports < 1n || input.priceLamports > maxPriceLamports) {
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

  // Devnet 必须匹配规范哈希，Localnet 不能误连已知公共网络。
  // Devnet must match the canonical hash, and Localnet must not target a known public cluster.
  const isDevnet = genesisHash === devnetGenesisHash;
  if (input.network === "devnet" ? !isDevnet
    : isDevnet || otherPublicGenesisPrefixes.some((prefix) => genesisHash.startsWith(prefix))) {
    throw new Error("连接的 Solana RPC 与挂售网络不符。");
  }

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

  /** 首次挂单编号以小端 u64 固定为 1，托管 ATA 的所有者为挂单 PDA。 / The first listing uses little-endian u64 one and owns its escrow ATA. */
  const listingNumberSeed = new Uint8Array(8);
  new DataView(listingNumberSeed.buffer).setBigUint64(0, firstListingNumber, true);
  const encoder = new TextEncoder();
  const [itemRecord] = PublicKey.findProgramAddressSync([encoder.encode("item"), seed], program);
  const [listing] = PublicKey.findProgramAddressSync([encoder.encode("listing"), seed, listingNumberSeed], program);
  const [escrow] = PublicKey.findProgramAddressSync(
    [listing.toBytes(), tokenProgram.toBytes(), mint.toBytes()],
    associatedTokenProgram,
  );

  /** 指令字节由清晰可重放的 Anchor 判别符、UUID 和小端整数报价组成。 / Wire data contains the Anchor discriminator, UUID and little-endian integer price. */
  const instructionData = new Uint8Array(32);
  instructionData.set(listDiscriminator);
  instructionData.set(seed, listDiscriminator.length);
  new DataView(instructionData.buffer).setBigUint64(24, input.priceLamports, true);

  const listingInstruction = new TransactionInstruction({
    programId: program,
    // web3.js v1 在编译消息时把 data 作为字节数组编码；避免依赖浏览器全局 Buffer。
    // web3.js v1 encodes data as a byte array when compiling messages, so no global browser Buffer is needed.
    data: instructionData as TransactionInstruction["data"],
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
    ],
  });

  /** 报价校验完成后才取新区块哈希，为签名审核预留有效期。 / Fetch a fresh blockhash after quote validation to leave time for wallet review. */
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
  signal.throwIfAborted();
  // 在审核前固定计算预算和费率，Phantom 签名时会保留这些费用指令。
  // Set the compute budget and price before review so Phantom keeps the reviewed fee instructions.
  const transaction = new Transaction({ feePayer: seller, blockhash, lastValidBlockHeight }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: listingComputeUnitLimit }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: listingComputeUnitPrice }),
    listingInstruction,
  );
  const feeLamports = await transaction.getEstimatedFee(connection).catch(() => null);
  signal.throwIfAborted();

  return { transaction, lastValidBlockHeight, listingAddress: listing.toBase58(), escrowTokenAccount: escrow.toBase58(), feeLamports };
}

/**
 * 请求 Phantom 对卖家审核的原始挂售交易签名。 / Request Phantom to sign the seller's reviewed listing transaction unchanged.
 * @param prepared 当前审核的未签名交易及有效期。 / Unsigned transaction under review and its lifetime.
 * @param sellerWallet 当前会话的签名人和费用支付人地址。 / Signer and fee payer in the current session.
 * @param signal 切换账户或结束页面操作期间禁止继续签名或提交。 / Prevent signing or submission after a wallet switch or unmount.
 * @returns 已校验签名的交易和其 Base58 回执索引。 / Verified transaction and Base58 receipt reference.
 * @throws 交易过期、账户切换、拒签或钱包改变原文。 / On expiration, account changes, rejection, or a changed message.
 */
export async function signListingTransaction(
  prepared: PreparedListingTransaction,
  sellerWallet: string,
  signal: AbortSignal,
): Promise<SignedListingTransaction> {
  signal.throwIfAborted();
  const provider = getPhantomProvider();
  const { transaction } = prepared;
  if (!provider?.signTransaction || provider.publicKey?.toString() !== sellerWallet ||
      transaction.feePayer?.toBase58() !== sellerWallet) {
    throw new Error("请用当前收藏账户连接 Phantom。");
  }

  /** 保存审核过的原文，并在弹窗前用当前 RPC 核对区块哈希。 / Preserve the reviewed message and verify the blockhash on the configured RPC. */
  const originalMessage = transaction.serializeMessage();
  const blockhash = transaction.recentBlockhash;
  if (!blockhash || !(await connection.isBlockhashValid(blockhash)).value) {
    throw new Error("挂售交易已过期，请重新准备。");
  }
  signal.throwIfAborted();
  if (provider.publicKey?.toString() !== sellerWallet) throw new Error("钱包已切换，请重新登录。");

  const signed = await provider.signTransaction(transaction);
  signal.throwIfAborted();
  if (provider.publicKey?.toString() !== sellerWallet) throw new Error("签名期间切换了钱包，请重新登录。");

  // 序列化前确认交易消息未被替换，且卖家为唯一签名人。
  // Ensure the wallet returned the same message and sole seller signature before serialization.
  const signature = signed.signature;
  if (!signature || signed.signatures.length !== 1 || !signed.serializeMessage().equals(originalMessage)) {
    throw new Error("Phantom 返回的交易内容或签名与挂售审核不一致。");
  }

  return { signature: bs58.encode(signature), bytes: signed.serialize() };
}

/**
 * 向当前网络广播已经校验的钱包交易。 / Broadcast the verified wallet transaction to the configured cluster.
 * @param signed Phantom 签署并核验后的交易。 / Verified Phantom-signed transaction.
 * @throws RPC 拒绝提交或返回签名不符。 / On RPC rejection or an unexpected transaction signature.
 */
export async function broadcastListingTransaction(signed: SignedListingTransaction): Promise<void> {
  const signature = await connection.sendRawTransaction(signed.bytes, { maxRetries: 3 });
  if (signature !== signed.signature) throw new Error("RPC 返回的签名与挂售交易不符。");
}

/**
 * 查询最终确认的链上高度是否越过该交易的有效期。 / Check whether finalized chain height has passed this transaction's lifetime.
 * @param lastValidBlockHeight 交易可被纳入链上的最后区块高度。 / Last block height at which the transaction was eligible for inclusion.
 * @returns 最终确认高度超过有效期时返回真。 / True once finalized height has passed the lifetime.
 */
export async function isListingTransactionExpired(lastValidBlockHeight: number): Promise<boolean> {
  return (await connection.getBlockHeight("finalized")) > lastValidBlockHeight;
}
