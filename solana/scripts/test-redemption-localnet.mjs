import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  associatedTokenProgram, discriminator, instruction, metadataAccounts, pda, tokenAccount, tokenProgram,
  transaction, u64, waitForFinalizedReceipt,
} from "./mint-market-wire.mjs";
import { assertHolding } from "./test-listing-localnet.mjs";

// 仅接受本轮 Localnet 的回环 RPC、程序和临时密钥。 / Use this run's loopback RPC, program and ephemeral keys only.
const [rpc, programAddress, tradePath, authorizerPath] = process.argv.slice(2);
assert.match(rpc, /^http:\/\/127\.0\.0\.1:\d+$/u);
const connection = new Connection(rpc, "finalized");
const proof = JSON.parse(readFileSync(tradePath, "utf8"));
const programId = new PublicKey(programAddress);
const system = SystemProgram.programId;

// UUID 采用十六进制的大端顺序，Mint、市场和凭证公钥从已完成的同一实物交易派生。
// UUID has the canonical hex byte order; mint, market and receipt keys bind to the same traded item.
const itemId = Buffer.from(proof.itemId.replaceAll("-", ""), "hex");
const draftId = randomUUID();
const draftBytes = Buffer.from(draftId.replaceAll("-", ""), "hex");
const itemRecord = new PublicKey(proof.itemRecord);
const mint = new PublicKey(proof.mint);
const collectionMint = new PublicKey(proof.collectionMint);
const market = pda(programId, Buffer.from("market"));
const redemption = pda(programId, Buffer.from("redemption"), itemId);

/**
 * 读取启动脚本生成的本轮临时 Localnet 钱包。 / Read a temporary wallet written for this Localnet run.
 * @param {string} path 账本目录下的密钥文件路径。 Keypair path within the ledger directory.
 * @returns {Keypair} 本轮交易签名钱包。 Wallet for signing this run's transactions.
 */
function readWallet(path) {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}

// 成交和撤单竞赛决定最后持有人。另一个曾持有 NFT 的测试钱包验证无余额拒绝。
// The last trade race determines the holder. A different prior holder verifies rejection with an empty account.
const wallets = ["seller", "buyer-1", "buyer-2"].map((name) => readWallet(join(dirname(tradePath), name + ".json")));
const holder = wallets.find((wallet) => wallet.publicKey.toBase58() === proof.finalOwner);
assert.ok(holder, "Finalized owner must be one of the temporary wallets");
const other = wallets.find((wallet) => !wallet.publicKey.equals(holder.publicKey));
const authority = readWallet(authorizerPath);
const holderToken = tokenAccount(holder.publicKey, mint);

/**
 * 构造持有人和后端审核方共同签署的兑换指令。 / Build a redemption jointly signed by holder and backend approver.
 * @param {Keypair} wallet 兑换钱包和费用支付方。 Redeeming wallet and fee payer.
 * @param {Keypair} authorizer 后端授权签名钱包。 Backend authorizer.
 * @param {PublicKey} tokenAccountAddress 实物 NFT 来源 ATA。 Source ATA for the collectible NFT.
 * @param {Buffer} draft 兑换草稿 UUID 原始字节。 Raw redemption draft UUID bytes.
 * @param {PublicKey} [mintAddress=mint] 测试用 Mint 参数。 Mint argument for the test.
 * @returns {import("@solana/web3.js").Transaction} 一笔待签名的兑换。 A redemption transaction to sign.
 */
function redeem(wallet, authorizer, tokenAccountAddress, draft, mintAddress = mint) {
  return transaction(instruction(programId, "redeem", [
    [wallet.publicKey, true, true], [authorizer.publicKey, false, true],
    [market], [itemRecord], [mintAddress, true], [tokenAccountAddress, true],
    [redemption, true], [tokenProgram], [system],
  ], itemId, draft), 85_000);
}

/**
 * 让成功和失败交易都真正进入本地账本，再读取最终确认结果。
 * Land both successful and failing transactions in the local ledger and read the finalized outcome.
 * @param {import("@solana/web3.js").Transaction} tx 测试交易。 Test transaction.
 * @param {...Keypair} signers 第一个钱包支付费用，其余钱包共同签名。 The first wallet pays fees and the others co-sign.
 * @returns {Promise<{signature: string, receipt: object}>} 公共签名和账本回执。 Public signature and ledger receipt.
 */
