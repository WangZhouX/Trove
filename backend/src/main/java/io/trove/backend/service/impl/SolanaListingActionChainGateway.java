package io.trove.backend.service.impl;

import io.trove.backend.api.ListingApi.Action;
import io.trove.backend.api.ListingException;
import io.trove.backend.api.ListingException.Error;
import io.trove.backend.service.ListingActionChainGateway;
import io.trove.backend.utils.SolanaWalletUtil;
import io.trove.backend.utils.SolanaWireUtil;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Base64;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static io.trove.backend.service.impl.SolanaListingChainGateway.discriminator;
import static io.trove.backend.service.impl.SolanaListingChainGateway.hasBalance;
import static io.trove.backend.service.impl.SolanaListingChainGateway.nonnegativeLong;
import static io.trove.backend.service.impl.SolanaListingChainGateway.utf8;

/**
 * 用最终确认交易的指令、余额和事件验证挂单操作。
 * Verifies listing actions from the instruction, balances and event of a finalized transaction.
 */
@Component
final class SolanaListingActionChainGateway implements ListingActionChainGateway {

    // Solana 标准程序和 Anchor 事件布局，事件长度包含 8 字节判别符。
    // Standard Solana programs and Anchor event layouts, whose lengths include the eight-byte discriminator.
    private static final String TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    private static final String ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
    private static final String SYSTEM_PROGRAM = "11111111111111111111111111111111";
    private static final int LISTING_EVENT_BYTES = 176;
    private static final int PURCHASE_EVENT_BYTES = LISTING_EVENT_BYTES + 32 + Long.BYTES;
    private static final int EVENT_PRICE_OFFSET = 168;
    private static final int EVENT_SALE_NO_OFFSET = 208;

    /** 固定网络和 Trove 程序配置的共享 RPC 入口。 / Shared RPC entry point for configured clusters and Trove programs. */
    private final SolanaListingChainGateway rpc;

    /**
     * 复用挂售网关的只读链上连接。 / Reuses the listing gateway's read-only blockchain connection.
     *
     * @param rpc 提供按网络固定的节点、程序地址和请求处理 / handles the configured node, program address and requests per cluster
     */
    SolanaListingActionChainGateway(SolanaListingChainGateway rpc) {
        this.rpc = rpc;
    }

    /** {@inheritDoc} */
    @Override
    public Optional<FinalizedAction> findFinalized(Subject subject, String signature) {
        if (!SolanaWalletUtil.isTransactionSignature(signature) || !SolanaWalletUtil.isAddress(subject.actorWallet())
                || subject.listingNo().signum() <= 0 || subject.listingNo().bitLength() > Long.SIZE) {
            throw mismatch();
        }

        var program = rpc.programFor(subject.network());
        var result = rpc.query(subject.network(), "getTransaction", List.of(signature, Map.of(
                "commitment", "finalized", "encoding", "jsonParsed", "maxSupportedTransactionVersion", 0)));
        if (result.isNull()) {
            return Optional.empty();
        }

        // 用交易第一签名绑定回执，并要求会话钱包确实签署且作为费用付款人。
        // Bind the receipt by its first signature and require the session wallet to have signed as fee payer.
        var transaction = result.path("transaction");
        var message = transaction.path("message");
        var keys = message.path("accountKeys");
        var payer = keys.path(0);
        var meta = result.path("meta");
        if (!signature.equals(transaction.path("signatures").path(0).asString(""))
                || !subject.actorWallet().equals(payer.path("pubkey").asString(""))
                || !payer.path("signer").asBoolean(false) || !meta.has("err")) {
            throw mismatch();
        }

        // 只用本笔交易的证明，旧交易提交时也可核验其实际发生的操作。
        // Use proof from this transaction so a historical submission can still verify what actually happened.
        try {
            var addresses = addresses(program, subject);
            var action = exactInstruction(program, message.path("instructions"), subject, addresses);
            if (!meta.path("err").isNull()) {
                throw new ListingException(Error.LISTING_TRANSACTION_FAILED);
            }
            var event = verifyEvent(meta.path("logMessages"), program, subject, addresses, action);
            verifyEffects(meta, keys, subject, addresses, action, event);
            long slot = nonnegativeLong(result.path("slot"));
            var blockTime = result.path("blockTime");
            return Optional.of(new FinalizedAction(program, subject.itemId(), subject.mintAddress(), action.seller(),
                    subject.action() == Action.BUY ? subject.actorWallet() : null, addresses.listing(), addresses.escrow(),
                    event.priceLamports(), subject.listingNo(), event.revision(), event.saleNo(), signature, slot,
                    blockTime.isMissingNode() || blockTime.isNull() ? null : OffsetDateTime.ofInstant(
                            Instant.ofEpochSecond(nonnegativeLong(blockTime)), ZoneOffset.UTC), 0));
        } catch (IllegalArgumentException exception) {
            throw mismatch();
        }
    }

