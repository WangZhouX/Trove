package io.trove.backend.service.impl;

import io.trove.backend.api.BlindBoxException;
import io.trove.backend.api.BlindBoxOrderApi.ClaimTransaction;
import io.trove.backend.api.BlindBoxOrderApi.PaymentTransaction;
import io.trove.backend.api.ConsignmentMintException;
import io.trove.backend.api.ListingException;
import io.trove.backend.service.BlindBoxChainGateway;
import io.trove.backend.utils.SolanaWalletUtil;
import io.trove.backend.utils.SolanaWireUtil;
import io.trove.backend.utils.SolanaWireUtil.AccountMeta;
import io.trove.backend.utils.SolanaWireUtil.Instruction;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static io.trove.backend.service.impl.SolanaListingChainGateway.discriminator;
import static io.trove.backend.service.impl.SolanaListingChainGateway.matchesEvent;
import static io.trove.backend.service.impl.SolanaListingChainGateway.utf8;
import static io.trove.backend.utils.SolanaWireUtil.decodeAddress;
import static io.trove.backend.utils.SolanaWireUtil.findProgramAddress;

/**
 * 协签单盒 SOL 付款，核验最终执行、资金转移和同一订单的永久凭证。
 * Co-signs single-box SOL payments and verifies finalized execution, transfer and the order's permanent receipt.
 */
@Component
final class SolanaBlindBoxChainGateway implements BlindBoxChainGateway {

    // 固定系统程序、公测网络与 Anchor 判别符。 / Fixed system program, public test network and Anchor discriminators.
    private static final String SYSTEM_PROGRAM = "11111111111111111111111111111111";
    private static final String DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
    private static final String MAINNET_GENESIS_PREFIX = "5eykt4UsFv8P8NJdTREpY1vzqKZKvdp";
    private static final String TESTNET_GENESIS_PREFIX = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z";
    private static final byte[] PAY_IX = discriminator("global:pay_blind_box");
    private static final byte[] PAYMENT_RECEIPT = discriminator("account:BlindBoxPaymentReceipt");
    private static final byte[] PAID_EVENT = discriminator("event:BlindBoxPaid");
    private static final byte[] MARKET_ACCOUNT = discriminator("account:MarketConfig");

    // 市场布局含 8 字节账户判别符和 3 个公钥，后端协签公钥最后存储。
    // Market config has an eight-byte discriminator and three public keys, with the backend co-signer last.
    private static final int MARKET_BYTES = 104;
    private static final int AUTHORIZER_OFFSET = 72;

    // 槽位窗口覆盖钱包核对时间，允许按同一订单更换交易块哈希。
    // The slot window allows time for wallet review and permits a fresh blockhash on the same order.
    private static final BigInteger PAYMENT_WINDOW_SLOTS = BigInteger.valueOf(300);
    private static final int RECOVERY_LIMIT = 20;
    private static final BigInteger U64_LIMIT = BigInteger.ONE.shiftLeft(Long.SIZE);

    /** 会话网络对应的只读 RPC。 / Read-only RPC bound to the session network. */
    private final SolanaListingChainGateway rpc;
    /** 已在链上市场配置的后端授权人密钥来源。 / Local co-signer key source for the configured market authorizer. */
    private final SolanaConsignmentMintGateway authorizerKeys;
    /** 领取的 NFT 协签和最终验证。 / Claim-specific NFT co-signing and verification. */
    private final SolanaBlindBoxClaimGateway claims;

    /**
     * 复用市场的受信 RPC 配置和协签密钥。
     * Reuses the market's trusted RPC configuration and co-signer keys.
     * @param rpc 网络绑定的 RPC 客户端 / network-scoped RPC client
     * @param authorizerKeys 后端授权密钥加载器 / backend authority key loader
     * @param json 应用元数据 JSON 编码器 / application metadata JSON mapper
     */
    SolanaBlindBoxChainGateway(SolanaListingChainGateway rpc, SolanaConsignmentMintGateway authorizerKeys, JsonMapper json) {
        this.rpc = rpc;
        this.authorizerKeys = authorizerKeys;
        this.claims = new SolanaBlindBoxClaimGateway(this, json);
    }

