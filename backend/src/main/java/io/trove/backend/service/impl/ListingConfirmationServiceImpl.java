package io.trove.backend.service.impl;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import io.trove.backend.api.ListingApi;
import io.trove.backend.api.ListingException;
import io.trove.backend.entity.ChainAssetDO;
import io.trove.backend.entity.ChainEventDO;
import io.trove.backend.entity.MarketListingDO;
import io.trove.backend.mapper.ChainAssetMapper;
import io.trove.backend.mapper.ChainEventMapper;
import io.trove.backend.mapper.MarketListingMapper;
import io.trove.backend.service.ListingChainGateway;
import io.trove.backend.service.ListingChainGateway.FinalizedListing;
import io.trove.backend.service.ListingChainGateway.Subject;
import io.trove.backend.service.ListingConfirmationService;
import io.trove.backend.service.WalletSessionService;
import io.trove.backend.utils.SolanaWalletUtil;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigInteger;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.UUID;

import static io.trove.backend.api.ListingException.Error.INVALID_LISTING_REQUEST;
import static io.trove.backend.api.ListingException.Error.LISTING_ASSET_NOT_FOUND;
import static io.trove.backend.api.ListingException.Error.LISTING_INDEX_CONFLICT;
import static io.trove.backend.api.ListingException.Error.LISTING_TRANSACTION_MISMATCH;

/**
 * 核验当前钱包的最终确认托管证明后原子应用挂单投影。
 * Atomically applies a listing projection after verifying finalized escrow for the current wallet.
 */
@Service
public class ListingConfirmationServiceImpl implements ListingConfirmationService {

    // 首次挂售链上编号为 1，版本为 0，报价必须能由 Solana u64 存储。
    // The first on-chain listing has number 1 and revision 0, and its ask must fit a Solana u64.
    private static final BigInteger FIRST_LISTING_NO = BigInteger.ONE;
    private static final BigInteger INITIAL_REVISION = BigInteger.ZERO;
    private static final int PRICE_BITS = Long.SIZE;

    // 有效挂单状态用于市场查询，事件类型用于交易回执。
    // The active status drives market queries, and the event type feeds transaction receipts.
    private static final String ACTIVE = "ACTIVE";
    private static final String LISTING_EVENT_TYPE = "LISTING_OPENED";

    /** 按实物及网络提供先前已核验的 Mint 绑定。 / Provides the previously verified mint binding by physical item and network. */
    private final ChainAssetMapper assets;
    /** 保存及读取有效挂单投影。 / Stores and reads active listing projections. */
    private final MarketListingMapper listings;
    /** 保留作为投影依据的最终确认事件。 / Records the finalized events from which projections were derived. */
    private final ChainEventMapper events;
    /** 按会话网络核验链上卖家及实际托管。 / Verifies the on-chain seller and escrow on the session cluster. */
    private final ListingChainGateway chain;
    /** 仅序列化明确允许公开的链上业务字段。 / Serializes only allowlisted public on-chain business fields. */
    private final JsonMapper json;
    /** 短事务保证事件与有效挂单同时提交。 / Short transaction that commits the event and active listing together. */
    private final TransactionTemplate writes;

