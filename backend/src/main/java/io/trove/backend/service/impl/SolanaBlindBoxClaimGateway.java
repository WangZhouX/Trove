package io.trove.backend.service.impl;

import io.trove.backend.api.BlindBoxException;
import io.trove.backend.api.BlindBoxOrderApi.ClaimTransaction;
import io.trove.backend.service.BlindBoxChainGateway.ClaimSubject;
import io.trove.backend.service.BlindBoxChainGateway.Event;
import io.trove.backend.service.BlindBoxChainGateway.FinalizedClaim;
import io.trove.backend.utils.SolanaWalletUtil;
import io.trove.backend.utils.SolanaWireUtil;
import io.trove.backend.utils.SolanaWireUtil.AccountMeta;
import io.trove.backend.utils.SolanaWireUtil.Instruction;
import org.springframework.http.HttpStatus;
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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static io.trove.backend.service.impl.SolanaBlindBoxChainGateway.accountBytes;
import static io.trove.backend.service.impl.SolanaBlindBoxChainGateway.contextualSlot;
import static io.trove.backend.service.impl.SolanaBlindBoxChainGateway.join;
import static io.trove.backend.service.impl.SolanaBlindBoxChainGateway.marketAuthorizer;
import static io.trove.backend.service.impl.SolanaBlindBoxChainGateway.uninitialized;
import static io.trove.backend.service.impl.SolanaBlindBoxChainGateway.unsigned;
import static io.trove.backend.service.impl.SolanaBlindBoxChainGateway.uuid;
import static io.trove.backend.service.impl.SolanaBlindBoxChainGateway.verifyReceipt;
import static io.trove.backend.service.impl.SolanaListingChainGateway.discriminator;
import static io.trove.backend.service.impl.SolanaListingChainGateway.matchesEvent;
import static io.trove.backend.service.impl.SolanaListingChainGateway.utf8;
import static io.trove.backend.utils.SolanaWireUtil.decodeAddress;
import static io.trove.backend.utils.SolanaWireUtil.findProgramAddress;

/**
 * 盲盒 NFT 领取的链上协签和最终入账核验，复用付款网关的网络与授权人配置。
 * Builds co-signed blind-box NFT claims and verifies delivery using the payment gateway's network and signer configuration.
 */
final class SolanaBlindBoxClaimGateway {

    // 固定 SPL、Metaplex 和系统地址。 / Fixed classic SPL, Metaplex and system addresses.
    private static final String TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    private static final String ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
    private static final String METADATA_PROGRAM = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
    private static final String COMPUTE_PROGRAM = "ComputeBudget111111111111111111111111111111";
    private static final String SYSTEM_PROGRAM = "11111111111111111111111111111111";
    private static final String RENT_SYSVAR = "SysvarRent111111111111111111111111111111111";

    // 只允许与寄存铸造相同的 600000 计算单元预算，不另设加价指令。
    // Admit the same 600000-unit compute budget as custody minting with no priority-price instruction.
    private static final byte[] COMPUTE_LIMIT = ByteBuffer.allocate(5).order(ByteOrder.LITTLE_ENDIAN)
            .put((byte) 2).putInt(600_000).array();
    private static final byte[] CLAIM_IX = discriminator("global:claim_blind_box");
    private static final byte[] CLAIM_ACCOUNT = discriminator("account:BlindBoxClaimReceipt");
    private static final byte[] ITEM_ACCOUNT = discriminator("account:ItemRecord");
    private static final byte[] CLAIM_EVENT = discriminator("event:BlindBoxClaimed");

    // Metaplex 兼容的 UTF-8 上限与单次恢复候选数量。 / Metaplex UTF-8 limits and bounded history recovery.
    private static final int NAME_BYTES = 32;
    private static final int URI_BYTES = 200;
    private static final int RECOVERY_LIMIT = 20;

    /** 付款与领取共享的链访问及协签能力。 / Chain access and co-signing shared with payment. */
    private final SolanaBlindBoxChainGateway chain;
    /** 编码公开 NFT 元数据。 / Encoder for public NFT metadata. */
    private final JsonMapper json;