    /** {@inheritDoc} */
    @Override
    public PaymentWindow paymentWindow(PaymentTerms terms) {
        var addresses = addresses(terms);
        BigInteger slot = unsigned(query(terms.network(), "getSlot", List.of(Map.of("commitment", "confirmed"))));
        return new PaymentWindow(addresses.receipt(), slot.add(PAYMENT_WINDOW_SLOTS));
    }

    /** {@inheritDoc} */
    @Override
    public PaymentTransaction preparePayment(PaymentSubject subject) {
        var terms = subject.terms();
        var addresses = addresses(subject);
        // 恢复原单也验证实际网络和所有账户。 / Validate the actual cluster and all accounts even on a retry.
        verifyTestNetwork(terms.network());
        var preview = accounts(terms.network(), "confirmed", null,
                List.of(terms.programId(), addresses.market(), addresses.receipt()));
        if (!preview.values().path(0).path("executable").asBoolean(false)) {
            throw unavailable();
        }
        if (preview.slot().compareTo(subject.window().expiresAtSlot()) >= 0) {
            throw windowClosed();
        }
        if (!uninitialized(preview.values().path(2))) {
            throw new BlindBoxException(HttpStatus.CONFLICT, "BLIND_BOX_STATUS_CONFLICT", "已发现付款凭证，请查询订单确认状态。");
        }

        String authority = marketAuthorizer(preview.values().path(1), terms.programId());
        var metas = instructionAccounts(terms, addresses, authority);
        if (metas.stream().map(AccountMeta::address).distinct().count() != metas.size()) {
            throw unavailable();
        }

        var latest = query(terms.network(), "getLatestBlockhash", List.of(Map.of(
                "commitment", "confirmed", "minContextSlot", preview.slot())));
        BigInteger slot = contextualSlot(latest, preview.slot());
        if (slot.compareTo(subject.window().expiresAtSlot()) >= 0) {
            throw windowClosed();
        }
        var window = latest.path("value");
        String blockhash = window.path("blockhash").asString("");
        BigInteger lastHeight = unsigned(window.path("lastValidBlockHeight"));
        if (!SolanaWalletUtil.isAddress(blockhash)) {
            throw unavailable();
        }

        var instruction = new Instruction(terms.programId(), metas, instructionData(subject));
        byte[] message = SolanaWireUtil.legacyMessage(terms.buyerWallet(), blockhash, List.of(instruction));
        String transaction = coSign(terms.network(), authority, message);
        // 只读模拟可阻止旧程序或无法支付的订单占库存，真正付款仍需买家签名。
        // Read-only simulation prevents unsupported programs or unfunded orders from holding stock; payment requires the buyer.
        previewPayment(terms.network(), transaction, slot);
        return new PaymentTransaction(transaction, lastHeight.toString(), addresses.receipt(), terms.treasuryWallet());
    }