    /**
     * 验证消息中唯一的 Trove 顶层操作及其完整账户顺序和参数。
     * Verifies the message's sole top-level Trove action, complete ordered accounts and arguments.
     *
     * @param program 配置的 Trove 程序地址 / configured Trove program address
     * @param instructions RPC 解析的顶层指令 / RPC-parsed top-level instructions
     * @param subject 当前请求与会话的验证范围 / scope from current request and session
     * @param addresses 已派生的规范链上地址 / canonical derived on-chain addresses
     * @return 匹配的操作及用于证明副作用的字段 / matching action and fields for proving its effects
     */
    private static VerifiedInstruction exactInstruction(String program, JsonNode instructions, Subject subject,
                                                        ListingAddresses addresses) {
        VerifiedInstruction match = null;
        for (int position = 0; position < instructions.size(); position++) {
            var node = instructions.path(position);
            if (!program.equals(node.path("programId").asString(""))) {
                continue;
            }
            if (match != null) {
                throw mismatch();
            }

            var discriminatorName = switch (subject.action()) {
                case CHANGE_PRICE -> "global:change_price";
                case CANCEL -> "global:cancel_listing";
                case BUY -> "global:buy";
            };
            // 取消指令没有报价参数。其他操作追加一项无符号 lamports 参数。
            // Cancel has no price argument. Other actions append one unsigned lamport value.
            int expectedBytes = subject.action() == Action.CANCEL ? 40 : 48;
            byte[] data = SolanaWireUtil.decodeBase58(node.path("data").asString(""));
            if (data.length != expectedBytes || !Arrays.equals(discriminator(discriminatorName), 0, 8, data, 0, 8)
                    || !Arrays.equals(addresses.itemId(), 0, 16, data, 8, 24)) {
                throw mismatch();
            }
            var arguments = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
            if (!subject.listingNo().equals(u64(arguments, 24))) {
                throw mismatch();
            }
            var accounts = node.path("accounts");
            var seller = subject.action() == Action.BUY ? accounts.path(1).asString("") : subject.actorWallet();
            if (!SolanaWalletUtil.isAddress(seller)
                    || (subject.action() == Action.BUY && subject.actorWallet().equals(seller))) {
                throw mismatch();
            }

            // 撤单取回与购买接收均回到签名钱包的规范 ATA。
            // Returns and purchase deliveries both target the signing wallet's canonical ATA.
            var destination = subject.action() == Action.CHANGE_PRICE ? null
                    : associatedAccount(subject.actorWallet(), subject.mintAddress());
            List<String> expectedAccounts = switch (subject.action()) {
                case CHANGE_PRICE -> List.of(seller, addresses.listing());
                case CANCEL -> List.of(seller, addresses.listing(), subject.mintAddress(),
                        addresses.escrow(), destination, TOKEN_PROGRAM, ATA_PROGRAM, SYSTEM_PROGRAM);
                case BUY -> List.of(subject.actorWallet(), seller, addresses.listing(), subject.mintAddress(),
                        addresses.escrow(), destination, SolanaWireUtil.findProgramAddress(program, utf8("trade"), addresses.itemId()),
                        TOKEN_PROGRAM, ATA_PROGRAM, SYSTEM_PROGRAM);
            };
            if (!accounts.isArray() || accounts.size() != expectedAccounts.size()) {
                throw mismatch();
            }
            for (int index = 0; index < expectedAccounts.size(); index++) {
                if (!expectedAccounts.get(index).equals(accounts.path(index).asString(""))) {
                    throw mismatch();
                }
            }
            match = new VerifiedInstruction(position, seller, destination, u64(arguments, 32),
                    expectedBytes == 48 ? u64(arguments, 40) : null);
        }
        if (match == null) {
            throw mismatch();
        }
        return match;
    }

