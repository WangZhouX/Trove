package io.trove.backend.service.impl;

import io.trove.backend.api.ConsignmentMintException;
import io.trove.backend.api.ConsignmentMintException.Error;
import io.trove.backend.service.ConsignmentMintGateway;
import io.trove.backend.utils.SolanaWalletUtil;
import io.trove.backend.utils.SolanaWireUtil;
import io.trove.backend.utils.SolanaWireUtil.AccountMeta;
import io.trove.backend.utils.SolanaWireUtil.Instruction;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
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

/**
 * 组装已验收藏品的 Solana 铸造交易，并读取最终确认的铸造凭证。
 * Prepares Solana mint transactions for approved items and reads their finalized proof.
 */
@Component
final class SolanaConsignmentMintGateway implements ConsignmentMintGateway {

    // 与链上 Anchor ABI 和标准 SPL/Metaplex 程序保持一致。
    // Match the Anchor ABI and the standard SPL and Metaplex programs.
    private static final String TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    private static final String ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
    private static final String METADATA_PROGRAM = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
    private static final String SYSTEM_PROGRAM = "11111111111111111111111111111111";
    private static final String RENT_SYSVAR = "SysvarRent111111111111111111111111111111111";
    private static final String COMPUTE_PROGRAM = "ComputeBudget111111111111111111111111111111";
    private static final byte[] MINT_IX = discriminator("global:register_and_mint");
    private static final byte[] MARKET_ACCOUNT = discriminator("account:MarketConfig");
    private static final byte[] ITEM_ACCOUNT = discriminator("account:ItemRecord");
    private static final byte[] MINT_EVENT = discriminator("event:ItemMinted");
    private static final Duration RPC_TIMEOUT = Duration.ofSeconds(8);

    // 每个网络分别配置固定 RPC、程序和后端签名密钥路径。
    // Each network has a fixed RPC URL, program and backend signer keypair path.
    private final Map<String, Cluster> clusters;
    private final HttpClient client;
    private final JsonMapper json;

    /**
     * 创建 RPC 网关，启动阶段允许铸造部署配置留空。
     * Creates the RPC gateway and allows minting to remain unconfigured at startup.
     *
     * @param json 应用 JSON 映射器 / application JSON mapper
     * @param devnetRpc Devnet RPC 地址 / Devnet RPC endpoint
     * @param localnetRpc Localnet RPC 地址 / Localnet RPC endpoint
     * @param devnetProgram Devnet Trove 程序 / Devnet Trove program
     * @param localnetProgram Localnet Trove 程序 / Localnet Trove program
     * @param devnetKeypair Devnet 后端签名密钥路径 / Devnet backend signer keypair path
     * @param localnetKeypair Localnet 后端签名密钥路径 / Localnet backend signer keypair path
     */
    SolanaConsignmentMintGateway(JsonMapper json,
                                 @Value("${trove.solana.devnet-rpc-url}") URI devnetRpc,
                                 @Value("${trove.solana.localnet-rpc-url}") URI localnetRpc,
                                 @Value("${trove.solana.devnet-trove-program-id:}") String devnetProgram,
                                 @Value("${trove.solana.localnet-trove-program-id:}") String localnetProgram,
                                 @Value("${trove.solana.devnet-mint-authorizer-keypair:}") String devnetKeypair,
                                 @Value("${trove.solana.localnet-mint-authorizer-keypair:}") String localnetKeypair) {
        this.json = json;
        this.client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
        this.clusters = Map.of("devnet", new Cluster(devnetRpc, devnetProgram, devnetKeypair),
                "localnet", new Cluster(localnetRpc, localnetProgram, localnetKeypair));
    }

