import { ComputeBudgetProgram, Connection, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { appConfig } from "../shared/config/appConfig";
import type { PrepareConsignmentMintResponse } from "../features/warehouse/api/prepareConsignmentMint";
import { getPhantomProvider } from "./phantom";

/** Anchor 的 register_and_mint 指令标识为 SHA-256("global:register_and_mint") 的前八字节。 / Anchor identifies register_and_mint by the first eight SHA-256 bytes of "global:register_and_mint". */
const mintDiscriminator = [30, 18, 146, 115, 140, 75, 172, 200] as const;

/** 入库铸造的 600,000 计算单元上限，与后端交易模板一致。 / The 600,000 compute-unit ceiling for custody minting, matching the backend transaction template. */
const mintComputeBudget = ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 });

/** 铸造从应用配置的网络读取及提交，签名时钱包不负责选择 RPC。 / Read and submit to the app's configured cluster, leaving RPC selection outside of wallet signing. */
const connection = new Connection(appConfig.solanaRpcUrl, "confirmed");

/** 本次钱包签名得到的完整交易及其 Base58 签名。 / Fully signed wallet transaction and its Base58 signature. */
interface SignedMintTransaction {
  /** 用于可重试确认的公开交易签名。 / Public transaction signature used for retryable confirmation. */
  signature: string;
  /** 原样提交的完整交易字节，仅保存在内存中。 / Fully signed wire bytes, held only in memory for submission. */
  bytes: Uint8Array;
}

/**
 * 反序列化并核查后端授权的计算额度和铸造指令。 / Decode and validate the backend-authorized compute limit and mint instruction.
 * @param prepared 后端固定的网络、藏品、接收方和交易字节。 / Backend-selected network, item, recipient, and transaction bytes.
 * @param operatorWallet 当前已验明仓库权限的签名钱包。 / Active wallet authorized as a warehouse operator.
 * @returns 完整保留后端授权签名的待审交易。 / Reviewable transaction with the backend authorization signature intact.
 * @throws 交易网络、费用支付人、指令内容或部分签名与预期不符。 / The network, fee payer, instruction, or partial signatures do not match expectations.
 */
export function decodeMintTransaction(prepared: PrepareConsignmentMintResponse, operatorWallet: string): Transaction {
  if (prepared.network !== appConfig.network || !Number.isSafeInteger(prepared.lastValidBlockHeight) ||
      prepared.lastValidBlockHeight <= 0) {
    throw new Error("铸造交易的网络或有效期有误，请重新准备。");
  }

  /** 后端交易的计算额度、铸造指令及其签名和物品账户。 / Compute limit, mint instruction, and the signer and asset accounts in the backend transaction. */
  const transaction = Transaction.from(Uint8Array.from(atob(prepared.transactionBase64), (char) => char.charCodeAt(0)));
  const [computeBudget, instruction] = transaction.instructions;
  const [, operator, mintAuthorizer, recipient, itemRecord, mint] = instruction?.keys ?? [];

  /** Anchor 交易数据中的实物 UUID 位于八字节指令标识之后。 / The custody item UUID in Anchor data follows the eight-byte instruction discriminator. */
  const itemIdInTransaction = instruction?.data.subarray(8, 24).toString("hex");

  // 钱包只审核固定计算额度与指定铸造指令，费用由库管支付，NFT 归原寄存人。
  // Only allow the fixed compute limit and mint instruction, with the operator as payer and the original depositor as recipient.
  if (transaction.instructions.length !== 2 || !computeBudget ||
      !computeBudget.programId.equals(mintComputeBudget.programId) || computeBudget.keys.length !== 0 ||
      !computeBudget.data.equals(mintComputeBudget.data) ||
      transaction.feePayer?.toBase58() !== operatorWallet ||
      instruction?.programId.toBase58() !== appConfig.troveProgramId ||
      !mintDiscriminator.every((byte, index) => instruction.data[index] === byte) ||
      itemIdInTransaction !== prepared.itemId.replaceAll("-", "").toLowerCase() ||
      !operator?.isSigner || operator.pubkey.toBase58() !== operatorWallet ||
      !mintAuthorizer?.isSigner || recipient?.pubkey.toBase58() !== prepared.recipientWallet ||
      itemRecord?.pubkey.toBase58() !== prepared.itemRecordAddress ||
      mint?.pubkey.toBase58() !== prepared.mintAddress) {
    throw new Error("铸造交易的指令、付款账户或藏品账户与预期不一致。");
  }

  // 经过校验的部分签名只缺钱包支付方。 / Only the wallet fee payer may be missing from the validated partial signatures.
  const [payer, authorizer] = transaction.signatures;
  if (transaction.signatures.length !== 2 || payer.publicKey.toBase58() !== operatorWallet ||
      payer.signature !== null || !authorizer.publicKey.equals(mintAuthorizer.pubkey) ||
      !authorizer.signature || !transaction.verifySignatures(false)) {
    throw new Error("铸造交易的后台授权签名无效。");
  }

  return transaction;
}