    /**
     * 在 Trove 顶层调用的执行范围内验证唯一 Anchor 事件。
     * Validates the unique Anchor event inside the top-level Trove invocation.
     *
     * @param logs 来自最终确认交易的执行日志 / execution logs from the finalized transaction
     * @param program 预期事件来源程序 / expected event emitter
     * @param subject 当前实物、签名钱包与挂单操作 / current item, signing wallet and listing action
     * @param addresses 挂单与托管的规范地址 / canonical listing and escrow addresses
     * @param action 已验证的顶层指令 / verified top-level instruction
     * @return 从事件验证的报价、版本与成交序号 / price, revision and sale sequence proven by the event
     */
    private static VerifiedEvent verifyEvent(JsonNode logs, String program, Subject subject,
                                             ListingAddresses addresses, VerifiedInstruction action) {
        Deque<String> invocations = new ArrayDeque<>();
        byte[] data = null;
        for (JsonNode entry : logs) {
            String line = entry.asString("");
            if (line.startsWith("Program ") && line.indexOf(" invoke [", 8) > 8) {
                invocations.push(line.substring(8, line.indexOf(" invoke [", 8)));
            } else if (!invocations.isEmpty() && (line.equals("Program " + invocations.peek() + " success")
                    || line.startsWith("Program " + invocations.peek() + " failed:"))) {
                invocations.pop();
            } else if (program.equals(invocations.peek()) && line.startsWith("Program data: ")) {
                if (data != null || invocations.size() != 1) {
                    throw mismatch();
                }
                data = Base64.getDecoder().decode(line.substring("Program data: ".length()));
            }
        }
        boolean purchase = subject.action() == Action.BUY;
        int length = purchase ? PURCHASE_EVENT_BYTES : LISTING_EVENT_BYTES;
        if (data == null || data.length != length || !invocations.isEmpty()) {
            throw mismatch();
        }

        // 改价事件使用新版本，成交和撤单沿用交易签名确认的版本。
        // A reprice emits the next revision; purchase and cancellation retain the signed revision.
        var payload = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        var price = u64(payload, EVENT_PRICE_OFFSET);
        var revision = subject.action() == Action.CHANGE_PRICE
                ? action.expectedRevision().add(BigInteger.ONE) : action.expectedRevision();
        var saleNo = purchase ? u64(payload, EVENT_SALE_NO_OFFSET) : null;
        if (price.signum() <= 0 || revision.bitLength() > Long.SIZE
                || (action.priceLamports() != null && !price.equals(action.priceLamports()))
                || (purchase && saleNo.signum() <= 0)) {
            throw mismatch();
        }

        var event = switch (subject.action()) {
            case CHANGE_PRICE -> "event:ListingPriceChanged";
            case CANCEL -> "event:ListingCancelled";
            case BUY -> "event:ListingPurchased";
        };
        var expected = ByteBuffer.allocate(length).order(ByteOrder.LITTLE_ENDIAN)
                .put(discriminator(event)).put(addresses.itemId())
                .put(SolanaWireUtil.decodeAddress(subject.mintAddress())).put(SolanaWireUtil.decodeAddress(action.seller()))
                .put(SolanaWireUtil.decodeAddress(addresses.listing())).put(SolanaWireUtil.decodeAddress(addresses.escrow()))
                .putLong(subject.listingNo().longValue()).putLong(revision.longValue()).putLong(price.longValue());
        if (purchase) {
            expected.put(SolanaWireUtil.decodeAddress(subject.actorWallet())).putLong(saleNo.longValue());
        }
        if (!Arrays.equals(expected.array(), data)) {
            throw mismatch();
        }
        return new VerifiedEvent(price, revision, saleNo);
    }

    /**
     * 从交易元数据验证 NFT 托管和购买付款的实际变化。
     * Verifies actual NFT custody and purchase payment effects from transaction metadata.
     *
     * @param meta 已最终确认的交易元数据 / finalized transaction metadata
     * @param keys 索引对应的交易账户 / transaction keys referenced by balance indexes
     * @param subject 当前实物与签名钱包 / current item and signing wallet
     * @param addresses 挂单和托管地址 / listing and escrow addresses
     * @param action 已核验的指令 / verified instruction
     * @param event 已核验的链上事件 / verified on-chain event
     */
    private static void verifyEffects(JsonNode meta, JsonNode keys, Subject subject, ListingAddresses addresses,
                                      VerifiedInstruction action, VerifiedEvent event) {
        if (subject.action() == Action.CHANGE_PRICE) {
            return;
        }
        var before = meta.path("preTokenBalances");
        var after = meta.path("postTokenBalances");
        var mint = subject.mintAddress();
        if (!hasBalance(before, keys, addresses.escrow(), addresses.listing(), mint, "1")
                || !hasBalance(after, keys, addresses.escrow(), addresses.listing(), mint, "0")
                || !hasBalance(after, keys, action.destination(), subject.actorWallet(), mint, "1")) {
            throw mismatch();
        }
        if (subject.action() == Action.BUY && !hasPayment(meta.path("innerInstructions"), action.position(),
                subject.actorWallet(), action.seller(), event.priceLamports())) {
            throw mismatch();
        }
    }

