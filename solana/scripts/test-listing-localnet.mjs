import assert from "node:assert/strict";
import {
  Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, TransactionInstruction,
} from "@solana/web3.js";
import {
  associatedTokenProgram, discriminator, instruction, pda, tokenAccount, tokenProgram, transaction,
} from "./mint-market-wire.mjs";

// 使用 0.5 SOL 的整数报价测试，首个挂单编号及初始修订号与链上 ABI 一致。
// Test with a 0.5 SOL integer quote. The first listing number and initial revision follow the on-chain ABI.
const fixturePriceLamports = 500_000_000n;
const firstListingNumber = 1n;
const initialRevision = 0n;

// 经典 SPL Token 账户的固定空间，以及初始化账户、检查精度的转账与幂等创建 ATA 的指令编号。
// Fixed classic SPL Token account size and the InitializeAccount3, TransferChecked and idempotent ATA instruction indexes.
const tokenAccountSize = 165;
const initializeAccount3 = 18;
const transferChecked = 12;
const createAtaIdempotent = 1;

/**
 * 编码报价、挂单编号、修订号使用的小端无符号整数。
 * Encode an unsigned little-endian integer for the price, listing number, or revision.
 * @param {bigint} value 要编码的 u64。 The u64 value to encode.
 * @returns {Buffer} 八字节小端整数。 The eight-byte LE representation.
 */
function u64(value) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(value);
  return bytes;
}

/**
 * 读取最终确认的经典 SPL Token 账户并核对其 Mint、所有者和余额。
 * Verify the mint, owner, and amount of a finalized classic SPL Token account.
 * @param {import("@solana/web3.js").Connection} connection 本地验证器。 Local cluster connection.
 * @param {import("@solana/web3.js").PublicKey} address 代币账户地址。 Token account address.
 * @param {import("@solana/web3.js").PublicKey} owner 预期账户所有者。 Expected token account owner.
 * @param {import("@solana/web3.js").PublicKey} mint NFT 的 Mint 地址。 NFT mint address.
 * @param {string} amount 期望的原子单位字符串。 Expected raw amount in decimal form.
 * @returns {Promise<void>} 三项均符合预期时完成。 Resolves if all expected fields match.
 */
async function assertHolding(connection, address, owner, mint, amount) {
  const account = (await connection.getParsedAccountInfo(address, "finalized")).value;
  assert.ok(account?.owner.equals(tokenProgram));
  const info = account.data.parsed.info;
  assert.equal(info.owner, owner.toBase58());
  assert.equal(info.mint, mint.toBase58());
  assert.equal(info.tokenAmount.amount, amount);
}

/**
 * 验证首次链上挂售。发起可回滚的失败交易，再验证挂单数据及 NFT 托管。
 * Verify the first on-chain listing. Execute a failing transaction, then verify listing data and NFT escrow.
 * @param {object} fixture 铸造成功且尚未挂售的测试藏品、账户和交易工具。 A freshly minted fixture, test accounts and submission helpers.
 * @param {import("@solana/web3.js").Connection} fixture.connection 独立 Localnet 连接。 Isolated Localnet connection.
 * @param {import("@solana/web3.js").PublicKey} fixture.programId 本次 Trove 程序地址。 Trove program address for the run.
 * @param {Keypair} fixture.authority Localnet 预设资助钱包。 Funded Localnet genesis wallet.
 * @param {Keypair} fixture.seller 当前 NFT 持有人及挂单签名人。 Current NFT holder and listing signer.
 * @param {Keypair} fixture.outsider 没有该 NFT 的独立钱包。 Independent wallet without the NFT.
 * @param {Buffer} fixture.itemId 铸造藏品的 16 字节原始 UUID。 Raw 16-byte UUID of the minted item.
 * @param {import("@solana/web3.js").PublicKey} fixture.itemRecord 铸造后的藏品登记 PDA。 ItemRecord PDA from minting.
 * @param {import("@solana/web3.js").PublicKey} fixture.mint 原藏品 Mint。 Mint of the fixture item.
 * @param {import("@solana/web3.js").PublicKey} fixture.recipientToken 卖家铸造时接收 NFT 的关联账户。 Seller ATA that received the minted NFT.
 * @param {import("@solana/web3.js").PublicKey} fixture.collectionMint 用于测试错误 Mint 的 Trove 集合 Mint。 Trove collection mint, used as the wrong mint.
 * @param {string} fixture.mintSignature 已最终确认的铸造签名。 Finalized mint transaction signature.
 * @param {(transaction: Transaction, ...signers: Keypair[]) => Promise<string>} fixture.submit 提交后等待最终确认。 Submit and await finality.
 * @param {(submission: Promise<string>, reason: RegExp) => Promise<void>} fixture.expectRejected 校验程序拒绝及错误日志。 Assert program errors from execution logs.
 * @returns {Promise<object>} 公共挂单回执，可用于后端集成挂牌索引。 Public listing receipt for market index integration.
 */
