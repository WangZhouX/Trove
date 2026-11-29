package io.trove.backend.service.impl;

import io.trove.backend.api.ListingException;
import io.trove.backend.api.ListingException.Error;
import io.trove.backend.service.ListingChainGateway;
import io.trove.backend.utils.SolanaWalletUtil;
import io.trove.backend.utils.SolanaWireUtil;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.math.BigInteger;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * 从固定网络的 Solana 节点验证最终确认的挂售和 NFT 托管凭证。
 * Verifies a finalized listing and its NFT escrow proof against the configured Solana cluster.
 */
@Component
final class SolanaListingChainGateway implements ListingChainGateway {

    // 固定的标准 SPL 程序和 Anchor 布局。挂单序号从 1 开始，初始报价版本为 0。
    // Fixed classic SPL programs and Anchor layouts. Listing numbering begins at 1 and quote revision at 0.
    private static final String TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    private static final String ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
    private static final String SYSTEM_PROGRAM = "11111111111111111111111111111111";
    private static final long INITIAL_REVISION = 0;
    private static final int LIST_IX_BYTES = 32;
    private static final int RELIST_IX_BYTES = 40;
    private static final int LISTING_BYTES = 145;
    private static final int LISTING_IDENTITY_BYTES = 128;
    private static final int OPEN_EVENT_BYTES = 176;
    private static final byte[] LIST_IX = discriminator("global:list_item");
    private static final byte[] RELIST_IX = discriminator("global:relist_item");

    // 无签名恢复的 RPC 预算。历史过长时可直接提交开单签名。
    // Bound RPC work for recovery without a signature. Longer histories can use the opening signature.
    private static final int RECOVERY_PAGE_SIZE = 100;
    private static final int RECOVERY_PAGES = 5;
    private static final byte[] LISTING_ACCOUNT = discriminator("account:Listing");
    private static final byte[] LISTING_EVENT = discriminator("event:ListingOpened");

    // 每个会话网络使用其 RPC 和已部署的 Trove 程序地址。
    // Each session network uses its configured RPC and deployed Trove program.
    private final Map<String, Cluster> clusters;
    private final JsonMapper json;
    private final HttpClient client;

    /**
     * 构建只读 RPC 网关，复用应用 JSON 映射和 HTTP 连接。
     * Builds a read-only RPC gateway using the application's JSON mapper and reusable HTTP connections.
     *
     * @param json 应用 JSON 映射器 / application JSON mapper
     * @param devnetRpc 服务端 Devnet RPC / backend Devnet RPC
     * @param localnetRpc 服务端 Localnet RPC / backend Localnet RPC
     * @param devnetProgram Devnet 部署的程序 / program deployed on Devnet
     * @param localnetProgram Localnet 部署的程序 / program deployed on Localnet
     */
    SolanaListingChainGateway(JsonMapper json,
                             @Value("${trove.solana.devnet-rpc-url}") URI devnetRpc,
                             @Value("${trove.solana.localnet-rpc-url}") URI localnetRpc,
                             @Value("${trove.solana.devnet-trove-program-id:}") String devnetProgram,
                             @Value("${trove.solana.localnet-trove-program-id:}") String localnetProgram) {
        this.json = json;
        this.client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
        this.clusters = Map.of("devnet", new Cluster(devnetRpc, devnetProgram),
                "localnet", new Cluster(localnetRpc, localnetProgram));
    }

    /** {@inheritDoc} */
    @Override
    public Optional<FinalizedListing> findFinalized(Subject subject, String signature) {
        Cluster cluster = clusterFor(subject.network());
        try {
            ListingAddresses addresses = addresses(cluster.program(), subject);
            if (signature != null) {
                if (!SolanaWalletUtil.isTransactionSignature(signature)) {
                    throw mismatch();
                }
                return findTransaction(cluster, subject, addresses, signature);
            }

            // 浏览器丢失签名时，通过由实物编号派生的挂单定位交易。
            // When the browser loses the signature, recover the transaction by the item's derived listing.
            JsonNode account = listingAccount(cluster, addresses.listing(), null);
            if (account.isNull() || (SYSTEM_PROGRAM.equals(account.path("owner").asString(""))
                    && "".equals(account.path("data").path(0).asString("-")))) {
                return Optional.empty();
            }
            if (!cluster.program().equals(account.path("owner").asString(""))) {
                throw mismatch();
            }

            return recoverOpening(cluster, subject, addresses);
        } catch (IllegalArgumentException | JacksonException exception) {
            throw unavailable();
        }
    }

