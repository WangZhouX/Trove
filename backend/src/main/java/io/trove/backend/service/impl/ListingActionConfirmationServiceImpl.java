package io.trove.backend.service.impl;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import io.trove.backend.api.ListingApi;
import io.trove.backend.api.ListingException;
import io.trove.backend.entity.ChainAssetDO;
import io.trove.backend.entity.ChainEventDO;
import io.trove.backend.entity.MarketListingDO;
import io.trove.backend.entity.MarketSaleDO;
import io.trove.backend.mapper.ChainAssetMapper;
import io.trove.backend.mapper.ChainEventMapper;
import io.trove.backend.mapper.MarketListingMapper;
import io.trove.backend.mapper.MarketSaleMapper;
import io.trove.backend.service.ListingActionChainGateway;
import io.trove.backend.service.ListingActionChainGateway.FinalizedAction;
import io.trove.backend.service.ListingActionChainGateway.Subject;
import io.trove.backend.service.ListingActionConfirmationService;
import io.trove.backend.service.ListingChainGateway;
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
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

import static io.trove.backend.api.ListingException.Error.INVALID_LISTING_REQUEST;
import static io.trove.backend.api.ListingException.Error.LISTING_ASSET_NOT_FOUND;
import static io.trove.backend.api.ListingException.Error.LISTING_CHAIN_UNAVAILABLE;
import static io.trove.backend.api.ListingException.Error.LISTING_INDEX_CONFLICT;
import static io.trove.backend.api.ListingException.Error.LISTING_TRANSACTION_FAILED;
import static io.trove.backend.api.ListingException.Error.LISTING_TRANSACTION_MISMATCH;

/**
 * 以最终确认事实更新挂单状态与成交记录；查询端因此能展示改价、从市场移除和成交凭证。
 * Updates listings and sales from finalized evidence so reads can show repricing, removal and purchase receipts.
 */
@Service
final class ListingActionConfirmationServiceImpl implements ListingActionConfirmationService {

    /** 挂单的现有数据库状态，终态不会被较旧改价回滚。 / Existing listing states; earlier reprices never undo a terminal state. */
    private static final String ACTIVE = "ACTIVE";
    private static final String CANCELLED = "CANCELLED";
    private static final String SOLD = "SOLD";

    /** 改价事件仍会保留在交易回执，即使它已不再是最新操作。 / Reprices remain in transaction receipts after later operations. */
    static final String PRICE_CHANGED_EVENT = "LISTING_PRICE_CHANGED";

    /** 查实物与 Mint 绑定，并原子保存事件、挂单及购买结果。 / Resolves the mint binding and atomically stores events, listings and sales. */
    private final ChainAssetMapper assets;
    private final ChainEventMapper events;
    private final MarketListingMapper listings;
    private final MarketSaleMapper sales;

    /** 读取已签名动作，必要时从挂单 PDA 补查开单，并复用开单投影。 / Reads signed actions and recovers and projects missing opening receipts. */
    private final ListingActionChainGateway chain;
    private final ListingChainGateway openChain;
    private final ListingConfirmationServiceImpl openings;

    /** 序列化经过核验的公开字段，使用短事务更新投影。 / Serializes verified public fields and projects them in a short transaction. */
    private final JsonMapper json;
    private final TransactionTemplate writes;

