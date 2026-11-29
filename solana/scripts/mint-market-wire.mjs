import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  ComputeBudgetProgram,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";

// 标准程序地址用于从客户端独立派生各自负责的 PDA。
// Standard program addresses allow independent client-side derivation of their respective PDAs.
const loaderProgram = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
export const metadataProgram = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
export const tokenProgram = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const associatedTokenProgram = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

/**
 * 根据持有程序和字节种子派生规范 PDA。
 * Derive the canonical PDA from its owning program and byte seeds.
 * @param {PublicKey} program PDA 的派生程序。 Program that derives the PDA.
 * @param {...Buffer} seeds 按约定排列的种子。 Seeds in protocol order.
 * @returns {PublicKey} 规范 PDA 地址。 Canonical PDA address.
 */
export function pda(program, ...seeds) {
  return PublicKey.findProgramAddressSync(seeds, program)[0];
}

/**
 * 派生某个 SPL Mint 的标准关联代币账户。
 * Derive the standard associated token account for an SPL mint.
 * @param {PublicKey} owner 持有 NFT 的钱包或程序账户。 Wallet or program account holding the NFT.
 * @param {PublicKey} mint SPL Mint 地址。 SPL mint address.
 * @returns {PublicKey} 该所有者的关联代币账户地址。 Owner's associated token account address.
 */
export function tokenAccount(owner, mint) {
  return pda(associatedTokenProgram, owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer());
}

/**
 * 派生 Metaplex 元数据和 Master Edition 账户。
 * Derive the Metaplex metadata and Master Edition accounts.
 * @param {PublicKey} mint NFT 的 SPL Mint 地址。 NFT's SPL mint address.
 * @returns {{metadata: PublicKey, edition: PublicKey}} 两个标准 Metaplex PDA。 Both standard Metaplex PDAs.
 */
export function metadataAccounts(mint) {
  // 两个账户使用相同种子前缀，Master Edition 另加 edition。
  // Both accounts share the seed prefix, with an extra edition seed for the Master Edition.
  const seeds = [Buffer.from("metadata"), metadataProgram.toBuffer(), mint.toBuffer()];
  return {
    metadata: pda(metadataProgram, ...seeds),
    edition: pda(metadataProgram, ...seeds, Buffer.from("edition")),
  };
}

/**
 * 计算 Anchor 的默认 8 字节鉴别符。
 * Compute an Anchor default eight-byte discriminator.
 * @param {string} namespace global、account 或 event。 global, account, or event.
 * @param {string} name 对应的 ABI 名称。 ABI name in the given namespace.
 * @returns {Buffer} SHA-256 摘要的前 8 字节。 First eight bytes of the SHA-256 digest.
 */
export function discriminator(namespace, name) {
  return createHash("sha256").update(namespace + ":" + name, "utf8").digest().subarray(0, 8);
}

/**
 * 编码报价、挂单编号、修订号使用的小端无符号整数。
 * Encode an unsigned little-endian integer for the price, listing number, or revision.
 * @param {bigint} value 要编码的 u64。 The u64 value to encode.
 * @returns {Buffer} 八字节小端整数。 The eight-byte LE representation.
 */
export function u64(value) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(value);
  return bytes;
}

/**
 * 将字符串封装成 Borsh 的 little-endian 字节长度加 UTF-8 内容。
 * Encode a string as a Borsh little-endian byte length followed by UTF-8 data.
 * @param {string} value 将上链的公开元数据文本。 Public metadata text to put on-chain.
 * @returns {Buffer} 序列化后的参数。 Serialized argument.
 */
export function borshString(value) {
  // 使用 UTF-8 字节计数，中文名称也能正确编码。 / Use UTF-8 byte length to encode Chinese names correctly.
  const payload = Buffer.from(value, "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32LE(payload.length);
  return Buffer.concat([length, payload]);
}

/**
 * 用声明的账户顺序和 Borsh 参数组装 Trove 指令。
 * Assemble a Trove instruction using its declared account order and Borsh arguments.
 * @param {PublicKey} programId Trove 部署地址。 Trove deployment address.
 * @param {string} name Anchor 指令名。 Anchor instruction name.
 * @param {Array<[PublicKey, boolean?, boolean?]>} accounts 地址、可写性、签名要求。 Address, writable flag, signer flag.
 * @param {...Buffer} args 已按 Borsh 编码的参数。 Borsh-encoded arguments.
 * @returns {TransactionInstruction} 可加入交易的指令。 Instruction ready to add to a transaction.
 */
export function instruction(programId, name, accounts, ...args) {
  return new TransactionInstruction({
    programId,
    keys: accounts.map(([pubkey, isWritable = false, isSigner = false]) => ({ pubkey, isWritable, isSigner })),
    data: Buffer.concat([discriminator("global", name), ...args]),
  });
}

/**
 * 构造包含一个 Trove 操作的交易。
 * Build a transaction containing one Trove operation.
 * @param {TransactionInstruction} operation 要执行的业务指令。 Trove operation to execute.
 * @param {number} [units=400000] CPI 计算额度。 CPI compute-unit budget.
 * @returns {Transaction} 待钱包签名的交易。 Transaction to sign with the wallet.
 */
export function transaction(operation, units = 400_000) {
  return new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), operation);
}

