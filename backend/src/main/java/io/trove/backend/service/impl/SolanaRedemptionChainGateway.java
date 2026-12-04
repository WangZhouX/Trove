package io.trove.backend.service.impl;

import io.trove.backend.api.ConsignmentMintException;
import io.trove.backend.api.ListingException;
import io.trove.backend.service.RedemptionChainGateway;
import io.trove.backend.utils.SolanaWalletUtil;
import io.trove.backend.utils.SolanaWireUtil;
import io.trove.backend.utils.SolanaWireUtil.AccountMeta;
import io.trove.backend.utils.SolanaWireUtil.Instruction;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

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
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

import static io.trove.backend.service.impl.SolanaListingChainGateway.discriminator;
import static io.trove.backend.service.impl.SolanaListingChainGateway.hasBalance;
import static io.trove.backend.service.impl.SolanaListingChainGateway.matchesEvent;
import static io.trove.backend.service.impl.SolanaListingChainGateway.utf8;
import static io.trove.backend.utils.SolanaWireUtil.decodeAddress;
import static io.trove.backend.utils.SolanaWireUtil.findProgramAddress;

/**
 * 对经典 SPL Token NFT 的兑换协签，并校验最终链上销毁和永久兑换凭证。
 * Co-signs classic SPL Token NFT redemptions and verifies the finalized burn and permanent receipt.
 */
@Component
final class SolanaRedemptionChainGateway implements RedemptionChainGateway {

    // 此版本使用与 Trove 铸造、挂单相同的经典 SPL Token 和关联账户程序。
    // This version uses the same classic SPL Token and associated account programs as minting and listing.
    private static final String TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    private static final String ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
    private static final String SYSTEM_PROGRAM = "11111111111111111111111111111111";

    // Anchor 账户、指令和事件判别符各占 8 字节。
    // Each Anchor account, instruction and event discriminator takes eight bytes.
    private static final byte[] REDEEM_IX = discriminator("global:redeem");
    private static final byte[] RECEIPT_ACCOUNT = discriminator("account:RedemptionReceipt");
    private static final byte[] MARKET_ACCOUNT = discriminator("account:MarketConfig");
    private static final byte[] ITEM_ACCOUNT = discriminator("account:ItemRecord");
    private static final byte[] REDEEM_EVENT = discriminator("event:ItemRedeemed");

    // 市场布局是判别符与三个公钥，最后一个公钥是协签授权人。实物记录含 UUID 和三个公钥。
    // The market has a discriminator and three keys, with the co-signer last. The item record has a UUID and three keys.
    private static final int MARKET_ACCOUNT_BYTES = 104;
    private static final int MARKET_AUTHORIZER_OFFSET = 72;
    private static final int ITEM_ACCOUNT_BYTES = 120;

    // 经典 SPL Mint 和代币账户布局分别以 82 和 165 字节保存供给及持仓。
    // Classic SPL Mint and token accounts store supply and holdings in 82 and 165 bytes respectively.
    private static final int MINT_ACCOUNT_BYTES = 82;
    private static final int MINT_SUPPLY_OFFSET = 36;
    private static final int MINT_DECIMALS_OFFSET = 44;
    private static final int MINT_INITIALIZED_OFFSET = 45;
    private static final int TOKEN_ACCOUNT_BYTES = 165;
    private static final int TOKEN_STATE_OFFSET = 108;

    // 对丢失签名的前端重试限制 RPC 读取预算。凭证已经落链时，历史不可用也必须保留草稿锁。
    // Bound recovery RPC reads. If the receipt exists, unavailable history must leave the draft frozen.
    private static final int RECOVERY_CANDIDATES = 20;

    /** 跨业务复用的固定网络只读 RPC 与本机协签密钥读取。 / Shared fixed-cluster RPC and local co-signer key loading. */
    private final SolanaListingChainGateway rpc;
    private final SolanaConsignmentMintGateway mintAuthorizer;

    // 记住已用于验证签名窗口的最终槽，防止从负载均衡后的落后节点读到过时的空凭证。
    // Track the finalized slot used for expiry so a lagging RPC replica cannot return an outdated absent receipt.
    private final ConcurrentMap<String, Long> finalizedSlots = new ConcurrentHashMap<>();