    /** {@inheritDoc} */
    @Override
    public PaymentCheck inspectPayment(PaymentSubject subject, String signature) {
        var terms = subject.terms();
        var addresses = addresses(subject);
        if (signature != null && !SolanaWalletUtil.isTransactionSignature(signature)) {
            throw mismatch();
        }

        // 用同一次最终账户读取证明缺失和截止槽，避免组合来自两台节点的不同上下文。
        // Prove absence and the expiry threshold from one finalized account read, without mixing RPC bank views.
        var snapshot = accounts(terms.network(), "finalized", null, List.of(addresses.market(), addresses.receipt()));
        var receiptAccount = snapshot.values().path(1);
        boolean absent = uninitialized(receiptAccount);
        if (!absent) {
            verifyReceipt(receiptAccount, subject);
        }
        // 若补查也没有成功付款，保留已核验的不匹配或执行失败信息。
        // Retain a verified mismatch or execution failure if recovery cannot establish payment.
        BlindBoxException rejectedHint = null;
        if (signature != null) {
            try {
                var direct = transaction(subject, addresses, snapshot, signature);
                if (direct.isPresent()) {
                    return direct.get();
                }
            } catch (BlindBoxException exception) {
                // 已有凭证时可以按 PDA 恢复被替换或失败的签名。 / With a receipt, recover past bad or failed hints using its PDA.
                if (absent || !isRejectedTransaction(exception)) {
                    throw exception;
                }
                rejectedHint = exception;
            }
        }
        if (absent) {
            return snapshot.slot().compareTo(subject.window().expiresAtSlot()) > 0
                    ? new AbsentPayment(snapshot.slot()) : new PendingPayment();
        }

        var history = query(terms.network(), "getSignaturesForAddress", List.of(addresses.receipt(), Map.of(
                "commitment", "finalized", "limit", RECOVERY_LIMIT, "minContextSlot", snapshot.slot())));
        if (!history.isArray()) {
            throw unavailable();
        }
        for (JsonNode entry : history) {
            String candidate = entry.path("signature").asString("");
            if (!entry.path("err").isNull() || !SolanaWalletUtil.isTransactionSignature(candidate) || candidate.equals(signature)) {
                continue;
            }
            try {
                var recovered = transaction(subject, addresses, snapshot, candidate);
                if (recovered.isPresent()) {
                    return recovered.get();
                }
            } catch (BlindBoxException rejection) {
                // 凭证也可能出现在其他交易中，只接纳完成此订单付款的执行记录。
                // Other transactions can reference the receipt; accept only this order's successful payment.
                if (!isRejectedTransaction(rejection)) {
                    throw rejection;
                }
            }
        }
        if (rejectedHint != null) {
            throw rejectedHint;
        }
        // 临时缺少历史时保留库存占位，后续可以再次按凭证同步。
        // If history is temporarily unavailable, retain the stock hold and recover by receipt later.
        throw unavailable();
    }

    /** {@inheritDoc} */
    @Override
    public ClaimTransaction prepareClaim(ClaimSubject subject) {
        return claims.prepare(subject);
    }

    /** {@inheritDoc} */
    @Override
    public Optional<FinalizedClaim> findClaim(ClaimSubject subject, String signature) {
        return claims.find(subject, signature);
    }

    /**
     * 校验最终付款交易、程序状态、顶层事件及同一操作内的 SOL 流向。
     * Verifies the finalized payment transaction, program state, top-level event, and exact SOL flow.
     * @param subject 订单和固定报价 / order and immutable quote
     * @param addresses 按订单派生的市场及凭证地址 / order-derived market and receipt addresses
     * @param snapshot 当前已读取的最终账户上下文 / already-read finalized account view
     * @param signature 待核验的交易签名 / candidate signature to verify
     * @return 核验成功的付款或尚无最终交易 / verified payment or empty while no finalized transaction exists
     */
    private Optional<FinalizedPayment> transaction(
            PaymentSubject subject, Addresses addresses, AccountView snapshot, String signature) {
        var terms = subject.terms();
        var response = query(terms.network(), "getTransaction", List.of(signature,
                Map.of("commitment", "finalized", "encoding", "jsonParsed", "maxSupportedTransactionVersion", 0)));
        if (response.isNull()) {
            return Optional.empty();
        }
        var envelope = response.path("transaction");
        var signatures = envelope.path("signatures");
        var message = envelope.path("message");
        var keys = message.path("accountKeys");
        var instructions = message.path("instructions");
        var instruction = instructions.path(0);
        var meta = response.path("meta");

        if (!"legacy".equals(response.path("version").asString("legacy")) || !meta.has("err")
                || !signatures.isArray() || signatures.size() != 2 || !signature.equals(signatures.path(0).asString(""))
                || !SolanaWalletUtil.isTransactionSignature(signatures.path(1).asString(""))
                || !keys.isArray() || !instructions.isArray() || instructions.size() != 1
                || !terms.programId().equals(instruction.path("programId").asString(""))
                || !hasInstructionData(instruction, subject)) {
            throw mismatch();
        }

        BigInteger slot = unsigned(response.path("slot"));
        // 只有不早于交易的上下文才可作为其后置状态的证据。
        // A bank older than the transaction cannot prove its post-state.
        var accounts = snapshot.slot().compareTo(slot) >= 0 ? snapshot
                : accounts(terms.network(), "finalized", slot, List.of(addresses.market(), addresses.receipt()));
        String authority = marketAuthorizer(accounts.values().path(0), terms.programId());
        if (!matchesAccounts(instruction.path("accounts"), keys, terms, instructionAccounts(terms, addresses, authority))) {
            throw mismatch();
        }
        if (!meta.path("err").isNull()) {
            throw new BlindBoxException(HttpStatus.UNPROCESSABLE_CONTENT, "BLIND_BOX_TRANSACTION_FAILED",
                    "付款交易执行失败，请查看订单状态后重试。");
        }
        if (slot.compareTo(subject.window().expiresAtSlot()) > 0) {
            throw mismatch();
        }

        var receipt = accounts.values().path(1);
        if (uninitialized(receipt)) {
            // 成功交易与最终账户矛盾时保留库存占位，等待可信节点视图。
            // Retain the stock hold when a success conflicts with the account state, pending a trustworthy view.
            throw unavailable();
        }
        verifyReceipt(receipt, subject);
        byte[] event = join(PAID_EVENT, paymentData(subject), decodeAddress(addresses.receipt()));
        if (!matchesEvent(meta.path("logMessages"), terms.programId(), event)
                || !hasExactPayment(meta, keys, terms)) {
            throw mismatch();
        }
        var blockTime = response.path("blockTime");
        OffsetDateTime at = blockTime.isMissingNode() || blockTime.isNull() ? null
                : OffsetDateTime.ofInstant(Instant.ofEpochSecond(unsigned(blockTime).longValueExact()), ZoneOffset.UTC);
        // 唯一顶层付款指令只发一次付款事件，投影事件序号为零。
        // The sole top-level payment instruction emits one payment event, giving it projection index zero.
        return Optional.of(new FinalizedPayment(subject, new Event(terms.network(), terms.programId(), signature, 0, slot, at)));
    }