/**
 * 用当前区块哈希和给定账户模拟已签署的指令。
 * Simulate a signed instruction with a fresh blockhash and supplied signers.
 * @param {import("@solana/web3.js").Connection} connection Localnet RPC。 Localnet RPC.
 * @param {Transaction} tx 与待提交格式相同的传统消息。 Legacy message in the same form used for submission.
 * @param {...import("@solana/web3.js").Keypair} signers 第一个签名钱包支付手续费。 Signers, with the first paying the fee.
 * @returns {Promise<object>} RPC 模拟结果及执行日志。 RPC simulation result and execution logs.
 */
export async function simulateWithSigners(connection, tx, ...signers) {
  // 保留传统消息格式，同时通过可配置的模拟 API 使用刚取得的区块哈希。
  // Keep the legacy message and use a fresh blockhash through the configurable simulation overload.
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  const signed = new VersionedTransaction(tx.compileMessage());
  signed.sign(signers);
  return connection.simulateTransaction(signed, { sigVerify: true, commitment: "confirmed" });
}

/**
 * 等待成功或失败的交易均达到最终确认，并读取执行凭证。
 * Wait for finality and read execution evidence for either a successful or failed transaction.
 * @param {import("@solana/web3.js").Connection} connection Localnet RPC。 Localnet RPC.
 * @param {string} signature 已广播测试交易的签名。 Submitted test transaction signature.
 * @returns {Promise<object>} 已最终确认且包含执行数据的回执。 Finalized receipt containing execution metadata.
 * @throws 等待超时或 RPC 请求失败。 On timeout or RPC failure.
 */
export async function waitForFinalizedReceipt(connection, signature) {
  // 直接等待 finalized 查询。web3.js 的确认订阅可能在失败交易还未 finalized 时提前拒绝。
  // Wait on the finalized query directly. The web3.js confirmation subscription can reject before a failed transaction finalizes.
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const receipt = await connection.getTransaction(signature, {
      commitment: "finalized", maxSupportedTransactionVersion: 0,
    });
    if (receipt?.meta) return receipt;
    await delay(250);
  }
  throw new Error("Localnet transaction did not finalize: " + signature);
}

/**
 * 计算市场初始化及集合所需的规范地址。
 * Derive the canonical addresses for market and collection initialization.
 * @param {PublicKey} programId Trove 部署地址。 Trove deployment address.
 * @returns {object} 配置、程序数据、集合 Mint、元数据、主版和 ATA。 Config, program data, collection mint, metadata, edition, and ATA.
 */
export function marketAddresses(programId) {
  // 配置和集合 Mint 以市场程序派生，程序数据由可升级加载器派生。
  // The market program derives config and collection mint. The upgradeable loader derives program data.
  const config = pda(programId, Buffer.from("market"));
  const programData = pda(loaderProgram, programId.toBuffer());
  const collectionMint = pda(programId, Buffer.from("collection"));
  const collection = metadataAccounts(collectionMint);
  return {
    config,
    programData,
    collectionMint,
    collectionMetadata: collection.metadata,
    collectionEdition: collection.edition,
    collectionToken: tokenAccount(config, collectionMint),
  };
}

/**
 * 构造由程序升级权限签名的首次市场初始化指令。
 * Build the first market initialization instruction signed by the program upgrade authority.
 * @param {PublicKey} programId Trove 部署地址。 Trove deployment address.
 * @param {PublicKey} authority 程序升级权限钱包，支付账户租金。 Upgrade authority wallet paying account rent.
 * @param {PublicKey} operator 仓库铸造权限钱包。 Warehouse mint operator wallet.
 * @param {PublicKey} authorizer 后端独立铸造审核公钥。 Separate backend authorization public key.
 * @returns {TransactionInstruction} 市场初始化指令。 Market initialization instruction.
 */
export function initializeMarketInstruction(programId, authority, operator, authorizer) {
  const { config, programData } = marketAddresses(programId);
  return instruction(programId, "initialize_market", [
    [config, true],
    [authority, true, true],
    [programId],
    [programData],
    [SystemProgram.programId],
  ], operator.toBuffer(), authorizer.toBuffer());
}

/**
 * 构造由市场权限签名的单枚集合 NFT 初始化指令。
 * Build the initialization instruction for the single collection NFT signed by the market authority.
 * @param {PublicKey} programId Trove 部署地址。 Trove deployment address.
 * @param {PublicKey} authority 市场权限钱包，支付账户租金。 Market authority wallet paying account rent.
 * @param {string} uri 集合公开元数据 JSON 的 URI。 Public collection metadata JSON URI.
 * @returns {TransactionInstruction} 集合创建指令。 Collection creation instruction.
 */
export function initializeCollectionInstruction(programId, authority, uri) {
  const { config, collectionMint, collectionToken, collectionMetadata, collectionEdition } = marketAddresses(programId);
  return instruction(programId, "initialize_collection", [
    [config],
    [authority, true, true],
    [collectionMint, true],
    [collectionToken, true],
    [collectionMetadata, true],
    [collectionEdition, true],
    [metadataProgram],
    [tokenProgram],
    [associatedTokenProgram],
    [SystemProgram.programId],
    [SYSVAR_RENT_PUBKEY],
  ], borshString(uri));
}