    /** {@inheritDoc} */
    @Override
    public PreparedMint prepare(MintSubject subject) {
        Cluster cluster = cluster(subject.network());
        try {
            MintAddresses addresses = addresses(cluster.program(), subject);
            if (itemExists(cluster, subject, addresses, "confirmed")) {
                throw new ConsignmentMintException(Error.MINT_ALREADY_ON_CHAIN);
            }

            // 市场指定的库管钱包和第二签名人必须与当前交易相同。
            // The market's warehouse wallet and second signer must match this transaction.
            byte[] key = loadKeypair(cluster.keypair());
            byte[] seed = Arrays.copyOf(key, 32);
            try {
                String authorizer = SolanaWireUtil.encodeBase58(Arrays.copyOfRange(key, 32, 64));
                verifyMarket(cluster, addresses.config(), subject.operatorWallet(), authorizer);
                JsonNode latest = rpc(cluster, "getLatestBlockhash", List.of(Map.of("commitment", "confirmed")))
                        .path("value");
                String blockhash = latest.path("blockhash").asString("");
                long lastHeight = positiveLong(latest.path("lastValidBlockHeight"));
                String name = metadataName(subject.displayTitle());
                // 把演示版公开名称写入自包含 metadata，体积符合 Token Metadata URI 上限。
                // Use self-contained public metadata for the demo within the Token Metadata URI limit.
                String metadata = json.writeValueAsString(Map.of("name", name, "symbol", "TROVE"));
                String uri = "data:application/json;base64," + Base64.getEncoder().encodeToString(utf8(metadata));
                if (utf8(uri).length > 200) {
                    throw unavailable();
                }
                byte[] data = mintData(addresses.uuid(), name, uri);
                Instruction compute = new Instruction(COMPUTE_PROGRAM, List.of(),
                        ByteBuffer.allocate(5).order(ByteOrder.LITTLE_ENDIAN).put((byte) 2).putInt(600_000).array());
                Instruction mint = new Instruction(cluster.program(),
                        mintAccounts(addresses, subject, authorizer), data);
                byte[] message = SolanaWireUtil.legacyMessage(subject.operatorWallet(), blockhash, List.of(compute, mint));
                String transaction = SolanaWireUtil.partiallySign(message, authorizer, seed);
                return new PreparedMint(addresses.mint(), addresses.item(), transaction, lastHeight);
            } finally {
                Arrays.fill(seed, (byte) 0);
                Arrays.fill(key, (byte) 0);
            }
        } catch (IllegalArgumentException | JacksonException exception) {
            throw unavailable();
        }
    }

    /** {@inheritDoc} */
    @Override
    public Optional<FinalizedMint> findFinalized(MintSubject subject, String signature) {
        Cluster cluster = cluster(subject.network());
        try {
            MintAddresses addresses = addresses(cluster.program(), subject);
            if (signature != null) {
                if (!SolanaWalletUtil.isTransactionSignature(signature)) {
                    throw mismatch();
                }
                return findTransaction(cluster, subject, addresses, signature);
            }

            // 回执丢失时，按藏品的唯一 PDA 找到创建它的交易。
            // When the wallet receipt was lost, recover its creation transaction through the unique item PDA.
            if (!itemExists(cluster, subject, addresses, "finalized")) {
                return Optional.empty();
            }
            JsonNode history = rpc(cluster, "getSignaturesForAddress",
                    List.of(addresses.item(), Map.of("commitment", "finalized", "limit", 20)));
            if (!history.isArray()) {
                throw unavailable();
            }
            for (JsonNode entry : history) {
                String candidate = entry.path("signature").asString("");
                if (!entry.path("err").isNull() || !SolanaWalletUtil.isTransactionSignature(candidate)) {
                    continue;
                }
                try {
                    Optional<FinalizedMint> found = findTransaction(cluster, subject, addresses, candidate);
                    if (found.isPresent()) {
                        return found;
                    }
                } catch (ConsignmentMintException exception) {
                    if (!Error.MINT_TRANSACTION_MISMATCH.name().equals(exception.response().code())) {
                        throw exception;
                    }
                }
            }
            throw unavailable();
        } catch (IllegalArgumentException | JacksonException exception) {
            throw unavailable();
        }
    }