export async function verifyFirstListing({
  connection, programId, authority, seller, outsider, itemId, itemRecord, mint, recipientToken,
  collectionMint, mintSignature, submit, expectRejected,
}) {
  // 挂单号码是 PDA 种子的一部分，托管地址是 Listing PDA 持有的经典 SPL Token ATA。
  // The listing number is a PDA seed, while escrow is the classic SPL Token ATA owned by the listing PDA.
  const listing = pda(programId, Buffer.from("listing"), itemId, u64(firstListingNumber));
  const escrowToken = tokenAccount(listing, mint);

  // 把 NFT 移到卖家的非 ATA 账户，证明挂售支持当前钱包实际持有的经典代币账户。
  // Move the NFT to a non-ATA account owned by the seller to exercise any valid classic holding.
  const sourceAccount = Keypair.generate();
  const sellerToken = sourceAccount.publicKey;
  const sourceRentLamports = await connection.getMinimumBalanceForRentExemption(tokenAccountSize);
  const setup = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: authority.publicKey,
      toPubkey: seller.publicKey,
      lamports: LAMPORTS_PER_SOL,
    }),
    SystemProgram.createAccount({
      fromPubkey: authority.publicKey,
      newAccountPubkey: sellerToken,
      space: tokenAccountSize,
      lamports: sourceRentLamports,
      programId: tokenProgram,
    }),
    new TransactionInstruction({
      programId: tokenProgram,
      keys: [{ pubkey: sellerToken, isWritable: true, isSigner: false },
        { pubkey: mint, isWritable: false, isSigner: false }],
      data: Buffer.concat([Buffer.from([initializeAccount3]), seller.publicKey.toBuffer()]),
    }),
    new TransactionInstruction({
      programId: tokenProgram,
      keys: [{ pubkey: recipientToken, isWritable: true, isSigner: false },
        { pubkey: mint, isWritable: false, isSigner: false },
        { pubkey: sellerToken, isWritable: true, isSigner: false },
        { pubkey: seller.publicKey, isWritable: false, isSigner: true }],
      data: Buffer.concat([Buffer.from([transferChecked]), u64(1n), Buffer.from([0])]),
    }),
  );
  await submit(setup, authority, sourceAccount, seller);
  await assertHolding(connection, sellerToken, seller.publicKey, mint, "1");
  await assertHolding(connection, recipientToken, seller.publicKey, mint, "0");

  /**
   * 按部署 ABI 创建挂单交易，可替换单个参数以测试链上拒绝。
   * Build a listing transaction using the deployed ABI, with one input replaced for each negative test.
   * @param {object} [overrides] 测试变更项。 Inputs overridden by a test.
   * @param {import("@solana/web3.js").PublicKey} [overrides.signer] 声称为卖家的钱包。 Claimed seller wallet.
   * @param {import("@solana/web3.js").PublicKey} [overrides.source] 声称持有 NFT 的经典代币账户。 Claimed classic NFT holding.
   * @param {import("@solana/web3.js").PublicKey} [overrides.suppliedMint] 请求中的 Mint。 Mint submitted in the transaction.
   * @param {bigint} [overrides.price] 报价，单位 lamports。 Price in lamports.
   * @param {number} [overrides.units] 计算额度可变化以生成不同的交易签名。 Vary the compute limit to distinguish transaction signatures.
   * @returns {Transaction} 待卖家签名的交易。 Transaction awaiting the seller signature.
   */
  function listTransaction({
    signer = seller.publicKey, source = sellerToken, suppliedMint = mint,
    price = fixturePriceLamports, units = 400_000,
  } = {}) {
    // 变更 Mint 时仍传该 Mint 的规范托管 ATA，避免更早的关联账户校验掩盖藏品 Mint 校验。
    // Derive the canonical escrow ATA for the supplied mint so ATA checks do not mask the item-mint rejection.
    const suppliedEscrow = tokenAccount(listing, suppliedMint);
    const open = instruction(programId, "list_item", [
      [signer, true, true], [itemRecord], [suppliedMint], [source, true], [listing, true],
      [suppliedEscrow, true], [tokenProgram], [associatedTokenProgram], [SystemProgram.programId],
    ], itemId, u64(price));
    return transaction(open, units);
  }

  // 每笔拒绝测试只改变一个前置条件。无权签名者、空余额和错误 Mint 均不能建立挂单。
  // Each rejection changes one precondition. A different signer, an empty holding, and a wrong mint must all fail.
  await expectRejected(submit(listTransaction({ signer: outsider.publicKey }), outsider), /InvalidListingOwner/u);
  await expectRejected(submit(listTransaction({ source: recipientToken }), seller), /InvalidListingBalance/u);
  await expectRejected(submit(listTransaction({ suppliedMint: collectionMint }), seller), /InvalidListingMint/u);
  assert.deepEqual(await connection.getMultipleAccountsInfo(
    [listing, escrowToken, tokenAccount(listing, collectionMint)], "finalized",
  ), [null, null, null]);

  // 跳过预检发送零报价交易，核对程序真实失败、预创建账户回滚和 NFT 仍归卖家。
  // Send the zero-price transaction without preflight to verify a landed failure, account rollback, and unchanged NFT ownership.
  const zeroQuote = listTransaction({ price: 0n });
  const zeroQuoteLifetime = await connection.getLatestBlockhash("confirmed");
  zeroQuote.feePayer = seller.publicKey;
  zeroQuote.recentBlockhash = zeroQuoteLifetime.blockhash;
  zeroQuote.sign(seller);
  const zeroQuoteSignature = await connection.sendRawTransaction(zeroQuote.serialize(), { skipPreflight: true });
  const failed = await connection.confirmTransaction({ signature: zeroQuoteSignature, ...zeroQuoteLifetime }, "finalized");
  assert.ok(failed.value.err, "Zero price must fail on-chain");
  const failedReceipt = await connection.getTransaction(zeroQuoteSignature, {
    commitment: "finalized", maxSupportedTransactionVersion: 0,
  });
  assert.deepEqual(failedReceipt?.meta?.err, failed.value.err);
  assert.match(failedReceipt.meta.logMessages.join("\n"), /InvalidListingPrice/u);
  assert.deepEqual(await connection.getMultipleAccountsInfo([listing, escrowToken], "finalized"), [null, null]);
  await assertHolding(connection, sellerToken, seller.publicKey, mint, "1");

  // 模拟通常路径。首次挂售可以在同一条指令创建挂单和托管 ATA。
  // Simulate the usual first listing, where one instruction creates the listing and escrow ATA.
  const firstListingSimulation = await connection.simulateTransaction(listTransaction(), [seller]);
  assert.strictEqual(firstListingSimulation.value.err, null, firstListingSimulation.value.logs?.join("\n"));
  assert.deepEqual(await connection.getMultipleAccountsInfo([listing, escrowToken], "finalized"), [null, null]);

  // 由独立钱包预建一个空 escrow ATA，仍应能正常挂售。
  // A different wallet can precreate the canonical empty escrow ATA without blocking the listing.
  const createEscrow = new TransactionInstruction({
    programId: associatedTokenProgram,
    keys: [{ pubkey: outsider.publicKey, isWritable: true, isSigner: true },
      { pubkey: escrowToken, isWritable: true, isSigner: false },
      { pubkey: listing, isWritable: false, isSigner: false },
      { pubkey: mint, isWritable: false, isSigner: false },
      { pubkey: SystemProgram.programId, isWritable: false, isSigner: false },
      { pubkey: tokenProgram, isWritable: false, isSigner: false }],
    data: Buffer.from([createAtaIdempotent]),
  });
  await submit(new Transaction().add(createEscrow), outsider);
  await assertHolding(connection, escrowToken, listing, mint, "0");

  // 卖家签名后才转入 NFT。核对卖家、托管、总供给、挂牌账户和事件的一致性。
  // Transfer the NFT only after the seller signs. Check seller and escrow balances, supply, listing state, and event.
  const signature = await submit(listTransaction(), seller);
  await assertHolding(connection, sellerToken, seller.publicKey, mint, "0");
  await assertHolding(connection, escrowToken, listing, mint, "1");
  assert.equal((await connection.getTokenSupply(mint, "finalized")).value.amount, "1");
  const listingAccount = await connection.getAccountInfo(listing, "finalized");
  assert.ok(listingAccount?.owner.equals(programId));
  const listingFields = [u64(firstListingNumber), u64(initialRevision), u64(fixturePriceLamports)];
  assert.deepEqual(listingAccount.data, Buffer.concat([
    discriminator("account", "Listing"), itemId, mint.toBuffer(), seller.publicKey.toBuffer(),
    escrowToken.toBuffer(), ...listingFields, Buffer.from([1]),
  ]));
  const receipt = await connection.getTransaction(signature, {
    commitment: "finalized", maxSupportedTransactionVersion: 0,
  });
  assert.strictEqual(receipt?.meta?.err, null);
  const event = Buffer.concat([
    discriminator("event", "ListingOpened"), itemId, mint.toBuffer(), seller.publicKey.toBuffer(),
    listing.toBuffer(), escrowToken.toBuffer(), ...listingFields,
  ]);
  assert.equal(receipt.meta.logMessages.filter((line) => line === "Program data: " + event.toString("base64")).length, 1);
  const wireBytes = Transaction.populate(receipt.transaction.message, receipt.transaction.signatures).serialize().length;
  assert.ok(wireBytes <= 1232);

  // 独立签名再次挂牌同一实物应被拒绝，既有托管和报价保持不变。
  // A fresh signature cannot list the same item twice. Existing escrow and ask are unchanged.
  await expectRejected(submit(listTransaction({ units: 400_001 }), seller),
    /already|in use|initialized|InvalidListingBalance/iu);
  await assertHolding(connection, escrowToken, listing, mint, "1");
  assert.deepEqual((await connection.getAccountInfo(listing, "finalized")).data, listingAccount.data);

  // 把原始 UUID 恢复为 HTTP 接口与数据库使用的规范连字符形式。
  // Format the raw UUID with the canonical hyphens used by the HTTP API and database.
  const canonicalItemId = itemId.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/u, "$1-$2-$3-$4-$5");
  return {
    result: "listing-finalized",
    itemId: canonicalItemId,
    mint: mint.toBase58(),
    seller: seller.publicKey.toBase58(),
    sellerToken: sellerToken.toBase58(),
    listing: listing.toBase58(),
    escrowToken: escrowToken.toBase58(),
    priceLamports: fixturePriceLamports.toString(),
    listingNo: firstListingNumber.toString(),
    revision: initialRevision.toString(),
    signature,
    slot: receipt.slot,
    mintSignature,
    itemRecord: itemRecord.toBase58(),
    collectionMint: collectionMint.toBase58(),
    computeUnitsConsumed: receipt.meta.computeUnitsConsumed,
    transactionBytes: wireBytes,
    verifiedFailures: ["wrong seller", "empty source", "wrong mint", "zero-price rollback", "duplicate listing"],
  };
}
