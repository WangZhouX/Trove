import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  Key,
  TokenStandard,
  getMasterEditionAccountDataSerializer,
  getMetadataAccountDataSerializer,
} from "@metaplex-foundation/mpl-token-metadata";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  associatedTokenProgram, borshString, discriminator, initializeCollectionInstruction,
  initializeMarketInstruction, instruction, marketAddresses, metadataAccounts, metadataProgram,
  pda, simulateWithSigners, tokenAccount, tokenProgram, transaction, waitForFinalizedReceipt,
} from "./mint-market-wire.mjs";
import { verifyFirstListing } from "./test-listing-localnet.mjs";

// 参数依次为回环 RPC、构建时程序地址和本次临时升级密钥。
// Arguments are the loopback RPC, the built program ID, and this run's temporary upgrade authority.
const [rpc, address, authorityPath] = process.argv.slice(2);
assert.match(rpc, /^http:\/\/127\.0\.0\.1:\d+$/u);
const connection = new Connection(rpc, "confirmed");
const programId = new PublicKey(address);
const authority = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(authorityPath, "utf8"))));

// 使用四个独立钱包模拟库管员、后台审核方、寄存人和无权限钱包。
// Use four separate wallets for the warehouse operator, backend authorizer, depositor, and unauthorized wallet.
const operator = Keypair.generate();
const authorizer = Keypair.generate();
const depositor = Keypair.generate();
const outsider = Keypair.generate();

// 唯一实物编号使用规范 UUID 的原始 16 字节，元数据只使用公开演示字段。
// The unique item ID uses the canonical UUID's raw 16 bytes. Metadata contains public fixture fields only.
const itemId = Buffer.from("bb3974c053e34c0d8fa62ca6c822d17f", "hex");
const itemName = "星轨旅人";
const itemUri = "https://example.org/trove/stellar-traveler.json";
const collectionUri = "https://example.org/trove/collection.json";

/**
 * 提交测试交易并等待 finalized。调用方提供签名钱包，第一个钱包支付手续费。
 * Submit a test transaction and wait for finalized. The first supplied signer is the fee payer.
 * @param {Transaction} tx 待发送的 Localnet 交易。 Localnet transaction to submit.
 * @param {...Keypair} signers 测试钱包。 Test signers.
 * @returns {Promise<string>} 最终确认的交易签名。 Finalized transaction signature.
 */
async function submit(tx, ...signers) {
  // 每笔使用新的有效期，以便在出块更快的独立验证器上回放。
  // Use a fresh lifetime for each submission so replay also works on a faster isolated validator.
  const lifetime = await connection.getLatestBlockhash("confirmed");
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = lifetime.blockhash;
  tx.sign(...signers);
  const signature = await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
  const confirmation = await connection.confirmTransaction({ signature, ...lifetime }, "finalized");
  assert.strictEqual(confirmation.value.err, null, JSON.stringify(confirmation.value.err));
  return signature;
}

/**
 * 用已签名模拟验证程序拒绝并核对具体错误。
 * Verify a program rejection through signed simulation and check its exact error.
 * @param {Transaction} tx 违反一项约束的交易。 Transaction violating an individual constraint.
 * @param {RegExp} reason 预期的约束或业务错误。 Expected constraint or business error.
 * @param {...Keypair} signers 模拟交易的签名钱包。 Signers of the simulated transaction.
 * @returns {Promise<void>} 执行日志与错误匹配时完成。 Resolves when execution logs match the error.
 */
async function expectRejected(tx, reason, ...signers) {
  const { value } = await simulateWithSigners(connection, tx, ...signers);
  assert.ok(value.err, "The operation must be rejected");
  const logs = value.logs.join("\n");
  assert.match(logs, new RegExp("Program " + programId.toBase58() + " failed", "u"));
  assert.match(logs, reason);
}

// 派生市场、集合、待铸造 NFT 和寄存人的对应账户。
// Derive accounts for the market, collection, new NFT, and depositor.
const { config, collectionMint, collectionMetadata, collectionEdition } = marketAddresses(programId);
const itemRecord = pda(programId, Buffer.from("item"), itemId);
const mint = pda(programId, Buffer.from("mint"), itemId);
const asset = metadataAccounts(mint);
const recipientToken = tokenAccount(depositor.publicKey, mint);

