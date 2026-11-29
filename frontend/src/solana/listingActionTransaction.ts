import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import type { SolanaNetwork } from "../shared/config/appConfig";
import { appConfig } from "../shared/config/appConfig";
import {
  associatedAccount, associatedTokenProgram, buildListingTransaction, firstListingNumber, itemSeed,
  listingConnection, listingData, listingKey, maxListingValue, readListing, tokenProgram, verifyListingNetwork,
} from "./listingWire";
import type { PreparedListingTransaction } from "./listingWire";

/** Anchor 指令标识与各操作的计算预算。撤单和购买可能初始化接收账户。 / Anchor discriminators and CU limits. Cancellation and purchase may initialize recipient accounts. */
const actionDiscriminators = {
  CHANGE_PRICE: Uint8Array.of(189, 34, 77, 73, 108, 12, 123, 222),
  CANCEL: Uint8Array.of(41, 183, 50, 232, 230, 233, 157, 70),
  BUY: Uint8Array.of(102, 6, 61, 18, 1, 218, 235, 234),
};
const actionComputeUnitLimits = { CHANGE_PRICE: 40_000, CANCEL: 105_000, BUY: 140_000 };

/** 经典代币账户和成交计数账户的字节数，用于费用估算。 / Byte sizes for classic token accounts and the trade counter PDA, used in rent quotes. */
const tokenAccountSize = 165;
const tradeStateSize = 16;

/** 页面中经操作人核对的当前报价。 / Current quote reviewed by the acting wallet. */
interface ListingActionQuote {
  /** 当前钱包会话网络。 / Wallet session network. */
  network: SolanaNetwork;
  /** 实物 UUID，关联唯一 NFT。 / Item UUID linked to a unique NFT. */
  itemId: string;
  /** 实物关联的 NFT Mint 公钥。 / Item NFT mint address. */
  mintAddress: string;
  /** 唯一签名人并支付链上费用。 / Sole signer and fee payer. */
  walletAddress: string;
  /** 链上挂单卖家，购买时收取全额 SOL。 / On-chain seller who receives the full price on purchase. */
  sellerWallet: string;
  /** 页面审核的挂单编号。 / Listing sequence reviewed in the UI. */
  listingNo: bigint;
  /** 页面审核的报价版本。 / Quote revision reviewed in the UI. */
  expectedRevision: bigint;
  /** 页面审核的报价，单位 lamports。 / Asking price reviewed in the UI, in lamports. */
  expectedPriceLamports: bigint;
}

/** 改价独自携带新的整数报价，撤单和购买沿用审核过的挂单。 / Repricing adds a new integer price, while cancellation and purchase use the reviewed listing. */
export type ListingActionInput = ListingActionQuote & (
  | { action: "CHANGE_PRICE"; newPriceLamports: bigint }
  | { action: "CANCEL" }
  | { action: "BUY" }
);

/**
 * 实时核对挂单并构造改价、撤单或购买交易。 / Verify the current listing and build a reprice, cancel or buy transaction.
 * @param input 操作、会话钱包、实物、卖家、版本和审核金额。 / Action, session wallet, item, seller, version and reviewed amount.
 * @param signal 切换账户或退出页面后放弃准备。 / Abort preparation when the account changes or page unmounts.
 * @returns 当前操作人待签名的交易、已核对地址和费用。 / Sole-signer transaction with verified addresses and estimated fees.
 * @throws 报价已变、挂单结束、角色不符或 RPC 错误。 / On a stale quote, ended listing, wrong role or RPC error.
 */
