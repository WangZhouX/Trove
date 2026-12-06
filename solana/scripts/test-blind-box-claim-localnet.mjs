import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Key, TokenStandard, getMasterEditionAccountDataSerializer, getMetadataAccountDataSerializer } from "@metaplex-foundation/mpl-token-metadata";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SYSVAR_RENT_PUBKEY, SystemProgram, Transaction } from "@solana/web3.js";
import {
  associatedTokenProgram, borshString, discriminator, initializeCollectionInstruction, initializeMarketInstruction,
  instruction, marketAddresses, metadataAccounts, metadataProgram, pda, tokenAccount, tokenProgram, transaction,
  u64, waitForFinalizedReceipt,
} from "./mint-market-wire.mjs";

// 与前后端对接使用的公开 ABI；只传 IDL 路径时运行快速冒烟。 / Public ABI shared by both clients; an IDL path alone runs the smoke check.
const claimAccounts = [
  "config", "buyer", "mint_authorizer", "payment_receipt", "claim_receipt", "item_record",
  "mint", "buyer_token_account", "metadata", "master_edition", "collection_mint",
  "collection_metadata", "collection_master_edition", "token_metadata_program", "token_program",
  "associated_token_program", "system_program", "rent",
];
const claimArgs = ["order_id", "item_id", "name", "uri"];
const [idlPath, rpc, authorityPath] = process.argv.slice(2);
const idl = JSON.parse(readFileSync(idlPath, "utf8"));
const claimIdl = idl.instructions.find(({ name }) => name === "claim_blind_box");
assert.ok(claimIdl, "Compiled IDL must expose claim_blind_box before attempting NFT delivery");
assert.deepEqual(claimIdl.accounts.map(({ name }) => name), claimAccounts);
assert.deepEqual(claimIdl.args.map(({ name }) => name), claimArgs);
if (!rpc) process.exit(0);

// 独立回环环境和本轮临时钱包。 / Isolated loopback environment and ephemeral wallets for this run.
assert.match(rpc, /^http:\/\/127\.0\.0\.1:\d+$/u);
const connection = new Connection(rpc, "finalized");
const program = new PublicKey(idl.address);
const authority = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(authorityPath, "utf8"))));
const authorizer = Keypair.generate();
const buyer = Keypair.generate();
const outsider = Keypair.generate();
const treasury = Keypair.generate();
const { config, collectionMint, collectionMetadata, collectionEdition } = marketAddresses(program);

// 模拟云野邮差订单和已审核的 Metaplex 元数据。 / Fixture for a Cloud Post order and its reviewed Metaplex metadata.
const title = "云野邮差 · 晴空款";
const uri = "https://example.org/trove/cloud-post-sunny.json";
const rawId = () => Buffer.from(randomUUID().replaceAll("-", ""), "hex");
const orderId = rawId();
const seriesId = rawId();
const itemId = rawId();
const paymentReceipt = pda(program, Buffer.from("blind_box_payment"), orderId);

/**
 * 发送本地已签交易并返回最终账本结果，含失败交易。 / Sends a signed local transaction and returns its finalized result, including a failure.
 * @param {Transaction} tx 已签名的本地交易。 Signed local transaction.
 * @returns {Promise<{signature: string, receipt: object}>} 公开签名及最终回执。 Public signature and finalized receipt.
 */
async function send(tx) {
  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 });
  return { signature, receipt: await waitForFinalizedReceipt(connection, signature) };
}

/**
 * 使用本轮临时钱包签名并提交交易。 / Signs and submits using only this run's ephemeral keys.
 * @param {Transaction} tx 待签名的本地交易。 Local transaction to sign.
 * @param {...Keypair} signers 临时钱包，首个支付费用。 Ephemeral wallets, with the first paying fees.
 * @returns {Promise<{signature: string, receipt: object}>} 最终账本结果。 Finalized ledger result.
 */
async function execute(tx, ...signers) {
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  tx.sign(...signers);
  return send(tx);
}

/**
 * 按 ABI 构造盲盒领取，并派生完整奖品与凭证账户。 / Builds a claim using the published ABI and derives all prize and receipt accounts.
 * @param {object} [overrides={}] 单项替换的失败用例或重放参数。 Optional overrides for an invalid case or replay.
 * @returns {{op: import("@solana/web3.js").TransactionInstruction, created: PublicKey[]}} 指令及将被创建的账户。 Instruction and the accounts created on success.
 */
function claim(overrides = {}) {
  const values = { order: orderId, item: itemId, payer: buyer, approver: authorizer, pay: paymentReceipt, name: title, ...overrides };
  const receipt = pda(program, Buffer.from("blind_box_claim"), values.order);
  const registry = pda(program, Buffer.from("item"), values.item);
  const mint = pda(program, Buffer.from("mint"), values.item);
  const ata = tokenAccount(values.payer.publicKey, mint);
  const { metadata, edition } = metadataAccounts(mint);
  const op = instruction(program, "claim_blind_box", [
    [config], [values.payer.publicKey, true, true], [values.approver.publicKey, false, true], [values.pay],
    [receipt, true], [registry, true], [mint, true], [ata, true], [metadata, true], [edition, true],
    [collectionMint], [collectionMetadata, true], [collectionEdition], [metadataProgram], [tokenProgram],
    [associatedTokenProgram], [SystemProgram.programId], [SYSVAR_RENT_PUBKEY],
  ], values.order, values.item, borshString(values.name), borshString(uri));
  return { op, created: [receipt, registry, mint, ata, metadata, edition] };
}