    /** @param terms 订单固定字段 / immutable order terms
     *  @return 受信程序下的订单地址 / order PDAs under the trusted program */
    private Addresses addresses(PaymentTerms terms) {
        try {
            String program = rpc.programFor(terms.network());
            if (!program.equals(terms.programId()) || !SolanaWalletUtil.isAddress(terms.buyerWallet())
                    || !SolanaWalletUtil.isAddress(terms.treasuryWallet()) || terms.buyerWallet().equals(terms.treasuryWallet())
                    || !positiveU64(terms.priceLamports())) {
                throw unavailable();
            }
            return new Addresses(findProgramAddress(program, utf8("market")),
                    findProgramAddress(program, utf8("blind_box_payment"), uuid(terms.orderId())));
        } catch (ListingException | IllegalArgumentException invalid) {
            throw unavailable();
        }
    }

    /** @param subject 原订单和授权窗口 / original order and authorization window
     *  @return 经固定地址校验的 PDA / PDAs after checking the fixed receipt address */
    Addresses addresses(PaymentSubject subject) {
        var address = addresses(subject.terms());
        if (!address.receipt().equals(subject.window().receiptAddress()) || !positiveU64(subject.window().expiresAtSlot())) {
            throw mismatch();
        }
        return address;
    }

    /**
     * 核对收款方在同笔交易中只收到一次指定的系统转账，净到账与报价一致。
     * Checks exactly one system transfer to the treasury and verifies its net credit against the quote.
     * @param meta RPC 执行元数据 / RPC execution metadata
     * @param keys 已验证账户表 / verified message account keys
     * @param terms 买家、收款地址及报价 / buyer, treasury and quoted price
     * @return 系统转账来源、金额与收款余额变动均匹配时为真 / true when source, transfer and recipient balance all match
     */
    private static boolean hasExactPayment(JsonNode meta, JsonNode keys, PaymentTerms terms) {
        int matchingTransfers = 0;
        for (JsonNode group : meta.path("innerInstructions")) {
            if (group.path("index").asInt(-1) != 0) {
                continue;
            }
            for (JsonNode inner : group.path("instructions")) {
                var parsed = inner.path("parsed");
                var info = parsed.path("info");
                if (!SYSTEM_PROGRAM.equals(inner.path("programId").asString(""))
                        || !"transfer".equals(parsed.path("type").asString(""))
                        || !terms.treasuryWallet().equals(info.path("destination").asString(""))) {
                    continue;
                }
                if (!terms.buyerWallet().equals(info.path("source").asString(""))
                        || !terms.priceLamports().equals(unsigned(info.path("lamports")))) {
                    return false;
                }
                matchingTransfers++;
            }
        }
        for (int index = 0; index < keys.size(); index++) {
            if (terms.treasuryWallet().equals(keys.path(index).path("pubkey").asString(""))) {
                var before = unsigned(meta.path("preBalances").path(index));
                var after = unsigned(meta.path("postBalances").path(index));
                return matchingTransfers == 1 && after.subtract(before).equals(terms.priceLamports());
            }
        }
        return false;
    }