    /** @param chain 复用钱包协签和会话网络的付款网关 / payment gateway supplying network access and co-signing
     *  @param json 应用 JSON 编码器 / application JSON mapper */
    SolanaBlindBoxClaimGateway(SolanaBlindBoxChainGateway chain, JsonMapper json) {
        this.chain = chain;
        this.json = json;
    }

    /**
     * 为已付款并揭晓奖品的订单生成等待买家签名的领取交易。
     * Prepares a buyer-signed claim for a paid order with a revealed prize.
     * @param subject 固定订单、实物和 Mint / immutable order, selected item and mint
     * @return Phantom 领取页面使用的部分签名交易 / the partially signed transaction shown on the Phantom claim page
     */
    ClaimTransaction prepare(ClaimSubject subject) {
        var scope = scope(subject);
        var terms = subject.payment().terms();
        chain.verifyTestNetwork(terms.network());
        var bank = chain.accounts(terms.network(), "confirmed", null, scope.stateAddresses());
        verifyReceipt(bank.values().path(1), subject.payment());
        if (checkClaimRecords(bank.values(), scope)) {
            throw new BlindBoxException(HttpStatus.CONFLICT, "BLIND_BOX_STATUS_CONFLICT", "领取已提交，请查询链上确认状态。");
        }

        String authority = marketAuthorizer(bank.values().path(0), terms.programId());
        var metas = claimAccounts(scope, authority);
        if (metas.stream().map(AccountMeta::address).distinct().count() != metas.size()) {
            throw unavailable();
        }
        var latest = chain.query(terms.network(), "getLatestBlockhash", List.of(Map.of(
                "commitment", "confirmed", "minContextSlot", bank.slot())));
        BigInteger slot = contextualSlot(latest, bank.slot());
        var value = latest.path("value");
        String blockhash = value.path("blockhash").asString("");
        if (!SolanaWalletUtil.isAddress(blockhash)) {
            throw unavailable();
        }

        var compute = new Instruction(COMPUTE_PROGRAM, List.of(), COMPUTE_LIMIT);
        var claim = new Instruction(terms.programId(), metas, scope.instructionData());
        BigInteger height = unsigned(value.path("lastValidBlockHeight"));
        try {
            byte[] message = SolanaWireUtil.legacyMessage(scope.buyer(), blockhash, List.of(compute, claim));
            String signed = chain.coSign(terms.network(), authority, message);
            preview(terms.network(), signed, slot);
            return new ClaimTransaction(signed, height.toString(), subject.itemId(), scope.buyer(), scope.item(), scope.mint());
        } catch (IllegalArgumentException tooLargeOrMalformed) {
            // 交易大小受 Solana 单包限制，格式超限返回可展示错误。
            // The legacy transaction must fit one Solana packet; report malformed or oversized wire data safely.
            throw unavailable();
        }
    }

    /**
     * 按指定签名或唯一领取凭证恢复最终铸造。
     * Recovers the finalized mint by a supplied signature or the unique claim receipt.
     * @param subject 固定订单、实物和钱包 / fixed order, prize and wallet
     * @param signature 可空的链上交易定位线索 / optional chain signature used as a lookup hint
     * @return 已最终确认的领奖证据，未提交时为空 / finalized claim proof, or empty if none was submitted
     */
    Optional<FinalizedClaim> find(ClaimSubject subject, String signature) {
        if (signature != null && !SolanaWalletUtil.isTransactionSignature(signature)) {
            throw mismatch();
        }
        var scope = scope(subject);
        var terms = subject.payment().terms();
        chain.verifyTestNetwork(terms.network());
        var bank = chain.accounts(terms.network(), "finalized", null, scope.stateAddresses());
        verifyReceipt(bank.values().path(1), subject.payment());
        boolean hasClaim = checkClaimRecords(bank.values(), scope);

        BlindBoxException rejectedHint = null;
        if (signature != null) {
            try {
                var found = verifyTransaction(subject, scope, bank, signature);
                if (found.isPresent()) {
                    return found;
                }
            } catch (BlindBoxException failure) {
                // 已有成功凭证时以真实链上交易恢复，失败的客户端别名不能覆盖结果。
                // An existing receipt recovers its real transaction; a bad client hint cannot overwrite completion.
                if (!hasClaim || failure.status() != HttpStatus.UNPROCESSABLE_CONTENT) {
                    throw failure;
                }
                rejectedHint = failure;
            }
        }
        if (!hasClaim) {
            return Optional.empty();
        }

        var history = chain.query(terms.network(), "getSignaturesForAddress", List.of(scope.claim(), Map.of(
                "commitment", "finalized", "limit", RECOVERY_LIMIT, "minContextSlot", bank.slot())));
        if (!history.isArray()) {
            throw unavailable();
        }
        for (JsonNode entry : history) {
            String candidate = entry.path("signature").asString("");
            if (!entry.path("err").isNull() || !SolanaWalletUtil.isTransactionSignature(candidate) || candidate.equals(signature)) {
                continue;
            }
            try {
                var found = verifyTransaction(subject, scope, bank, candidate);
                if (found.isPresent()) {
                    return found;
                }
            } catch (BlindBoxException unverified) {
                if (unverified.status() != HttpStatus.UNPROCESSABLE_CONTENT) {
                    throw unverified;
                }
            }
        }
        if (rejectedHint != null) {
            // 已有领取凭证却无法查到历史时，保留恢复状态，避免写入误导性的失败状态。
            // When a claim exists but history cannot be verified, leave it recoverable instead of recording failure.
            if ("BLIND_BOX_TRANSACTION_MISMATCH".equals(rejectedHint.response().code())) {
                throw rejectedHint;
            }
        }
        throw unavailable();
    }