/**
 * 核对失败交易只扣手续费，没有创建奖品或领取凭证。 / Checks that a failed claim only charges the fee and creates no prize or receipt.
 * @param {object} result 本地最终账本回执。 Finalized transaction receipt.
 * @param {RegExp} expectedLog 触发的账户或业务失败。 Expected account constraint or business failure.
 * @param {PublicKey[]} absent 失败后仍应不存在的账户。 Accounts that must remain absent.
 * @returns {Promise<void>} 余额与账户断言完成。 Resolves when balances and absent accounts are checked.
 */
async function assertRollback(result, expectedLog, absent) {
  const { meta } = result;
  assert.ok(meta.err, "The invalid claim must fail");
  assert.match(meta.logMessages.join("\n"), expectedLog);
  const oldBalances = [...meta.preBalances];
  oldBalances[0] -= meta.fee;
  assert.deepEqual(meta.postBalances, oldBalances);
  assert.deepEqual(await connection.getMultipleAccountsInfo(absent, "finalized"), absent.map(() => null));
}

// 创建原有市场和集合，给买家与拒绝用例钱包充值。 / Initialize the existing market and collection and fund the buyer and refusal fixture.
const setup = new Transaction().add(
  initializeMarketInstruction(program, authority.publicKey, authority.publicKey, authorizer.publicKey),
  ...[buyer, outsider].map((wallet) =>
    SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: wallet.publicKey, lamports: LAMPORTS_PER_SOL }),
  ),
);
assert.equal((await execute(setup, authority)).receipt.meta.err, null);

// 真实付款先入链。期限刻意短于 finalized 需要的时间，验证付款已生效后可继续领取。 / Land a real payment with a deadline shorter than finalization, proving a paid order remains claimable.
const deadline = BigInt(await connection.getSlot("confirmed")) + 20n;
const pay = instruction(program, "pay_blind_box", [
  [buyer.publicKey, true, true], [authorizer.publicKey, false, true], [config],
  [treasury.publicKey, true], [paymentReceipt, true], [SystemProgram.programId],
], orderId, seriesId, u64(50_000_000n), u64(deadline));
const [payment, collectionSetup] = await Promise.all([
  execute(new Transaction().add(pay), buyer, authorizer),
  execute(transaction(initializeCollectionInstruction(program, authority.publicKey, "https://example.org/trove/collection.json"), 600_000), authority),
]);
assert.equal(payment.receipt.meta.err, null);
assert.equal(collectionSetup.receipt.meta.err, null);
assert.ok(BigInt(await connection.getSlot("confirmed")) > deadline);
const paid = await connection.getAccountInfo(paymentReceipt, "finalized");
assert.ok(paid?.owner.equals(program));

// 分开绑定错误订单、未付款、他人买家、未获授权签名及坏元数据。 / Exercise the wrong order, unpaid order, wrong buyer, wrong approver and invalid metadata separately.
const unknown = rawId();
const unpaidReceipt = pda(program, Buffer.from("blind_box_payment"), unknown);
const denied = [
  ["unpaid order", { order: unknown, pay: unpaidReceipt }, /AccountNotInitialized/u],
  ["substituted order", { order: unknown }, /ConstraintSeeds/u],
  ["wrong buyer", { payer: outsider }, /InvalidBlindBoxClaimBuyer/u],
  ["wrong authorizer", { approver: outsider }, /InvalidMintAuthorizer/u],
  ["invalid metadata", { name: "" }, /InvalidMetadataName/u],
];
await Promise.all(denied.map(async ([, overrides, reason]) => {
  const rejected = claim(overrides);
  const { receipt } = await execute(transaction(rejected.op, 600_000), overrides.payer ?? buyer, overrides.approver ?? authorizer);
  await assertRollback(receipt, reason, rejected.created);
}));

// 后续指令故障必须回滚已经成功的铸造、元数据与领取凭证。 / A later failure must roll back completed minting, metadata and the claim receipt.
const mintThenFail = claim();
const followup = SystemProgram.transfer({ fromPubkey: buyer.publicKey, toPubkey: treasury.publicKey, lamports: 5 * LAMPORTS_PER_SOL });
const atomicFailure = await execute(transaction(mintThenFail.op, 600_000).add(followup), buyer, authorizer);
assert.ok(atomicFailure.receipt.meta.logMessages.includes(`Program ${program} success`));
await assertRollback(atomicFailure.receipt, /insufficient lamports/u, mintThenFail.created);