async function execute(tx, ...signers) {
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  tx.sign(...signers);
  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 });
  return { signature, receipt: await waitForFinalizedReceipt(connection, signature) };
}

/**
 * 验证失败交易没有支付租金、扣除 NFT 或创建兑换凭证。
 * Verify a failed transaction leaves no rent charges, NFT changes or receipt creation behind.
 * @param {import("@solana/web3.js").Transaction} tx 故意绑定错误条件的兑换交易。 Redemption with a deliberately invalid condition.
 * @param {RegExp} reason 预期失败日志。 Expected failure log.
 * @param {...Keypair} signers 费用钱包和测试审核签名。 Payer and test approval signers.
 * @returns {Promise<void>} 回滚断言完成。 Resolves when rollback is proven.
 */
async function assertRollback(tx, reason, ...signers) {
  const { receipt: { meta } } = await execute(tx, ...signers);
  assert.ok(meta.err);
  assert.match(meta.logMessages.join("\n"), reason);
  const expectedBalances = [...meta.preBalances];
  expectedBalances[0] -= meta.fee;
  assert.deepEqual(meta.postBalances, expectedBalances);
  assert.deepEqual(meta.postTokenBalances, meta.preTokenBalances);
}

await assertHolding(connection, holderToken, holder.publicKey, mint, "1");
assert.equal((await connection.getTokenSupply(mint, "finalized")).value.amount, "1");
assert.equal(await connection.getAccountInfo(redemption), null);
// 保存当前 NFT 的元数据和主版账号，随后校验兑换后的历史记录。
// Snapshot the item's metadata and master edition before checking its post-redemption provenance.
const { metadata, edition } = metadataAccounts(mint);
const metadataBefore = await connection.getMultipleAccountsInfo([metadata, edition]);
assert.ok(metadataBefore.every((account) => account?.data.length > 0));

// 同时等待独立的失败交易。旧钱包、错误 Mint、未授权签名和无效草稿都不能建立凭证。
// Await independent failures together: stale holders, wrong mints, unauthorized signers and nil drafts cannot create receipts.
await Promise.all([
  assertRollback(redeem(holder, other, holderToken, draftBytes), /InvalidRedemptionAuthorizer/u, holder, other),
  assertRollback(redeem(holder, authority, holderToken, draftBytes, collectionMint), /InvalidRedemptionMint/u, holder, authority),
  assertRollback(redeem(other, authority, tokenAccount(other.publicKey, mint), draftBytes), /InvalidRedemptionBalance/u, other, authority),
  // handler 在凭证初始化后校验草稿，确认租金和账户写入也不可残留。
  // The handler checks the draft after receipt initialization, ensuring rent and account writes roll back.
  assertRollback(redeem(holder, authority, holderToken, Buffer.alloc(16)), /InvalidRedemptionDraft/u, holder, authority),
]);
assert.equal(await connection.getAccountInfo(redemption), null);
assert.equal((await connection.getTokenSupply(mint, "finalized")).value.amount, "1");

// 以完成市场回归的同一实物创建新挂单，用真实的托管余额验证无法绕过持有人 ATA。
// Open another listing of the same traded item to prove a real escrow holding cannot replace the holder's ATA.
const lastListing = proof.operations.at(-1);
const nextNo = BigInt(lastListing.listingNo) + 1n;
const listing = pda(programId, Buffer.from("listing"), itemId, u64(nextNo));
const escrowToken = tokenAccount(listing, mint);
const list = instruction(programId, "relist_item", [
  [holder.publicKey, true, true], [itemRecord], [mint], [holderToken, true],
  [listing, true], [escrowToken, true], [tokenProgram], [associatedTokenProgram], [system],
  [new PublicKey(lastListing.listing)],
], itemId, u64(nextNo), u64(500_000_000n));
const escrowed = await execute(transaction(list, 85_000), holder);
assert.equal(escrowed.receipt.meta.err, null, escrowed.receipt.meta.logMessages.join("\n"));
await assertHolding(connection, escrowToken, listing, mint, "1");
await Promise.all([
  assertRollback(redeem(holder, authority, escrowToken, draftBytes), /Constraint(?:Associated|TokenOwner)/u, holder, authority),
  assertRollback(redeem(holder, authority, holderToken, draftBytes), /InvalidRedemptionBalance/u, holder, authority),
]);
assert.equal(await connection.getAccountInfo(redemption), null);