    /**
     * 从最终确认交易中按预期程序、账户、事件和收款凭证核验铸造。
     * Verifies the expected program, accounts, event and token credit from a finalized transaction.
     *
     * @param cluster 固定 RPC 和程序配置 / fixed RPC and program
     * @param subject 任务标识和收款钱包 / item identity and recipient wallet
     * @param addresses 对应链上地址 / derived on-chain addresses
     * @param signature 交易签名 / transaction signature
     * @return 最终确认凭证或等待结果 / finalized proof or a pending result
     */
    private Optional<FinalizedMint> findTransaction(Cluster cluster, MintSubject subject,
                                                    MintAddresses addresses, String signature) {
        JsonNode response = rpc(cluster, "getTransaction", List.of(signature,
                Map.of("commitment", "finalized", "encoding", "json", "maxSupportedTransactionVersion", 0)));
        if (response.isNull()) {
            return Optional.empty();
        }

        JsonNode transaction = response.path("transaction");
        JsonNode message = transaction.path("message");
        JsonNode keys = message.path("accountKeys");
        JsonNode details = response.path("meta");
        if (!signature.equals(transaction.path("signatures").path(0).asString(""))
                || !subject.operatorWallet().equals(keys.path(0).asString(""))
                || !details.has("err") || !message.path("instructions").isArray()) {
            throw mismatch();
        }

        // 先校验交易确实针对当前藏品，失败的无关交易也不能当作本次失败。
        // Establish that the transaction targets this item before interpreting its success or failure.
        if (!containsMintInstruction(cluster.program(), subject, addresses, message, keys)) {
            throw mismatch();
        }
        if (!details.path("err").isNull()) {
            throw new ConsignmentMintException(Error.MINT_TRANSACTION_FAILED);
        }

        byte[] expectedEvent = bytes(MINT_EVENT, addresses.uuid(), key(addresses.mint()),
                key(subject.recipientWallet()), key(addresses.item()), key(addresses.collection()),
                key(subject.operatorWallet()));
        if (!itemExists(cluster, subject, addresses, "finalized")
                || !hasMintEvent(details.path("logMessages"), cluster.program(), expectedEvent)
                || !creditedRecipient(details.path("postTokenBalances"), keys, subject, addresses)) {
            throw mismatch();
        }

        // 前端查询依赖链上区块时间和同一交易内固定的第一个 Trove 铸造事件序号。
        // The projection uses the block timestamp and the first Trove mint event index in this transaction.
        long slot = positiveLong(response.path("slot"));
        JsonNode blockTime = response.path("blockTime");
        OffsetDateTime confirmedAt = blockTime.isNull() ? null : OffsetDateTime.ofInstant(
                Instant.ofEpochSecond(positiveLong(blockTime)), ZoneOffset.UTC);
        return Optional.of(new FinalizedMint(cluster.program(), addresses.mint(), addresses.item(),
                subject.recipientWallet(), signature, slot, confirmedAt, 0, addresses.collection()));
    }

    /**
     * 核对目标程序的顶层指令、签名人和链上衍生账户。
     * Checks the top-level instruction, signers and derived accounts for the expected program.
     *
     * @param program Trove 程序 / Trove program
     * @param subject 本次铸造对象 / requested mint subject
     * @param addresses 本次铸造的 PDA / PDAs for this mint
     * @param message RPC 原始交易消息 / raw transaction message from RPC
     * @param keys 消息的静态账户顺序 / static message account keys
     * @return 唯一匹配的指令存在时为 true / true for a single matching instruction
     */
    private static boolean containsMintInstruction(String program, MintSubject subject, MintAddresses addresses,
                                                   JsonNode message, JsonNode keys) {
        // 交易由仓库与后端两方签名，地址查询表不会参与本交易。
        // A warehouse signature and a backend signature authorize this legacy transaction.
        if (message.path("header").path("numRequiredSignatures").asInt(-1) != 2) {
            return false;
        }
        String authorizer = keys.path(1).asString("");
        if (!SolanaWalletUtil.isAddress(authorizer)) {
            return false;
        }
        List<AccountMeta> expected = mintAccounts(addresses, subject, authorizer);
        int matched = 0;
        for (JsonNode instruction : message.path("instructions")) {
            int programIndex = instruction.path("programIdIndex").asInt(-1);
            if (programIndex < 0 || !program.equals(keys.path(programIndex).asString(""))) {
                continue;
            }
            byte[] data = SolanaWireUtil.decodeBase58(instruction.path("data").asString(""));
            JsonNode accounts = instruction.path("accounts");
            if (data.length < MINT_IX.length + addresses.uuid().length
                    || !Arrays.equals(Arrays.copyOf(data, 24), bytes(MINT_IX, addresses.uuid()))
                    || !accounts.isArray() || accounts.size() != expected.size()) {
                continue;
            }
            boolean matches = true;
            for (int index = 0; index < expected.size(); index++) {
                int accountIndex = accounts.path(index).asInt(-1);
                if (accountIndex < 0 || !expected.get(index).address().equals(keys.path(accountIndex).asString(""))) {
                    matches = false;
                    break;
                }
            }
            if (matches) {
                matched++;
            }
        }
        return matched == 1;
    }

