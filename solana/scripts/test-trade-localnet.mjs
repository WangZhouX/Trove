import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  associatedTokenProgram, discriminator, instruction, pda, simulateWithSigners,
  tokenAccount, tokenProgram, u64, waitForFinalizedReceipt,
} from "./mint-market-wire.mjs";
import { assertHolding } from "./test-listing-localnet.mjs";

// 本轮回环 RPC、程序公钥、临时资助和卖家密钥、首次挂售回执。
// Loopback RPC, program address, ephemeral funding and seller keys, and initial listing receipt.
const [rpc, address, authorityPath, sellerPath, openingPath] = process.argv.slice(2);
assert.match(rpc, /^http:\/\/127\.0\.0\.1:\d+$/u);
const connection = new Connection(rpc, "confirmed");
const programId = new PublicKey(address);
const opening = JSON.parse(readFileSync(openingPath, "utf8"));
const itemId = Buffer.from(opening.itemId.replaceAll("-", ""), "hex");
const itemRecord = new PublicKey(opening.itemRecord);
const mint = new PublicKey(opening.mint);
const trade = pda(programId, Buffer.from("trade"), itemId);
const system = SystemProgram.programId;

// 两名竞争买家和一名仅能支付手续费与租金的钱包。所有密钥仅供本轮 Localnet。
// Two competing buyers and a wallet able to afford fees and rent only. All keys are temporary Localnet keys.
const authority = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(authorityPath, "utf8"))));
const seller = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(sellerPath, "utf8"))));
const buyer1 = Keypair.generate();
const buyer2 = Keypair.generate();
const unfundedBuyer = Keypair.generate();
assert.equal(seller.publicKey.toBase58(), opening.seller);

// 报价均为整数 lamports。先取消首单，再竞买重挂单并进行转售。
// Quotes are whole lamports. Cancel the first listing, race for its replacement, then resell.
const price = BigInt(opening.priceLamports);
const newPrice = 550_000_000n;
const resalePrice = 800_000_000n;
const originalRevision = 0n;
const repricedRevision = 1n;
const operations = [{ action: "OPEN", ...opening }];
const failedTransactions = [];

/**
 * 用与浏览器一致的预算和费率构造市场交易。 / Build a market transaction with the same CU limit and price as the browser.
 * @param {import("@solana/web3.js").TransactionInstruction} operation 已编码市场指令。 Encoded market instruction.
 * @param {number} units 与对应前端动作一致的计算单元预算。 Compute-unit limit matching the frontend action.
 * @returns {Transaction} 待钱包签名的市场交易。 Market transaction awaiting a wallet signature.
 */
function marketTransaction(operation, units) {
  return new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100 }),
    operation,
  );
}

/**
 * 根据同一实物和编号构造挂单及托管账户。
 * Derive the listing and its escrow ATA for this item and number.
 * @param {bigint} number 链上挂单编号。 On-chain listing number.
 * @returns {{number: bigint, listing: PublicKey, escrow: PublicKey}} 编号及两个规范账户。 Number and canonical addresses.
 */
function listingRef(number) {
  const listing = pda(programId, Buffer.from("listing"), itemId, u64(number));
  return { number, listing, escrow: tokenAccount(listing, mint) };
}

/**
 * 签署测试交易并保留其有效期。竞争测试共用同一区块哈希。
 * Sign a test transaction and retain its lifetime. Race tests share one blockhash.
 * @param {Transaction} tx 本轮 Localnet 交易。 This run's Localnet transaction.
 * @param {Keypair} payer 唯一签名人和手续费支付人。 Sole signer and fee payer.
 * @param {object} lifetime RPC 返回的区块哈希和最后有效区块高度。 RPC blockhash and last valid block height.
 * @returns {Buffer} 链上提交字节。 Serialized transaction for submission.
 */
function sign(tx, payer, lifetime) {
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = lifetime.blockhash;
  tx.sign(payer);
  return tx.serialize();
}

/**
 * 跳过预检广播单笔交易或竞争批次，让失败也生成可核对的账本回执。
 * Send one transaction or a race batch without preflight so failures also produce ledger receipts.
 * @param {[Transaction, Keypair][]} submissions 需同时广播的交易及手续费支付钱包。 Transactions and payers to submit together.
 * @returns {Promise<object[]>} 与输入顺序一致的最终结果。 Final results in input order.
 */
