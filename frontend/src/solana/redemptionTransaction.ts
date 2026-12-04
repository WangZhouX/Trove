import { PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import type { PrepareRedemptionTransactionResponse } from "../features/redemption/api/prepareRedemptionTransaction";
import { appConfig } from "../shared/config/appConfig";
import type { SolanaNetwork } from "../shared/config/appConfig";
import { associatedAccount, itemSeed, listingConnection, tokenProgram, verifyListingNetwork } from "./listingWire";
import { getPhantomProvider } from "./phantom";

/** 兑换指令与市场配置账户的 Anchor 判别符，各取 SHA-256 的前八字节。 / Anchor discriminators for redeem and MarketConfig, each the first eight SHA-256 bytes. */
const redeemDiscriminator = Uint8Array.of(184, 12, 86, 149, 70, 196, 97, 225);
const marketDiscriminator = Uint8Array.of(119, 255, 200, 88, 252, 82, 128, 24);

/** 市场、藏品、NFT Mint 与兑换凭证的 UTF-8 种子字节。 / UTF-8 PDA seeds for the market, item record, NFT mint, and redemption receipt. */
const encoder = new TextEncoder();
const marketSeed = encoder.encode("market");
const recordSeed = encoder.encode("item");
const mintSeed = encoder.encode("mint");
const redemptionSeed = encoder.encode("redemption");

/** 钱包打开审核窗口之前必须匹配的公开兑换信息。 / Public redemption details that must match before opening wallet review. */
interface ReviewedRedemption {
  /** 当前会话网络与钱包。 / Network and wallet of the active session. */
  network: SolanaNetwork;
  walletAddress: string;
  /** 草稿 UUID、实物 UUID 与由收藏服务返回的 NFT Mint。 / Draft UUID, custody UUID, and the NFT mint from the collection service. */
  draftId: string;
  itemId: string;
  mintAddress: string;
}

/** 内存中的原始签名交易及可公开核对的签名。 / In-memory signed transaction bytes and its public recovery signature. */
interface SignedRedemption {
  /** 仅在广播期间保留的 wire 字节。 / Wire bytes retained only for broadcast. */
  bytes: Uint8Array;
  /** 费用支付人签名的 Base58 文本。 / Base58 transaction signature of the fee payer. */
  signature: string;
}

/**
 * 解码协签交易并核对精确指令、参数和全部账户。 / Decode the co-signed transaction and verify the exact instruction, arguments, and every account.
 * @param prepared 后端声明的交易消息与有效期。 / Transaction message and lifetime declared by the backend.
 * @param reviewed 已核对的当前钱包、藏品和草稿。 / Reviewed wallet, collectible, and draft.
 * @returns 待钱包补签的消息及其后端签名人。 / Message awaiting the wallet signature and its backend signer.
 * @throws 网络、账户、指令或部分签名无效。 / On invalid network, accounts, instructions, or partial signatures.
 */
export function decodeRedemptionTransaction(
  prepared: PrepareRedemptionTransactionResponse, reviewed: ReviewedRedemption,
) {
  /** RPC 的区块高度以安全整数读取，响应必须与当前审阅目标完全一致。 / Read RPC heights as safe integers and require the response to match the reviewed target. */
  const lastValidBlockHeight = Number(prepared.lastValidBlockHeight);
  if (prepared.network !== reviewed.network || reviewed.network !== appConfig.network ||
      prepared.redeemerWallet !== reviewed.walletAddress ||
      prepared.itemId !== reviewed.itemId || prepared.draftId !== reviewed.draftId ||
      prepared.mintAddress !== reviewed.mintAddress ||
      typeof prepared.lastValidBlockHeight !== "string" || !/^[1-9]\d*$/.test(prepared.lastValidBlockHeight) ||
      !Number.isSafeInteger(lastValidBlockHeight)) {
    throw new Error("兑换交易与当前钱包、藏品、草稿或网络不一致。");
  }

  /** 仅使用已配置程序和已审核的藏品 UUID 重新派生地址。 / Re-derive addresses from the configured program and reviewed custody UUID. */
  const program = new PublicKey(appConfig.troveProgramId);
  const redeemer = new PublicKey(reviewed.walletAddress);
  const item = itemSeed(reviewed.itemId);
  const draft = itemSeed(reviewed.draftId);
  const market = PublicKey.findProgramAddressSync([marketSeed], program)[0];
  const itemRecord = PublicKey.findProgramAddressSync([recordSeed, item], program)[0];
  const mint = PublicKey.findProgramAddressSync([mintSeed, item], program)[0];
  const receipt = PublicKey.findProgramAddressSync([redemptionSeed, item], program)[0];
  const redeemerToken = associatedAccount(redeemer, mint);

  /** 读取消息中的单条 Trove 指令和只读授权账户。 / Read the single Trove instruction and its read-only authorizer account. */
  const transaction = Transaction.from(Uint8Array.from(atob(prepared.serializedTransaction), (byte) => byte.charCodeAt(0)));
  const [instruction] = transaction.instructions;
  const authorizer = instruction?.keys[1]?.pubkey;
  const expectedData = new Uint8Array(40);
  expectedData.set(redeemDiscriminator, 0);
  expectedData.set(item, 8);
  expectedData.set(draft, 24);

  /** 各账户按链上 ABI 顺序绑定公钥、签名权限和写权限。 / Bind keys, signing, and write privileges in on-chain ABI order. */
  const expectedAccounts = [
    [redeemer, true, true],
    [authorizer, true, false],
    [market, false, false],
    [itemRecord, false, false],
    [mint, false, true],
    [redeemerToken, false, true],
    [receipt, false, true],
    [tokenProgram, false, false],
    [SystemProgram.programId, false, false],
  ] as const;

  // 拒绝附带指令、额外签名人、不匹配的地址与其它消息修改。
  // Reject extra instructions or signers, mismatched addresses, and message changes.
  if (transaction.instructions.length !== 1 || !instruction?.programId.equals(program) ||
      !authorizer || redeemer.equals(authorizer) || !transaction.feePayer?.equals(redeemer) ||
      !transaction.recentBlockhash || transaction.recentBlockhash !== prepared.blockhash ||
      mint.toBase58() !== reviewed.mintAddress || receipt.toBase58() !== prepared.receiptAddress ||
      instruction.data.length !== expectedData.length || !expectedData.every((byte, index) => instruction.data[index] === byte) ||
      instruction.keys.length !== expectedAccounts.length ||
      !expectedAccounts.every(([key, isSigner, isWritable], index) => {
        const actual = instruction.keys[index];
        return key?.equals(actual.pubkey) && actual.isSigner === isSigner && actual.isWritable === isWritable;
      })) {
    throw new Error("兑换交易的销毁指令、NFT 或凭证账户与核对结果不符。");
  }

  /** 费用支付人仍须签名，只有后台授权签名已填入。 / The fee payer still has to sign and only the backend signature may be populated. */
  const [payer, permission] = transaction.signatures;
  if (transaction.signatures.length !== 2 || !payer.publicKey.equals(redeemer) || payer.signature !== null ||
      !permission.publicKey.equals(authorizer) || !permission.signature || !transaction.verifySignatures(false)) {
    throw new Error("后台的兑换授权签名无效。");
  }

  return { transaction, market, authorizer, program, lastValidBlockHeight };
}

/**
 * 检查市场授权器和块哈希，再请 Phantom 为同一条消息补签。 / Check the registered authorizer and blockhash, then have Phantom sign the same message.
 * @param prepared 后端的协签交易。 / Partially signed backend transaction.
 * @param reviewed 用户已确认的草稿、钱包、NFT 和网络。 / Draft, wallet, NFT, and network confirmed by the holder.
 * @param signal 钱包会话或页面改变时阻止继续签名或广播。 / Stops signature or broadcast after session or page changes.
 * @returns 已核验的完整交易字节和公开交易签名。 / Verified complete wire bytes and public transaction signature.
 * @throws 用户拒签、钱包切换、授权无效或 RPC 网络不匹配。 / On rejection, wallet switch, invalid authorization, or RPC network mismatch.
 */
export async function signRedemptionTransaction(
  prepared: PrepareRedemptionTransactionResponse, reviewed: ReviewedRedemption, signal: AbortSignal,
): Promise<SignedRedemption> {
  const { transaction, market, authorizer, program, lastValidBlockHeight } = decodeRedemptionTransaction(prepared, reviewed);
  const provider = getPhantomProvider();
  if (!provider?.signTransaction || provider.publicKey?.toString() !== reviewed.walletAddress) {
    throw new Error("请用当前持有藏品的钱包连接 Phantom。");
  }

  /** 市场状态采用最终确认，块哈希有效性与当前配置网络同时核对。 / Read market state at finality while checking the blockhash on the configured cluster. */
  const [genesis, configuration, validity, height] = await Promise.all([
    listingConnection.getGenesisHash(),
    listingConnection.getAccountInfo(market, "finalized"),
    listingConnection.isBlockhashValid(prepared.blockhash),
    listingConnection.getBlockHeight("confirmed"),
  ]);
  verifyListingNetwork(reviewed.network, genesis);
  if (!validity.value || height > lastValidBlockHeight) {
    throw new Error("兑换交易已过期，请查询确认结果后再继续。");
  }
  // MarketConfig 包含 8 字节判别符及三个 32 字节公钥，授权器位于最后。
  // MarketConfig contains an 8-byte discriminator and three 32-byte public keys. The authorizer is last.
  if (!configuration?.owner.equals(program) || configuration.data.length !== 104 ||
      !marketDiscriminator.every((byte, index) => configuration.data[index] === byte) ||
      !new PublicKey(configuration.data.subarray(72, 104)).equals(authorizer)) {
    throw new Error("兑换交易的授权方与链上市场配置不一致。");
  }
  signal.throwIfAborted();
  if (provider.publicKey?.toString() !== reviewed.walletAddress) throw new Error("钱包已切换，请重新登录。");

  /** Phantom 审核前保存原消息与后台签名，检测扩展返回的任何修改。 / Snapshot the message and backend signature before Phantom approval to detect any returned changes. */
  const message = transaction.serializeMessage();
  const authorization = transaction.signatures[1].signature?.slice();
  const signed = await provider.signTransaction(transaction);
  signal.throwIfAborted();
  if (provider.publicKey?.toString() !== reviewed.walletAddress) throw new Error("签名期间切换了钱包，请重新登录。");

  if (!signed.signature || !signed.serializeMessage().equals(message) || !authorization ||
      !signed.signatures[1]?.signature?.equals(authorization)) {
    throw new Error("Phantom 返回的交易或授权签名与已核对内容不符。");
  }
  // 序列化时核验双方签名，通过后才返回可广播的字节。
  // Serialization verifies both signatures before returning bytes for broadcast.
  return { bytes: signed.serialize(), signature: bs58.encode(signed.signature) };
}

/**
 * 仅向应用配置的 RPC 广播已经核验签名的兑换交易。 / Broadcast the verified signed redemption to the configured RPC only.
 * @param signed 已验证签名的内存交易。 / In-memory transaction with verified signatures.
 * @param walletAddress 本次兑换的付款钱包。 / Wallet paying for the redemption.
 * @param signal 广播前检查会话仍然有效。 / Ensures the session still applies before broadcasting.
 * @throws 钱包切换、提交失败或返回签名不一致。 / On wallet change, submission failure, or an unexpected signature.
 */
export async function broadcastRedemptionTransaction(
  signed: SignedRedemption, walletAddress: string, signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if (getPhantomProvider()?.publicKey?.toString() !== walletAddress) throw new Error("钱包已切换，请重新登录。");
  const signature = await listingConnection.sendRawTransaction(signed.bytes, { maxRetries: 3 });
  if (signature !== signed.signature) throw new Error("RPC 返回的签名与兑换交易不符。");
}