    /**
     * 在 Trove 本程序的日志上下文中寻找唯一匹配的 Anchor 事件。
     * Finds exactly one matching Anchor event in Trove's own log context.
     *
     * @param logs RPC 日志数组 / RPC log array
     * @param program 允许发出事件的程序 / program allowed to emit the event
     * @param expected 预期完整事件内容 / full expected event payload
     * @return 仅有一条匹配事件时为 true / true for exactly one matching event
     */
    private static boolean hasMintEvent(JsonNode logs, String program, byte[] expected) {
        if (!logs.isArray()) {
            return false;
        }
        Deque<String> stack = new ArrayDeque<>();
        int matched = 0;
        String eventLine = "Program data: " + Base64.getEncoder().encodeToString(expected);
        for (JsonNode value : logs) {
            String line = value.asString("");
            if (line.startsWith("Program ") && line.contains(" invoke [")) {
                stack.push(line.substring("Program ".length(), line.indexOf(" invoke [")));
            } else if (!stack.isEmpty() && (line.equals("Program " + stack.peek() + " success")
                    || line.startsWith("Program " + stack.peek() + " failed:"))) {
                stack.pop();
            } else if (stack.size() == 1 && program.equals(stack.peek()) && eventLine.equals(line)) {
                matched++;
            }
        }
        return matched == 1;
    }

    /**
     * 查找铸造后收款钱包 ATA 中恰好一枚、精度为零的对应 NFT。
     * Looks for exactly one zero-decimal NFT in the intended recipient ATA after minting.
     *
     * @param balances 交易后 SPL Token 余额 / post-transaction SPL Token balances
     * @param keys 静态账户地址 / static account keys
     * @param subject 本次铸造对象 / requested mint subject
     * @param addresses 本次铸造的地址 / derived mint addresses
     * @return 铸造当时收款账户到账时为 true / true when the recipient was credited
     */
    private static boolean creditedRecipient(JsonNode balances, JsonNode keys,
                                             MintSubject subject, MintAddresses addresses) {
        for (JsonNode balance : balances) {
            int accountIndex = balance.path("accountIndex").asInt(-1);
            JsonNode amount = balance.path("uiTokenAmount");
            if (accountIndex >= 0 && addresses.recipientAta().equals(keys.path(accountIndex).asString(""))
                    && addresses.mint().equals(balance.path("mint").asString(""))
                    && subject.recipientWallet().equals(balance.path("owner").asString(""))
                    && "1".equals(amount.path("amount").asString(""))
                    && amount.path("decimals").asInt(-1) == 0) {
                return true;
            }
        }
        return false;
    }

    /**
     * 校验链上配置中的库管和后端授权签名人。
     * Verifies the on-chain warehouse operator and backend authorizer configuration.
     *
     * @param cluster 固定 RPC 和程序 / fixed RPC and program
     * @param config 市场 PDA / market PDA
     * @param operator 当前库管地址 / current warehouse wallet
     * @param authorizer 已配置后端签名钱包 / configured backend signing wallet
     */
    private void verifyMarket(Cluster cluster, String config, String operator, String authorizer) {
        byte[] data = ownedAccountBytes(account(cluster, config, "confirmed"), cluster.program());
        if (data.length != 104 || !Arrays.equals(Arrays.copyOf(data, 8), MARKET_ACCOUNT)
                || !Arrays.equals(Arrays.copyOfRange(data, 40, 72), key(operator))
                || !Arrays.equals(Arrays.copyOfRange(data, 72, 104), key(authorizer))
                || operator.equals(authorizer)) {
            throw unavailable();
        }
    }

    /**
     * 部署配置中的公钥和 RPC 由当前会话网络选择。
     * Selects the deployment program and RPC by the session's network.
     *
     * @param network 会话网络 / session network
     * @return 当前网络配置 / configuration of the current network
     */
    private Cluster cluster(String network) {
        Cluster cluster = clusters.get(network);
        if (cluster == null || !SolanaWalletUtil.isAddress(cluster.program())) {
            throw unavailable();
        }
        return cluster;
    }

