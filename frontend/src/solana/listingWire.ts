import { ComputeBudgetProgram, Connection, PublicKey, Transaction } from "@solana/web3.js";
import type { AccountInfo, TransactionInstruction } from "@solana/web3.js";
import { appConfig } from "../shared/config/appConfig";
import type { SolanaNetwork } from "../shared/config/appConfig";

/** Solana 市场使用的 RPC 和经典 SPL 程序地址。 / Configured market RPC and classic SPL program addresses. */
export const listingConnection = new Connection(appConfig.solanaRpcUrl, "confirmed");
export const tokenProgram = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const associatedTokenProgram = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

/** 正整数报价和挂单编号使用 u64，报价版本允许从零起始。 / Prices and listing numbers are positive u64 values; revisions start at zero. */
export const firstListingNumber = 1n;
export const maxListingValue = (1n << 64n) - 1n;

/** 指令与账户种子使用 UTF-8 字节。 / Seed strings use UTF-8 bytes. */
const encoder = new TextEncoder();
/** Devnet 哈希及其他两个公共集群的哈希前缀。 / Devnet genesis hash and the other public cluster prefixes. */
const devnetGenesisHash = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const otherPublicGenesisPrefixes = ["5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z"];
/** 旧版及当前 Listing 账户共用的 8 字节 Anchor 判别符。 / Eight-byte Anchor discriminator shared by legacy and current Listing accounts. */
const listingDiscriminator = Uint8Array.of(218, 32, 50, 73, 43, 134, 26, 58);
/** 固定费率以微 lamport/计算单元计，签名钱包保留原审核消息。 / Fixed micro-lamports per CU so the wallet preserves the reviewed message. */
const listingComputeUnitPrice = 100;

/** 未签名市场交易与签名前应核对的地址、费用和有效期。 / Unsigned market transaction, review addresses, fees and lifetime. */
export interface PreparedListingTransaction {
  /** 只由当前操作钱包签名的交易。 / Transaction requiring only the current acting wallet. */
  transaction: Transaction;
  /** 区块哈希的最后有效高度。 / Last valid block height for the blockhash. */
  lastValidBlockHeight: number;
  /** 确认请求使用的挂单编号，采用十进制字符串。 / Decimal listing number for confirmation. */
  listingNo: string;
  /** 程序拥有的挂单 PDA。 / Program-owned listing PDA. */
  listingAddress: string;
  /** 挂单控制的经典 SPL 代币账户。 / Classic SPL token account controlled by the listing. */
  escrowTokenAccount: string;
  /** 网络手续费估计，单位 lamports，无法估算时为空。 / Estimated network fee in lamports, null if unavailable. */
  feeLamports: number | null;
  /** 市场操作需要新建账户时的免租金余额预估，单位 lamports。 / Estimated rent exemption in lamports for accounts that may be created. */
  listingActionRentLamports?: number;
}

/**
 * 核对应用网络和方便误配的 RPC。 / Reject an RPC configured for the wrong cluster.
 * @param network 当前会话网络。 / Current session network.
 * @param genesisHash RPC 返回的创世哈希。 / Genesis hash returned by the RPC.
 * @throws 会话、配置或创世哈希不匹配。 / If session, configuration or genesis does not match.
 */
export function verifyListingNetwork(network: SolanaNetwork, genesisHash: string): void {
  const isDevnet = genesisHash === devnetGenesisHash;
  if (network !== appConfig.network || (network === "devnet" ? !isDevnet
    : isDevnet || otherPublicGenesisPrefixes.some((prefix) => genesisHash.startsWith(prefix)))) {
    throw new Error("连接的 Solana RPC 与市场网络不符。");
  }
}

/**
 * 将标准 UUID 转为 Anchor 使用的 16 字节。 / Convert a standard UUID to its 16-byte Anchor representation.
 * @param itemId 收藏实物 UUID。 / Custody item UUID.
 * @returns UUID 的原始字节，顺序与文本表示一致。 / Raw UUID bytes in textual order.
 * @throws 实物 UUID 格式错误。 / If the item UUID is invalid.
 */
export function itemSeed(itemId: string): Uint8Array {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(itemId)) {
    throw new Error("藏品编号无效，请刷新页面。");
  }
  const hex = itemId.replaceAll("-", "");
  return Uint8Array.from({ length: 16 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
}

/**
 * 从 UUID 和挂单序号派生地址。 / Derive the listing address from item UUID and sequence.
 * @param program Trove 程序地址。 / Trove program key.
 * @param seed 实物 UUID 原始字节。 / Physical item UUID bytes.
 * @param number 正整数 u64 挂单编号。 / Positive u64 listing number.
 * @returns 指定挂单 PDA。 / PDA of the specified listing.
 */
export function listingKey(program: PublicKey, seed: Uint8Array, number: bigint): PublicKey {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, number, true);
  return PublicKey.findProgramAddressSync([encoder.encode("listing"), seed, bytes], program)[0];
}

/**
 * 派生经典 SPL Token 的规范 ATA。 / Derive a canonical classic SPL Token ATA.
 * @param owner 挂单 PDA 或用户钱包。 / Listing PDA or user wallet.
 * @param mint NFT Mint 公钥。 / NFT mint key.
 * @returns 与所有者和 Mint 绑定的关联代币账户。 / ATA bound to the owner and mint.
 */