    /**
     * 复用已配置的节点、程序公钥和市场授权密钥。
     * Reuses the configured nodes, program IDs and market authority key.
     *
     * @param rpc 按会话网络选择的只读节点 / read-only nodes scoped by the session network
     * @param mintAuthorizer 提供 MarketConfig 中的后端协签密钥 / reads the backend co-signer key in MarketConfig
     */
    SolanaRedemptionChainGateway(SolanaListingChainGateway rpc, SolanaConsignmentMintGateway mintAuthorizer) {
        this.rpc = rpc;
        this.mintAuthorizer = mintAuthorizer;
    }

    /** {@inheritDoc} */
    @Override
    public Prepared prepare(Target target, String blockhash, Long lastValidBlockHeight) {
        try {
            var addresses = addresses(target);
            // 同一确认视图读取市场、实物、Mint、持仓及凭证，避免对已核销或已转手藏品发放协签交易。
            // Read market, item, mint, holding and receipt in one confirmed view to avoid signing an already spent asset.
            var accounts = accountValues(target.network(), "confirmed", null,
                    List.of(addresses.market(), addresses.item(), target.mintAddress(),
                            addresses.token(), addresses.receipt()));
            if (!uninitialized(accounts.path(4))) {
                throw new ChainException(Failure.ALREADY_REDEEMED);
            }
            verifyEligible(accounts, target, addresses);
            String authority = marketAuthorizer(accounts.path(0), addresses.program());
            if (authority.equals(target.redeemerWallet())) {
                throw new ChainException(Failure.INELIGIBLE);
            }

            // 空参数发行一笔新交易，非空参数保留相同窗口和消息以供浏览器恢复。
            // Null arguments issue a fresh transaction; non-null arguments preserve the signing window and message for recovery.
            var window = window(target.network(), blockhash, lastValidBlockHeight);
            var instruction = new Instruction(addresses.program(), instructionAccounts(target, addresses, authority),
                    bytes(REDEEM_IX, addresses.itemId(), addresses.draftId()));
            byte[] message = SolanaWireUtil.legacyMessage(target.redeemerWallet(), window.blockhash(), List.of(instruction));
            String transaction = coSign(target.network(), authority, message);
            return new Prepared(transaction, window.blockhash(), window.lastValidBlockHeight(), addresses.receipt());
        } catch (ConsignmentMintException | IllegalArgumentException exception) {
            throw new ChainException(Failure.UNAVAILABLE);
        }
    }

    /** {@inheritDoc} */
    @Override
    public Optional<Finalized> findFinalized(Target target, String signature) {
        try {
            var addresses = addresses(target);
            if (signature != null) {
                if (!SolanaWalletUtil.isTransactionSignature(signature)) {
                    throw new ChainException(Failure.MISMATCH);
                }
                return findTransaction(target, addresses, signature);
            }

            // 只有地址确实不存在才可视为尚未兑换，已落链但暂时读不到历史需保留恢复入口。
            // Only a genuinely absent PDA means no finalized redemption. An existing PDA with incomplete history remains recoverable.
            JsonNode receipt = accountValues(target.network(), "finalized", finalizedSlots.get(target.network()),
                    List.of(addresses.receipt())).path(0);
            if (uninitialized(receipt)) {
                return Optional.empty();
            }
            verifyReceipt(receipt, target, addresses);

            var history = query(target.network(), "getSignaturesForAddress", List.of(addresses.receipt(),
                    Map.of("commitment", "finalized", "limit", RECOVERY_CANDIDATES)));
            if (!history.isArray()) {
                throw new ChainException(Failure.UNAVAILABLE);
            }
            for (JsonNode entry : history) {
                String candidate = entry.path("signature").asString("");
                if (!entry.path("err").isNull() || !SolanaWalletUtil.isTransactionSignature(candidate)) {
                    continue;
                }
                try {
                    var verified = findTransaction(target, addresses, candidate);
                    if (verified.isPresent()) {
                        return verified;
                    }
                } catch (ChainException exception) {
                    // 地址也可能被其他成功交易引用，只有绑定同一草稿和销毁事件的交易才有效。
                    // Other successful transactions can name the address; accept only the transaction with this draft and burn.
                    if (exception.failure() != Failure.MISMATCH && exception.failure() != Failure.FAILED) {
                        throw exception;
                    }
                }
            }
            throw new ChainException(Failure.UNAVAILABLE);
        } catch (IllegalArgumentException exception) {
            throw new ChainException(Failure.MISMATCH);
        }
    }

