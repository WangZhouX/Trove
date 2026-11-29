import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  Key, TokenStandard, getMasterEditionAccountDataSerializer, getMetadataAccountDataSerializer,
} from "@metaplex-foundation/mpl-token-metadata";
import {
  Connection, Keypair, PublicKey, SystemProgram, sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  discriminator, initializeCollectionInstruction, initializeMarketInstruction, marketAddresses,
  metadataProgram, tokenProgram, transaction,
} from "./mint-market-wire.mjs";

// 完整 genesis hash 用于在加载签名密钥前验证 RPC 确实连接 Solana Devnet。
// Check the full genesis hash before loading the authority keypair to confirm the RPC points to Solana Devnet.
const devnetGenesisHash = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

// 参数依次为 Devnet RPC、已部署程序、授权钱包文件、库管公钥、审核公钥和集合公开 URI。
// Arguments are the Devnet RPC, deployed program, authority keypair file, operator public key, authorizer public key, and public collection URI.
const argumentsList = process.argv.slice(2);
assert.equal(argumentsList.length, 6, "Usage: node initialize-mint-market.mjs <https-rpc-url> <program-id> <authority-keypair-file> <operator-pubkey> <mint-authorizer-pubkey> <collection-uri>");
const [rpc, programAddress, authorityFile, operatorAddress, authorizerAddress, uri] = argumentsList;
assert.ok(URL.canParse(rpc) && new URL(rpc).protocol === "https:", "A Devnet HTTPS RPC URL is required");
assert.ok(Buffer.byteLength(uri, "utf8") <= 200
    && /^(?:https:\/\/|ipfs:\/\/|data:application\/json;base64,).+$/u.test(uri)
    && !/[\s\p{Cc}]/u.test(uri), "Invalid public collection metadata URI");

const programId = new PublicKey(programAddress);
const operator = new PublicKey(operatorAddress);
const authorizer = new PublicKey(authorizerAddress);
assert.ok(!operator.equals(authorizer)
    && !operator.equals(PublicKey.default)
    && !authorizer.equals(PublicKey.default), "Operator and mint authorizer must be distinct public keys");

const connection = new Connection(rpc, "confirmed");
assert.equal(await connection.getGenesisHash(), devnetGenesisHash, "RPC genesis hash does not match Solana Devnet");
assert.ok((await connection.getAccountInfo(programId, "finalized"))?.executable,
  "The Trove program must be deployed and finalized first");

// 只有初始化交易由升级权限签名，仓库和后端角色仅传入公钥。
// Only the upgrade authority signs initialization. The operator and authorizer are supplied as public keys.
const authority = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(authorityFile, "utf8"))));
const addresses = marketAddresses(programId);
const expectedMarket = Buffer.concat([
  discriminator("account", "MarketConfig"), authority.publicKey.toBuffer(), operator.toBuffer(), authorizer.toBuffer(),
]);

/**
 * 查询并校验首次配置。不存在时返回 false，冲突时抛错。
 * Read and validate the initial config. Return false when absent and throw on a conflict.
 * @returns {Promise<boolean>} 是否已有完全一致的 finalized 市场配置。 Whether the matching market config is finalized.
 */
async function hasExpectedMarket() {
  const account = await connection.getAccountInfo(addresses.config, "finalized");
  if (!account || (account.owner.equals(SystemProgram.programId) && account.data.length === 0)) {
    return false;
  }
  assert.ok(account.owner.equals(programId) && account.data.equals(expectedMarket),
    "Existing market configuration does not match the supplied authority, operator, and authorizer");
  return true;
}

/**
 * 验证集合及对应 SPL、Metaplex 账户的最终状态。
 * Validate the finalized collection and its corresponding SPL and Metaplex accounts.
 * @returns {Promise<boolean>} 是否已有匹配的集合。 Whether the expected collection exists.
 */