async function run(...submissions) {
  const lifetime = await connection.getLatestBlockhash("confirmed");
  const signatures = await Promise.all(submissions.map(([tx, payer]) =>
    connection.sendRawTransaction(sign(tx, payer, lifetime), { skipPreflight: true, maxRetries: 5 })));
  return Promise.all(signatures.map(async (signature) => ({
    signature, receipt: await waitForFinalizedReceipt(connection, signature),
  })));
}

/**
 * 模拟签名交易以验证明确的链上错误，无需支付本轮模拟的手续费。
 * Simulate a signed transaction to check a named on-chain error without a test fee.
 * @param {Transaction} tx 故意违反单个条件的交易。 Transaction deliberately breaking one rule.
 * @param {Keypair} payer 模拟交易的签名钱包。 Signer of the simulated transaction.
 * @param {RegExp} reason 预期的程序错误日志。 Expected program error log.
 * @returns {Promise<void>} 失败原因匹配时完成。 Resolves when the expected failure matches.
 */
async function assertRejected(tx, payer, reason) {
  const { value } = await simulateWithSigners(connection, tx, payer);
  assert.ok(value.err, "The operation must be rejected");
  assert.match(value.logs.join("\n"), reason);
}

/**
 * 读取并验证 finalized 挂单的所有字段和经典 SPL 托管余额。
 * Read and verify every finalized listing field and its classic SPL escrow balance.
 * @param {object} ref 挂单编号、挂单地址及托管账户。 Listing number, address, and escrow account.
 * @param {PublicKey} owner 挂单卖家公钥。 Listing seller address.
 * @param {bigint} revision 挂单的报价修订号。 Listing quote revision.
 * @param {bigint} ask 报价，单位 lamports。 Asking price in lamports.
 * @param {boolean} active 挂单是否仍有效。 Whether the listing remains active.
 * @returns {Promise<void>} 账户内容及托管余额正确时完成。 Resolves on matching account and escrow state.
 */
async function assertListing(ref, owner, revision, ask, active) {
  const account = await connection.getAccountInfo(ref.listing, "finalized");
  assert.ok(account?.owner.equals(programId));
  assert.deepEqual(account.data, Buffer.concat([
    discriminator("account", "Listing"), itemId, mint.toBuffer(), owner.toBuffer(),
    ref.escrow.toBuffer(), u64(ref.number), u64(revision), u64(ask), Buffer.from([Number(active)]),
  ]));
  await assertHolding(connection, ref.escrow, ref.listing, mint, active ? "1" : "0");
}

/**
 * 构造卖家改价，绑定旧报价修订号。
 * Build a seller repricing instruction bound to the previous quote revision.
 * @param {object} ref 待改价挂单。 Listing to reprice.
 * @param {Keypair} wallet 发起改价的钱包。 Wallet submitting the price change.
 * @param {bigint} revision 签名时已知的报价修订号。 Quote revision known when signing.
 * @param {bigint} ask 新报价，单位 lamports。 New asking price in lamports.
 * @returns {Transaction} 待签名交易。 Unsigned transaction.
 */
function changePrice(ref, wallet, revision, ask) {
  const keys = [[wallet.publicKey, false, true], [ref.listing, true]];
  return marketTransaction(instruction(programId, "change_price", keys, itemId, u64(ref.number), u64(revision), u64(ask)), 40_000);
}

/**
 * 构造撤单指令，将 NFT 原子退回签名卖家的规范 ATA。
 * Build a cancellation that atomically returns the NFT to the signer's canonical ATA.
 * @param {object} ref 待撤销挂单。 Listing to cancel.
 * @param {Keypair} wallet 卖家签名钱包。 Seller signer.
 * @param {bigint} revision 签名时的报价修订号。 Quote revision used to sign.
 * @returns {Transaction} 待签名交易。 Unsigned transaction.
 */
function cancel(ref, wallet, revision) {
  const keys = [
    [wallet.publicKey, true, true], [ref.listing, true], [mint], [ref.escrow, true],
    [tokenAccount(wallet.publicKey, mint), true], [tokenProgram], [associatedTokenProgram], [system],
  ];
  return marketTransaction(instruction(programId, "cancel_listing", keys, itemId, u64(ref.number), u64(revision)), 105_000);
}