    /** {@inheritDoc} */
    @Override
    public long finalizedBlockHeight(String network) {
        // 在同一最终区块读取高度及槽，后续凭证查询必须在该槽或更新的槽执行。
        // Read the height and slot from the same finalized bank so the receipt lookup runs at or after that slot.
        var epoch = query(network, "getEpochInfo", List.of(Map.of("commitment", "finalized")));
        long blockHeight = height(epoch.path("blockHeight"));
        finalizedSlots.merge(network, height(epoch.path("absoluteSlot")), Math::max);
        return blockHeight;
    }

    /**
     * 用指定签名读取并核验完整的兑换交易。
     * Reads and verifies the complete redemption transaction named by the signature.
     *
     * @param target 草稿关联的实物、持有人及网络 / item, holder and cluster tied to the draft
     * @param addresses 根据该实物和钱包派生的规范地址 / canonical addresses derived from the item and holder
     * @param signature 待验证的 Base58 交易签名 / Base58 transaction signature to verify
     * @return 最终兑换凭据，RPC 尚不能读取该交易时为空 / finalized proof, empty until the transaction can be read
     */
    private Optional<Finalized> findTransaction(Target target, Addresses addresses, String signature) {
        var result = query(target.network(), "getTransaction", List.of(signature,
                Map.of("commitment", "finalized", "encoding", "jsonParsed", "maxSupportedTransactionVersion", 0)));
        if (result.isNull()) {
            return Optional.empty();
        }
        var transaction = result.path("transaction");
        var message = transaction.path("message");
        var keys = message.path("accountKeys");
        var signatures = transaction.path("signatures");
        var instruction = message.path("instructions").path(0);
        var meta = result.path("meta");

        // 失败状态也必须绑定同一笔协签兑换。否则无关失败交易可能被当成当前请求的失败。
        // Bind failed results to the same co-signed redemption so that unrelated failures do not end this attempt.
        if (!signatures.isArray() || signatures.size() != 2 || !signature.equals(signatures.path(0).asString(""))
                || !keys.isArray() || !signer(keys.path(0), target.redeemerWallet(), true)
                || !message.path("instructions").isArray() || message.path("instructions").size() != 1
                || !addresses.program().equals(instruction.path("programId").asString(""))
                || !Arrays.equals(bytes(REDEEM_IX, addresses.itemId(), addresses.draftId()),
                        SolanaWireUtil.decodeBase58(instruction.path("data").asString("")))
                || !meta.has("err")) {
            throw new ChainException(Failure.MISMATCH);
        }

        long slot = height(result.path("slot"));
        var accounts = accountValues(target.network(), "finalized", slot,
                List.of(addresses.market(), addresses.receipt()));
        String authority = marketAuthorizer(accounts.path(0), addresses.program());
        if (!signer(keys.path(1), authority, false)
                || !matchesInstructionAccounts(instruction.path("accounts"), instructionAccounts(target, addresses, authority))) {
            throw new ChainException(Failure.MISMATCH);
        }
        if (!meta.path("err").isNull()) {
            throw new ChainException(Failure.FAILED);
        }

        // 验证不可变链上账户、Trove 顶层事件和同笔 SPL 销毁及持仓变化，缺少任一证明均不生成发货任务。
        // Verify the permanent account, top-level Trove event, SPL burn and balance changes in the same transaction.
        verifyReceipt(accounts.path(1), target, addresses);
        byte[] expectedEvent = bytes(REDEEM_EVENT, addresses.itemId(), addresses.draftId(),
                decodeAddress(target.mintAddress()), decodeAddress(target.redeemerWallet()), decodeAddress(addresses.receipt()));
        if (!matchesEvent(meta.path("logMessages"), addresses.program(), expectedEvent)
                || !hasBurn(meta.path("innerInstructions"), target, addresses.token())
                || !hasBalance(meta.path("preTokenBalances"), keys, addresses.token(), target.redeemerWallet(), target.mintAddress(), "1")
                || !hasBalance(meta.path("postTokenBalances"), keys, addresses.token(), target.redeemerWallet(), target.mintAddress(), "0")) {
            throw new ChainException(Failure.MISMATCH);
        }

        var time = result.path("blockTime");
        // 这笔交易只允许一条兑换指令和一个对应的事件，投影事件序号固定为零。
        // The transaction admits one redemption instruction and its one event, so the projection ordinal is always zero.
        return Optional.of(new Finalized(signature, addresses.receipt(), slot, 0,
                time.isMissingNode() || time.isNull() ? null
                        : OffsetDateTime.ofInstant(Instant.ofEpochSecond(height(time)), ZoneOffset.UTC),
                addresses.program()));
    }