// 撤单恢复钱包持仓后才能兑换。/ The holder can redeem once cancellation restores the wallet's holding.
const cancel = instruction(programId, "cancel_listing", [
  [holder.publicKey, true, true], [listing, true], [mint], [escrowToken, true],
  [holderToken, true], [tokenProgram], [associatedTokenProgram], [system],
], itemId, u64(nextNo), u64(0n));
const cancelled = await execute(transaction(cancel, 95_000), holder);
assert.equal(cancelled.receipt.meta.err, null, cancelled.receipt.meta.logMessages.join("\n"));

// 让兑换后的下一条指令失败，证明已经执行的销毁和凭证写入仍会一起回滚。
// Fail the instruction after redemption to prove that both the executed burn and receipt write roll back.
const abortAfterBurn = redeem(holder, authority, holderToken, draftBytes).add(SystemProgram.transfer({
  fromPubkey: holder.publicKey, toPubkey: other.publicKey, lamports: 1_000_000_000_000,
}));
await assertRollback(abortAfterBurn, /insufficient lamports|insufficient funds/iu, holder, authority);
await assertHolding(connection, holderToken, holder.publicKey, mint, "1");
assert.equal((await connection.getTokenSupply(mint, "finalized")).value.amount, "1");
assert.equal(await connection.getAccountInfo(redemption), null);

const completed = await execute(redeem(holder, authority, holderToken, draftBytes), holder, authority);
assert.equal(completed.receipt.meta.err, null, completed.receipt.meta.logMessages.join("\n"));
// 独立比对凭证与事件的每一个字节，确保没有多余字段或不同的 UUID 顺序。
// Compare every byte of the receipt and event independently to guard against extra fields or different UUID order.
const fields = [itemId, draftBytes, mint.toBuffer(), holder.publicKey.toBuffer()];
const stored = await connection.getAccountInfo(redemption);
assert.ok(stored?.owner.equals(programId));
assert.deepEqual(stored.data, Buffer.concat([discriminator("account", "RedemptionReceipt"), ...fields]));
const event = Buffer.concat([discriminator("event", "ItemRedeemed"), ...fields, redemption.toBuffer()]);
assert.equal(completed.receipt.meta.logMessages.filter((line) => line === "Program data: " + event.toString("base64")).length, 1);
await assertHolding(connection, holderToken, holder.publicKey, mint, "0");
assert.equal((await connection.getTokenSupply(mint, "finalized")).value.amount, "0");
// 持有人余额与供应量归零，供历史追溯的元数据和版次仍能读取。
// Supply and balances drop to zero while the metadata and edition remain readable for provenance.
assert.deepEqual(await connection.getMultipleAccountsInfo([metadata, edition]), metadataBefore);

// 换用另一个草稿绕开交易签名去重，仍无法覆盖已创建的兑换凭证。
// Change the draft to avoid transaction-signature deduplication; it still cannot overwrite the existing receipt.
const replayDraft = Buffer.from(randomUUID().replaceAll("-", ""), "hex");
await assertRollback(redeem(holder, authority, holderToken, replayDraft), /already in use|InvalidRedemptionMint|InvalidRedemptionBalance/iu,
  holder, authority);
assert.deepEqual((await connection.getAccountInfo(redemption)).data, stored.data);

console.log(JSON.stringify({
  result: "redemption-finalized", invocation: completed.signature, slot: completed.receipt.slot,
  itemId: proof.itemId, draftId, redeemer: holder.publicKey.toBase58(), mint: mint.toBase58(),
  receipt: redemption.toBase58(), mintSupply: "0", holderTokenAmount: "0",
}, null, 2));