/**
 * 构造购买指令，锁定指定挂单、收款钱包、价格和报价修订号。
 * Build a purchase pinned to the listing, payment wallet, price and quote revision.
 * @param {object} ref 购买的挂单。 Listing to buy.
 * @param {Keypair} wallet 支付 SOL 的买家钱包。 Buyer wallet paying SOL.
 * @param {Keypair} paidSeller 预期收款卖家。 Expected paid seller.
 * @param {bigint} revision 买家核对的报价修订号。 Quote revision reviewed by the buyer.
 * @param {bigint} ask 最高接受且必须匹配的报价，单位 lamports。 Accepted quote in lamports, which must match exactly.
 * @returns {Transaction} 待签名交易。 Unsigned transaction.
 */
function buy(ref, wallet, paidSeller, revision, ask) {
  const keys = [
    [wallet.publicKey, true, true], [paidSeller.publicKey, true], [ref.listing, true], [mint], [ref.escrow, true],
    [tokenAccount(wallet.publicKey, mint), true], [trade, true], [tokenProgram], [associatedTokenProgram], [system],
  ];
  return marketTransaction(instruction(programId, "buy", keys, itemId, u64(ref.number), u64(revision), u64(ask)), 140_000);
}

/**
 * 从当前持有人的 ATA 重新挂售，绑定上一笔已结束的挂单。
 * Re-list from the current holder's ATA, binding the preceding completed listing.
 * @param {object} ref 新挂单编号、地址和托管账户。 New listing number, address, and escrow account.
 * @param {object} previous 已结束的前序挂单。 Preceding completed listing.
 * @param {Keypair} wallet 当前 NFT 持有人。 Current NFT holder.
 * @param {bigint} ask 新挂单价，单位 lamports。 New asking price in lamports.
 * @returns {Transaction} 待签名交易。 Unsigned transaction.
 */
function relist(ref, previous, wallet, ask) {
  const keys = [
    [wallet.publicKey, true, true], [itemRecord], [mint], [tokenAccount(wallet.publicKey, mint), true],
    [ref.listing, true], [ref.escrow, true], [tokenProgram], [associatedTokenProgram], [system], [previous.listing],
  ];
  return marketTransaction(instruction(programId, "relist_item", keys, itemId, u64(ref.number), u64(ask)), 80_000);
}

/**
 * 确认交易成功，匹配独立构造的 Anchor 事件并收集后端联调记录。
 * Verify a successful transaction, match its independently constructed Anchor event, and collect a backend fixture.
 * @param {object} finalized 交易签名和最终确认结果。 Transaction signature and finalized receipt.
 * @param {string} action 流程中的 OPEN、CHANGE_PRICE、CANCEL 或 BUY。 OPEN, CHANGE_PRICE, CANCEL, or BUY operation.
 * @param {string} name Anchor 事件名称。 Anchor event name.
 * @param {object} ref 产生事件的链上挂单。 On-chain listing that emitted the event.
 * @param {Keypair} wallet 挂单卖家。 Listing seller.
 * @param {bigint} revision 事件记录的报价修订号。 Revision recorded by the event.
 * @param {bigint} ask 事件记录的成交价或报价，单位 lamports。 Sale or ask price in lamports.
 * @param {{buyer: Keypair, saleCount: bigint}} [sale] 只有购买事件附带买家和累计成交次数。 Buyer and cumulative sale count for a purchase only.
 */
function addOperation(finalized, action, name, ref, wallet, revision, ask, sale) {
  const { signature, receipt } = finalized;
  assert.strictEqual(receipt.meta.err, null, receipt.meta.logMessages.join("\n"));
  const saleFields = sale ? [sale.buyer.publicKey.toBuffer(), u64(sale.saleCount)] : [];
  const payload = Buffer.concat([
    discriminator("event", name), itemId, mint.toBuffer(), wallet.publicKey.toBuffer(),
    ref.listing.toBuffer(), ref.escrow.toBuffer(), u64(ref.number), u64(revision), u64(ask), ...saleFields,
  ]);
  const eventLog = "Program data: " + payload.toString("base64");
  assert.equal(receipt.meta.logMessages.filter((line) => line === eventLog).length, 1);
  operations.push({
    action, signature, slot: receipt.slot, listingNo: ref.number.toString(), revision: revision.toString(),
    priceLamports: ask.toString(), seller: wallet.publicKey.toBase58(), listing: ref.listing.toBase58(),
    escrowToken: ref.escrow.toBase58(),
    ...(sale && { buyer: sale.buyer.publicKey.toBase58(), saleCount: sale.saleCount.toString() }),
  });
}