    /**
     * 比较指令有序账户以及消息的签名人和写权限。
     * Compares the ordered instruction accounts and the message signer and write privileges.
     * @param accounts 解析出的指令账户数组 / parsed ordered instruction accounts
     * @param keys RPC 解析出的消息账户表 / RPC-parsed message account keys
     * @param terms 当前程序和买家 / expected program and buyer
     * @param expected 构造交易使用的规范账户表 / canonical ordered account metas used at preparation
     * @return 账户、位置、签名及写权限都对应时为真 / true when addresses, positions and privileges match
     */
    private static boolean matchesAccounts(JsonNode accounts, JsonNode keys, PaymentTerms terms, List<AccountMeta> expected) {
        if (!accounts.isArray() || accounts.size() != expected.size() || keys.size() != expected.size() + 1
                || !matchesKey(keys.path(0), expected.get(0)) || !matchesKey(keys.path(1), expected.get(1))) {
            return false;
        }
        for (int i = 0; i < expected.size(); i++) {
            var account = expected.get(i);
            if (!account.address().equals(accounts.path(i).asString("")) || !containsKey(keys, account)) {
                return false;
            }
        }
        return containsKey(keys, new AccountMeta(terms.programId(), false, false));
    }

    /** @param keys 交易消息账户表 / message account list
     *  @param meta 期望地址及权限 / expected address and privileges
     *  @return 账户表中存在匹配项时为真 / true if a matching key is present */
    private static boolean containsKey(JsonNode keys, AccountMeta meta) {
        for (JsonNode key : keys) {
            if (matchesKey(key, meta)) {
                return true;
            }
        }
        return false;
    }

    /** @param key 解析的交易账户 / parsed transaction account
     *  @param meta 预期账户以及权限 / expected account and privileges
     *  @return 地址及权限一致时为真 / true when address and privileges match */
    private static boolean matchesKey(JsonNode key, AccountMeta meta) {
        return meta.address().equals(key.path("pubkey").asString(""))
                && key.path("signer").isBoolean() && key.path("signer").asBoolean(false) == meta.signer()
                && key.path("writable").isBoolean() && key.path("writable").asBoolean(false) == meta.writable();
    }

    /** @param terms 固定买家及收款人 / fixed buyer and treasury
     *  @param addresses 市场及订单凭证 / market and order receipt
     *  @param authority 只读后端协签人 / read-only backend co-signer
     *  @return Rust Anchor 声明顺序的账户 / accounts in Rust Anchor declaration order */
    private static List<AccountMeta> instructionAccounts(PaymentTerms terms, Addresses addresses, String authority) {
        return List.of(new AccountMeta(terms.buyerWallet(), true, true), new AccountMeta(authority, true, false),
                new AccountMeta(addresses.market(), false, false), new AccountMeta(terms.treasuryWallet(), false, true),
                new AccountMeta(addresses.receipt(), false, true), new AccountMeta(SYSTEM_PROGRAM, false, false));
    }

    /** @param instruction 已解析的目标顶层指令 / parsed top-level instruction
     *  @param subject 原订单及付款条款 / original order and payment terms
     *  @return 参数与原单二进制匹配时为真 / true when the binary arguments match the original order */
    private static boolean hasInstructionData(JsonNode instruction, PaymentSubject subject) {
        try {
            return Arrays.equals(instructionData(subject), SolanaWireUtil.decodeBase58(instruction.path("data").asString("")));
        } catch (IllegalArgumentException malformed) {
            return false;
        }
    }

