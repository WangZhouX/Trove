import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { discriminator, initializeMarketInstruction, instruction, pda, u64, waitForFinalizedReceipt } from "./mint-market-wire.mjs";

// 仅连接本次回环验证器，只使用本轮临时测试密钥。 / Use only this run's loopback validator and ephemeral wallets.
const [rpc, programAddress, authorityPath] = process.argv.slice(2);
assert.match(rpc, /^http:\/\/127\.0\.0\.1:\d+$/u);
const connection = new Connection(rpc, "finalized");
const program = new PublicKey(programAddress);
const authority = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(authorityPath, "utf8"))));
const market = pda(program, Buffer.from("market"));
const authorizer = Keypair.generate();
const buyer = Keypair.generate();
const treasury = Keypair.generate();
const underfunded = Keypair.generate();
const alternate = Keypair.generate();

/**
 * 创建无业务数据的随机 UUID 字节。 / Creates an opaque random UUID in raw bytes.
 * @returns {Buffer} 标准 UUID 字节顺序。 UUID in standard byte order.
 */
function uuid() {
  return Buffer.from(randomUUID().replaceAll("-", ""), "hex");
}

// 使用已发布系列的演示单价 0.05 SOL。 / Use the published demo price of 0.05 SOL.
const seriesId = uuid();
const price = 50_000_000n;

/**
 * 使用测试钱包将交易送入本地账本并等待最终确认。 / Sends an ephemeral-wallet transaction into the local ledger and waits for finality.
 * @param {Transaction} tx 待提交的测试交易。 Test transaction to submit.
 * @param {Keypair[]} signers 首个钱包支付交易费。 Signers whose first wallet pays transaction fees.
 * @returns {Promise<{signature: string, receipt: object}>} 本地账本回执和签名。 Local ledger receipt and signature.
 */
async function execute(tx, ...signers) {
  tx.feePayer = signers[0].publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  tx.sign(...signers);
  return send(tx);
}

/**
 * 读取已签名交易的最终账本结果，失败交易同样收集回执。 / Reads the finalized ledger result for a signed transaction, including failed execution.
 * @param {Transaction} tx 签名完成的交易。 Fully signed transaction.
 * @returns {Promise<{signature: string, receipt: object}>} 本地账本回执和签名。 Local ledger receipt and signature.
 */
async function send(tx) {
  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 });
  return { signature, receipt: await waitForFinalizedReceipt(connection, signature) };
}

/**
 * 构造与前后端 ABI 一致的付款指令及唯一凭证地址。 / Builds the payment instruction and unique receipt using the client ABI.
 * @param {Buffer} orderId 订单 UUID 原始字节。 Raw order UUID bytes.
 * @param {object} terms 本次测试使用的报价、截止槽及钱包。 Quote, deadline and wallets for this case.
 * @returns {{op: import("@solana/web3.js").TransactionInstruction, receipt: PublicKey}} 指令和待创建的凭证。 Instruction and expected receipt.
 */
function payment(orderId, terms) {
  const receipt = pda(program, Buffer.from("blind_box_payment"), orderId);
  const op = instruction(program, "pay_blind_box", [
    [terms.payer.publicKey, true, true],
    [terms.approver.publicKey, false, true],
    [market],
    [terms.recipient, true],
    [receipt, true],
    [SystemProgram.programId],
  ], orderId, seriesId, u64(terms.amount), u64(terms.expiry));
  return { op, receipt };
}

/**
 * 核对失败交易的所有账户余额。仅允许首个钱包扣除网络费。 / Checks account balances after failure, allowing only the fee-payer debit.
 * @param {object} meta 本地最终账本交易元数据。 Finalized local transaction metadata.
 * @param {RegExp} reason 预期失败日志。 Expected failure log.
 */
function checkRollback(meta, reason) {
  assert.ok(meta.err, "The bad payment must fail");
  assert.match(meta.logMessages.join("\n"), reason);
  const balancesWithFee = [...meta.preBalances];
  balancesWithFee[0] -= meta.fee;
  assert.deepEqual(meta.postBalances, balancesWithFee);
}

// 先完成市场配置和临时钱包充值，为低余额钱包保留可供初始化的租金。 / Initialize the market and fund temporary wallets, including rent for the low-balance fixture.
const setup = new Transaction().add(
  initializeMarketInstruction(program, authority.publicKey, authority.publicKey, authorizer.publicKey),
  ...[[buyer, LAMPORTS_PER_SOL], [underfunded, 5_000_000], [treasury, 1_000_000]].map(([wallet, lamports]) =>
    SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: wallet.publicKey, lamports }),
  ),
);
assert.equal((await execute(setup, authority)).receipt.meta.err, null);
const expiry = BigInt(await connection.getSlot("confirmed")) + 240n;
const common = { payer: buyer, approver: authorizer, recipient: treasury.publicKey, amount: price, expiry };