    /**
     * 只接受买家与后端正确签名的领取交易及该笔交易中实际铸造到账的 NFT。
     * Accepts only a buyer-and-backend authorized claim that actually delivers the NFT in that transaction.
     * @param subject 原订单及实物 / original order and item
     * @param scope 已校验的链上地址与指令参数 / validated addresses and instruction data
     * @param snapshot 已读取的最终账户视图 / currently loaded finalized account view
     * @param signature 最终交易的签名 / signature of the finalized transaction
     * @return 链上证明或尚未最终确认 / chain proof or empty while finality is unavailable
     */
    private Optional<FinalizedClaim> verifyTransaction(ClaimSubject subject, Scope scope,
                                                       SolanaBlindBoxChainGateway.AccountView snapshot, String signature) {
        var terms = subject.payment().terms();
        // 使用原始 JSON 消息核对 Compute Budget 的精确二进制和交易账户权限。
        // Read the raw JSON message to check exact compute-budget data and the message account privileges.
        var response = chain.query(terms.network(), "getTransaction", List.of(signature,
                Map.of("commitment", "finalized", "encoding", "json", "maxSupportedTransactionVersion", 0)));
        if (response.isNull()) {
            return Optional.empty();
        }
        var envelope = response.path("transaction");
        var signatures = envelope.path("signatures");
        var message = envelope.path("message");
        var meta = response.path("meta");
        if (!"legacy".equals(response.path("version").asString("legacy")) || !meta.has("err")
                || !signatures.isArray() || signatures.size() != 2 || !signature.equals(signatures.path(0).asString(""))
                || !SolanaWalletUtil.isTransactionSignature(signatures.path(1).asString(""))) {
            throw mismatch();
        }

        BigInteger slot = unsigned(response.path("slot"));
        var bank = snapshot.slot().compareTo(slot) >= 0 ? snapshot
                : chain.accounts(terms.network(), "finalized", slot, scope.stateAddresses());
        var accounts = bank.values();
        String authority = marketAuthorizer(accounts.path(0), terms.programId());
        if (!matchesMessage(message, scope, claimAccounts(scope, authority))) {
            throw mismatch();
        }
        verifyReceipt(accounts.path(1), subject.payment());
        boolean hasClaim = checkClaimRecords(accounts, scope);
        if (!meta.path("err").isNull()) {
            if (hasClaim) {
                // 当前成功凭证覆盖旧失败尝试，调用方稍后可按凭证恢复结果。
                // The successful receipt supersedes the old failed attempt and remains recoverable.
                return Optional.empty();
            }
            throw new BlindBoxException(HttpStatus.UNPROCESSABLE_CONTENT, "BLIND_BOX_TRANSACTION_FAILED",
                    "这笔 NFT 领取交易执行失败，请重新准备并签名领取。");
        }
        if (!hasClaim) {
            // 不接受与最终账户状态矛盾的成功结果。 / Do not accept a success that conflicts with finalized account state.
            throw unavailable();
        }
        if (!matchesEvent(meta.path("logMessages"), terms.programId(), scope.eventData())
                || !creditedBuyer(meta.path("postTokenBalances"), message.path("accountKeys"), scope)) {
            throw mismatch();
        }
        var time = response.path("blockTime");
        OffsetDateTime confirmedAt = time.isNull() || time.isMissingNode() ? null
                : OffsetDateTime.ofInstant(Instant.ofEpochSecond(unsigned(time).longValueExact()), ZoneOffset.UTC);
        // 一条 Trove 领取指令只发一次领取事件，投影序号固定为 0。
        // The sole Trove claim instruction emits one claim event at projection index zero.
        var event = new Event(terms.network(), terms.programId(), signature, 0, slot, confirmedAt);
        return Optional.of(new FinalizedClaim(terms.orderId(), subject.itemId(), scope.payment(), scope.buyer(),
                scope.item(), scope.mint(), scope.collection(), event));
    }