    /** @param subject 固定付款条款 / immutable payment terms
     *  @return Anchor 八字节判别符及付款参数 / Anchor eight-byte discriminator and payment arguments */
    private static byte[] instructionData(PaymentSubject subject) {
        return join(PAY_IX, uuid(subject.terms().orderId()), uuid(subject.terms().seriesId()),
                u64(subject.terms().priceLamports()), u64(subject.window().expiresAtSlot()));
    }

    /** @param subject 固定付款条款 / immutable payment terms
     *  @return 付款凭证与事件的共同字段 / common payment receipt and event fields */
    private static byte[] paymentData(PaymentSubject subject) {
        var terms = subject.terms();
        return join(uuid(terms.orderId()), uuid(terms.seriesId()), decodeAddress(terms.buyerWallet()),
                decodeAddress(terms.treasuryWallet()), u64(terms.priceLamports()), u64(subject.window().expiresAtSlot()));
    }

    /** @param account 最终账户二进制数据 / finalized binary account data
     *  @param subject 已落库的精确付款条款 / exact persisted payment terms */
    static void verifyReceipt(JsonNode account, PaymentSubject subject) {
        if (!Arrays.equals(accountBytes(account, subject.terms().programId()), join(PAYMENT_RECEIPT, paymentData(subject)))) {
            throw mismatch();
        }
    }

    /** @param account 受信市场配置账户 / trusted market configuration account
     *  @param program 账户所有程序 / account owner program
     *  @return 该市场配置的后端授权人公钥 / market's configured backend co-signer */
    static String marketAuthorizer(JsonNode account, String program) {
        byte[] data = accountBytes(account, program);
        if (data.length != MARKET_BYTES
                || !Arrays.equals(data, 0, MARKET_ACCOUNT.length, MARKET_ACCOUNT, 0, MARKET_ACCOUNT.length)) {
            throw unavailable();
        }
        return SolanaWireUtil.encodeBase58(Arrays.copyOfRange(data, AUTHORIZER_OFFSET, MARKET_BYTES));
    }

    /** @param account RPC 返回的账户 / account returned by RPC
     *  @param owner 预期程序所有者 / expected owning program
     *  @return 规范二进制账户数据，错误所有者返回空字节 / binary account data or empty bytes for a different owner */
    static byte[] accountBytes(JsonNode account, String owner) {
        var data = account.path("data");
        if (!owner.equals(account.path("owner").asString("")) || !"base64".equals(data.path(1).asString(""))) {
            return new byte[0];
        }
        try {
            return Base64.getDecoder().decode(data.path(0).asString(""));
        } catch (IllegalArgumentException invalid) {
            throw unavailable();
        }
    }

    /** @param account 对应付款 PDA 的账户 / account at the payment PDA
     *  @return 未建立业务凭证时为真 / true while no payment receipt has been initialized */
    static boolean uninitialized(JsonNode account) {
        var data = account.path("data");
        // Anchor 可初始化已预充 lamports 且数据为空的系统账户。
        // Anchor can initialize a prefunded system account with empty data.
        return account.isNull() || (SYSTEM_PROGRAM.equals(account.path("owner").asString(""))
                && "base64".equals(data.path(1).asString("")) && "".equals(data.path(0).asString("-")));
    }

    /**
     * 使用链上市场授权人协签并清理暂存密钥。
     * Co-signs with the on-chain market authorizer and clears temporary key bytes.
     * @param network 固定会话网络 / fixed session network
     * @param authority 链上配置的授权公钥 / configured on-chain authority public key
     * @param message 待买家签署的传统消息 / legacy message awaiting the buyer signature
     * @return 只含服务端授权签名的 Base64 交易 / Base64 transaction containing only the backend signature
     */
    String coSign(String network, String authority, byte[] message) {
        byte[] keypair;
        try {
            keypair = authorizerKeys.configuredAuthorizerKeypair(network);
        } catch (ConsignmentMintException failure) {
            throw unavailable();
        }
        byte[] seed = Arrays.copyOf(keypair, 32);
        try {
            if (!Arrays.equals(keypair, 32, 64, decodeAddress(authority), 0, 32)) {
                throw unavailable();
            }
            return SolanaWireUtil.partiallySign(message, authority, seed);
        } finally {
            Arrays.fill(seed, (byte) 0);
            Arrays.fill(keypair, (byte) 0);
        }
    }