// 只给需垫付费用的钱包充值，审核方和寄存人无需出资或代签。
// Fund only the wallets that need to pay fees. The authorizer and recipient need no SOL or extra signature.
const funding = new Transaction();
for (const wallet of [operator, outsider]) {
  funding.add(SystemProgram.transfer({
    fromPubkey: authority.publicKey,
    toPubkey: wallet.publicKey,
    lamports: 2 * LAMPORTS_PER_SOL,
  }));
}
await submit(funding, authority);

/**
 * 组装市场初始化指令，分别验证未授权和真实升级权限。
 * Build the market initialization instruction for testing unauthorized and real upgrade authorities.
 * @param {PublicKey} signer 初始化账户的交易签名者。 Transaction signer initializing the account.
 * @returns {TransactionInstruction} 市场初始化指令。 Market initialization instruction.
 */
function initializeMarket(signer) {
  return initializeMarketInstruction(programId, signer, operator.publicKey, authorizer.publicKey);
}

// 错误签名人无法抢占市场配置，正确的升级权限可完成首次初始化。
// The wrong signer cannot seize market configuration. The real upgrade authority can initialize it.
await expectRejected(transaction(initializeMarket(outsider.publicKey)), /InvalidUpgradeAuthority/u, outsider);
assert.equal(await connection.getAccountInfo(config, "finalized"), null);
await submit(transaction(initializeMarket(authority.publicKey)), authority);

// 集合也是标准 NFT，其单枚代币归市场 PDA 所有，由程序管理。
// The collection is also a standard NFT. Its single token is held by the market PDA under program control.
const initializeCollection = initializeCollectionInstruction(programId, authority.publicKey, collectionUri);
await submit(transaction(initializeCollection), authority);
assert.equal((await connection.getTokenSupply(collectionMint, "finalized")).value.amount, "1");

/**
 * 组装授权铸造指令。可替换签名钱包和 ATA 来覆盖失败分支。
 * Build an authorized mint instruction, with replaceable signers and ATA for negative tests.
 * @param {PublicKey} [operatorKey] 必须匹配链上配置的库管地址。 Configured warehouse operator address.
 * @param {PublicKey} [authorizerKey] 必须匹配链上配置的后端审核地址。 Configured backend authorizer address.
 * @param {PublicKey} [recipientAta] 必须是寄存人名下的规范 ATA。 Canonical ATA of the depositor.
 * @returns {TransactionInstruction} 链上登记和铸造指令。 On-chain registration and mint instruction.
 */
function registerAndMint(
  operatorKey = operator.publicKey,
  authorizerKey = authorizer.publicKey,
  recipientAta = recipientToken,
) {
  return instruction(programId, "register_and_mint", [
    [config],
    [operatorKey, true, true],
    [authorizerKey, false, true],
    [depositor.publicKey],
    [itemRecord, true],
    [mint, true],
    [recipientAta, true],
    [asset.metadata, true],
    [asset.edition, true],
    [collectionMint],
    [collectionMetadata, true],
    [collectionEdition],
    [metadataProgram],
    [tokenProgram],
    [associatedTokenProgram],
    [SystemProgram.programId],
    [SYSVAR_RENT_PUBKEY],
  ], itemId, borshString(itemName), borshString(itemUri));
}

// 失败场景分别替换两类签名人和寄存人 ATA。每笔交易只破坏一个条件。
// Substitute each signer and the depositor's ATA separately, invalidating one condition per transaction.
await expectRejected(transaction(registerAndMint(outsider.publicKey)), /InvalidOperator/u, outsider, authorizer);
await expectRejected(transaction(registerAndMint(operator.publicKey, outsider.publicKey)), /InvalidMintAuthorizer/u, operator, outsider);
// 逐条校验的两类授权已通过。故意上链一笔含错误 ATA 的交易，验证真实失败记录和状态回滚。
// Both role checks now pass. Submit a transaction with the wrong ATA to verify its finalized failure and state rollback.
const badAtaTransaction = transaction(registerAndMint(operator.publicKey, authorizer.publicKey,
  tokenAccount(outsider.publicKey, mint)));