/**
 * 核对失败交易只能扣除手续费，SOL 和 NFT 状态全部回滚。
 * Verify that only the fee is charged on a failed transaction and that SOL and NFT changes roll back.
 * @param {object} finalized 失败交易的签名和最终确认回执。 Signature and finalized receipt of the failed transaction.
 * @param {string} scenario 验证结果中的失败场景。 Failure scenario label in the fixture.
 * @param {RegExp} reason 预期执行错误。 Expected execution error.
 */
function assertRolledBack({ signature, receipt }, scenario, reason) {
  const { meta } = receipt;
  assert.ok(meta.err, "Transaction must fail: " + scenario);
  assert.match(meta.logMessages.join("\n"), reason);
  const expectedBalances = [...meta.preBalances];
  expectedBalances[0] -= meta.fee;
  assert.deepEqual(meta.postBalances, expectedBalances);
  assert.deepEqual(meta.postTokenBalances, meta.preTokenBalances);
  failedTransactions.push({ scenario, signature, slot: receipt.slot, feeLamports: meta.fee });
}

/**
 * 验证成交回执的 SOL 交割，另计新建 ATA、成交计数账户租金和手续费。
 * Verify SOL settlement in the sale receipt, separately accounting for new ATA, sale counter rent, and fees.
 * @param {object} finalized 成功购买的签名和最终确认回执。 Signature and finalized receipt for the purchase.
 * @param {Keypair} paidSeller 收到全额成交价的卖家。 Seller receiving the full price.
 * @param {Keypair} wallet 支付价款和开销的买家。 Buyer paying the price and overhead.
 * @param {bigint} ask 交易确认的成交价，单位 lamports。 Matched sale price in lamports.
 */
function assertSettlement({ receipt }, paidSeller, wallet, ask) {
  const keys = receipt.transaction.message.accountKeys;
  const { meta } = receipt;

  // 从同一笔回执取余额差，避免并发交易的手续费干扰结果。
  // Use balances from the same receipt so fees from competing transactions do not skew the result.
  const delta = (account) => {
    const index = keys.findIndex((key) => key.equals(account));
    assert.notEqual(index, -1);
    return BigInt(meta.postBalances[index]) - BigInt(meta.preBalances[index]);
  };
  const rent = delta(tokenAccount(wallet.publicKey, mint)) + delta(trade);
  assert.equal(delta(paidSeller.publicKey), ask);
  assert.equal(delta(wallet.publicKey), -(ask + BigInt(meta.fee) + rent));
}

// 独立资助竞争买家。低余额钱包可支付租金，但不足以买下藏品。
// Fund competing buyers independently. The low-balance wallet covers rent but cannot afford the collectible.
const funding = new Transaction();
for (const [wallet, lamports] of [[buyer1, 3 * LAMPORTS_PER_SOL], [buyer2, 3 * LAMPORTS_PER_SOL], [unfundedBuyer, 10_000_000]]) {
  funding.add(SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: wallet.publicKey, lamports }));
}
const [funded] = await run([funding, authority]);
assert.strictEqual(funded.receipt.meta.err, null);
const first = listingRef(1n);
const second = listingRef(2n);
const third = listingRef(3n);
const fourth = listingRef(4n);
assert.equal(first.listing.toBase58(), opening.listing);
await assertListing(first, seller.publicKey, originalRevision, price, true);