async function hasExpectedCollection() {
  // 四个账户应原子创建，同一次 RPC 调用读取。
  // All four accounts are created atomically and read in one RPC call.
  const [mint, metadata, edition, holding] = await connection.getMultipleParsedAccounts([
    addresses.collectionMint, addresses.collectionMetadata, addresses.collectionEdition, addresses.collectionToken,
  ], "finalized").then(({ value }) => value);
  if (!mint || (mint.owner.equals(SystemProgram.programId) && Buffer.isBuffer(mint.data) && mint.data.length === 0)) {
    assert.ok([metadata, edition, holding].every((account) =>
      !account || (account.owner.equals(SystemProgram.programId) && Buffer.isBuffer(account.data) && account.data.length === 0)),
    "Unexpected existing collection accounts");
    return false;
  }

  assert.ok(mint.owner.equals(tokenProgram) && holding?.owner.equals(tokenProgram),
    "Existing collection is missing its classic SPL mint or holding");
  const mintDetails = mint.data.parsed.info;
  const holdingDetails = holding.data.parsed.info;
  assert.ok(mintDetails.decimals === 0 && mintDetails.supply === "1"
      && mintDetails.mintAuthority === addresses.collectionEdition.toBase58()
      && holdingDetails.owner === addresses.config.toBase58()
      && holdingDetails.mint === addresses.collectionMint.toBase58()
      && holdingDetails.tokenAmount.amount === "1", "Existing collection mint or holding does not match");
  assert.ok(metadata?.owner.equals(metadataProgram) && edition?.owner.equals(metadataProgram)
      && Buffer.isBuffer(metadata.data) && Buffer.isBuffer(edition.data),
  "Existing collection is missing its Metaplex metadata or edition");

  // 集合的更新权限由市场 PDA 持有，复跑时同时核对 URI。
  // The market PDA holds the collection update authority. Also check the URI on reruns.
  const [metadataDetails] = getMetadataAccountDataSerializer().deserialize(metadata.data);
  const [editionDetails] = getMasterEditionAccountDataSerializer().deserialize(edition.data);
  assert.ok(metadataDetails.key === Key.MetadataV1
      && metadataDetails.mint === addresses.collectionMint.toBase58()
      && metadataDetails.updateAuthority === addresses.config.toBase58()
      && metadataDetails.uri.replace(/\0+$/u, "") === uri
      && metadataDetails.tokenStandard.__option === "Some"
      && metadataDetails.tokenStandard.value === TokenStandard.NonFungible
      && !metadataDetails.isMutable
      && editionDetails.key === Key.MasterEditionV2
      && editionDetails.maxSupply.__option === "Some"
      && editionDetails.maxSupply.value === 0n,
  "Existing collection metadata or edition does not match the expected collection");
  return true;
}

/**
 * 补齐未初始化的账户，对已落链且符合预期的账户直接复用。
 * Initialize missing accounts and reuse finalized accounts that match expectations.
 * @param {() => Promise<boolean>} existing 读取并校验目标状态。 Reads and verifies the target state.
 * @param {import("@solana/web3.js").TransactionInstruction} operation 客户端构造的初始化指令。 Client-built initialization instruction.
 * @returns {Promise<string|null>} 新交易的最终确认签名，复用时为空。 New finalized signature, or null when reused.
 */
async function initializeIfNeeded(existing, operation) {
  if (await existing()) {
    return null;
  }

  // 确认策略使用实际有效区块高度。RPC 会在短暂传输失败时重发同一签名。
  // Confirm against the actual block-height expiry. RPC retries temporary transport failures with the same signature.
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = transaction(operation);
  tx.feePayer = authority.publicKey;
  tx.recentBlockhash = blockhash;
  tx.lastValidBlockHeight = lastValidBlockHeight;
  let signature;
  try {
    signature = await sendAndConfirmTransaction(connection, tx, [authority], {
      commitment: "finalized",
      preflightCommitment: "confirmed",
      maxRetries: 5,
    });
  } catch (error) {
    // 处理并发初始化与确认响应丢失。只有独立确认最终状态匹配才复用。
    // Handle a concurrent initialization or lost confirmation response. Reuse only independently verified finalized state.
    if (await existing().catch(() => false)) {
      return null;
    }
    throw error;
  }
  assert.ok(await existing(), "Expected initialization was not visible after finalization");
  return signature;
}

const marketSignature = await initializeIfNeeded(hasExpectedMarket,
  initializeMarketInstruction(programId, authority.publicKey, operator, authorizer));
const collectionSignature = await initializeIfNeeded(hasExpectedCollection,
  initializeCollectionInstruction(programId, authority.publicKey, uri));

console.log(JSON.stringify({
  network: "devnet",
  programId: programId.toBase58(),
  market: addresses.config.toBase58(),
  collectionMint: addresses.collectionMint.toBase58(),
  operator: operator.toBase58(),
  mintAuthorizer: authorizer.toBase58(),
  marketSignature,
  collectionSignature,
}, null, 2));