    /**
     * 校验同一份银行视图中只能同时存在或同时缺少两份永久记录。
     * Checks that both permanent records either match together or are absent in the same bank view.
     * @param accounts 有序市场、付款凭证、领取凭证和实物账户 / ordered market, payment, claim and item accounts
     * @param scope 预期原始账户字节 / expected account bytes
     * @return 两份登记均已链上建立时为真 / true when both permanent records have been initialized
     */
    private static boolean checkClaimRecords(JsonNode accounts, Scope scope) {
        var claim = accounts.path(2);
        var item = accounts.path(3);
        if (uninitialized(claim) && uninitialized(item)) {
            return false;
        }
        if (!Arrays.equals(accountBytes(claim, scope.program()), scope.claimData())
                || !Arrays.equals(accountBytes(item, scope.program()), scope.itemData())) {
            throw mismatch();
        }
        return true;
    }

    /**
     * 核对编译后的两条顶层指令、地址表、签名人及账户写权限。
     * Verifies both compiled top-level instructions, address table, signers, and write privileges.
     * @param message RPC 原始传统交易消息 / raw legacy transaction message
     * @param scope 预期程序及领取参数 / expected program and claim arguments
     * @param expected 领取账户及精确权限 / claim accounts and exact privileges
     * @return 交易与本次授权完全一致时为真 / true when the message matches this authorization
     */
    private static boolean matchesMessage(JsonNode message, Scope scope, List<AccountMeta> expected) {
        var keys = message.path("accountKeys");
        var header = message.path("header");
        var instructions = message.path("instructions");
        // 领取账户之外只允许两个程序键。钱包及授权人固定为前两位签名人。
        // Apart from the claim accounts, admit just the two program keys with buyer and authority first.
        int readonlyUnsigned = Math.toIntExact(expected.stream().filter(meta -> !meta.signer() && !meta.writable()).count()) + 2;
        if (!keys.isArray() || keys.size() != expected.size() + 2
                || header.path("numRequiredSignatures").asInt(-1) != 2
                || header.path("numReadonlySignedAccounts").asInt(-1) != 1
                || header.path("numReadonlyUnsignedAccounts").asInt(-1) != readonlyUnsigned
                || !scope.buyer().equals(keys.path(0).asString(""))
                || !expected.get(2).address().equals(keys.path(1).asString(""))
                || !instructions.isArray() || instructions.size() != 2) {
            return false;
        }
        if (!matchesInstruction(instructions.path(0), keys, COMPUTE_PROGRAM, COMPUTE_LIMIT, List.of())
                || !matchesInstruction(instructions.path(1), keys, scope.program(), scope.instructionData(), expected)) {
            return false;
        }
        int readonlyStart = keys.size() - readonlyUnsigned;
        for (int index = 2; index < keys.size(); index++) {
            String address = keys.path(index).asString("");
            if (index < readonlyStart && expected.stream().noneMatch(
                    meta -> !meta.signer() && meta.writable() && meta.address().equals(address))) {
                return false;
            }
        }
        return true;
    }