// 首单已经由原 list_item 指令建立。只允许卖家修改有效报价，且自己不能购买。
// The first listing was opened by the original list_item. Only its seller can change an active quote and cannot self-buy.
await assertRejected(changePrice(first, buyer1, originalRevision, newPrice), buyer1, /InvalidListingSeller/u);
await assertRejected(cancel(first, buyer1, originalRevision), buyer1, /InvalidListingSeller/u);
await assertRejected(changePrice(first, seller, originalRevision, 0n), seller, /InvalidListingPrice/u);
await assertRejected(buy(first, seller, seller, originalRevision, price), seller, /SelfPurchase/u);
await assertRejected(buy(first, buyer1, buyer2, originalRevision, price), buyer1, /InvalidListingSeller/u);
const [changed] = await run([changePrice(first, seller, originalRevision, newPrice), seller]);
addOperation(changed, "CHANGE_PRICE", "ListingPriceChanged", first, seller, repricedRevision, newPrice);
await assertListing(first, seller.publicKey, repricedRevision, newPrice, true);
await assertRejected(changePrice(first, seller, originalRevision, resalePrice), seller, /StaleListingRevision/u);
await assertRejected(buy(first, buyer1, seller, originalRevision, price), buyer1, /StaleListingRevision/u);
await assertRejected(buy(first, buyer1, seller, repricedRevision, price), buyer1, /StaleListingPrice/u);
const [tooPoor] = await run([buy(first, unfundedBuyer, seller, repricedRevision, newPrice), unfundedBuyer]);
assertRolledBack(tooPoor, "insufficient purchase funds", /insufficient lamports|insufficient funds/iu);
assert.equal(await connection.getAccountInfo(tokenAccount(unfundedBuyer.publicKey, mint), "finalized"), null);
assert.equal(await connection.getAccountInfo(trade, "finalized"), null);

// 卖家先撤单，另一买家随后广播已签好的同一版本报价。撤单完结后付款不能发生。
// Cancel first, then broadcast another buyer's already-signed purchase for that revision. Closed escrow cannot be purchased.
const lifetime = await connection.getLatestBlockhash("confirmed");
const latePurchase = sign(buy(first, buyer1, seller, repricedRevision, newPrice), buyer1, lifetime);
const [cancelled] = await run([cancel(first, seller, repricedRevision), seller]);
addOperation(cancelled, "CANCEL", "ListingCancelled", first, seller, repricedRevision, newPrice);
const lateSignature = await connection.sendRawTransaction(latePurchase, { skipPreflight: true, maxRetries: 5 });
assertRolledBack({
  signature: lateSignature, receipt: await waitForFinalizedReceipt(connection, lateSignature),
}, "buy after cancel", /ListingInactive/u);
await assertListing(first, seller.publicKey, repricedRevision, newPrice, false);
await assertHolding(connection, tokenAccount(seller.publicKey, mint), seller.publicKey, mint, "1");

// 撤单后可依序创建新挂单；任意跳号会破坏前序账户 PDA 约束。
// Cancellation enables a sequential re-list; skipping a number fails the preceding PDA constraint.
await assertRejected(relist(third, first, seller, newPrice), seller, /ConstraintSeeds/u);
const [relisted] = await run([relist(second, first, seller, newPrice), seller]);
addOperation(relisted, "OPEN", "ListingOpened", second, seller, originalRevision, newPrice);
await assertListing(second, seller.publicKey, originalRevision, newPrice, true);

// 两个不同签名在同一区块哈希下竞争，只能有一个成交。失败方只有手续费支出。
// Race two different signatures using one blockhash. Only one can settle and the loser only pays the fee.
const buyers = [buyer1, buyer2];
const competing = await run(...buyers.map((wallet) => [buy(second, wallet, seller, originalRevision, newPrice), wallet]));
const winnerIndex = competing.findIndex(({ receipt }) => receipt.meta.err === null);
assert.ok(winnerIndex >= 0, "One competing buyer must settle");
const loserIndex = 1 - winnerIndex;
const winningBuyer = buyers[winnerIndex];
const otherBuyer = buyers[loserIndex];
addOperation(competing[winnerIndex], "BUY", "ListingPurchased", second, seller,
  originalRevision, newPrice, { buyer: winningBuyer, saleCount: 1n });
assertSettlement(competing[winnerIndex], seller, winningBuyer, newPrice);
assertRolledBack(competing[loserIndex], "competing purchase", /ListingInactive/u);
await assertListing(second, seller.publicKey, originalRevision, newPrice, false);
await assertHolding(connection, tokenAccount(winningBuyer.publicKey, mint), winningBuyer.publicKey, mint, "1");
assert.equal(await connection.getAccountInfo(tokenAccount(otherBuyer.publicKey, mint), "finalized"), null);

