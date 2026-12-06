import { ComputeBudgetProgram, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY, Transaction } from "@solana/web3.js";
import type { BlindBoxClaimTransaction } from "../features/blind-box/api/prepareBlindBoxClaim";
import type { BuyerBlindBoxOrder } from "../features/blind-box/blindBoxTypes";
import { appConfig } from "../shared/config/appConfig";
import { associatedAccount, associatedTokenProgram, itemSeed, listingConnection, tokenProgram, verifyListingNetwork } from "./listingWire";
import { broadcastMintTransaction, isMintTransactionExpired, signMintTransaction } from "./mintTransaction";
import { getPhantomProvider } from "./phantom";

/** Anchor 领取指令和市场配置账户的 8 字节判别符。 / Eight-byte Anchor discriminators for the claim instruction and market configuration. */
const claimDiscriminator = Uint8Array.of(40, 198, 222, 236, 214, 25, 87, 77);
const marketDiscriminator = Uint8Array.of(119, 255, 200, 88, 252, 82, 128, 24);

/** 铸造模板唯一允许的计算预算与 Metaplex 程序。 / The sole permitted mint compute budget and the Metaplex program. */
const mintComputeBudget = ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 });
const metadataProgram = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

/** 链上种子和内嵌收藏元数据均用 UTF-8。 / On-chain seeds and embedded collectible metadata use UTF-8. */
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const metadataPrefix = "data:application/json;base64,";
const javaLeadingTrailingSpace = /^[\u0009-\u000d\u001c-\u0020\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+|[\u0009-\u000d\u001c-\u0020\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+$/gu;

/**
 * 从当前程序与奖品 UUID 派生可反复核对的 Mint。 / Derives the reusable expected Mint from the configured program and prize UUID.
 * @param itemId 开盒揭晓的固定实物 UUID。 / Fixed custody UUID revealed on opening.
 * @returns NFT Mint PDA 的 Base58 地址。 / Base58 address of the NFT Mint PDA.
 */
export function blindBoxClaimMintAddress(itemId: string): string {
  return PublicKey.findProgramAddressSync([encoder.encode("mint"), itemSeed(itemId)], new PublicKey(appConfig.troveProgramId))[0].toBase58();
}

/**
 * 派生固定 Metaplex 元数据或 Master Edition 地址。 / Derives a canonical Metaplex metadata or master-edition account.
 * @param mint 本订单 NFT 或 Trove 集合的 Mint。 / The order NFT's or Trove collection's Mint.
 * @param edition 是否派生 Master Edition。 / Whether to derive the master edition.
 * @returns 由固定程序拥有的 PDA 密钥。 / PDA key belonging to the configured program.
 */
function metadataAccount(mint: PublicKey, edition = false): PublicKey {
  const seeds = [encoder.encode("metadata"), metadataProgram.toBytes(), mint.toBytes()];
  if (edition) seeds.push(encoder.encode("edition"));
  return PublicKey.findProgramAddressSync(seeds, metadataProgram)[0];
}

/**
 * 用服务器相同的 Unicode strip 范围与 UTF-8 字节上限核对 NFT 名称。 / Matches the gateway's Unicode strip range and UTF-8 byte bound for the NFT name.
 * @param title 已揭晓的奖品名称。 / Revealed prize title.
 * @returns 不拆分 Unicode 字符的最多 32 字节前缀。 / Up to 32 UTF-8 bytes without splitting a Unicode character.
 */
function expectedName(title: string): string {
  let name = "";
  let size = 0;
  for (const codePoint of title.replace(javaLeadingTrailingSpace, "")) {
    const length = encoder.encode(codePoint).length;
    if (size + length > 32) break;
    name += codePoint;
    size += length;
  }
  return name;
}

/**
 * 验证 Borsh 编码的两个字符串和公开内嵌元数据。 / Verifies both Borsh strings and public embedded metadata.
 * @param data 领取指令字节。 / Claim instruction bytes.
 * @param title 订单已揭晓的奖品名称。 / Prize title already revealed for this order.
 * @returns 指令仅使用固定名称和 TROVE 公开元数据时为真。 / True only for fixed name and public TROVE metadata.
 */
function verifyClaimMetadata(data: Uint8Array, title: string): boolean {
  /** 两个 UUID 位于判别符后，名称从第 40 字节开始。 / The two UUIDs follow the discriminator, with the name starting at byte 40. */
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 48) return false;
  const nameLength = view.getUint32(40, true);
  const uriOffset = 44 + nameLength;
  if (!nameLength || nameLength > 32 || uriOffset + 4 > data.length) return false;
  const uriLength = view.getUint32(uriOffset, true);
  if (!uriLength || uriLength > 200 || uriOffset + 4 + uriLength !== data.length) return false;
  const name = decoder.decode(data.subarray(44, uriOffset));
  const uri = decoder.decode(data.subarray(uriOffset + 4));
  if (name !== expectedName(title) || !uri.startsWith(metadataPrefix)) return false;

  /** 接受不同 JSON 键顺序，但内容只允许公开的名称与符号。 / Accept varying JSON key order while restricting content to the public name and symbol. */
  const bytes = Uint8Array.from(atob(uri.slice(metadataPrefix.length)), (byte) => byte.charCodeAt(0));
  const json: unknown = JSON.parse(decoder.decode(bytes));
  return typeof json === "object" && json !== null && !Array.isArray(json) && Object.keys(json).length === 2 &&
    "name" in json && json.name === name && "symbol" in json && json.symbol === "TROVE";
}

/**
 * 在展示 Phantom 审核前校验原订单、指定奖品、固定账户和协签。 / Validates the original order, fixed prize, canonical accounts, and co-signature before showing Phantom review.
 * @param prepared 后端提交供买家审核的领取交易。 / Backend-supplied claim transaction for buyer review.
 * @param order 当前已开盒订单及付款凭证。 / Current opened order and its payment receipt.
 * @returns 验证后的交易及 RPC 必须核对的授权信息。 / Verified transaction plus authorization facts to check on RPC.
 * @throws 不匹配的指令、元数据、地址、网络、费用支付人或签名。 / On mismatched instructions, metadata, addresses, network, fee payer, or signatures.
 */
export function decodeBlindBoxClaim(prepared: BlindBoxClaimTransaction, order: BuyerBlindBoxOrder) {
  /** 区块高度采用 RPC 的安全整数，签名人和奖品来自已核对的订单。 / Heights use RPC safe integers; the payer and prize come from the reviewed order. */
  const height = Number(prepared.lastValidBlockHeight);
  const prize = order.opening?.prize;
  if (order.network !== appConfig.network || order.status !== "PAID" || order.opening?.status !== "MINT_PENDING" ||
      !prize || !order.payment || prepared.itemId !== prize.itemId || prepared.recipientWallet !== order.buyerWallet ||
      typeof prepared.lastValidBlockHeight !== "string" || !/^[1-9]\d*$/.test(prepared.lastValidBlockHeight) ||
      !Number.isSafeInteger(height)) throw new Error("领取信息与当前订单或钱包不符，请重新核对。");

  /** 所有可派生账户通过订单和固定程序独立重建。 / Derive every deterministic account independently from the order and fixed program. */
  const program = new PublicKey(appConfig.troveProgramId);
  const buyer = new PublicKey(order.buyerWallet);
  const orderId = itemSeed(order.orderId);
  const itemId = itemSeed(prize.itemId);
  const market = PublicKey.findProgramAddressSync([encoder.encode("market")], program)[0];
  const payment = PublicKey.findProgramAddressSync([encoder.encode("blind_box_payment"), orderId], program)[0];
  const claim = PublicKey.findProgramAddressSync([encoder.encode("blind_box_claim"), orderId], program)[0];
  const record = PublicKey.findProgramAddressSync([encoder.encode("item"), itemId], program)[0];
  const mint = new PublicKey(blindBoxClaimMintAddress(prize.itemId));
  const collection = PublicKey.findProgramAddressSync([encoder.encode("collection")], program)[0];

  /** 编译后的角色、签名权限与固定 Anchor ABI 顺序必须一致。 / Compiled account roles and signer flags must match the fixed Anchor ABI order. */
  const transaction = Transaction.from(Uint8Array.from(atob(prepared.transactionBase64), (byte) => byte.charCodeAt(0)));
  const [budget, instruction] = transaction.instructions;
  const authorizer = instruction?.keys[2]?.pubkey;
  const accounts = [
    [market, false, false], [buyer, true, true], [authorizer, true, false], [payment, false, false],
    [claim, false, true], [record, false, true], [mint, false, true], [associatedAccount(buyer, mint), false, true],
    [metadataAccount(mint), false, true], [metadataAccount(mint, true), false, true], [collection, false, false],
    [metadataAccount(collection), false, true], [metadataAccount(collection, true), false, false],
    [metadataProgram, false, false], [tokenProgram, false, false], [associatedTokenProgram, false, false],
    [SystemProgram.programId, false, false], [SYSVAR_RENT_PUBKEY, false, false],
  ] as const;

  // 除固定计算额度与领取指令外拒绝其它操作，买家始终是费用支付方与 NFT 接收人。
  // Reject anything beyond the fixed compute limit and claim; the buyer always pays fees and receives the NFT.
  if (!authorizer || authorizer.equals(buyer) || transaction.instructions.length !== 2 || !transaction.recentBlockhash ||
      !transaction.feePayer?.equals(buyer) || !budget.programId.equals(mintComputeBudget.programId) ||
      budget.keys.length !== 0 || !budget.data.equals(mintComputeBudget.data) || !instruction.programId.equals(program) ||
      payment.toBase58() !== order.payment.receiptAddress || record.toBase58() !== prepared.itemRecordAddress ||
      mint.toBase58() !== prepared.expectedMintAddress || instruction.keys.length !== accounts.length ||
      !accounts.every(([key, signer, writable], index) => {
        const actual = instruction.keys[index];
        return !!key?.equals(actual.pubkey) && actual.isSigner === signer && actual.isWritable === writable;
      }) ||
      !claimDiscriminator.every((byte, index) => instruction.data[index] === byte) ||
      !orderId.every((byte, index) => instruction.data[8 + index] === byte) ||
      !itemId.every((byte, index) => instruction.data[24 + index] === byte) ||
      !verifyClaimMetadata(instruction.data, prize.title)) {
    throw new Error("领取指令、奖品元数据或账户与已核对订单不符。");
  }

  /** 只有授权人的协签可预先填入。 / Only the authorizer's signature may be populated before approval. */
  const [payer, permission] = transaction.signatures;
  if (transaction.signatures.length !== 2 || !payer.publicKey.equals(buyer) || payer.signature !== null ||
      !permission.publicKey.equals(authorizer) || !permission.signature || !transaction.verifySignatures(false)) {
    throw new Error("领取交易的后台授权无效。");
  }
  return { transaction, market, program, authorizer, height };
}

/**
 * 校验当前网络和市场授权，再请买家用 Phantom 为同一铸造消息补签。 / Validates the current network and market authority before Phantom co-signs the same mint message.
 * @param prepared 后端协签的领取数据。 / Backend co-signed claim data.
 * @param order 已审核订单。 / Reviewed order.
 * @param signal 钱包切换或关闭页面后停止。 / Stops on wallet switch or page exit.
 * @returns 仅在内存广播的双签消息和公开签名。 / Double-signed in-memory message and its public signature.
 */
export async function signBlindBoxClaim(
  prepared: BlindBoxClaimTransaction, order: BuyerBlindBoxOrder, signal: AbortSignal,
): Promise<Awaited<ReturnType<typeof signMintTransaction>>> {
  const { transaction, market, program, authorizer, height } = decodeBlindBoxClaim(prepared, order);
  const wallet = getPhantomProvider();
  if (!wallet?.signTransaction || wallet.publicKey?.toString() !== order.buyerWallet) {
    throw new Error("请用购买时的钱包连接 Phantom。");
  }

  /** 用链上的最终配置核对服务端协签角色。 / Validate the backend signer against the finalized on-chain configuration. */
  const [genesis, configuration, currentHeight] = await Promise.all([
    listingConnection.getGenesisHash(), listingConnection.getAccountInfo(market, "finalized"),
    listingConnection.getBlockHeight("confirmed"),
  ]);
  verifyListingNetwork(order.network, genesis);
  if (currentHeight > height || !configuration?.owner.equals(program) || configuration.data.length !== 104 ||
      !marketDiscriminator.every((byte, index) => configuration.data[index] === byte) ||
      !new PublicKey(configuration.data.subarray(72)).equals(authorizer)) {
    throw new Error("领取交易已过期或协签方与链上配置不符。");
  }
  signal.throwIfAborted();
  return signMintTransaction(transaction, order.buyerWallet, signal);
}

/**
 * 在确认买家钱包仍相同后，只广播经过验证的已签领取交易。 / Broadcasts only the verified signed claim after confirming the buyer wallet still matches.
 * @param signed 已签领取交易。 / Signed claim transaction.
 * @param buyerWallet 当前应接收 NFT 的买家公钥。 / Buyer public key expected to receive the NFT.
 * @param signal 会话变化时阻止提交之前的交易。 / Prevents stale submission after the session changes.
 */
export async function broadcastBlindBoxClaim(
  signed: Awaited<ReturnType<typeof signMintTransaction>>, buyerWallet: string, signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if (getPhantomProvider()?.publicKey?.toString() !== buyerWallet) throw new Error("钱包已切换，请确认原领取记录。");
  await broadcastMintTransaction(signed);
}

/**
 * 上次领取交易已在最终链中过期后，可用同一凭证重新准备。 / Allows re-preparing the same receipt once the previous claim has finalized past its blockhash lifetime.
 * @param previousHeight 上次签名时的十进制最后有效区块高度。 / Last valid block height saved with the previous signature.
 * @returns 最终确认的区块高度是否超过旧授权。 / Whether the finalized height is above the previous authorization window.
 */
export function isBlindBoxClaimBlockhashExpired(previousHeight: string): Promise<boolean> {
  return isMintTransactionExpired(Number(previousHeight));
}