    /**
     * 校验编译指令的程序位置、二进制参数和有序账户。
     * Verifies the compiled instruction's program index, bytes and ordered accounts.
     * @param instruction 传统消息中的编译指令 / compiled legacy message instruction
     * @param keys 传统消息的地址表 / legacy message key list
     * @param program 预期程序 / expected program
     * @param data 预期 Anchor 参数或计算单元预算 / expected Anchor payload or compute budget
     * @param expected 预期有序账户 / ordered expected accounts
     * @return 指令匹配时为真 / true if the instruction matches
     */
    private static boolean matchesInstruction(JsonNode instruction, JsonNode keys, String program, byte[] data,
                                              List<AccountMeta> expected) {
        var indices = instruction.path("accounts");
        if (!program.equals(keys.path(instruction.path("programIdIndex").asInt(-1)).asString(""))
                || !indices.isArray() || indices.size() != expected.size()) {
            return false;
        }
        try {
            if (!Arrays.equals(data, SolanaWireUtil.decodeBase58(instruction.path("data").asString("")))) {
                return false;
            }
        } catch (IllegalArgumentException malformed) {
            return false;
        }
        for (int index = 0; index < expected.size(); index++) {
            if (!expected.get(index).address().equals(keys.path(indices.path(index).asInt(-1)).asString(""))) {
                return false;
            }
        }
        return true;
    }

    /** @param balances 同一交易产生的代币后置余额 / transaction's own token post-state balances
     *  @param keys 原始消息账户列表 / raw message account keys
     *  @param scope 预期 NFT 和标准关联账户 / expected NFT and canonical associated token account
     *  @return 买家关联账户恰好收到一枚该 NFT 时为真 / true if the buyer ATA received exactly one of this NFT */
    private static boolean creditedBuyer(JsonNode balances, JsonNode keys, Scope scope) {
        int matches = 0;
        for (JsonNode balance : balances) {
            if (!scope.ata().equals(keys.path(balance.path("accountIndex").asInt(-1)).asString(""))) {
                continue;
            }
            var units = balance.path("uiTokenAmount");
            if (!scope.mint().equals(balance.path("mint").asString(""))
                    || !scope.buyer().equals(balance.path("owner").asString(""))
                    || !TOKEN_PROGRAM.equals(balance.path("programId").asString(""))
                    || !"1".equals(units.path("amount").asString("")) || units.path("decimals").asInt(-1) != 0) {
                return false;
            }
            matches++;
        }
        return matches == 1;
    }


    /**
     * 从已付款订单和奖品构造唯一的领取账户、实物和事件布局。
     * Derives the unique claim accounts, item record, and event layout from the paid order and prize.
     * @param subject 订单付款与揭晓实物 / paid order and revealed physical prize
     * @return 两次 RPC 和交易共用的固定作用域 / canonical scope shared across RPC and transaction verification
     */
    private Scope scope(ClaimSubject subject) {
        var paid = chain.addresses(subject.payment());
        var terms = subject.payment().terms();
        byte[] orderId = uuid(terms.orderId());
        byte[] itemId = uuid(subject.itemId());
        String program = terms.programId();
        String buyer = terms.buyerWallet();
        String claim = findProgramAddress(program, utf8("blind_box_claim"), orderId);
        String item = findProgramAddress(program, utf8("item"), itemId);
        String mint = findProgramAddress(program, utf8("mint"), itemId);
        String collection = findProgramAddress(program, utf8("collection"));
        if (!item.equals(subject.itemRecordAddress()) || !mint.equals(subject.expectedMintAddress())
                || !collection.equals(subject.collectionMintAddress())) {
            throw mismatch();
        }
        String ata = findProgramAddress(ATA_PROGRAM, decodeAddress(buyer), decodeAddress(TOKEN_PROGRAM), decodeAddress(mint));
        String payment = paid.receipt();
        byte[] claimData = join(CLAIM_ACCOUNT, orderId, itemId, decodeAddress(payment), decodeAddress(buyer), decodeAddress(mint));
        byte[] itemData = join(ITEM_ACCOUNT, itemId, decodeAddress(mint), decodeAddress(buyer), decodeAddress(collection));
        byte[] eventData = join(CLAIM_EVENT, orderId, itemId, decodeAddress(payment), decodeAddress(buyer),
                decodeAddress(item), decodeAddress(mint), decodeAddress(collection), decodeAddress(claim));
        return new Scope(program, paid.market(), buyer, payment, claim, item, mint, ata, collection,
                claimData, itemData, eventData, instructionData(subject.title(), orderId, itemId));
    }