export async function prepareListingActionTransaction(
  input: ListingActionInput,
  signal: AbortSignal,
): Promise<PreparedListingTransaction> {
  const { action, listingNo, expectedRevision, expectedPriceLamports } = input;
  if (input.network !== appConfig.network || listingNo < firstListingNumber || listingNo > maxListingValue ||
      expectedRevision < 0n || expectedRevision > maxListingValue ||
      expectedPriceLamports < 1n || expectedPriceLamports > maxListingValue ||
      (action === "CHANGE_PRICE" && (input.newPriceLamports < 1n || input.newPriceLamports > maxListingValue))) {
    throw new Error("挂单编号、网络或报价无效，请刷新页面。");
  }

  /** 在查询与构造交易时复用同一组从会话和挂单派生的公钥。 / Reuse the same keys derived from the session and quote for lookup and instruction compilation. */
  const actor = new PublicKey(input.walletAddress);
  const seller = new PublicKey(input.sellerWallet);
  const mint = new PublicKey(input.mintAddress);
  const program = new PublicKey(appConfig.troveProgramId);
  const seed = itemSeed(input.itemId);
  const listing = listingKey(program, seed, listingNo);
  const escrow = associatedAccount(listing, mint);
  const receivingToken = associatedAccount(actor, mint);
  const [trade] = PublicKey.findProgramAddressSync([new TextEncoder().encode("trade"), seed], program);
  if (action === "BUY" ? actor.equals(seller) : !actor.equals(seller)) {
    throw new Error(action === "BUY" ? "不能购买自己挂售的藏品。" : "只有挂单卖家可以改价或撤单。");
  }

  /** 查询可能新建的账户，并记录各自需要的空间。 / Query potentially new accounts and record each allocation size. */
  const initializedAccounts = action === "CHANGE_PRICE" ? []
    : [{ address: receivingToken, size: tokenAccountSize }];
  if (action === "BUY") initializedAccounts.push({ address: trade, size: tradeStateSize });

  signal.throwIfAborted();
  const [genesis, [listingAccount, escrowAccount, ...initialized]] = await Promise.all([
    listingConnection.getGenesisHash(),
    listingConnection.getMultipleAccountsInfo([listing, escrow, ...initializedAccounts.map(({ address }) => address)]),
  ]);
  signal.throwIfAborted();
  verifyListingNetwork(input.network, genesis);
  const current = readListing(listingAccount, program, seed, mint, listingNo);
  if (!current.active) throw new Error("这笔挂单已结束，请刷新页面。");
  if (!current.seller.equals(seller) || !current.escrow.equals(escrow) ||
      current.revision !== expectedRevision || current.priceLamports !== expectedPriceLamports) {
    throw new Error("挂单报价已变动，请刷新后重新核对。");
  }

  // 经典 SPL Token 账户的前 64 字节是 Mint 和权限，随后是余额，状态 1 表示已初始化且未冻结。
  // Classic SPL Token starts with mint and authority, then the balance. State 1 means initialized and unfrozen.
  const data = escrowAccount?.data;
  if (!escrowAccount?.owner.equals(tokenProgram) || !data || data.length !== tokenAccountSize ||
      !new PublicKey(data.subarray(0, 32)).equals(mint) || !new PublicKey(data.subarray(32, 64)).equals(listing) ||
      new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true) !== 1n || data[108] !== 1) {
    throw new Error("链上托管账户未持有这枚可交易的 NFT，请刷新页面。");
  }

  /** 账户顺序与 Anchor IDL 一致，购买时收款人固定为已核对的卖家。 / Account order follows the Anchor IDL, and the verified seller receives purchase payment. */
  const signer = { pubkey: actor, isSigner: true, isWritable: action !== "CHANGE_PRICE" };
  const listingMeta = { pubkey: listing, isSigner: false, isWritable: true };
  const settlement = [
    { pubkey: mint, isSigner: false, isWritable: false },
    { pubkey: escrow, isSigner: false, isWritable: true },
    { pubkey: receivingToken, isSigner: false, isWritable: true },
  ];
  const programs = [tokenProgram, associatedTokenProgram, SystemProgram.programId]
    .map((pubkey) => ({ pubkey, isSigner: false, isWritable: false }));
  const keys = action === "BUY" ? [
    signer, { pubkey: seller, isSigner: false, isWritable: true }, listingMeta, ...settlement,
    { pubkey: trade, isSigner: false, isWritable: true }, ...programs,
  ] : action === "CANCEL" ? [signer, listingMeta, ...settlement, ...programs] : [signer, listingMeta];
  const args = action === "CHANGE_PRICE" ? [listingNo, expectedRevision, input.newPriceLamports]
    : action === "BUY" ? [listingNo, expectedRevision, expectedPriceLamports] : [listingNo, expectedRevision];
  const instruction = new TransactionInstruction({
    programId: program, data: listingData(actionDiscriminators[action], seed, ...args), keys,
  });

  /** 估算缺失账户的免租金余额，无法读取时由 Phantom 展示具体费用。 / Estimate rent for missing accounts, leaving the wallet to display costs if the quote is unavailable. */
  const rent = await Promise.all(initializedAccounts
    .filter((_, index) => !initialized[index]?.data.length)
    .map(({ size }) => listingConnection.getMinimumBalanceForRentExemption(size)))
    .then((amounts) => amounts.reduce((total, amount) => total + amount, 0))
    .catch(() => undefined);
  const prepared = await buildListingTransaction(actor, instruction, actionComputeUnitLimits[action], listingNo, listing, escrow, signal);

  return { ...prepared, listingActionRentLamports: rent };
}