    /**
     * 注入动作核验、补录开单和投影所需的组件。 / Wires action verification, opening recovery and projection.
     *
     * @param assets 铸造绑定 Mapper / mint binding mapper
     * @param events 链上事件 Mapper / on-chain event mapper
     * @param listings 挂单投影 Mapper / listing projection mapper
     * @param sales 成交投影 Mapper / sale projection mapper
     * @param chain 动作 RPC 核验 / action RPC verification
     * @param openChain 开单 RPC 核验 / opening RPC verification
     * @param openings 可复用的开单事务写入逻辑 / reusable opening projection writes
     * @param json 事件字段序列化器 / event field serializer
     * @param transactions PostgreSQL 事务管理器 / PostgreSQL transaction manager
     */
    ListingActionConfirmationServiceImpl(
            ChainAssetMapper assets, ChainEventMapper events, MarketListingMapper listings, MarketSaleMapper sales,
            ListingActionChainGateway chain, ListingChainGateway openChain, ListingConfirmationServiceImpl openings,
            JsonMapper json, PlatformTransactionManager transactions
    ) {
        this.assets = assets;
        this.events = events;
        this.listings = listings;
        this.sales = sales;
        this.chain = chain;
        this.openChain = openChain;
        this.openings = openings;
        this.json = json;
        this.writes = new TransactionTemplate(transactions);
        // 唯一键竞争需要在失败事务完全回滚后重读。 / Retry duplicate-key races after the failing transaction rolls back.
        writes.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** {@inheritDoc} */
    @Override
    public ListingApi.ActionConfirmation confirm(WalletSessionService.Identity identity, UUID itemId,
                                                  ListingApi.ActionRequest request) {
        if (request == null || !identity.network().equals(request.network()) || request.action() == null
                || !SolanaWalletUtil.isTransactionSignature(request.signature())) {
            throw new ListingException(INVALID_LISTING_REQUEST);
        }
        var number = ListingConfirmationServiceImpl.parseListingNo(request.listingNo());

        // 使用会话的网络和钱包，并从已登记的链上资产取出 Mint。
        // Take network and signer from the session and take the mint from the registered asset.
        var asset = assets.selectOne(Wrappers.<ChainAssetDO>lambdaQuery()
                .eq(ChainAssetDO::getNetwork, identity.network()).eq(ChainAssetDO::getItemId, itemId));
        if (asset == null) {
            throw new ListingException(LISTING_ASSET_NOT_FOUND);
        }
        var subject = new Subject(identity.network(), itemId, asset.mintAddress(), identity.walletAddress(),
                number, request.action());

        // RPC 请求在写事务外完成，避免持锁等待最终确认。 / Keep RPC outside transactions to avoid holding locks while checking finality.
        FinalizedAction actionProof;
        try {
            actionProof = chain.findFinalized(subject, request.signature()).orElse(null);
        } catch (ListingException exception) {
            if (exception.error() == LISTING_TRANSACTION_FAILED) {
                return result(subject, request.signature(), ListingApi.ActionStatus.FAILED, null);
            }
            throw exception;
        }
        if (actionProof == null) {
            return result(subject, request.signature(), ListingApi.ActionStatus.PENDING, null);
        }

        // 在链上动作已成功而开单请求丢失时，从同一 PDA 补齐历史开单证据。
        // Recover historical opening proof by the same PDA if the action succeeded before its opening request was indexed.
        Opening recovered = findListing(subject) == null ? recoverOpening(subject, asset, actionProof) : null;
        try {
            writes.executeWithoutResult(transaction -> apply(subject, actionProof, recovered));
        } catch (DuplicateKeyException race) {
            // 相同签名或刚补录的开单可能已由另一请求提交，重跑时从最新索引状态继续。
            // A concurrent request may have recorded the same event or the recovered opening. Retry against committed projections.
            try {
                writes.executeWithoutResult(transaction -> apply(subject, actionProof, recovered));
            } catch (DuplicateKeyException conflict) {
                throw new ListingException(LISTING_INDEX_CONFLICT, conflict);
            }
        }

        return result(subject, request.signature(), ListingApi.ActionStatus.CONFIRMED, actionProof);
    }

    /**
     * 查动作所属的单笔已索引挂单。 / Finds the indexed listing for the action.
     *
     * @param subject 受会话、实物和编号约束的核验对象 / verification subject scoped to session, item and number
     * @return 按复合主键命中的挂单，尚未索引时为空 / listing matching the composite key, null before indexing
     */
    private MarketListingDO findListing(Subject subject) {
        return listings.selectOne(Wrappers.<MarketListingDO>lambdaQuery()
                .eq(MarketListingDO::getNetwork, subject.network()).eq(MarketListingDO::getItemId, subject.itemId())
                .eq(MarketListingDO::getListingNo, subject.listingNo()));
    }

    /**
     * 按动作已核验的卖家补查该挂单的创建交易。 / Recovers the opening transaction using the verified seller from the action.
     *
     * @param subject 动作的网络、实物及挂单编号 / action cluster, item and listing number
     * @param asset 已登记的 Mint 与实物记录 PDA / registered mint and item record PDA
     * @param proof 已核验的动作证据 / verified action evidence
     * @return 已核验的开单证据，供同一事务补写 / verified opening evidence to index in the same transaction
     */
    private Opening recoverOpening(Subject subject, ChainAssetDO asset, FinalizedAction proof) {
        var openSubject = new ListingChainGateway.Subject(subject.network(), subject.itemId(), subject.mintAddress(),
                asset.itemRecordAddress(), proof.sellerWallet(), subject.listingNo());
        var open = openChain.findFinalized(openSubject, null)
                .orElseThrow(() -> new ListingException(LISTING_CHAIN_UNAVAILABLE));
        ListingConfirmationServiceImpl.validateFinalized(openSubject, null, open);
        return new Opening(openSubject, open);
    }

    /**
     * 将动作事件和关联的挂单、成交写入单个事务。 / Applies the action event, listing and sale in a single transaction.
     *
     * @param subject 动作的网络、实物及挂单编号 / action cluster, item and listing number
     * @param proof 链上最终确认事实 / finalized on-chain facts
     * @param recovered 开单未索引时预先核对的开单证据 / verified opening proof when its projection was missing
     */
    private void apply(Subject subject, FinalizedAction proof, Opening recovered) {
        var existing = events.selectOne(Wrappers.<ChainEventDO>lambdaQuery()
                .eq(ChainEventDO::getNetwork, subject.network()).eq(ChainEventDO::getTxSignature, proof.signature())
                .eq(ChainEventDO::getEventIndex, proof.eventIndex()));
        var type = eventType(subject.action());
        if (existing != null) {
            if (!type.equals(existing.eventType()) || !proof.programId().equals(existing.programId())) {
                throw new ListingException(LISTING_INDEX_CONFLICT);
            }
            return;
        }

        var listing = findListing(subject);
        if (listing == null && recovered != null) {
            listing = openings.project(recovered.subject(), recovered.proof());
        }
        if (listing == null || !proof.listingAddress().equals(listing.listingAddress())
                || !proof.escrowTokenAccount().equals(listing.escrowTokenAccount())
                || !proof.sellerWallet().equals(listing.sellerWallet())) {
            throw new ListingException(LISTING_TRANSACTION_MISMATCH);
        }

        // 同一交易中先写原因事件，再更新引用事件的挂单与成交列。
        // Insert the causal event before updating any listing or sale referencing it in the same transaction.
        var indexedAt = OffsetDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
        events.insert(new ChainEventDO(subject.network(), proof.signature(), proof.eventIndex(), proof.programId(),
                type, BigInteger.valueOf(proof.slot()), proof.blockTime(), payload(proof), indexedAt));

        var nextStatus = switch (subject.action()) {
            case CHANGE_PRICE -> ACTIVE;
            case CANCEL -> CANCELLED;
            case BUY -> SOLD;
        };
        var update = Wrappers.<MarketListingDO>lambdaUpdate()
                .eq(MarketListingDO::getNetwork, subject.network()).eq(MarketListingDO::getItemId, subject.itemId())
                .eq(MarketListingDO::getListingNo, subject.listingNo()).eq(MarketListingDO::getStatus, ACTIVE)
                .set(MarketListingDO::getStatus, nextStatus).set(MarketListingDO::getRevision, proof.revision())
                .set(MarketListingDO::getPriceLamports, proof.priceLamports())
                .set(MarketListingDO::getLastTxSignature, proof.signature())
                .set(MarketListingDO::getLastEventIndex, proof.eventIndex())
                .set(MarketListingDO::getUpdatedAt, indexedAt);
        if (subject.action() == ListingApi.Action.CHANGE_PRICE) {
            // 迟到的改价仍可查回执，但不能覆盖较新报价或重新打开已结束的挂单。
            // Retain a delayed reprice receipt without replacing a newer quote or reopening a closed listing.
            listings.update(update.lt(MarketListingDO::getRevision, proof.revision()));
            return;
        }

        // 成交或撤单可补齐未索引的前序改价，但终态只能从 ACTIVE 应用一次。
        // A sale or cancellation can catch up missing reprices, and can transition from ACTIVE only once.
        if (listings.update(update.le(MarketListingDO::getRevision, proof.revision())) != 1) {
            throw new ListingException(LISTING_INDEX_CONFLICT);
        }
        if (subject.action() == ListingApi.Action.BUY) {
            // sale_type 由数据库根据链上成交序号生成。 / PostgreSQL derives the sale type from the on-chain sequence.
            sales.insert(new MarketSaleDO(subject.network(), subject.itemId(), subject.listingNo(), proof.saleNo(),
                    null, proof.revision(), proof.sellerWallet(), proof.buyerWallet(), proof.priceLamports(),
                    proof.signature(), proof.eventIndex()));
        }
    }

    /**
     * 从已核验事实生成公开的 JSON 事件数据。 / Encodes public event data from verified facts.
     *
     * @param proof 最终确认的动作证明 / finalized action proof
     * @return 已列入允许范围的业务字段 / allowlisted business fields
     */
    private String payload(FinalizedAction proof) {
        var fields = new HashMap<String, Object>(Map.of(
                "itemId", proof.itemId(), "mintAddress", proof.mintAddress(), "sellerWallet", proof.sellerWallet(),
                "listingAddress", proof.listingAddress(), "escrowTokenAccount", proof.escrowTokenAccount(),
                "listingNo", proof.listingNo().toString(), "revision", proof.revision().toString(),
                "priceLamports", proof.priceLamports().toString()));
        if (proof.buyerWallet() != null) {
            fields.put("buyerWallet", proof.buyerWallet());
            fields.put("saleNo", proof.saleNo().toString());
        }
        return json.writeValueAsString(fields);
    }

    /**
     * 将动作映射到回执使用的事件类型。 / Maps the action to the event type used by transaction receipts.
     *
     * @param action 已核验的操作 / verified action
     * @return 事件表中的类型名称 / event type used in the event table
     */
    private static String eventType(ListingApi.Action action) {
        return switch (action) {
            case CHANGE_PRICE -> PRICE_CHANGED_EVENT;
            case CANCEL -> "LISTING_CANCELLED";
            case BUY -> "LISTING_PURCHASED";
        };
    }

    /**
     * 将待确认或最终确认事实转为页面同步结果。 / Builds the page response for pending or finalized evidence.
     *
     * @param subject 页面核验的动作及挂单 / reviewed action and listing
     * @param signature 交易签名 / transaction signature
     * @param status 同步状态 / synchronization status
     * @param proof 仅在成功同步后返回的证据 / evidence exposed only after successful indexing
     * @return 可用于刷新挂单或继续轮询的响应 / response for refreshing the listing or continuing to poll
     */
    private static ListingApi.ActionConfirmation result(Subject subject, String signature, ListingApi.ActionStatus status,
                                                         FinalizedAction proof) {
        return new ListingApi.ActionConfirmation(subject.network(), subject.itemId(), subject.action(), status,
                signature, subject.listingNo().toString(), proof == null ? null : proof.listingAddress(),
                proof == null ? null : proof.priceLamports().toString(), proof == null ? null : proof.revision().toString(),
                proof == null ? null : proof.eventIndex());
    }

    /**
     * 恢复开单时已验证的输入及事实。 / Verified subject and facts when recovering an opening transaction.
     *
     * @param subject 开单核验的网络、实物和卖家 / verified cluster, item and seller
     * @param proof 可重建挂单投影的最终确认交易 / finalized transaction sufficient to reconstruct the listing
     */
    private record Opening(ListingChainGateway.Subject subject, ListingChainGateway.FinalizedListing proof) {
    }
}