    /**
     * 确认目前程序支持付款，并提示明显的测试余额不足。
     * Confirms that the deployed program accepts payments and detects insufficient test SOL.
     * @param network 订单绑定网络 / order-bound network
     * @param transaction 后端协签交易 / backend co-signed transaction
     * @param minimumSlot 最低模拟上下文槽位 / minimum simulation context slot
     */
    private void previewPayment(String network, String transaction, BigInteger minimumSlot) {
        var preview = query(network, "simulateTransaction", List.of(transaction, Map.of(
                "commitment", "confirmed", "encoding", "base64", "sigVerify", false, "minContextSlot", minimumSlot)));
        contextualSlot(preview, minimumSlot);
        var result = preview.path("value");
        var error = result.path("err");
        if (error.isNull()) {
            return;
        }
        String diagnostics = error.toString();
        for (JsonNode log : result.path("logs")) {
            if (log.asString("").contains("insufficient lamports")) {
                diagnostics = "insufficient lamports";
                break;
            }
        }
        if (diagnostics.contains("InsufficientFundsForFee") || diagnostics.contains("InsufficientFundsForRent")
                || diagnostics.contains("insufficient lamports") || diagnostics.contains("AccountNotFound")) {
            throw new BlindBoxException(HttpStatus.UNPROCESSABLE_CONTENT, "BLIND_BOX_INSUFFICIENT_SOL",
                    "当前钱包的测试 SOL 不足，请补足支付金额和链上费用后再试。");
        }
        throw unavailable();
    }

    /** @param network 配置中的 Devnet 或 Localnet / configured Devnet or Localnet */
    void verifyTestNetwork(String network) {
        String genesis = query(network, "getGenesisHash", List.of()).asString("");
        if (!SolanaWalletUtil.isAddress(genesis) || "devnet".equals(network) && !DEVNET_GENESIS.equals(genesis)
                || "localnet".equals(network) && (DEVNET_GENESIS.equals(genesis)
                || genesis.startsWith(MAINNET_GENESIS_PREFIX) || genesis.startsWith(TESTNET_GENESIS_PREFIX))) {
            throw unavailable();
        }
    }

    /** @param network 会话网络 / session network
     *  @param commitment RPC 确认等级 / RPC commitment
     *  @param minimumSlot 可空的最低读槽位 / optional minimum context slot
     *  @param addresses 按调用者需求排序的公钥 / explicitly ordered account addresses
     *  @return 来自同一银行视图的账户数据和槽位 / account data and slot from the same bank */
    AccountView accounts(String network, String commitment, BigInteger minimumSlot, List<String> addresses) {
        var options = minimumSlot == null ? Map.of("commitment", commitment, "encoding", "base64") : Map.of(
                "commitment", commitment, "encoding", "base64", "minContextSlot", minimumSlot);
        var result = query(network, "getMultipleAccounts", List.of(addresses, options));
        var values = result.path("value");
        if (!values.isArray() || values.size() != addresses.size()) {
            throw unavailable();
        }
        return new AccountView(contextualSlot(result, minimumSlot), values);
    }

    /** @param result 包含上下文的 RPC 结果 / contextual RPC result
     *  @param minimumSlot 可空的最低槽位 / optional minimum context slot
     *  @return 非负 u64 槽位 / nonnegative u64 slot */
    static BigInteger contextualSlot(JsonNode result, BigInteger minimumSlot) {
        BigInteger slot = unsigned(result.path("context").path("slot"));
        if (minimumSlot != null && slot.compareTo(minimumSlot) < 0) {
            throw unavailable();
        }
        return slot;
    }