    /**
     * 使用固定节点请求 JSON-RPC，隐藏节点凭据和 RPC 原始错误。
     * Calls the configured RPC endpoint without exposing provider credentials or raw errors.
     *
     * @param cluster 配置网络 / configured network
     * @param method RPC 方法 / RPC method
     * @param params 有序请求参数 / ordered request parameters
     * @return RPC result 节点 / RPC result node
     */
    private JsonNode rpc(Cluster cluster, String method, List<?> params) {
        try {
            String body = json.writeValueAsString(Map.of("jsonrpc", "2.0", "id", 1, "method", method, "params", params));
            HttpRequest request = HttpRequest.newBuilder(cluster.rpc()).timeout(RPC_TIMEOUT)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body)).build();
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
     * 读取特定确认级别下的二进制账户。
     * Reads a binary account at the requested commitment.
     *
     * @param cluster 配置网络 / configured network
     * @param address 账户地址 / account address
     * @param commitment 确认级别 / commitment level
     * @return RPC 账户对象或 JSON null / RPC account object or JSON null
     */
    private JsonNode account(Cluster cluster, String address, String commitment) {
        JsonNode result = rpc(cluster, "getAccountInfo",
                List.of(address, Map.of("encoding", "base64", "commitment", commitment)));
        if (!result.has("value")) {
            throw unavailable();
        }
        return result.path("value");
    }

    /**
     * 从链上识别真实铸造记录，允许 Anchor 初始化预先收到租金的空系统账户。
     * Recognizes valid mint records while allowing Anchor to initialize an empty prefunded system account.
     *
     * @param cluster 配置网络 / configured network
     * @param subject 铸造对象及收款地址 / mint subject and recipient
     * @param addresses 已推导的账户 / derived addresses
     * @param commitment RPC 确认级别 / RPC commitment level
     * @return 已写入当前藏品的链上记录时为 true / true when the expected item record exists
     */
    private boolean itemExists(Cluster cluster, MintSubject subject, MintAddresses addresses, String commitment) {
        JsonNode item = account(cluster, addresses.item(), commitment);
        JsonNode data = item.path("data");
        if (item.isNull() || (SYSTEM_PROGRAM.equals(item.path("owner").asString(""))
                && "base64".equals(data.path(1).asString("")) && "".equals(data.path(0).asString("-")))) {
            return false;
        }
        byte[] itemBytes = ownedAccountBytes(item, cluster.program());
        byte[] expected = bytes(ITEM_ACCOUNT, addresses.uuid(), key(addresses.mint()),
                key(subject.recipientWallet()), key(addresses.collection()));
        if (!Arrays.equals(itemBytes, expected)) {
            throw mismatch();
        }
        return true;
    }

    /**
     * 校验账户程序所有者后再读取二进制布局。
     * Checks the account program owner before reading its binary layout.
     *
     * @param account RPC 账户对象 / RPC account object
     * @param program 预期所有者程序 / expected owner program
     * @return 原始账户字节 / raw account bytes
     */
    private static byte[] ownedAccountBytes(JsonNode account, String program) {
        JsonNode data = account.path("data");
        if (!program.equals(account.path("owner").asString("")) || !"base64".equals(data.path(1).asString(""))) {
            return new byte[0];
        }
        return Base64.getDecoder().decode(data.path(0).asString(""));
    }

    /**
     * 供兑换沿用市场的本机协签配置。调用方在签名后清理返回的密钥数组。
     * Reuses the market co-signing configuration for redemption. The caller clears the returned key after signing.
     *
     * @param network 会话网络 / session cluster
     * @return Solana CLI 的 64 字节密钥对 / 64-byte Solana CLI keypair
     */
    byte[] configuredAuthorizerKeypair(String network) {
        return loadKeypair(cluster(network).keypair());
    }

