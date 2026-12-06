import { PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import type { BlindBoxPaymentTransaction } from "../features/blind-box/api/prepareBlindBoxPayment";
import type { BuyerBlindBoxOrder } from "../features/blind-box/blindBoxTypes";
import { appConfig } from "../shared/config/appConfig";
import { itemSeed, listingConnection, maxListingValue, verifyListingNetwork } from "./listingWire";
import { getPhantomProvider } from "./phantom";

/** Anchor 指令及账户判别符均取名称哈希的前八字节。 / Anchor instruction and account discriminators are the first eight bytes of their names' hashes. */
const payDiscriminator = Uint8Array.of(96, 68, 67, 187, 138, 72, 116, 239);
const marketDiscriminator = Uint8Array.of(119, 255, 200, 88, 252, 82, 128, 24);

/** 市场配置与唯一付款凭证的 UTF-8 种子。 / UTF-8 seeds for the market configuration and unique payment receipt. */
const encoder = new TextEncoder();
const marketSeed = encoder.encode("market");
const paymentSeed = encoder.encode("blind_box_payment");

/** 签名前已核对的订单条款。 / Order terms checked before requesting the wallet's signature. */
type ReviewedPayment = Pick<BuyerBlindBoxOrder, "network" | "buyerWallet" | "orderId" | "seriesId" | "priceLamports" | "expiresAtSlot">;

/** 仅在内存广播的签名数据，以及用于恢复的公开签名。 / Signed data broadcast from memory and the public recovery signature. */
interface SignedBlindBoxPayment {
  /** 双方签名验证通过的序列化交易。 / Serialized transaction carrying both verified signatures. */
  bytes: Uint8Array;
  /** 钱包作为费用支付人的 Base58 签名。 / Base58 fee-payer signature. */
  signature: string;
}

/**
 * 将链上固定条款转为精确的正整数 u64。 / Parses immutable terms as exact positive u64 values.
 * @param value 后端提供的十进制整数文本。 / Decimal integer text provided by the backend.
 * @returns 不发生舍入的链上数值。 / Exact on-chain number.
 * @throws 数值无法安全编码为 u64 时抛出。 / When the value cannot be encoded as u64.
 */
function readPaymentValue(value: string): bigint {
  if (typeof value !== "string" || !/^[1-9]\d{0,19}$/.test(value) || BigInt(value) > maxListingValue) {
    throw new Error("付款金额或截止槽无效，请重新核对订单。");
  }
  return BigInt(value);
}

/**
 * 核对协签交易只付款到审核展示的收款方，绑定同一订单、系列和期限。 / Checks that the co-signed transaction only pays the reviewed treasury and binds the same order, series, and expiry.
 * @param prepared 后端返回的协签与可见收款信息。 / Backend co-signature and visible receiving account.
 * @param order 钱包已登录会话核验的订单条款。 / Reviewed order terms for the signed-in wallet.
 * @returns 付款交易及需核对的链上配置。 / Payment transaction and the configuration to verify.
 * @throws 附带指令、账户、金额或授权与核对结果不符时抛出。 / On extra instructions or mismatched accounts, price, or authorization.
 */
export function decodeBlindBoxPayment(prepared: BlindBoxPaymentTransaction, order: ReviewedPayment) {
  /** 高度使用 RPC 的安全整数，价格和截止槽在编码时以 u64 保存。 / Heights use RPC safe integers, while the price and deadline are encoded as u64. */
  const height = Number(prepared.lastValidBlockHeight);
  if (order.network !== appConfig.network || typeof prepared.lastValidBlockHeight !== "string" ||
      !/^[1-9]\d*$/.test(prepared.lastValidBlockHeight) || !Number.isSafeInteger(height)) {
    throw new Error("付款网络或交易有效期不正确，请重新核对订单。");
  }

  /** 从应用配置和订单重新派生，而非信任返回的凭证地址。 / Derive the receipt from application configuration and the order independently of the response. */
  const program = new PublicKey(appConfig.troveProgramId);
  const buyer = new PublicKey(order.buyerWallet);
  const treasury = new PublicKey(prepared.treasuryWallet);
  const orderId = itemSeed(order.orderId);
  const market = PublicKey.findProgramAddressSync([marketSeed], program)[0];
  const receipt = PublicKey.findProgramAddressSync([paymentSeed, orderId], program)[0];

  /** 指令依次编码判别符、两个 UUID、金额和最后付款槽。 / Instruction encodes discriminator, two UUIDs, price, and deadline in order. */
  const data = new Uint8Array(56);
  data.set(payDiscriminator, 0);
  data.set(orderId, 8);
  data.set(itemSeed(order.seriesId), 24);
  const amounts = new DataView(data.buffer);
  const slotDeadline = readPaymentValue(order.expiresAtSlot);
  amounts.setBigUint64(40, readPaymentValue(order.priceLamports), true);
  amounts.setBigUint64(48, slotDeadline, true);

  /** 除授权人需从链上核对外，其余公钥和权限可按已知条款重建。 / Rebuild every account and privilege from known terms except the signer confirmed on-chain. */
  const transaction = Transaction.from(Uint8Array.from(atob(prepared.transactionBase64), (byte) => byte.charCodeAt(0)));
  const [instruction] = transaction.instructions;
  const blockhash = transaction.recentBlockhash;
  const authorizer = instruction?.keys[1]?.pubkey;
  const expected = [
    [buyer, true, true],
    [authorizer, true, false],
    [market, false, false],
    [treasury, false, true],
    [receipt, false, true],
    [SystemProgram.programId, false, false],
  ] as const;

  // 买家支付测试 SOL 与网络费用。其它指令或费用支付人均会改变审核范围。
  // The buyer pays test SOL and network fees. Additional instructions or another fee payer change the reviewed scope.
  if (!authorizer || buyer.equals(authorizer) || buyer.equals(treasury) ||
      !transaction.feePayer?.equals(buyer) || !blockhash ||
      transaction.instructions.length !== 1 || !instruction.programId.equals(program) ||
      receipt.toBase58() !== prepared.receiptAddress || instruction.data.length !== data.length ||
      !data.every((byte, index) => instruction.data[index] === byte) || instruction.keys.length !== expected.length ||
      !expected.every(([key, isSigner, isWritable], index) => {
        const actual = instruction.keys[index];
        return key?.equals(actual.pubkey) && actual.isSigner === isSigner && actual.isWritable === isWritable;
      })) {
    throw new Error("付款交易的订单、金额、收款方或凭证与核对结果不符。");
  }

  /** 只有服务器的协签可以预先存在。 / Only the verified backend signature may be pre-populated. */
  const [payer, permission] = transaction.signatures;
  if (transaction.signatures.length !== 2 || !payer.publicKey.equals(buyer) || payer.signature !== null ||
      !permission.publicKey.equals(authorizer) || !permission.signature || !transaction.verifySignatures(false)) {
    throw new Error("盲盒付款授权签名无效。");
  }

  return { transaction, program, market, authorizer, blockhash, height, slotDeadline };
}

/**
 * 检查实际链上授权和有效期，再请 Phantom 补签审核过的消息。 / Check on-chain authorization and validity, then ask Phantom to co-sign the reviewed message.
 * @param prepared 当前订单协签交易。 / Co-signed payment for the current order.
 * @param order 已核对的单盒订单条款与钱包。 / Reviewed single-box terms and wallet.
 * @param signal 钱包或页面变化时取消后续提交。 / Stops submission after wallet or page changes.
 * @returns 内存签名交易和公开签名。 / Signed in-memory transaction and public signature.
 */
export async function signBlindBoxPayment(
  prepared: BlindBoxPaymentTransaction, order: ReviewedPayment, signal: AbortSignal,
): Promise<SignedBlindBoxPayment> {
  const { transaction, program, market, authorizer, blockhash, height, slotDeadline } = decodeBlindBoxPayment(prepared, order);
  const wallet = getPhantomProvider();
  if (!wallet?.signTransaction || wallet.publicKey?.toString() !== order.buyerWallet) {
    throw new Error("请用当前下单钱包连接 Phantom。");
  }

  /** 校验配置账户属于当前部署，另行读取块哈希和链上截止槽。 / Verify the configuration belongs to this deployment and read the blockhash and deadline slot separately. */
  const [genesis, configuration, validity, currentHeight, currentSlot] = await Promise.all([
    listingConnection.getGenesisHash(),
    listingConnection.getAccountInfo(market, "finalized"),
    listingConnection.isBlockhashValid(blockhash, { commitment: "confirmed" }),
    listingConnection.getBlockHeight("confirmed"),
    listingConnection.getSlot("confirmed"),
  ]);
  verifyListingNetwork(order.network, genesis);
  if (!validity.value || currentHeight > height || BigInt(currentSlot) > slotDeadline) {
    throw new Error("这次付款授权已过期，请重新核对同一订单。");
  }

  // 判别符和三个 Pubkey 共 104 字节。现有部署的最后一个 Pubkey 是协签授权人。
  // The discriminator and three pubkeys occupy 104 bytes. The final pubkey in the deployed format is the co-authorizer.
  if (!configuration?.owner.equals(program) || configuration.data.length !== 104 ||
      !marketDiscriminator.every((byte, index) => configuration.data[index] === byte) ||
      !new PublicKey(configuration.data.subarray(72, 104)).equals(authorizer)) {
    throw new Error("盲盒付款授权人与链上市场配置不一致。");
  }

  signal.throwIfAborted();
  if (wallet.publicKey?.toString() !== order.buyerWallet) throw new Error("钱包已切换，请重新登录。");

  /** 保留原审核消息和授权签名，验证 Phantom 未改变任何付款条款。 / Snapshot the reviewed message and authority signature and ensure Phantom did not change any terms. */
  const message = transaction.serializeMessage();
  const authorization = transaction.signatures[1].signature?.slice();
  const signed = await wallet.signTransaction(transaction);
  signal.throwIfAborted();
  if (wallet.publicKey?.toString() !== order.buyerWallet || !signed.signature || !authorization ||
      !signed.serializeMessage().equals(message) || !signed.signatures[1]?.signature?.equals(authorization)) {
    throw new Error("签名钱包或交易内容发生变化，请重新核对订单。");
  }
  return { bytes: signed.serialize(), signature: bs58.encode(signed.signature) };
}

/**
 * 将已验证的付款交易广播到配置的 RPC。 / Sends the verified payment only to the configured RPC.
 * @param signed 内存中的已签名交易。 / In-memory signed transaction.
 * @param buyerWallet 当前订单付款钱包。 / Wallet paying the current order.
 * @param signal 广播前阻止过期页面操作旧钱包。 / Prevent broadcast from a stale page or wallet.
 */
export async function broadcastBlindBoxPayment(
  signed: SignedBlindBoxPayment, buyerWallet: string, signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if (getPhantomProvider()?.publicKey?.toString() !== buyerWallet) throw new Error("钱包已切换，请重新登录。");
  const signature = await listingConnection.sendRawTransaction(signed.bytes, { maxRetries: 3 });
  if (signature !== signed.signature) throw new Error("RPC 返回的付款签名与审核交易不一致。");
}

/**
 * 旧签名交易不可再执行时，允许用原订单准备新的块哈希。 / Allows refreshing the original order once a previous signed transaction can no longer execute.
 * @param previousHeight 已保存的上次交易最后有效高度。 / Stored last valid block height of the previous transaction.
 * @returns 最终确认高度是否已越过有效期。 / Whether the finalized height has passed that lifetime.
 */
export async function isBlindBoxPaymentBlockhashExpired(previousHeight: string): Promise<boolean> {
  /** 只在区块哈希已最终过期后放行新的签名，旧交易仍以凭证补查。 / Allow a new signature only after finalized expiry; continue recovering the old payment by receipt. */
  return BigInt(await listingConnection.getBlockHeight("finalized")) > BigInt(previousHeight);
}