// 独立失败案例真实上链，验证凭证地址始终为空。 / Land independent negative cases and ensure their receipt accounts remain absent.
const failures = [
  ["wrong authorizer", { approver: alternate }, /InvalidBlindBoxPaymentAuthorizer/u],
  ["self payment", { recipient: buyer.publicKey }, /InvalidBlindBoxTreasury/u],
  ["zero quote", { amount: 0n }, /InvalidBlindBoxPaymentPrice/u],
  ["expired quote", { expiry: 0n }, /BlindBoxPaymentExpired/u],
  ["insufficient funds", { payer: underfunded }, /insufficient lamports/u],
];
await Promise.all(failures.map(async ([, change, reason]) => {
  const terms = { ...common, ...change };
  const { op, receipt } = payment(uuid(), terms);
  const failed = await execute(new Transaction().add(op), terms.payer, terms.approver);
  checkRollback(failed.receipt.meta, reason);
  assert.equal(await connection.getAccountInfo(receipt, "finalized"), null);
}));

// 核验成功指令之后其他指令失败时，SOL 和预先创建的凭证一起回滚。 / Verify a later instruction rolls back both the SOL transfer and receipt.
const rollback = payment(uuid(), common);
const failedLater = await execute(new Transaction().add(rollback.op, SystemProgram.transfer({
  fromPubkey: buyer.publicKey, toPubkey: treasury.publicKey, lamports: 5 * LAMPORTS_PER_SOL,
})), buyer, authorizer);
checkRollback(failedLater.receipt.meta, /insufficient lamports/u);
assert.ok(failedLater.receipt.meta.logMessages.includes(`Program ${program} success`));
assert.equal(await connection.getAccountInfo(rollback.receipt, "finalized"), null);

// 按后端协签、浏览器买家补签的真实顺序构造交易。 / Exercise the actual backend-first co-signing and browser buyer-signing order.
const orderId = uuid();
const { op, receipt } = payment(orderId, common);
const prepared = new Transaction({
  feePayer: buyer.publicKey,
  recentBlockhash: (await connection.getLatestBlockhash("confirmed")).blockhash,
}).add(op);
prepared.partialSign(authorizer);
const signedByBackend = prepared.serialize({ requireAllSignatures: false });
assert.equal(prepared.signatures[0].signature, null);

// 换收款方后补签的买家不能复用原后端签名。 / A buyer cannot reuse the backend signature after substituting the treasury.
const tampered = Transaction.from(signedByBackend);
tampered.instructions[0].keys[3].pubkey = alternate.publicKey;
tampered.partialSign(buyer);
assert.equal(tampered.verifySignatures(), false);

const signedByBuyer = Transaction.from(signedByBackend);
signedByBuyer.partialSign(buyer);
assert.ok(signedByBuyer.verifySignatures());
const settled = await send(signedByBuyer);
const { meta } = settled.receipt;
assert.equal(meta.err, null);
assert.ok(BigInt(settled.receipt.slot) <= expiry);

// 逐字节比对永久凭证和成功事件，并将账户租金与付款金额分开核算。 / Check exact receipt and event bytes and account for rent separately from the payment.
const account = await connection.getAccountInfo(receipt, "finalized");
assert.ok(account?.owner.equals(program));
const fields = [orderId, seriesId, buyer.publicKey.toBuffer(), treasury.publicKey.toBuffer(), u64(price), u64(expiry)];
assert.deepEqual(account.data, Buffer.concat([discriminator("account", "BlindBoxPaymentReceipt"), ...fields]));
const event = Buffer.concat([discriminator("event", "BlindBoxPaid"), ...fields, receipt.toBuffer()]);
assert.equal(meta.logMessages.filter((line) => line === "Program data: " + event.toString("base64")).length, 1);
const index = settled.receipt.transaction.message.accountKeys.findIndex((key) => key.equals(treasury.publicKey));
assert.ok(index > 0);
assert.equal(BigInt(meta.postBalances[index] - meta.preBalances[index]), price);
assert.equal(BigInt(meta.preBalances[0] - meta.postBalances[0]), price + BigInt(meta.fee + account.lamports));

// 更换买家、收款方和报价后沿用原订单号，始终不能产生第二笔付款。 / A second buyer, treasury and quote cannot settle an already-paid order.
const replay = payment(orderId, { ...common, payer: authority, recipient: alternate.publicKey, amount: price * 2n });
const duplicate = await execute(new Transaction().add(replay.op), authority, authorizer);
checkRollback(duplicate.receipt.meta, /already in use/u);
assert.deepEqual((await connection.getAccountInfo(receipt, "finalized")).data, account.data);

console.log(JSON.stringify({
  result: "blind-box-payment-finalized",
  signature: settled.signature,
  slot: settled.receipt.slot,
  deadline: expiry.toString(),
  receipt: receipt.toBase58(),
  priceLamports: price.toString(),
  treasuryDelta: String(meta.postBalances[index] - meta.preBalances[index]),
  verifiedFailures: [...failures.map(([label]) => label), "later instruction rollback", "treasury signature substitution", "duplicate order"],
}, null, 2));