const badAtaLifetime = await connection.getLatestBlockhash("confirmed");
badAtaTransaction.feePayer = operator.publicKey;
badAtaTransaction.recentBlockhash = badAtaLifetime.blockhash;
badAtaTransaction.sign(operator, authorizer);
const badAtaSignature = await connection.sendRawTransaction(badAtaTransaction.serialize(), { skipPreflight: true });
const failedReceipt = await waitForFinalizedReceipt(connection, badAtaSignature);
assert.ok(failedReceipt.meta.err, "Invalid ATA transaction must fail on-chain");
assert.match(failedReceipt.meta.logMessages.join("\n"), /associated|seed|unknown account/iu);
assert.deepEqual(await connection.getMultipleAccountsInfo(
  [itemRecord, mint, recipientToken, asset.metadata, asset.edition], "finalized",
), [null, null, null, null, null]);

// 签名涵盖完整交易。替换接收人或 ATA 后，原审核签名立即失效。
// A signature covers the complete transaction. Replacing the recipient or ATA invalidates the authorizer's signature.
const altered = transaction(registerAndMint());
altered.feePayer = operator.publicKey;
altered.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
altered.partialSign(authorizer);
assert.ok(altered.verifySignatures(false));
altered.instructions[1].keys[3].pubkey = outsider.publicKey;
altered.instructions[1].keys[6].pubkey = tokenAccount(outsider.publicKey, mint);
assert.equal(altered.verifySignatures(false), false);

// 两个正确签名将一枚 NFT 直接发给独立的寄存人，寄存人不签铸造交易。
// Both valid signers deliver one NFT directly to the separate depositor, who does not sign the mint.
const signature = await submit(transaction(registerAndMint()), operator, authorizer);
const [record, metadata, edition] = await connection.getMultipleAccountsInfo(
  [itemRecord, asset.metadata, asset.edition], "finalized",
);
assert.ok(record?.owner.equals(programId));
assert.ok(metadata?.owner.equals(metadataProgram));
assert.ok(edition?.owner.equals(metadataProgram));

// 用独立解码器核对 ItemRecord 的四个字段，以及标准 NFT 的元数据和集合验证位。
// Independently decode the four ItemRecord fields, official NFT metadata, and collection verification flag.
assert.deepEqual(record.data, Buffer.concat([
  discriminator("account", "ItemRecord"), itemId, mint.toBuffer(),
  depositor.publicKey.toBuffer(), collectionMint.toBuffer(),
]));
const [metadataValue] = getMetadataAccountDataSerializer().deserialize(metadata.data);
assert.equal(metadataValue.key, Key.MetadataV1);
assert.equal(metadataValue.mint, mint.toBase58());
assert.equal(metadataValue.name.replace(/\0+$/u, ""), itemName);
assert.equal(metadataValue.symbol.replace(/\0+$/u, ""), "TROVE");
assert.equal(metadataValue.uri.replace(/\0+$/u, ""), itemUri);
assert.deepEqual(metadataValue.tokenStandard, { __option: "Some", value: TokenStandard.NonFungible });
assert.deepEqual(metadataValue.collection, {
  __option: "Some",
  value: { verified: true, key: collectionMint.toBase58() },
});
assert.equal(metadataValue.sellerFeeBasisPoints, 0);
assert.equal(metadataValue.isMutable, false);

// 同时验证 SPL 铸币量、钱包实际持仓和禁止增印的 Master Edition。
// Verify SPL supply, the wallet's actual holding, and the Master Edition that prevents printing extra copies.
const [editionValue] = getMasterEditionAccountDataSerializer().deserialize(edition.data);
assert.equal(editionValue.key, Key.MasterEditionV2);
assert.equal(editionValue.supply, 0n);
assert.deepEqual(editionValue.maxSupply, { __option: "Some", value: 0n });
const supply = (await connection.getTokenSupply(mint, "finalized")).value;
assert.equal(supply.decimals, 0);
assert.equal(supply.amount, "1");
const mintAccount = (await connection.getParsedAccountInfo(mint, "finalized")).value;
assert.ok(mintAccount?.owner.equals(tokenProgram));
assert.equal(mintAccount.data.parsed.info.mintAuthority, asset.edition.toBase58());
assert.equal(mintAccount.data.parsed.info.freezeAuthority, asset.edition.toBase58());
const holding = (await connection.getParsedAccountInfo(recipientToken, "finalized")).value;
assert.ok(holding?.owner.equals(tokenProgram));
assert.equal(holding.data.parsed.info.owner, depositor.publicKey.toBase58());
assert.equal(holding.data.parsed.info.mint, mint.toBase58());
assert.equal(holding.data.parsed.info.tokenAmount.amount, "1");