    /**
     * 按挂单地址查找签名丢失的开单交易，翻页时保留同一挂单约束。
     * Recovers an opening transaction with an unavailable signature, retaining the listing scope when paging.
     *
     * @param cluster 当前网络 / active cluster
     * @param subject 待核验的挂单、卖家和实物 / listing, seller and item to verify
     * @param addresses 派生的挂单与托管地址 / derived listing and escrow addresses
     * @return 已核对的开单交易 / verified opening transaction
     */
    private Optional<FinalizedListing> recoverOpening(Cluster cluster, Subject subject, ListingAddresses addresses) {
        // 开单是该 PDA 最早的成功交易。先收集地址历史，再从旧到新核对，避免逐笔读取后续改价。
        // Opening is the first successful operation on the PDA. Collect the address history, then verify oldest first.
        Deque<String> candidates = new ArrayDeque<>();
        String before = null;
        for (int count = 0; count < RECOVERY_PAGES; count++) {
            var options = before == null
                    ? Map.of("commitment", "finalized", "limit", RECOVERY_PAGE_SIZE)
                    : Map.of("commitment", "finalized", "limit", RECOVERY_PAGE_SIZE, "before", before);
            var page = rpc(cluster, "getSignaturesForAddress", List.of(addresses.listing(), options));
            if (!page.isArray()) {
                throw unavailable();
            }
            for (JsonNode receipt : page) {
                String candidate = receipt.path("signature").asString("");
                if (!SolanaWalletUtil.isTransactionSignature(candidate)) {
                    throw unavailable();
                }
                if (receipt.path("err").isNull()) {
                    candidates.addFirst(candidate);
                }
            }
            if (page.size() < RECOVERY_PAGE_SIZE) {
                break;
            }
            String next = page.path(RECOVERY_PAGE_SIZE - 1).path("signature").asString("");
            if (next.equals(before) || count + 1 == RECOVERY_PAGES) {
                throw unavailable();
            }
            before = next;
        }
        for (String candidate : candidates) {
            try {
                var proof = findTransaction(cluster, subject, addresses, candidate);
                if (proof.isPresent()) {
                    return proof;
                }
            } catch (ListingException exception) {
                if (exception.error() != Error.LISTING_TRANSACTION_MISMATCH) {
                    throw exception;
                }
            }
        }
        throw mismatch();
    }

    /**
     * 核对已最终确认的链上签名、挂售指令、卖家、托管账户余额和事件。
     * Checks a finalized signature, listing instruction, seller, escrow token balances, and event.
     *
     * @param cluster 当前会话对应的网络 / cluster bound to the session
     * @param subject 要确认的实物和签名钱包 / item and signing wallet being confirmed
     * @param addresses 本单预计的链上账户 / expected on-chain addresses
     * @param signature 待验证的 Base58 交易签名 / Base58 signature to verify
     * @return 最终确认凭证或尚不可见的交易 / verified proof, or empty until finality
     */
    private Optional<FinalizedListing> findTransaction(Cluster cluster, Subject subject,
                                                      ListingAddresses addresses, String signature) {
        JsonNode result = rpc(cluster, "getTransaction", List.of(signature,
                Map.of("encoding", "jsonParsed", "commitment", "finalized", "maxSupportedTransactionVersion", 0)));
        if (result.isNull()) {
            return Optional.empty();
        }

        // 从同一交易读取指令、签名人和余额，按已计划的挂售账户顺序交叉核对。
        // Cross-check instruction, signer and balances from the same transaction against the listing account order.
        JsonNode tx = result.path("transaction");
        JsonNode message = tx.path("message");
        JsonNode keys = message.path("accountKeys");
        JsonNode meta = result.path("meta");
        if (!signature.equals(tx.path("signatures").path(0).asString(""))
                || !subject.sellerWallet().equals(keys.path(0).path("pubkey").asString(""))
                || !keys.path(0).path("signer").asBoolean(false) || !meta.has("err")) {
            throw mismatch();
        }
        ListingInstruction instruction = exactInstruction(cluster.program(), message, subject, addresses);
        if (!meta.path("err").isNull()) {
            throw new ListingException(Error.LISTING_TRANSACTION_FAILED);
        }

        // 用历史事件和余额核对开单报价与托管。挂单可能已改价或结束，当前状态只用于确认不可变身份。
        // Check the original price and custody against historical event and balances. Current state verifies immutable identity only.
        long slot = nonnegativeLong(result.path("slot"));
        JsonNode account = listingAccount(cluster, addresses.listing(), slot);
        if (account.isNull()) {
            throw unavailable();
        }
        byte[] expectedListing = listingIdentityBytes(addresses, subject);
        byte[] expectedEvent = eventBytes(addresses, subject, instruction.price());
        if (!matchesAccount(account, cluster.program(), expectedListing)
                || !matchesEvent(meta.path("logMessages"), cluster.program(), expectedEvent)
                || !hasBalance(meta.path("preTokenBalances"), keys, instruction.source(), subject.sellerWallet(),
                subject.mintAddress(), "1")
                || !hasBalance(meta.path("postTokenBalances"), keys, instruction.source(), subject.sellerWallet(),
                subject.mintAddress(), "0")
                || !hasBalance(meta.path("postTokenBalances"), keys, addresses.escrow(), addresses.listing(),
                subject.mintAddress(), "1")) {
            throw mismatch();
        }

        JsonNode time = result.path("blockTime");
        OffsetDateTime blockTime = time.isMissingNode() || time.isNull() ? null : OffsetDateTime.ofInstant(
                Instant.ofEpochSecond(nonnegativeLong(time)), ZoneOffset.UTC);
        return Optional.of(new FinalizedListing(cluster.program(), subject.itemId(), subject.mintAddress(),
                subject.sellerWallet(), addresses.listing(), addresses.escrow(), instruction.price(),
                subject.listingNo(), BigInteger.valueOf(INITIAL_REVISION),
                signature, slot, blockTime, 0));
    }