    /**
     * 从服务端配置的本地密钥文件读 Solana CLI 格式的 64 字节密钥对。
     * Reads a 64-byte Solana CLI keypair from its server-configured file.
     *
     * @param path 密钥文件绝对路径 / absolute keypair file path
     * @return 可在签名后清零的密钥对 / keypair bytes that can be cleared after signing
     */
    private byte[] loadKeypair(String path) {
        if (path.isBlank()) {
            throw unavailable();
        }
        try {
            JsonNode value = json.readTree(Path.of(path).toFile());
            if (value == null || !value.isArray() || value.size() != 64) {
                throw unavailable();
            }
            byte[] bytes = new byte[64];
            for (int index = 0; index < bytes.length; index++) {
                JsonNode entry = value.path(index);
                if (!entry.isIntegralNumber() || !entry.canConvertToInt() || entry.intValue() < 0
                        || entry.intValue() > 255) {
                    Arrays.fill(bytes, (byte) 0);
                    throw unavailable();
                }
                bytes[index] = (byte) entry.intValue();
            }
            return bytes;
        } catch (JacksonException | IllegalArgumentException exception) {
            throw unavailable();
        }
    }

    /**
     * 按 Anchor 指令顺序设置账户与签名/写入权限。
     * Lists accounts and signer/writable flags in the Anchor instruction order.
     *
     * @param addresses 派生地址 / derived addresses
     * @param subject 铸造对象 / mint subject
     * @param authorizer 后端授权公钥 / backend authorization public key
     * @return 指令中有序账户 / ordered instruction accounts
     */
    private static List<AccountMeta> mintAccounts(MintAddresses addresses, MintSubject subject, String authorizer) {
        return List.of(new AccountMeta(addresses.config(), false, false),
                new AccountMeta(subject.operatorWallet(), true, true), new AccountMeta(authorizer, true, false),
                new AccountMeta(subject.recipientWallet(), false, false), new AccountMeta(addresses.item(), false, true),
                new AccountMeta(addresses.mint(), false, true), new AccountMeta(addresses.recipientAta(), false, true),
                new AccountMeta(metadataPda(addresses.mint(), false), false, true),
                new AccountMeta(metadataPda(addresses.mint(), true), false, true),
                new AccountMeta(addresses.collection(), false, false),
                new AccountMeta(metadataPda(addresses.collection(), false), false, true),
                new AccountMeta(metadataPda(addresses.collection(), true), false, false),
                new AccountMeta(METADATA_PROGRAM, false, false), new AccountMeta(TOKEN_PROGRAM, false, false),
                new AccountMeta(ATA_PROGRAM, false, false), new AccountMeta(SYSTEM_PROGRAM, false, false),
                new AccountMeta(RENT_SYSVAR, false, false));
    }

    /**
     * 由 UUID 与原始所有者地址派生稳定的 Mint、藏品记录和 ATA。
     * Derives stable mint, item and recipient ATA addresses from the UUID and original owner.
     *
     * @param program Trove 程序 / Trove program
     * @param subject 铸造对象 / mint subject
     * @return 本次铸造的链上地址 / on-chain addresses for this mint
     */
    private static MintAddresses addresses(String program, MintSubject subject) {
        byte[] uuid = ByteBuffer.allocate(16).putLong(subject.itemId().getMostSignificantBits())
                .putLong(subject.itemId().getLeastSignificantBits()).array();
        String mint = SolanaWireUtil.findProgramAddress(program, utf8("mint"), uuid);
        String ata = SolanaWireUtil.findProgramAddress(ATA_PROGRAM, key(subject.recipientWallet()), key(TOKEN_PROGRAM), key(mint));
        return new MintAddresses(uuid, SolanaWireUtil.findProgramAddress(program, utf8("market")),
                SolanaWireUtil.findProgramAddress(program, utf8("item"), uuid), mint, ata,
                SolanaWireUtil.findProgramAddress(program, utf8("collection")));
    }

    /**
     * 派生 Token Metadata 或 Master Edition PDA。
     * Derives a Token Metadata or Master Edition PDA.
     *
     * @param mint NFT Mint / NFT mint
     * @param edition 是否派生 Master Edition / whether to derive the Master Edition
     * @return Metaplex PDA / Metaplex PDA
     */
    private static String metadataPda(String mint, boolean edition) {
        byte[] prefix = utf8("metadata");
        byte[] program = key(METADATA_PROGRAM);
        byte[] mintKey = key(mint);
        return edition ? SolanaWireUtil.findProgramAddress(METADATA_PROGRAM, prefix, program, mintKey, utf8("edition"))
                : SolanaWireUtil.findProgramAddress(METADATA_PROGRAM, prefix, program, mintKey);
    }