/**
 * 从目标网络读取交易手续费估计。 / Quote the transaction fee on the target cluster.
 * @param transaction 准备后的交易。 / Prepared transaction.
 * @returns 网络手续费，单位 lamports，区块哈希无效时为空。 / Network fee in lamports, or null for an invalid blockhash.
 */
export function quoteMintNetworkFee(transaction: Transaction): Promise<number | null> {
  return transaction.getEstimatedFee(connection);
}

/**
 * 检查已记录交易是否已超过目标网络的最终确认区块高度。 / Check whether the finalized cluster height has passed the recorded transaction's lifetime.
 * @param lastValidBlockHeight 交易允许纳入区块的最后高度。 / Last height at which the transaction could be included.
 * @returns 最终确认区块越过有效期时为真。 / True when finalized blocks have passed that height.
 */
export async function isMintTransactionExpired(lastValidBlockHeight: number): Promise<boolean> {
  return (await connection.getBlockHeight("finalized")) > lastValidBlockHeight;
}

/**
 * 让库管钱包签名，校验 Phantom 返回的内容仍是用户审核的原交易。 / Request the operator signature and ensure Phantom returns the reviewed transaction unchanged.
 * @param transaction 已核查、带后台授权签名的交易。 / Validated transaction with backend authorization.
 * @param operatorWallet 本次会话的 Base58 钱包地址。 / Base58 wallet address for this session.
 * @param signal 脱离单据或切换会话时，禁止继续广播。 / Aborting when leaving the record or session prevents broadcasting.
 * @returns 提交用的完整交易字节及其已知签名。 / Wire bytes for submission and their known transaction signature.
 * @throws 用户拒签、钱包已切换、交易失效或任何签名不完整。 / On user rejection, wallet switch, transaction expiry, or incomplete signatures.
 */
export async function signMintTransaction(
  transaction: Transaction,
  operatorWallet: string,
  signal: AbortSignal,
): Promise<SignedMintTransaction> {
  /** 当前已连接的库管钱包；保存交易原文和后台签名以检测任何修改。 / Connected operator wallet, and snapshots of the message and server signature to detect changes. */
  const provider = getPhantomProvider();
  if (!provider?.signTransaction || provider.publicKey?.toString() !== operatorWallet) {
    throw new Error("请使用当前登录的库管账户连接 Phantom。");
  }
  const message = transaction.serializeMessage();
  const authorization = transaction.signatures[1].signature?.slice();

  // 钱包审批窗口打开前确认区块哈希来自当前 RPC。 / Before the wallet approval prompt, ensure the blockhash is valid on the selected RPC.
  if (!transaction.recentBlockhash || !(await connection.isBlockhashValid(transaction.recentBlockhash)).value) {
    throw new Error("铸造交易已过期或网络配置不一致，请重新准备。");
  }

  signal.throwIfAborted();
  if (provider.publicKey?.toString() !== operatorWallet) throw new Error("钱包已切换，请重新登录。");

  /** 钱包补签的交易、付款方签名以及原后台授权签名。 / Wallet-signed transaction, payer signature, and preserved backend authorization. */
  const signed = await provider.signTransaction(transaction);
  signal.throwIfAborted();
  if (provider.publicKey?.toString() !== operatorWallet) throw new Error("签名期间切换了钱包，请重新登录。");
  const signature = signed.signature;
  const signedAuthorization = signed.signatures[1]?.signature;
  if (!signature || !signed.serializeMessage().equals(message) ||
      !authorization || !signedAuthorization?.equals(authorization)) {
    throw new Error("Phantom 返回的交易内容或授权签名有变化。");
  }

  // 序列化会核验两方签名，同时从费用支付人的签名取得之后可重查的交易签名。
  // Serialization verifies both signers. The payer signature also identifies the submitted transaction for recovery.
  return { signature: bs58.encode(signature), bytes: signed.serialize() };
}

/**
 * 将钱包签名后的同一笔交易广播到配置的网络。 / Broadcast the same wallet-signed transaction to the configured network.
 * @param transaction 已核验签名和字节。 / Verified signature and wire bytes.
 * @throws RPC 拒绝发送或返回了非预期交易签名。 / On RPC rejection or an unexpected transaction signature.
 */
export async function broadcastMintTransaction(transaction: SignedMintTransaction): Promise<void> {
  const signature = await connection.sendRawTransaction(transaction.bytes, { maxRetries: 3 });
  if (signature !== transaction.signature) throw new Error("RPC 返回的签名与铸造交易不符。");
}