    /**
     * 按 Anchor 定义列出领取所需的账户和精确权限。
     * Lists ordered account metas and exact privileges from the Anchor claim ABI.
     * @param scope 固定领取账户 / canonical claim accounts
     * @param authority 市场配置中的协签人 / market-configured cosigner
     * @return 用于构建和核验领取消息的账户表 / the account metas used to construct and verify a claim message
     */
    private static List<AccountMeta> claimAccounts(Scope scope, String authority) {
        return List.of(
                new AccountMeta(scope.config(), false, false),
                new AccountMeta(scope.buyer(), true, true),
                new AccountMeta(authority, true, false),
                new AccountMeta(scope.payment(), false, false),
                new AccountMeta(scope.claim(), false, true),
                new AccountMeta(scope.item(), false, true),
                new AccountMeta(scope.mint(), false, true),
                new AccountMeta(scope.ata(), false, true),
                new AccountMeta(metadataPda(scope.mint(), false), false, true),
                new AccountMeta(metadataPda(scope.mint(), true), false, true),
                new AccountMeta(scope.collection(), false, false),
                new AccountMeta(metadataPda(scope.collection(), false), false, true),
                new AccountMeta(metadataPda(scope.collection(), true), false, false),
                new AccountMeta(METADATA_PROGRAM, false, false),
                new AccountMeta(TOKEN_PROGRAM, false, false),
                new AccountMeta(ATA_PROGRAM, false, false),
                new AccountMeta(SYSTEM_PROGRAM, false, false),
                new AccountMeta(RENT_SYSVAR, false, false)
        );
    }

    /**
     * 推导 NFT 或系列的 Metaplex 元数据和主版 PDA。
     * Derives the Metaplex metadata or master edition PDA for an NFT or collection mint.
     * @param mint 铸币地址 / mint address
     * @param edition 是否为主版 PDA / whether to derive the master edition PDA
     * @return 标准 Metaplex PDA / standard Metaplex PDA
     */
    private static String metadataPda(String mint, boolean edition) {
        byte[] prefix = utf8("metadata");
        byte[] program = decodeAddress(METADATA_PROGRAM);
        byte[] key = decodeAddress(mint);
        return edition ? findProgramAddress(METADATA_PROGRAM, prefix, program, key, utf8("edition"))
                : findProgramAddress(METADATA_PROGRAM, prefix, program, key);
    }

    /**
     * 按 Anchor Borsh 布局编码公开名称和内嵌元数据。
     * Encodes the public name and self-contained metadata in Anchor Borsh order.
     * @param title 奖品公开标题 / public prize title
     * @param orderId 订单 UUID 字节 / order UUID bytes
     * @param itemId 实物 UUID 字节 / item UUID bytes
     * @return 含 Anchor 标识的领取指令字节 / claim instruction bytes including the Anchor discriminator
     */
    private byte[] instructionData(String title, byte[] orderId, byte[] itemId) {
        String name = metadataName(title);
        // 固定公开字段顺序，使预览和确认能从同一份标题重新推导授权交易。
        // Fix public field order so preparation and confirmation independently derive the same message data.
        Map<String, String> metadata = new LinkedHashMap<>();
        metadata.put("name", name);
        metadata.put("symbol", "TROVE");
        String uri = "data:application/json;base64," + Base64.getEncoder().encodeToString(
                utf8(json.writeValueAsString(metadata)));
        byte[] uriBytes = utf8(uri);
        if (uriBytes.length > URI_BYTES) {
            throw unavailable();
        }
        return join(CLAIM_IX, orderId, itemId, borshString(utf8(name)), borshString(uriBytes));
    }

    /**
     * 编码无符号长度及实际 UTF-8 内容。
     * Encodes an unsigned Borsh byte length followed by its UTF-8 contents.
     * @param bytes 字符串 UTF-8 内容 / UTF-8 string data
     * @return 小端长度前缀及内容 / little-endian length prefix and content
     */
    private static byte[] borshString(byte[] bytes) {
        return ByteBuffer.allocate(Integer.BYTES + bytes.length).order(ByteOrder.LITTLE_ENDIAN)
                .putInt(bytes.length).put(bytes).array();
    }