    /**
     * 按 Borsh 编码 UUID 与两个 UTF-8 字符串。
     * Encodes the UUID and two UTF-8 strings according to Borsh.
     *
     * @param uuid 原始 UUID 字节 / raw UUID bytes
     * @param name 元数据名称 / metadata name
     * @param uri 元数据 URI / metadata URI
     * @return Anchor 指令数据 / Anchor instruction data
     */
    private static byte[] mintData(byte[] uuid, String name, String uri) {
        byte[] nameBytes = utf8(name);
        byte[] uriBytes = utf8(uri);
        return ByteBuffer.allocate(MINT_IX.length + uuid.length + 8 + nameBytes.length + uriBytes.length)
                .order(ByteOrder.LITTLE_ENDIAN).put(MINT_IX).put(uuid).putInt(nameBytes.length).put(nameBytes)
                .putInt(uriBytes.length).put(uriBytes).array();
    }

    /**
     * 截短公开标题至 32 UTF-8 字节，保留完整字符。
     * Truncates the public title to 32 UTF-8 bytes while preserving complete characters.
     *
     * @param title 通过验收的藏品标题 / approved item title
     * @return 可写入 Metaplex 的名称 / name accepted by Metaplex
     */
    private static String metadataName(String title) {
        String name = title.strip();
        int end = 0;
        int size = 0;
        while (end < name.length()) {
            int next = end + Character.charCount(name.codePointAt(end));
            int addition = utf8(name.substring(end, next)).length;
            if (size + addition > 32) {
                break;
            }
            size += addition;
            end = next;
        }
        if (end == 0) {
            throw unavailable();
        }
        return name.substring(0, end);
    }

    /**
     * 读取 RPC 区块位置或时间，缺失时保持可重试。
     * Reads an RPC block position or timestamp, allowing retries when missing.
     *
     * @param value RPC 数值 / RPC numeric node
     * @return 非负整数 / nonnegative integer
     */
    private static long positiveLong(JsonNode value) {
        if (!value.isIntegralNumber() || !value.canConvertToLong() || value.longValue() < 0) {
            throw unavailable();
        }
        return value.longValue();
    }

    /** @param anchorName Anchor ABI 名称 / Anchor ABI name @return 8 字节判别符 / eight-byte discriminator */
    private static byte[] discriminator(String anchorName) {
        return Arrays.copyOf(SolanaWireUtil.sha256(utf8(anchorName)), 8);
    }

    /** @param text 需要编码的文本 / text to encode @return UTF-8 字节 / UTF-8 bytes */
    private static byte[] utf8(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    /** @param address Base58 Solana 公钥 / Base58 Solana address @return 原始公钥 / raw public key */
    private static byte[] key(String address) {
        return SolanaWireUtil.decodeAddress(address);
    }

    /** @param parts 有序字段 / ordered fields @return 拼接后的二进制字段 / concatenated bytes */
    private static byte[] bytes(byte[]... parts) {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        for (byte[] part : parts) {
            output.writeBytes(part);
        }
        return output.toByteArray();
    }

    /** @return 隐藏节点信息的可重试错误 / retryable error hiding provider details */
    private static ConsignmentMintException unavailable() {
        return new ConsignmentMintException(Error.MINT_CHAIN_UNAVAILABLE);
    }

    /** @return 当前任务与交易不匹配的错误 / error for a transaction that does not match the requested item */
    private static ConsignmentMintException mismatch() {
        return new ConsignmentMintException(Error.MINT_TRANSACTION_MISMATCH);
    }

    /**
     * @param rpc 固定节点 / fixed endpoint
     * @param program 程序公钥 / program public key
     * @param keypair 本地签名配置文件 / local signer configuration file
     */
    private record Cluster(URI rpc, String program, String keypair) {}

    /**
     * @param uuid 用于 PDA seed 的 UUID / UUID used as a PDA seed
     * @param config 市场配置 / market configuration
     * @param item 藏品凭证 / item record
     * @param mint NFT Mint / NFT mint
     * @param recipientAta 原始持有人的收款账户 / original owner's recipient account
     * @param collection 已验证系列的 Mint / verified collection mint
     */
    private record MintAddresses(byte[] uuid, String config, String item, String mint,
                                 String recipientAta, String collection) {}
}