    /**
     * 核对市场之外的实物登记、NFT 单份供给和持有人的规范代币账户。
     * Checks the registered collectible, one-unit NFT supply and the holder's canonical token account.
     *
     * @param accounts 按协签操作所需顺序读取的账户 / accounts read in co-signing order
     * @param target 草稿的公开实物和钱包标识 / public physical item and wallet identifiers from the draft
     * @param addresses 派生的程序和实物标识 / derived program and item identifiers
     */
    private static void verifyEligible(JsonNode accounts, Target target, Addresses addresses) {
        var item = ownedBytes(accounts.path(1), addresses.program());
        var expectedItem = bytes(ITEM_ACCOUNT, addresses.itemId(), decodeAddress(target.mintAddress()));
        var mint = ownedBytes(accounts.path(2), TOKEN_PROGRAM);
        var token = ownedBytes(accounts.path(3), TOKEN_PROGRAM);
        // 代币账户开头依次是 Mint、所有者和 u64 原始余额，状态 1 表示已初始化且未冻结。
        // A token account starts with mint, owner and u64 raw balance; state one means initialized and unfrozen.
        var expectedHolding = bytes(decodeAddress(target.mintAddress()), decodeAddress(target.redeemerWallet()),
                ByteBuffer.allocate(Long.BYTES).order(ByteOrder.LITTLE_ENDIAN).putLong(1L).array());
        if (item.length != ITEM_ACCOUNT_BYTES
                || !Arrays.equals(item, 0, expectedItem.length, expectedItem, 0, expectedItem.length)
                || mint.length != MINT_ACCOUNT_BYTES || mint[MINT_DECIMALS_OFFSET] != 0 || mint[MINT_INITIALIZED_OFFSET] != 1
                || ByteBuffer.wrap(mint).order(ByteOrder.LITTLE_ENDIAN).getLong(MINT_SUPPLY_OFFSET) != 1L
                || token.length != TOKEN_ACCOUNT_BYTES || token[TOKEN_STATE_OFFSET] != 1
                || !Arrays.equals(token, 0, expectedHolding.length, expectedHolding, 0, expectedHolding.length)) {
            throw new ChainException(Failure.INELIGIBLE);
        }
    }

    /**
     * 逐字段校验程序所有的 Anchor 凭证。
     * Verifies the program-owned Anchor receipt field by field.
     *
     * @param receipt RPC 返回的永久凭证账户 / permanent receipt account returned by RPC
     * @param target 预期的实物、草稿、Mint 和持有人 / expected item, draft, mint and holder
     * @param addresses 对应程序和 UUID 字节 / owning program and UUID bytes
     */
    private static void verifyReceipt(JsonNode receipt, Target target, Addresses addresses) {
        byte[] expected = bytes(RECEIPT_ACCOUNT, addresses.itemId(), addresses.draftId(),
                decodeAddress(target.mintAddress()), decodeAddress(target.redeemerWallet()));
        if (!Arrays.equals(ownedBytes(receipt, addresses.program()), expected)) {
            throw new ChainException(Failure.MISMATCH);
        }
    }

    /**
     * 核验兑换指令内部的唯一经典 SPL 销毁操作。
     * Verifies the single classic SPL burn inside the redemption instruction.
     *
     * @param groups RPC 内部指令组 / RPC inner instruction groups
     * @param target 兑换对应的 Mint 和签名钱包 / redemption mint and signing holder
     * @param source 持有 NFT 的规范代币账户 / canonical token account holding the NFT
     * @return 恰好一次销毁所绑定的一个代币时为真 / true when exactly one matching unit was burned
     */
    private static boolean hasBurn(JsonNode groups, Target target, String source) {
        // 兑换是唯一的顶层指令，所有 SPL 销毁证据均在指令下标零的组内。
        // Redemption is the sole top-level instruction, so SPL burn evidence belongs to inner group zero.
        int burns = 0;
        for (JsonNode group : groups) {
            if (group.path("index").asInt(-1) != 0) {
                continue;
            }
            for (JsonNode node : group.path("instructions")) {
                var parsed = node.path("parsed");
                if (!TOKEN_PROGRAM.equals(node.path("programId").asString(""))
                        || !"burn".equals(parsed.path("type").asString(""))) {
                    continue;
                }
                var detail = parsed.path("info");
                if (!source.equals(detail.path("account").asString(""))
                        || !target.mintAddress().equals(detail.path("mint").asString(""))
                        || !target.redeemerWallet().equals(detail.path("authority").asString(""))
                        || !"1".equals(detail.path("amount").asString(""))) {
                    return false;
                }
                burns++;
            }
        }
        return burns == 1;
    }