// 使用前端同款后端协签再由买家补签。 / Match the browser flow: backend co-signs first and the buyer completes the signature.
const prepared = transaction(mintThenFail.op, 600_000);
prepared.feePayer = buyer.publicKey;
prepared.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
prepared.partialSign(authorizer);
const serialized = prepared.serialize({ requireAllSignatures: false });
assert.equal(prepared.signatures[0].signature, null);
const signed = Transaction.from(serialized);
signed.partialSign(buyer);
assert.ok(signed.verifySignatures());
const delivered = await send(signed);
assert.equal(delivered.receipt.meta.err, null);
const [receipt, registry, mint, ata, metadata, edition] = mintThenFail.created;
const [claimAccount, record, mintAccount, holding, metadataAccount, editionAccount] =
  await connection.getMultipleAccountsInfo(mintThenFail.created, "finalized");

// 确认恰好一枚零精度、验证集合、禁止增印的 NFT 到了买家规范 ATA。 / Verify exactly one zero-decimal, collection-verified, nonprintable NFT in the buyer's canonical ATA.
assert.ok(mintAccount?.owner.equals(tokenProgram));
assert.equal(mintAccount.data.readBigUInt64LE(36), 1n);
assert.equal(mintAccount.data.readUInt8(44), 0);
assert.ok(holding?.owner.equals(tokenProgram));
assert.deepEqual(holding.data.subarray(0, 32), mint.toBuffer());
assert.deepEqual(holding.data.subarray(32, 64), buyer.publicKey.toBuffer());
assert.equal(holding.data.readBigUInt64LE(64), 1n);
assert.ok(metadataAccount?.owner.equals(metadataProgram));
assert.ok(editionAccount?.owner.equals(metadataProgram));
const [itemMetadata] = getMetadataAccountDataSerializer().deserialize(metadataAccount.data);
assert.equal(itemMetadata.key, Key.MetadataV1);
assert.equal(itemMetadata.name.replace(/\0+$/u, ""), title);
assert.equal(itemMetadata.uri.replace(/\0+$/u, ""), uri);
assert.equal(itemMetadata.mint, mint.toBase58());
assert.equal(itemMetadata.isMutable, false);
assert.deepEqual(itemMetadata.tokenStandard, { __option: "Some", value: TokenStandard.NonFungible });
assert.deepEqual(itemMetadata.collection, { __option: "Some", value: { verified: true, key: collectionMint.toBase58() } });
const [itemEdition] = getMasterEditionAccountDataSerializer().deserialize(editionAccount.data);
assert.equal(itemEdition.key, Key.MasterEditionV2);
assert.deepEqual(itemEdition.maxSupply, { __option: "Some", value: 0n });

// 独立按字节核对领取凭证、通用实物登记、正式事件，且付款凭证保持不变。 / Independently compare receipt, registry and event bytes, and verify payment receipt immutability.
const prefix = [orderId, itemId, paymentReceipt.toBuffer(), buyer.publicKey.toBuffer()];
assert.ok(claimAccount?.owner.equals(program) && record?.owner.equals(program));
assert.equal(claimAccount.data.length, 136);
assert.deepEqual(claimAccount.data, Buffer.concat([discriminator("account", "BlindBoxClaimReceipt"), ...prefix, mint.toBuffer()]));
assert.deepEqual(record.data, Buffer.concat([discriminator("account", "ItemRecord"), itemId, mint.toBuffer(), buyer.publicKey.toBuffer(), collectionMint.toBuffer()]));
const event = Buffer.concat([
  discriminator("event", "BlindBoxClaimed"), ...prefix, registry.toBuffer(), mint.toBuffer(), collectionMint.toBuffer(), receipt.toBuffer(),
]);
assert.equal(event.length, 232);
assert.deepEqual(delivered.receipt.meta.logMessages.filter((line) => line.startsWith("Program data: ")), ["Program data: " + event.toString("base64")]);
assert.deepEqual((await connection.getAccountInfo(paymentReceipt, "finalized")).data, paid.data);

// 即使同一订单换一件实物，永久凭证也会禁止二次领取。 / Even a different item cannot reuse the order once its permanent receipt exists.
const replay = claim({ item: rawId() });
const repeated = await execute(transaction(replay.op, 600_000), buyer, authorizer);
await assertRollback(repeated.receipt, /already in use/u, replay.created.slice(1));
assert.deepEqual((await connection.getAccountInfo(receipt, "finalized")).data, claimAccount.data);

console.log(JSON.stringify({
  result: "blind-box-claim-finalized",
  paymentSignature: payment.signature,
  paymentDeadline: deadline.toString(),
  claimSignature: delivered.signature,
  claimSlot: delivered.receipt.slot,
  receipt: receipt.toBase58(),
  mint: mint.toBase58(),
  buyer: buyer.publicKey.toBase58(),
  nftSupply: "1",
  verifiedCollection: collectionMint.toBase58(),
  verifiedFailures: [...denied.map(([name]) => name), "post-mint rollback", "reclaim with another item"],
}, null, 2));