    /**
     * 识别本次挂售的唯一顶层指令并提取卖家账户和无符号报价。
     * Identifies the single matching top-level listing instruction and extracts the seller account and unsigned price.
     *
     * @param program 配置的 Trove 程序 / configured Trove program
     * @param message JSON 解析过的交易消息 / JSON-parsed transaction message
     * @param subject 当前藏品和卖家 / current item and seller
     * @param addresses 派生出的可信地址 / canonical derived addresses
     * @return 已验证的卖家 NFT 源账户和报价 / verified seller token account and listing price
     */
    private static ListingInstruction exactInstruction(String program, JsonNode message, Subject subject,
                                                       ListingAddresses addresses) {
        // 首次挂售保留部署过的 ABI，后续挂单编码显式编号及上一笔挂单账户。
        // Keep the deployed first-listing ABI. Subsequent listings encode the number and previous listing account.
        boolean first = BigInteger.ONE.equals(subject.listingNo());
        byte[] discriminator = first ? LIST_IX : RELIST_IX;
        int instructionLength = first ? LIST_IX_BYTES : RELIST_IX_BYTES;
        ListingInstruction verified = null;
        for (JsonNode instruction : message.path("instructions")) {
            if (!program.equals(instruction.path("programId").asString(""))) {
                continue;
            }
            byte[] data = SolanaWireUtil.decodeBase58(instruction.path("data").asString(""));
            if (data.length != instructionLength || !Arrays.equals(discriminator, 0, 8, data, 0, 8)
                    || !Arrays.equals(addresses.uuid(), 0, 16, data, 8, 24)) {
                throw mismatch();
            }
            var arguments = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).position(24);
            if (!first && arguments.getLong() != subject.listingNo().longValue()) {
                throw mismatch();
            }
            JsonNode accounts = instruction.path("accounts");
            String source = accounts.path(3).asString("");
            var expected = new ArrayList<>(List.of(subject.sellerWallet(), subject.itemRecordAddress(),
                    subject.mintAddress(), source, addresses.listing(), addresses.escrow(),
                    TOKEN_PROGRAM, ATA_PROGRAM, SYSTEM_PROGRAM));
            if (!first) {
                expected.add(listingAddress(program, addresses.uuid(), subject.listingNo().subtract(BigInteger.ONE)));
            }

            // 源代币账户允许非 ATA，但其归属与余额必须在同一笔交易中通过余额凭证验证。
            // The source may be a non-ATA token account. Ownership and balance are checked in the same receipt.
            if (!accounts.isArray() || accounts.size() != expected.size() || !SolanaWalletUtil.isAddress(source)
                    || source.equals(addresses.escrow())) {
                throw mismatch();
            }
            for (int index = 0; index < expected.size(); index++) {
                if (!expected.get(index).equals(accounts.path(index).asString(""))) {
                    throw mismatch();
                }
            }
            long priceBits = arguments.getLong();
            if (verified != null) {
                throw mismatch();
            }
            verified = new ListingInstruction(source, new BigInteger(Long.toUnsignedString(priceBits)));
        }
        if (verified == null) {
            throw mismatch();
        }
        return verified;
    }

    /**
     * 在交易的标准 SPL Token 账户余额中验证归属、Mint、精度和原子余额。
     * Checks account ownership, mint, decimals and raw amount against the transaction's classic SPL balances.
     *
     * @param balances RPC 提供的交易前或交易后余额 / pre- or post-transaction RPC token balances
     * @param keys 索引对应的交易账户 / account keys referenced by balance indexes
     * @param account 预期的代币账户 / expected token account
     * @param owner 预期的代币所有者 / expected token owner
     * @param mint 当前 NFT Mint / NFT mint
     * @param tokens 预期的原子余额十进制文本 / expected raw amount in decimal
     * @return 存在匹配余额时为 true / true if the expected balance is present
     */
    static boolean hasBalance(JsonNode balances, JsonNode keys, String account, String owner, String mint,
                                      String tokens) {
        for (JsonNode balance : balances) {
            int index = balance.path("accountIndex").asInt(-1);
            JsonNode units = balance.path("uiTokenAmount");
            if (index >= 0 && account.equals(keys.path(index).path("pubkey").asString(""))
                    && owner.equals(balance.path("owner").asString("")) && mint.equals(balance.path("mint").asString(""))
                    && TOKEN_PROGRAM.equals(balance.path("programId").asString(""))
                    && tokens.equals(units.path("amount").asString("")) && units.path("decimals").asInt(-1) == 0) {
                return true;
            }
        }
        return false;
    }

    /**
     * 只接受 Trove 在顶层执行上下文发出的唯一匹配事件。
     * Accepts exactly one matching event emitted by Trove in its top-level invocation.
     *
     * @param logs RPC 返回的执行日志 / RPC execution logs
     * @param program 预期发出事件的程序 / expected event emitter
     * @param bytes 预期的原始 Anchor 事件 / expected raw Anchor event
     * @return 唯一事件匹配时为 true / true for exactly one matching event
     */
    private static boolean matchesEvent(JsonNode logs, String program, byte[] bytes) {
        String event = "Program data: " + Base64.getEncoder().encodeToString(bytes);
        Deque<String> stack = new ArrayDeque<>();
        int matches = 0;
        for (JsonNode entry : logs) {
            String line = entry.asString("");
            if (line.startsWith("Program ") && line.contains(" invoke [")) {
                stack.push(line.substring("Program ".length(), line.indexOf(" invoke [")));
            } else if (!stack.isEmpty() && (line.equals("Program " + stack.peek() + " success")
                    || line.startsWith("Program " + stack.peek() + " failed:"))) {
                stack.pop();
            } else if (stack.size() == 1 && program.equals(stack.peek()) && event.equals(line)) {
                matches++;
            }
        }
        return matches == 1;
    }

    /**
     * 构建持久挂单的不可变账户前缀。 / Builds the immutable account prefix of a persistent listing.
     *
     * @param addresses 挂单与托管地址 / listing and escrow addresses
     * @param subject 藏品、卖家和挂单编号 / item, seller and listing number
     * @return 账户判别符和不可变字段 / account discriminator and immutable fields
     */
    private static byte[] listingIdentityBytes(ListingAddresses addresses, Subject subject) {
        return ByteBuffer.allocate(LISTING_IDENTITY_BYTES).order(ByteOrder.LITTLE_ENDIAN).put(LISTING_ACCOUNT)
                .put(addresses.uuid()).put(key(subject.mintAddress())).put(key(subject.sellerWallet()))
                .put(key(addresses.escrow())).putLong(subject.listingNo().longValue()).array();
    }

    /**
     * 按 ABI 构建挂售事件的预期数据用于完整匹配。
     * Encodes the expected listing event from the ABI for an exact comparison.
     *
     * @param addresses 挂单与托管地址 / listing and escrow addresses
     * @param subject 藏品及卖家 / item and seller
     * @param price u64 lamports 报价 / price in u64 lamports
     * @return 含事件判别符的原始字节 / bytes including the event discriminator
     */
    private static byte[] eventBytes(ListingAddresses addresses, Subject subject, BigInteger price) {
        return ByteBuffer.allocate(OPEN_EVENT_BYTES).order(ByteOrder.LITTLE_ENDIAN).put(LISTING_EVENT)
                .put(addresses.uuid()).put(key(subject.mintAddress())).put(key(subject.sellerWallet()))
                .put(key(addresses.listing())).put(key(addresses.escrow())).putLong(subject.listingNo().longValue())
                .putLong(INITIAL_REVISION).putLong(price.longValue()).array();
    }

    /**
     * 验证账户的程序所有者、长度和不可变前缀。 / Checks the account's program owner, length and immutable prefix.
     *
     * @param account RPC 账户 / RPC account
     * @param program 挂单所有者程序 / listing owner program
     * @param expected 预期的 Anchor 不可变字段 / expected immutable Anchor fields
     * @return 所有者、长度和前缀均匹配时为 true / true when owner, length and prefix match
     */
    private static boolean matchesAccount(JsonNode account, String program, byte[] expected) {
        JsonNode data = account.path("data");
        if (!program.equals(account.path("owner").asString("")) || !"base64".equals(data.path(1).asString(""))) {
            return false;
        }
        byte[] stored = Base64.getDecoder().decode(data.path(0).asString(""));
        return stored.length == LISTING_BYTES
                && Arrays.equals(stored, 0, LISTING_IDENTITY_BYTES, expected, 0, LISTING_IDENTITY_BYTES);
    }

    /**
     * 由实物和挂单编号派生地址，并校验已登记的实物记录地址。
     * Derives the listing from the item and number and verifies its indexed record address.
     *
     * @param program 已部署的 Trove 程序 / deployed Trove program
     * @param subject 已索引的实物和卖家 / indexed item and seller
     * @return 当前挂单及规范托管地址 / listing and its canonical escrow addresses
     */
    private static ListingAddresses addresses(String program, Subject subject) {
        byte[] uuid = ByteBuffer.allocate(16).putLong(subject.itemId().getMostSignificantBits())
                .putLong(subject.itemId().getLeastSignificantBits()).array();
        if (!subject.itemRecordAddress().equals(SolanaWireUtil.findProgramAddress(program, utf8("item"), uuid))
                || !subject.mintAddress().equals(SolanaWireUtil.findProgramAddress(program, utf8("mint"), uuid))) {
            throw mismatch();
        }
        String listing = listingAddress(program, uuid, subject.listingNo());
        String escrow = SolanaWireUtil.findProgramAddress(ATA_PROGRAM, key(listing), key(TOKEN_PROGRAM),
                key(subject.mintAddress()));
        return new ListingAddresses(uuid, listing, escrow);
    }

    /**
     * 由实物与挂单编号派生公开挂单地址。 / Derives the public listing PDA from the item and sequence.
     *
     * @param program 当前链上的 Trove 程序 / Trove program on the target cluster
     * @param uuid 实物 UUID 的原始字节 / raw physical item UUID bytes
     * @param number 挂单 u64 编号 / u64 listing number
     * @return 派生后的挂单 PDA / derived listing PDA
     */
    private static String listingAddress(String program, byte[] uuid, BigInteger number) {
        byte[] numberSeed = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(number.longValue()).array();
        return SolanaWireUtil.findProgramAddress(program, utf8("listing"), uuid, numberSeed);
    }

    /**
     * 返回当前网络配置的 Trove 程序地址。 / Returns the Trove program configured for the active chain.
     *
     * @param network 会话网络 / session cluster
     * @return Trove 程序地址 / Trove program address
     */
    String programFor(String network) {
        return clusterFor(network).program();
    }

    /**
     * 在受信网络执行只读 RPC。 / Executes a read-only RPC on a trusted cluster.
     *
     * @param network 会话网络 / session cluster
     * @param method 只读 RPC 方法 / read-only RPC method
     * @param parameters RPC 参数 / RPC parameters
     * @return 经解析的 RPC 结果 / parsed RPC result
     */
    JsonNode query(String network, String method, List<?> parameters) {
        return rpc(clusterFor(network), method, parameters);
    }

    /**
     * 选取会话绑定的链上端点和已部署程序。 / Selects the endpoint and deployed program for the session chain.
     *
     * @param network 仅允许已配置的会话网络 / configured session chain only
     * @return 网络 RPC 与程序地址 / cluster RPC and program address
     */
    private Cluster clusterFor(String network) {
        Cluster cluster = clusters.get(network);
        if (cluster == null || !SolanaWalletUtil.isAddress(cluster.program())) {
            throw unavailable();
        }
        return cluster;
    }

    /**
     * 读取最终确认的挂单账户。如果已知交易槽，要求节点读取的上下文不早于该槽。
     * Reads finalized listing data. When the transaction slot is known, require an account context at or after that slot.
     *
     * @param cluster 配置网络 / configured cluster
     * @param address 挂单 PDA / listing PDA
     * @param slot 最低上下文槽，未知时为空 / minimum context slot, nullable for recovery
     * @return RPC 帐户值，尚未创建时为 JSON null / RPC account value, JSON null if it has not been created
     */
    private JsonNode listingAccount(Cluster cluster, String address, Long slot) {
        Map<String, Object> options = slot == null ? Map.of("encoding", "base64", "commitment", "finalized")
                : Map.of("encoding", "base64", "commitment", "finalized", "minContextSlot", slot);
        JsonNode result = rpc(cluster, "getAccountInfo", List.of(address, options));
        if (!result.has("value")) {
            throw unavailable();
        }
        return result.path("value");
    }

    /**
     * 向所选网络的固定端点发出 JSON-RPC 请求，避免暴露节点地址或原始错误。
     * Calls the configured cluster endpoint without exposing its URL or raw provider errors.
     *
     * @param cluster 当前网络 / current cluster
     * @param method RPC 方法 / RPC method
     * @param parameters RPC 参数 / RPC parameters
     * @return 标准 JSON-RPC result / standard JSON-RPC result
     */
    private JsonNode rpc(Cluster cluster, String method, List<?> parameters) {
        try {
            String payload = json.writeValueAsString(Map.of("jsonrpc", "2.0", "id", 1,
                    "method", method, "params", parameters));
            HttpRequest request = HttpRequest.newBuilder(cluster.rpc()).timeout(Duration.ofSeconds(8))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(payload)).build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) {
                throw unavailable();
            }
            JsonNode envelope = json.readTree(response.body());
            if (envelope == null || envelope.hasNonNull("error") || !envelope.has("result")) {
                throw unavailable();
            }
            return envelope.path("result");
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException | IllegalArgumentException | JacksonException exception) {
            throw unavailable();
        }
    }

    /**
     * 读取非负区块槽或 Unix 秒时间。
     * Reads a nonnegative block slot or Unix timestamp in seconds.
     *
     * @param node RPC 数字字段 / RPC numeric field
     * @return 可由 long 表示的非负整数 / nonnegative integer representable as a long
     */
    static long nonnegativeLong(JsonNode node) {
        if (!node.isIntegralNumber() || !node.canConvertToLong() || node.longValue() < 0) {
            throw unavailable();
        }
        return node.longValue();
    }

    /**
     * @param name Anchor ABI 名称 / Anchor ABI name
     * @return 8 字节判别符 / eight-byte discriminator
     */
    static byte[] discriminator(String name) {
        return Arrays.copyOf(SolanaWireUtil.sha256(utf8(name)), 8);
    }

    /**
     * @param text 字符串种子 / textual seed
     * @return UTF-8 字节 / UTF-8 bytes
     */
    static byte[] utf8(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    /**
     * @param address Base58 公钥 / Base58 public key
     * @return 原始公钥 / raw public key
     */
    private static byte[] key(String address) {
        return SolanaWireUtil.decodeAddress(address);
    }

    /** @return 可重试的链上读取错误 / retryable chain read error */
    private static ListingException unavailable() {
        return new ListingException(Error.LISTING_CHAIN_UNAVAILABLE);
    }

    /** @return 当前业务对象与交易不匹配的错误 / error for a transaction unrelated to the current subject */
    private static ListingException mismatch() {
        return new ListingException(Error.LISTING_TRANSACTION_MISMATCH);
    }

    /**
     * @param rpc 固定端点 / fixed endpoint
     * @param program 该网络的程序地址 / program address on that cluster
     */
    private record Cluster(URI rpc, String program) {}

    /**
     * @param uuid 实物 UUID 的 16 字节种子 / 16-byte physical item UUID seed
     * @param listing 挂单 PDA / listing PDA
     * @param escrow 挂单 PDA 所拥有的 NFT ATA / NFT ATA owned by the listing PDA
     */
    private record ListingAddresses(byte[] uuid, String listing, String escrow) {}

    /**
     * @param source 卖家所有的 SPL Token 账户 / seller-owned SPL Token account
     * @param price 以 lamports 表示的无符号报价 / unsigned price in lamports
     */
    private record ListingInstruction(String source, BigInteger price) {}
}