    /**
     * 确认购买指令的内部系统转账由买家向卖家支付全额成交款。
     * Confirms the purchase instruction's inner system transfer from buyer to seller for the entire price.
     *
     * @param groups 与顶层指令下标对应的内部指令组 / inner instruction groups keyed by top-level instruction index
     * @param position 购买顶层指令下标 / index of the top-level buy instruction
     * @param buyer 签名买家 / signing buyer
     * @param seller 指令核对过的收款钱包 / recipient wallet verified in the instruction
     * @param price 全额报价，单位 lamports / full asking price in lamports
     * @return 有且仅有一笔匹配付款时为真 / true when exactly one matching payment is present
     */
    private static boolean hasPayment(JsonNode groups, int position, String buyer, String seller, BigInteger price) {
        int transfers = 0;
        for (JsonNode group : groups) {
            if (group.path("index").asInt(-1) != position) {
                continue;
            }
            for (JsonNode instruction : group.path("instructions")) {
                var parsed = instruction.path("parsed");
                var info = parsed.path("info");
                var lamports = info.path("lamports");
                if (SYSTEM_PROGRAM.equals(instruction.path("programId").asString(""))
                        && "transfer".equals(parsed.path("type").asString(""))
                        && buyer.equals(info.path("source").asString(""))
                        && seller.equals(info.path("destination").asString(""))) {
                    if (!lamports.isIntegralNumber() || !price.equals(lamports.bigIntegerValue())) {
                        return false;
                    }
                    transfers++;
                }
            }
        }
        return transfers == 1;
    }

    /**
     * 根据实物 UUID 和挂单编号派生规范链上地址。
     * Derives canonical on-chain addresses from the physical item UUID and listing number.
     *
     * @param program 当前网络的 Trove 程序公钥 / Trove program public key on this cluster
     * @param subject 已绑定实物、Mint 和挂单编号 / bound item, mint and listing number
     * @return 实物种子、挂单 PDA 和规范托管 ATA / item seed, listing PDA and canonical escrow ATA
     */
    private static ListingAddresses addresses(String program, Subject subject) {
        var item = subject.itemId();
        byte[] seed = ByteBuffer.allocate(16).putLong(item.getMostSignificantBits())
                .putLong(item.getLeastSignificantBits()).array();
        if (!subject.mintAddress().equals(SolanaWireUtil.findProgramAddress(program, utf8("mint"), seed))) {
            throw mismatch();
        }
        byte[] number = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(subject.listingNo().longValue()).array();
        var listing = SolanaWireUtil.findProgramAddress(program, utf8("listing"), seed, number);
        return new ListingAddresses(seed, listing, associatedAccount(listing, subject.mintAddress()));
    }

    /**
     * 派生标准 SPL Token 的关联账户。 / Derives the associated account for classic SPL Token.
     *
     * @param owner 钱包或 PDA 形式的代币所有者 / token owner represented by a wallet or PDA
     * @param mint NFT Mint 公钥 / NFT mint public key
     * @return 规范 ATA 的 Base58 公钥 / Base58 public key of the canonical ATA
     */
    private static String associatedAccount(String owner, String mint) {
        return SolanaWireUtil.findProgramAddress(ATA_PROGRAM, SolanaWireUtil.decodeAddress(owner),
                SolanaWireUtil.decodeAddress(TOKEN_PROGRAM), SolanaWireUtil.decodeAddress(mint));
    }

    /**
     * 读取 Anchor 小端无符号 64 位字段。 / Reads an Anchor little-endian unsigned 64-bit field.
     *
     * @param data 已选择小端序的指令或事件 / little-endian instruction or event bytes
     * @param offset 字段起始下标 / field offset
     * @return 无符号整数 / unsigned value
     */
    private static BigInteger u64(ByteBuffer data, int offset) {
        return new BigInteger(Long.toUnsignedString(data.getLong(offset)));
    }

    /** @return 链上交易与当前操作不匹配的稳定错误 / stable error for a transaction unrelated to the requested action */
    private static ListingException mismatch() {
        return new ListingException(Error.LISTING_TRANSACTION_MISMATCH);
    }

    /**
     * @param itemId 实物 UUID 字节种子 / physical item's UUID seed
     * @param listing 规范挂单 PDA / canonical listing PDA
     * @param escrow 挂单 PDA 持有的规范托管 ATA / canonical escrow ATA owned by the listing PDA
     */
    private record ListingAddresses(byte[] itemId, String listing, String escrow) {
    }

    /**
     * @param position 顶层指令下标 / top-level instruction index
     * @param seller 挂单卖家或成交收款钱包 / listing seller and purchase recipient
     * @param destination NFT 接收账户，改价为空 / NFT destination account, null for a price change
     * @param expectedRevision 签名确认的报价版本 / signed expected quote revision
     * @param priceLamports 签名确认的整数报价，撤单为空 / signed integer price, null for cancellation
     */
    private record VerifiedInstruction(int position, String seller, String destination, BigInteger expectedRevision,
                                       BigInteger priceLamports) {
    }

    /**
     * @param priceLamports 事件中的正整数报价，单位 lamports / positive price in lamports from the event
     * @param revision 事件中的报价版本 / quote revision from the event
     * @param saleNo 成交序号，卖家操作为空 / sale sequence, null for seller actions
     */
    private record VerifiedEvent(BigInteger priceLamports, BigInteger revision, BigInteger saleNo) {
    }
}