    /**
     * 读取程序账户的原始内容，空系统地址或非预期程序返回空字节。
     * Reads the account bytes, returning empty bytes for a system placeholder or unexpected program owner.
     *
     * @param account RPC 二进制账户 / binary RPC account
     * @param owner 预期程序所有者 / expected program owner
     * @return 经过程序所有者检查的原始数据 / raw data after validating the owning program
     */
    private static byte[] ownedBytes(JsonNode account, String owner) {
        var data = account.path("data");
        if (!owner.equals(account.path("owner").asString("")) || !"base64".equals(data.path(1).asString(""))) {
            return new byte[0];
        }
        return Base64.getDecoder().decode(data.path(0).asString(""));
    }

    /**
     * 判断 PDA 尚不存在或只是预付租金的空系统账户。
     * Checks whether the PDA is absent or an empty system account prefunded for rent.
     *
     * @param account 兑换凭证地址对应的账户值 / account value at the redemption receipt address
     * @return 允许 Anchor 初始化该地址时为真 / true when Anchor can initialize the address
     */
    private static boolean uninitialized(JsonNode account) {
        var data = account.path("data");
        return account.isNull() || (SYSTEM_PROGRAM.equals(account.path("owner").asString(""))
                && "base64".equals(data.path(1).asString("")) && "".equals(data.path(0).asString("-")));
    }

    /**
     * 从链上 MarketConfig 获得当前有效的协签授权人。
     * Obtains the active co-signer from on-chain MarketConfig.
     *
     * @param account 按确认等级读取的市场账户 / market account at the chosen commitment
     * @param program 市场状态所属程序 / program owning the market state
     * @return 已登记的后端授权公钥 / registered backend authorizer public key
     */
    private static String marketAuthorizer(JsonNode account, String program) {
        byte[] market = ownedBytes(account, program);
        if (market.length != MARKET_ACCOUNT_BYTES
                || !Arrays.equals(market, 0, MARKET_ACCOUNT.length, MARKET_ACCOUNT, 0, MARKET_ACCOUNT.length)) {
            throw new ChainException(Failure.UNAVAILABLE);
        }
        return SolanaWireUtil.encodeBase58(Arrays.copyOfRange(market, MARKET_AUTHORIZER_OFFSET, MARKET_ACCOUNT_BYTES));
    }

    /**
     * 使用链上指定的本机后端密钥协签，完成后清理密钥副本。
     * Co-signs with the configured local authority key specified on chain and clears key copies when finished.
     *
     * @param network 会话网络 / session cluster
     * @param authority 链上市场的授权公钥 / on-chain market authorizer public key
     * @param message 钱包签名前的传统交易消息 / legacy transaction message before the wallet signs
     * @return 仅含授权人签名的 Base64 交易 / Base64 transaction containing only the authorizer signature
     */
    private String coSign(String network, String authority, byte[] message) {
        byte[] keypair = mintAuthorizer.configuredAuthorizerKeypair(network);
        byte[] seed = Arrays.copyOf(keypair, 32);
        try {
            if (!Arrays.equals(keypair, 32, 64, decodeAddress(authority), 0, 32)) {
                throw new ChainException(Failure.UNAVAILABLE);
            }
            return SolanaWireUtil.partiallySign(message, authority, seed);
        } finally {
            Arrays.fill(seed, (byte) 0);
            Arrays.fill(keypair, (byte) 0);
        }
    }

    /**
     * 查找现有或新的近期块哈希签名窗口。
     * Resolves the existing or new recent blockhash signing window.
     *
     * @param network 会话网络 / session cluster
     * @param blockhash 已保留的近期块哈希，未保留时为空 / existing recent blockhash, null if unreserved
     * @param lastHeight 已保留的最后有效区块高度，未保留时为空 / existing last valid height, null if unreserved
     * @return 交易的块哈希及最后有效高度 / transaction blockhash and last valid height
     */
    private BlockhashWindow window(String network, String blockhash, Long lastHeight) {
        if (blockhash != null && lastHeight != null && lastHeight >= 0) {
            return new BlockhashWindow(blockhash, lastHeight);
        }
        if (blockhash != null || lastHeight != null) {
            throw new ChainException(Failure.UNAVAILABLE);
        }
        var latest = query(network, "getLatestBlockhash", List.of(Map.of("commitment", "confirmed"))).path("value");
        return new BlockhashWindow(latest.path("blockhash").asString(""), height(latest.path("lastValidBlockHeight")));
    }