    /**
     * 生成不截断字符并符合 Metaplex 长度限制的奖品名称。
     * Produces a prize name within the Metaplex byte limit without splitting Unicode code points.
     * @param title 奖品公开标题 / public prize title
     * @return 合法的链上名称 / valid on-chain name
     */
    private static String metadataName(String title) {
        if (title == null || title.isBlank()) {
            throw unavailable();
        }
        String stripped = title.strip();
        int end = 0;
        int bytes = 0;
        while (end < stripped.length()) {
            int codePoint = stripped.codePointAt(end);
            int next = end + Character.charCount(codePoint);
            bytes += utf8(stripped.substring(end, next)).length;
            if (bytes > NAME_BYTES) {
                break;
            }
            end = next;
        }
        return stripped.substring(0, end);
    }

    /**
     * 对待签交易执行只读模拟，提前识别测试 SOL 与目标部署条件。
     * Simulates the pending signature wire to check test SOL and deployment prerequisites.
     * @param network 订单固定的 Solana 测试网络 / fixed order test cluster
     * @param signed 已有协签、等待买家签名的交易 / partially co-signed transaction
     * @param slot 最低可信模拟上下文 / minimum acceptable simulation context
     */
    private void preview(String network, String signed, BigInteger slot) {
        var simulation = chain.query(network, "simulateTransaction", List.of(signed, Map.of(
                "commitment", "confirmed", "encoding", "base64", "sigVerify", false, "minContextSlot", slot)));
        contextualSlot(simulation, slot);
        var value = simulation.path("value");
        if (!value.has("err")) {
            throw unavailable();
        }
        var err = value.path("err");
        if (err.isNull()) {
            return;
        }
        var error = err.toString();
        if (error.contains("InsufficientFundsForFee") || error.contains("InsufficientFundsForRent")
                || value.path("logs").toString().contains("insufficient lamports")) {
            throw new BlindBoxException(HttpStatus.UNPROCESSABLE_CONTENT, "BLIND_BOX_INSUFFICIENT_SOL",
                    "测试 SOL 不足，无法为 NFT 领取支付账户租金和网络手续费。");
        }
        throw unavailable();
    }

    /** @return 链不可用或当前部署不支持领取 / chain unavailable or claim unsupported by this deployment */
    private static BlindBoxException unavailable() {
        return new BlindBoxException(HttpStatus.SERVICE_UNAVAILABLE, "BLIND_BOX_CHAIN_UNAVAILABLE",
                "盲盒 NFT 领取暂时无法核验，请稍后重试。");
    }

    /** @return 交易不属于当前订单或奖品 / transaction does not belong to the current order or prize */
    private static BlindBoxException mismatch() {
        return new BlindBoxException(HttpStatus.UNPROCESSABLE_CONTENT, "BLIND_BOX_TRANSACTION_MISMATCH",
                "这笔 NFT 领取交易与当前订单或奖品不匹配。");
    }

    /**
     * 同一订单的规范地址、永久账户和交易证明。
     * Canonical addresses, permanent account layouts, and transaction evidence for one order.
     * @param program 领取程序 / claim program
     * @param config 市场配置地址 / market configuration address
     * @param buyer 唯一领取钱包 / authorized recipient wallet
     * @param payment 付款凭证地址 / payment receipt address
     * @param claim 领取凭证地址 / claim receipt address
     * @param item 实物登记地址 / item record address
     * @param mint 固定 NFT mint / deterministic NFT mint
     * @param ata 买家关联账户 / buyer associated token account
     * @param collection 系列 mint / collection mint
     * @param claimData 完整领取账户字节 / complete claim account bytes
     * @param itemData 完整实物账户字节 / complete item account bytes
     * @param eventData 完整 Anchor 事件字节 / complete Anchor event bytes
     * @param instructionData 包含公开元数据的指令字节 / instruction bytes with public metadata
     */
    private record Scope(String program, String config, String buyer, String payment, String claim, String item, String mint,
                         String ata, String collection, byte[] claimData, byte[] itemData, byte[] eventData,
                         byte[] instructionData) {

        /** @return 单次 RPC 读取的有序市场和证明账户 / ordered market and proof accounts read in a single RPC call */
        private List<String> stateAddresses() {
            return List.of(config, payment, claim, item);
        }
    }
}