// 赢家用当前拥有的 NFT 转售给另一买家，累计成交次数从 1 增长到 2。
// The winner resells from the current holding to the other buyer, increasing the lifetime sale count from 1 to 2.
const [openedResale] = await run([relist(third, second, winningBuyer, resalePrice), winningBuyer]);
addOperation(openedResale, "OPEN", "ListingOpened", third, winningBuyer, originalRevision, resalePrice);
const [resold] = await run([buy(third, otherBuyer, winningBuyer, originalRevision, resalePrice), otherBuyer]);
addOperation(resold, "BUY", "ListingPurchased", third, winningBuyer, originalRevision, resalePrice, { buyer: otherBuyer, saleCount: 2n });
assertSettlement(resold, winningBuyer, otherBuyer, resalePrice);
await assertListing(third, winningBuyer.publicKey, originalRevision, resalePrice, false);
await assertHolding(connection, tokenAccount(otherBuyer.publicKey, mint), otherBuyer.publicKey, mint, "1");

// 同时提交买卖双方的撤单和购买。决定权由同一个可写挂单账户的执行顺序约束。
// Race cancellation and purchase from different signers. Execution order over the same writable listing determines the outcome.
const [openedRace] = await run([relist(fourth, third, otherBuyer, resalePrice), otherBuyer]);
addOperation(openedRace, "OPEN", "ListingOpened", fourth, otherBuyer, originalRevision, resalePrice);
const [cancelRace, buyRace] = await run(
  [cancel(fourth, otherBuyer, originalRevision), otherBuyer],
  [buy(fourth, seller, otherBuyer, originalRevision, resalePrice), seller],
);
const cancelledFirst = cancelRace.receipt.meta.err === null;
const finalHolder = cancelledFirst ? otherBuyer : seller;
const saleCount = cancelledFirst ? 2n : 3n;
if (cancelledFirst) {
  addOperation(cancelRace, "CANCEL", "ListingCancelled", fourth, otherBuyer, originalRevision, resalePrice);
  assertRolledBack(buyRace, "cancel wins over purchase", /ListingInactive/u);
} else {
  addOperation(buyRace, "BUY", "ListingPurchased", fourth, otherBuyer, originalRevision, resalePrice, { buyer: seller, saleCount });
  assertSettlement(buyRace, otherBuyer, seller, resalePrice);
  assertRolledBack(cancelRace, "purchase wins over cancel", /ListingInactive/u);
}
await assertListing(fourth, otherBuyer.publicKey, originalRevision, resalePrice, false);
await assertHolding(connection, tokenAccount(finalHolder.publicKey, mint), finalHolder.publicKey, mint, "1");
const tradeAccount = await connection.getAccountInfo(trade, "finalized");
assert.ok(tradeAccount?.owner.equals(programId));
assert.deepEqual(tradeAccount.data, Buffer.concat([discriminator("account", "TradeState"), u64(saleCount)]));

// JSON 仅包含公共证据，临时测试钱包仅供兑换验证或后端联调使用。
// JSON contains only public evidence. Ephemeral test wallets are used solely for redemption checks or backend integration.
const proof = {
  result: "trades-finalized", itemId: opening.itemId, mint: opening.mint, itemRecord: opening.itemRecord,
  mintSignature: opening.mintSignature, collectionMint: opening.collectionMint, seller: opening.seller,
  buyer1: buyer1.publicKey.toBase58(), buyer2: buyer2.publicKey.toBase58(), trade: trade.toBase58(),
  firstPurchaseBuyer: winningBuyer.publicKey.toBase58(), resaleBuyer: otherBuyer.publicKey.toBase58(),
  operations, failedTransactions, finalOwner: finalHolder.publicKey.toBase58(), saleCount: saleCount.toString(),
};
if (process.env.TROVE_LOCALNET_POST_TRADE_TEST || process.env.TROVE_LOCALNET_REDEMPTION_TEST === "1") {
  const runDir = dirname(authorityPath);
  writeFileSync(join(runDir, "trade-proof.json"), JSON.stringify(proof), { mode: 0o600, flag: "wx" });
  for (const [name, wallet] of [["buyer-1", buyer1], ["buyer-2", buyer2]]) {
    writeFileSync(join(runDir, name + ".json"), JSON.stringify(Array.from(wallet.secretKey)), { mode: 0o600, flag: "wx" });
  }
}
console.log(JSON.stringify(proof, null, 2));