    /**
     * 根据实物和当前持有人计算 Anchor PDA 及规范 ATA。
     * Derives Anchor PDAs and the canonical ATA for the item and current holder.
     *
     * @param target 绑定到会话的兑换对象 / redemption target bound to the session
     * @return 兑换指令使用的程序和规范地址 / program and canonical addresses used by redemption
     */
    private Addresses addresses(Target target) {
        String program;
        try {
            program = rpc.programFor(target.network());
        } catch (ListingException exception) {
            throw new ChainException(Failure.UNAVAILABLE);
        }
        byte[] item = uuidBytes(target.itemId());
        if (!target.mintAddress().equals(findProgramAddress(program, utf8("mint"), item))) {
            throw new ChainException(Failure.INELIGIBLE);
        }
        String ata = findProgramAddress(ATA_PROGRAM, decodeAddress(target.redeemerWallet()),
                decodeAddress(TOKEN_PROGRAM), decodeAddress(target.mintAddress()));
        return new Addresses(program, item, uuidBytes(target.draftId()), findProgramAddress(program, utf8("market")),
                findProgramAddress(program, utf8("item"), item), ata, findProgramAddress(program, utf8("redemption"), item));
    }

    /**
     * 生成与 Anchor 声明一致的兑换账户顺序及权限。
     * Builds redemption accounts in Anchor declaration order with matching permissions.
     *
     * @param target 持有人和被销毁的 Mint / holder and mint being burned
     * @param addresses 派生的市场、实物、ATA 和凭证地址 / derived market, item, ATA and receipt addresses
     * @param authority 链上市场的后端授权人 / on-chain backend market authorizer
     * @return 用于构造和核验的有序账户 / ordered accounts for construction and verification
     */
    private static List<AccountMeta> instructionAccounts(Target target, Addresses addresses, String authority) {
        return List.of(new AccountMeta(target.redeemerWallet(), true, true), new AccountMeta(authority, true, false),
                new AccountMeta(addresses.market(), false, false), new AccountMeta(addresses.item(), false, false),
                new AccountMeta(target.mintAddress(), false, true), new AccountMeta(addresses.token(), false, true),
                new AccountMeta(addresses.receipt(), false, true), new AccountMeta(TOKEN_PROGRAM, false, false),
                new AccountMeta(SYSTEM_PROGRAM, false, false));
    }

    /**
     * 比较交易指令的完整账户数组。
     * Compares the transaction instruction's complete account list.
     *
     * @param actual RPC 解析出的有序公钥数组 / ordered public keys from the RPC-parsed instruction
     * @param expected 交易构造使用的规范有序账户 / canonical ordered accounts used for construction
     * @return 两个账户序列一致时为真 / true when both account sequences match
     */
    private static boolean matchesInstructionAccounts(JsonNode actual, List<AccountMeta> expected) {
        if (!actual.isArray() || actual.size() != expected.size()) {
            return false;
        }
        for (int i = 0; i < expected.size(); i++) {
            if (!expected.get(i).address().equals(actual.path(i).asString(""))) {
                return false;
            }
        }
        return true;
    }

    /**
     * 核对签名账户的地址和写权限。
     * Verifies a signer's address and writability.
     *
     * @param key RPC 解析后的交易账户 / RPC-parsed transaction account
     * @param address 预期签名公钥 / expected signer public key
     * @param writable 是否应当可写 / whether the account should be writable
     * @return 账户地址、签名和写权限均匹配时为真 / true when address, signer and writability all match
     */
    private static boolean signer(JsonNode key, String address, boolean writable) {
        return address.equals(key.path("pubkey").asString("")) && key.path("signer").asBoolean(false)
                && key.path("writable").isBoolean() && key.path("writable").asBoolean(false) == writable;
    }