    /**
     * 装配挂售同步所需的投影与 RPC 核验。 / Wires the projections and RPC verification for listing synchronization.
     *
     * @param assets 铸造绑定 Mapper / mint binding mapper
     * @param listings 市场挂单 Mapper / market listing mapper
     * @param events 链上事件 Mapper / on-chain event mapper
     * @param chain 独立的 Solana 挂单核验 / independent Solana listing verification
     * @param json 事件载荷序列化器 / event payload serializer
     * @param transactionManager PostgreSQL 写入事务管理器 / PostgreSQL transaction manager for writes
     */
    public ListingConfirmationServiceImpl(
            ChainAssetMapper assets, MarketListingMapper listings, ChainEventMapper events,
            ListingChainGateway chain, JsonMapper json, PlatformTransactionManager transactionManager
    ) {
        this.assets = assets;
        this.listings = listings;
        this.events = events;
        this.chain = chain;
        this.json = json;
        this.writes = new TransactionTemplate(transactionManager);
        // 唯一键冲突后需要独立于失败事务读取并发写入的挂单。
        // A duplicate key replay must read the concurrent listing outside the failed transaction.
        this.writes.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** {@inheritDoc} */
    @Override
    public ListingApi.Confirmation confirm(WalletSessionService.Identity identity, UUID itemId,
                                           String signature, String listingNo) {
        BigInteger number = listingNo == null ? FIRST_LISTING_NO : parseListingNo(listingNo);
        if (signature != null && !SolanaWalletUtil.isTransactionSignature(signature)) {
            throw new ListingException(INVALID_LISTING_REQUEST);
        }

        // Mint 绑定与钱包会话共同限定核验范围。原始寄存人地址仅用于追溯铸造来源。
        // The mint binding and wallet session scope verification. The original depositor is recorded for mint provenance.
        var network = identity.network();
        var asset = assets.selectOne(Wrappers.lambdaQuery(ChainAssetDO.class)
                .eq(ChainAssetDO::getNetwork, network)
                .eq(ChainAssetDO::getItemId, itemId));
        if (asset == null) {
            throw new ListingException(LISTING_ASSET_NOT_FOUND);
        }
        var subject = new Subject(network, itemId, asset.mintAddress(), asset.itemRecordAddress(),
                identity.walletAddress(), number);
        var indexed = findListing(subject);
        if (indexed != null) {
            return replay(subject, signature, indexed);
        }

        // 链上 RPC 在数据库写事务开始前完成。 / Complete chain RPC before beginning the database write transaction.
        var proof = chain.findFinalized(subject, signature);
        if (proof.isEmpty()) {
            return new ListingApi.Confirmation(network, itemId, ListingApi.Status.PENDING, signature,
                    null, null, null, null, null);
        }
        var finalized = proof.orElseThrow();
        validateFinalized(subject, signature, finalized);

        try {
            return writes.execute(status -> completed(project(subject, finalized)));
        } catch (DuplicateKeyException conflict) {
            // 主键及单一有效挂单唯一索引保护并发写入。完整回滚后只接受同一卖家及签名的结果。
            // Primary keys and the single-active-listing index protect concurrent writes. After rollback, accept only the same seller and signature.
            var concurrent = findListing(subject);
            if (concurrent == null) {
                throw new ListingException(LISTING_INDEX_CONFLICT, conflict);
            }
            return replay(subject, finalized.signature(), concurrent);
        }
    }

    /**
     * 查同一网络、实物和挂单编号的投影。 / Finds the listing projection keyed by cluster, item, and listing number.
     *
     * @param subject 当前核验的实物及会话 / item and session currently being verified
     * @return 已索引挂单，未同步时为空 / indexed listing, null until synchronized
     */
    private MarketListingDO findListing(Subject subject) {
        return listings.selectOne(Wrappers.lambdaQuery(MarketListingDO.class)
                .eq(MarketListingDO::getNetwork, subject.network())
                .eq(MarketListingDO::getItemId, subject.itemId())
                .eq(MarketListingDO::getListingNo, subject.listingNo()));
    }

    /**
     * 解析挂单编号并限制到 PostgreSQL 和 Solana 共用的非零 u64 范围。
     * Parses a listing number in the positive u64 range shared by PostgreSQL and Solana.
     *
     * @param number API 的无前导零十进制挂单编号 / API listing number as decimal without leading zeros
     * @return 校验后的编号 / validated number
     */
    static BigInteger parseListingNo(String number) {
        if (number == null || !number.matches("[1-9][0-9]{0,19}")) {
            throw new ListingException(INVALID_LISTING_REQUEST);
        }
        BigInteger value = new BigInteger(number);
        if (value.bitLength() > Long.SIZE) {
            throw new ListingException(INVALID_LISTING_REQUEST);
        }
        return value;
    }

    /**
     * 检查最终证明与当前会话、实物绑定及投影数值规则一致。
     * Checks that finalized proof matches the active session, item binding and projection numeric rules.
     *
     * @param subject 当前网络、卖家和数据库确认的实物 / active cluster, seller, and item verified by the database
     * @param requestedSignature 可选的客户端交易签名 / optional transaction signature from the client
     * @param proof 链上网关核验的最终证明 / finalized proof verified by the chain gateway
     */
    static void validateFinalized(Subject subject, String requestedSignature, FinalizedListing proof) {
        // 价格来自链上，以正整数 lamports 保存和返回，避免 JavaScript 数值精度损失。
        // Use the positive on-chain integer ask in lamports to avoid JavaScript numeric precision loss.
        var price = proof.priceLamports();
        if (!subject.itemId().equals(proof.itemId())
                || !subject.mintAddress().equals(proof.mintAddress())
                || !subject.sellerWallet().equals(proof.sellerWallet())
                || requestedSignature != null && !requestedSignature.equals(proof.signature())
                || !SolanaWalletUtil.isTransactionSignature(proof.signature())
                || !SolanaWalletUtil.isAddress(proof.programId())
                || !SolanaWalletUtil.isAddress(proof.listingAddress())
                || !SolanaWalletUtil.isAddress(proof.escrowTokenAccount())
                || !subject.listingNo().equals(proof.listingNo())
                || !INITIAL_REVISION.equals(proof.revision())
                || price == null || price.signum() <= 0 || price.bitLength() > PRICE_BITS
                || proof.slot() < 0 || proof.eventIndex() < 0) {
            throw new ListingException(LISTING_TRANSACTION_MISMATCH);
        }
    }

    /**
     * 同一事务先保存事件，再应用引用该事件的有效挂单。 / Stores the event then the active listing that references it in one transaction.
     *
     * @param subject 当前网络与挂售对象 / active cluster and listing subject
     * @param proof 已核验的链上挂单及托管 / verified on-chain listing and escrow
     * @return 新挂单投影 / newly indexed listing
     */
    MarketListingDO project(Subject subject, FinalizedListing proof) {
        // 事件载荷只保存已核验的公开链上数据。时间戳使用 PostgreSQL 支持的微秒精度。
        // Index verified public fields only. Use PostgreSQL-compatible microseconds for the timestamp.
        var indexedAt = OffsetDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
        var network = subject.network();
        String payload = json.writeValueAsString(Map.of(
                "itemId", proof.itemId(), "mintAddress", proof.mintAddress(), "sellerWallet", proof.sellerWallet(),
                "listingAddress", proof.listingAddress(), "escrowTokenAccount", proof.escrowTokenAccount(),
                "listingNo", proof.listingNo().toString(), "revision", proof.revision().toString(),
                "priceLamports", proof.priceLamports().toString()));
        var event = new ChainEventDO(network, proof.signature(), proof.eventIndex(), proof.programId(), LISTING_EVENT_TYPE,
                BigInteger.valueOf(proof.slot()), proof.blockTime(), payload, indexedAt);
        // 初次挂售的首笔及最近事件相同，引用的事件必须先插入。
        // Creation is both the first and latest event for a new listing. Insert the referenced event first.
        var listing = new MarketListingDO(network, proof.itemId(), proof.listingNo(), proof.listingAddress(),
                proof.sellerWallet(), proof.escrowTokenAccount(), proof.revision(), proof.priceLamports(), ACTIVE,
                proof.signature(), proof.eventIndex(), proof.signature(), proof.eventIndex(), indexedAt);
        events.insert(event);
        listings.insert(listing);
        return listing;
    }

    /**
     * 仅向相同的卖家重放匹配的确认结果。 / Replays a matching confirmation only for the same seller.
     *
     * @param subject 会话和当前实物 / session and current item
     * @param signature 可选的请求签名 / optional requested signature
     * @param indexed 已索引的挂单 / indexed listing
     * @return 同一卖家的已同步挂单 / indexed listing for the same seller
     */
    private static ListingApi.Confirmation replay(Subject subject, String signature, MarketListingDO indexed) {
        if (!subject.sellerWallet().equals(indexed.sellerWallet())
                || signature != null && !signature.equals(indexed.openTxSignature())) {
            throw new ListingException(LISTING_TRANSACTION_MISMATCH);
        }
        // 开单回执在改价或结束后仍可重复查询，市场状态由最新投影决定。
        // The opening receipt remains replayable after a price change or closure. The latest projection drives market state.
        return completed(indexed);
    }

    /**
     * 将数据库中的挂单转成可用于刷新收藏和市场的响应。 / Converts a database listing into the response used to refresh collection and market.
     *
     * @param indexed 已索引挂单 / indexed listing
     * @return 价格和链上序号以十进制字符串呈现的完成结果 / finalized projection with decimal price and sequence strings
     */
    private static ListingApi.Confirmation completed(MarketListingDO indexed) {
        return new ListingApi.Confirmation(indexed.network(), indexed.itemId(), ListingApi.Status.LISTED,
                indexed.openTxSignature(), indexed.listingAddress(), indexed.escrowTokenAccount(),
                indexed.priceLamports().toString(), indexed.listingNo().toString(), indexed.revision().toString());
    }
}