// 验证 finalized 日志里的铸造事件能被后端按固定格式回放。
// Verify that the backend can replay the finalized mint event in its stable format.
const receipt = await connection.getTransaction(signature, {
  commitment: "finalized",
  maxSupportedTransactionVersion: 0,
});
assert.strictEqual(receipt?.meta?.err, null);
// 从实际确认交易计算消息和两个 Ed25519 签名占用的字节。
// Measure the confirmed message and two Ed25519 signatures in the serialized transaction.
const wireBytes = Transaction.populate(receipt.transaction.message, receipt.transaction.signatures).serialize().length;
assert.ok(wireBytes <= 1232);
const eventPayload = Buffer.concat([
  discriminator("event", "ItemMinted"), itemId, mint.toBuffer(), depositor.publicKey.toBuffer(),
  itemRecord.toBuffer(), collectionMint.toBuffer(), operator.publicKey.toBuffer(),
]);
assert.ok(receipt.meta.logMessages.includes("Program data: " + eventPayload.toString("base64")));

// 使用不同计算额度得到独立交易签名，重复的是同一实物主键。
// Change the compute budget to generate a distinct transaction signature while replaying the same item key.
await expectRejected(transaction(registerAndMint(), 400_001), /already|in use|initialized/iu, operator, authorizer);
assert.equal((await connection.getTokenSupply(mint, "finalized")).value.amount, "1");

// 兑换回归和后端联调共享本轮临时审核密钥，验证器退出后一并清理。
// Redemption regression and backend integration share this run's temporary authorizer, cleaned up with the validator.
if (process.env.TROVE_LOCALNET_POST_TEST || process.env.TROVE_LOCALNET_POST_TRADE_TEST
    || process.env.TROVE_LOCALNET_REDEMPTION_TEST === "1") {
  const runDir = dirname(authorityPath);
  for (const [name, wallet] of [["operator", operator], ["mint-authorizer", authorizer]]) {
    writeFileSync(join(runDir, name + ".json"), JSON.stringify(Array.from(wallet.secretKey)), {
      mode: 0o600,
      flag: "wx",
    });
  }
}

console.log(JSON.stringify({
  result: "finalized",
  item: itemName,
  program: programId.toBase58(),
  operator: operator.publicKey.toBase58(),
  owner: depositor.publicKey.toBase58(),
  itemRecord: itemRecord.toBase58(),
  mint: mint.toBase58(),
  verifiedCollection: collectionMint.toBase58(),
  recipientTokenAccount: recipientToken.toBase58(),
  tokenAmount: "1",
  finalizedSlot: receipt.slot,
  computeUnitsConsumed: receipt.meta.computeUnitsConsumed,
  transactionBytes: wireBytes,
  signature,
  verifiedFailures: ["wrong upgrade authority", "wrong operator", "wrong authorizer",
    "recipient substitution", "invalid ATA rollback", "duplicate item"],
}, null, 2));

// 铸造验证完成后，继续用同一件藏品验证持有人签名和挂售托管。
// After the mint checks, verify seller authorization and escrow with the same collectible.
const listingReceipt = await verifyFirstListing({
  connection, programId, authority, seller: depositor, outsider, itemId, itemRecord, mint,
  recipientToken, collectionMint, mintSignature: signature, submit, expectRejected,
});
console.log(JSON.stringify(listingReceipt, null, 2));

// 供后续市场回归或联调使用的临时卖家密钥和公开回执，与账本一同清理。
// Save the temporary seller key and public receipt for market regression or integration, and clean both with the ledger.
if (process.env.TROVE_LOCALNET_TRADE_TEST || process.env.TROVE_LOCALNET_POST_LISTING_TEST) {
  const runDir = dirname(authorityPath);
  writeFileSync(join(runDir, "seller.json"), JSON.stringify(Array.from(depositor.secretKey)), { mode: 0o600, flag: "wx" });
  writeFileSync(join(runDir, "listing-receipt.json"), JSON.stringify(listingReceipt), { mode: 0o600, flag: "wx" });
}