export function associatedAccount(owner: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [owner.toBytes(), tokenProgram.toBytes(), mint.toBytes()], associatedTokenProgram,
  )[0];
}

/**
 * 以 ABI 顺序编码指令判别符、UUID 和小端 u64 参数。 / Encode the discriminator, UUID and little-endian u64 arguments.
 * @param discriminator Anchor 指令的 8 字节标识。 / Eight-byte Anchor instruction discriminator.
 * @param seed 实物 UUID 的 16 字节。 / Sixteen physical item UUID bytes.
 * @param args 核验过范围的无符号参数。 / Range-checked unsigned arguments.
 * @returns 可由 web3.js 序列化的指令字节。 / Instruction bytes serialized by web3.js.
 */
export function listingData(discriminator: Uint8Array, seed: Uint8Array, ...args: bigint[]): TransactionInstruction["data"] {
  const data = new Uint8Array(24 + args.length * 8);
  data.set(discriminator);
  data.set(seed, 8);
  const view = new DataView(data.buffer);
  args.forEach((value, index) => view.setBigUint64(24 + index * 8, value, true));
  // web3.js 将指令数据按字节编码，浏览器无需全局 Buffer。
  // web3.js encodes instruction data as bytes, with no global browser Buffer.
  return data as TransactionInstruction["data"];
}

/**
 * 核对程序拥有的挂单及其不可变身份。 / Verify the program-owned listing and its immutable identity.
 * @param account 挂单 PDA 当前账户，查无此账户时为空。 / Listing PDA account, null if missing.
 * @param program Trove 程序公钥。 / Trove program key.
 * @param seed 实物 UUID 原始字节。 / Item UUID bytes.
 * @param mint 挂单的 NFT Mint。 / Expected NFT mint.
 * @param number 挂单序号。 / Expected listing number.
 * @returns 卖家、托管地址、版本、整数报价及有效状态。 / Seller, escrow, revision, integer price and active state.
 * @throws 账户缺失、数据无效或身份不符。 / If the account is missing, malformed or mismatched.
 */
export function readListing(
  account: AccountInfo<Uint8Array> | null, program: PublicKey, seed: Uint8Array, mint: PublicKey, number: bigint,
) {
  // Anchor 判别符、UUID、三个公钥、编号/版本/报价与状态，合计 145 字节。
  // Anchor discriminator, UUID, three keys, number/revision/price and status total 145 bytes.
  if (!account?.owner.equals(program) || account.data.length !== 145) {
    throw new Error("链上找不到此挂单，请刷新页面。");
  }
  const { data } = account;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (!listingDiscriminator.every((byte, index) => data[index] === byte) ||
      !seed.every((byte, index) => data[8 + index] === byte) ||
      !new PublicKey(data.subarray(24, 56)).equals(mint) || view.getBigUint64(120, true) !== number ||
      (data[144] !== 0 && data[144] !== 1)) {
    throw new Error("挂单账户与此藏品不一致，请刷新页面。");
  }
  return {
    seller: new PublicKey(data.subarray(56, 88)),
    escrow: new PublicKey(data.subarray(88, 120)),
    revision: view.getBigUint64(128, true),
    priceLamports: view.getBigUint64(136, true),
    active: data[144] === 1,
  };
}

/**
 * 在签名前固定预算、费率和业务指令。 / Fix the fee budget, price and market instruction before requesting a signature.
 * @param payer 发起操作的钱包，也是唯一签名人。 / Acting wallet and sole signer.
 * @param instruction 已核对的 Trove 指令。 / Verified Trove instruction.
 * @param computeUnits 对应指令的计算预算。 / Compute budget for the instruction.
 * @param number 当前挂单编号。 / Current listing number.
 * @param listing 当前挂单 PDA。 / Current listing PDA.
 * @param escrow 当前挂单的托管账户。 / Current listing escrow.
 * @param signal 切换钱包或离开页面后取消。 / Abort on wallet switch or unmount.
 * @returns 可用于审核、签名和最终确认的交易信息。 / Transaction details for review, signing and finalization.
 */
export async function buildListingTransaction(
  payer: PublicKey, instruction: TransactionInstruction, computeUnits: number, number: bigint,
  listing: PublicKey, escrow: PublicKey, signal: AbortSignal,
): Promise<PreparedListingTransaction> {
  signal.throwIfAborted();
  // 审核前才取区块哈希，预置预算和费率让 Phantom 保留审核原文。
  // Fetch the blockhash before review and set budget and price so Phantom preserves the reviewed message.
  const { blockhash, lastValidBlockHeight } = await listingConnection.getLatestBlockhash();
  const transaction = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: listingComputeUnitPrice }),
    instruction,
  );
  const feeLamports = await transaction.getEstimatedFee(listingConnection).catch(() => null);
  signal.throwIfAborted();
  return {
    transaction, lastValidBlockHeight, listingNo: number.toString(),
    listingAddress: listing.toBase58(), escrowTokenAccount: escrow.toBase58(), feeLamports,
  };
}