    /**
     * 在一次固定确认等级查询中读取有序二进制账户。
     * Reads ordered binary accounts in one call at a fixed commitment.
     *
     * @param network 会话网络 / session cluster
     * @param commitment 所需确认等级 / required commitment
     * @param minSlot 最低读取上下文槽，无约束时为空 / minimum read context slot, null if unconstrained
     * @param addresses 需要读取的有序地址 / ordered addresses to read
     * @return 同序 RPC 账户值数组，包括明确返回的空账户 / array of RPC account values in the same order, including explicit null accounts
     */
    private JsonNode accountValues(String network, String commitment, Long minSlot, List<String> addresses) {
        Map<String, Object> options = minSlot == null ? Map.of("encoding", "base64", "commitment", commitment)
                : Map.of("encoding", "base64", "commitment", commitment, "minContextSlot", minSlot);
        var result = query(network, "getMultipleAccounts", List.of(addresses, options));
        var values = result.path("value");
        if (!values.isArray() || values.size() != addresses.size()
                || minSlot != null && height(result.path("context").path("slot")) < minSlot) {
            throw new ChainException(Failure.UNAVAILABLE);
        }
        return values;
    }

    /**
     * 复用固定网络 RPC 并统一屏蔽其下层错误。
     * Reuses the fixed-cluster RPC and translates lower-level failures.
     *
     * @param network 会话网络 / session cluster
     * @param method 只读 RPC 方法 / read-only RPC method
     * @param params 有序方法参数 / ordered method arguments
     * @return JSON-RPC 的 result 节点 / JSON-RPC result node
     */
    private JsonNode query(String network, String method, List<?> params) {
        try {
            return rpc.query(network, method, params);
        } catch (ListingException exception) {
            throw new ChainException(Failure.UNAVAILABLE);
        }
    }

    /**
     * 将 UUID 编码为 Anchor 指令和 PDA 使用的标准字节顺序。
     * Encodes a UUID in the standard byte order used by Anchor arguments and PDA seeds.
     *
     * @param uuid 实物或随机兑换草稿 UUID / physical item or random redemption draft UUID
     * @return 原始 16 字节 / raw 16 bytes
     */
    private static byte[] uuidBytes(UUID uuid) {
        return ByteBuffer.allocate(16).putLong(uuid.getMostSignificantBits()).putLong(uuid.getLeastSignificantBits()).array();
    }

    /**
     * 将字段按链上布局拼接。
     * Joins fields in their on-chain layout order.
     *
     * @param parts 顺序写入的原始字段 / raw fields in write order
     * @return 连续二进制载荷 / contiguous binary payload
     */
    private static byte[] bytes(byte[]... parts) {
        var buffer = ByteBuffer.allocate(Arrays.stream(parts).mapToInt(part -> part.length).sum());
        for (byte[] part : parts) {
            buffer.put(part);
        }
        return buffer.array();
    }

    /**
     * 读取 RPC 的非负区块高度、槽位或 Unix 时间。
     * Reads a nonnegative block height, slot or Unix timestamp from RPC.
     *
     * @param value RPC 返回的整数 / integer returned by RPC
     * @return 可用 long 表示的非负值 / nonnegative value representable by a long
     */
    private static long height(JsonNode value) {
        try {
            return SolanaListingChainGateway.nonnegativeLong(value);
        } catch (ListingException exception) {
            throw new ChainException(Failure.UNAVAILABLE);
        }
    }

    /**
     * 页面协签和 RPC 验证共享的地址和公开字段。
     * Addresses and public fields shared by signing and RPC verification.
     *
     * @param program 当前网络的 Trove 程序 / Trove program on the active cluster
     * @param itemId 实物 UUID 字节 / physical item UUID bytes
     * @param draftId 草稿随机 UUID 字节 / random draft UUID bytes
     * @param market 市场 PDA / market PDA
     * @param item 实物记录 PDA / item record PDA
     * @param token 当前持有人的规范 ATA / current holder's canonical ATA
     * @param receipt 永久兑换凭证 PDA / permanent redemption receipt PDA
     */
    private record Addresses(String program, byte[] itemId, byte[] draftId, String market, String item, String token,
                             String receipt) {
    }

    /**
     * 一笔协签消息使用的签名窗口。
     * Signing window used by a co-signed message.
     *
     * @param blockhash 交易消息的近期块哈希 / recent blockhash in the transaction message
     * @param lastValidBlockHeight 块哈希最后有效的区块高度 / last valid block height of the hash
     */
    private record BlockhashWindow(String blockhash, long lastValidBlockHeight) {
    }
}