    /** @param network 会话网络 / session network
     *  @param method 不写状态的 RPC 方法 / RPC method without state mutation
     *  @param arguments RPC 参数 / RPC method arguments
     *  @return 经下层 RPC 核对的 result / verified RPC result node */
    JsonNode query(String network, String method, List<?> arguments) {
        try {
            return rpc.query(network, method, arguments);
        } catch (ListingException failure) {
            throw unavailable();
        }
    }

    /** @param fields 链上字段的连续二进制值 / ordered binary fields
     *  @return 按顺序拼接的字节 / concatenated bytes */
    static byte[] join(byte[]... fields) {
        var buffer = ByteBuffer.allocate(Arrays.stream(fields).mapToInt(field -> field.length).sum());
        for (byte[] field : fields) {
            buffer.put(field);
        }
        return buffer.array();
    }

    /** @param value UUID 标识 / UUID identifier
     *  @return 与文本十六进制相同顺序的原始字节 / raw bytes in canonical textual order */
    static byte[] uuid(UUID value) {
        return ByteBuffer.allocate(16).putLong(value.getMostSignificantBits()).putLong(value.getLeastSignificantBits()).array();
    }

    /** @param value 已校验的非负 u64 金额或槽位 / validated unsigned lamports or slot
     *  @return u64 小端二进制字段 / little-endian u64 bytes */
    private static byte[] u64(BigInteger value) {
        return ByteBuffer.allocate(Long.BYTES).order(ByteOrder.LITTLE_ENDIAN).putLong(value.longValue()).array();
    }

    /** @param node RPC 读取的 u64 数字 / u64 JSON integer read from RPC
     *  @return 精确无符号数字 / exact unsigned value */
    static BigInteger unsigned(JsonNode node) {
        if (!node.isIntegralNumber()) {
            throw unavailable();
        }
        BigInteger value = node.bigIntegerValue();
        if (value.signum() < 0 || value.compareTo(U64_LIMIT) >= 0) {
            throw unavailable();
        }
        return value;
    }

    /** @param value 不可为空的正数 u64 金额或槽位 / required positive u64 price or slot
     *  @return 数字位于合法范围时为真 / true when within the allowed range */
    private static boolean positiveU64(BigInteger value) {
        return value != null && value.signum() > 0 && value.compareTo(U64_LIMIT) < 0;
    }

    /** @param failure 核验错误 / verification error
     *  @return 可以忽略这笔签名线索时为真 / true when recovery can discard the signature candidate */
    private static boolean isRejectedTransaction(BlindBoxException failure) {
        return failure.status() == HttpStatus.UNPROCESSABLE_CONTENT;
    }

    /** @return 不暴露 RPC 内部状态的暂不可用错误 / client-safe transient availability error */
    private static BlindBoxException unavailable() {
        return new BlindBoxException(HttpStatus.SERVICE_UNAVAILABLE, "BLIND_BOX_CHAIN_UNAVAILABLE",
                "盲盒付款暂不可用，请稍后查询或重试。");
    }

    /** @return 付款授权时间窗口已结束 / expired payment authorization window */
    private static BlindBoxException windowClosed() {
        return new BlindBoxException(HttpStatus.CONFLICT, "BLIND_BOX_STATUS_CONFLICT", "签名窗口已结束，请刷新订单付款状态。");
    }

    /** @return 签名、账户或事件不对应当前订单时的错误 / mismatch between the signature, account or event and this order */
    private static BlindBoxException mismatch() {
        return new BlindBoxException(HttpStatus.UNPROCESSABLE_CONTENT, "BLIND_BOX_TRANSACTION_MISMATCH",
                "链上交易与当前盲盒订单不匹配。");
    }

    /** @param market 市场配置 PDA / market config PDA
     *  @param receipt 唯一永久付款凭证 PDA / unique permanent payment receipt PDA */
    record Addresses(String market, String receipt) { }

    /** @param slot 同一 RPC 银行视图的上下文槽 / context slot of the RPC bank
     *  @param values 有序账户及明确的空账户 / ordered account values with explicit null entries */
    record AccountView(BigInteger slot, JsonNode values) { }
}
