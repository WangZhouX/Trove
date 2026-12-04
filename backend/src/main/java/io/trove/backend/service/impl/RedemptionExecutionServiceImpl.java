package io.trove.backend.service.impl;

import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import io.trove.backend.api.RedemptionExecutionApi.Confirmation;
import io.trove.backend.api.RedemptionExecutionApi.Status;
import io.trove.backend.api.RedemptionExecutionApi.Transaction;
import io.trove.backend.api.RedemptionExecutionException;
import io.trove.backend.api.RedemptionExecutionException.Error;
import io.trove.backend.entity.ChainAssetDO;
import io.trove.backend.entity.ChainEventDO;
import io.trove.backend.entity.MarketListingDO;
import io.trove.backend.entity.RedemptionDraftDO;
import io.trove.backend.entity.RedemptionReceiptDO;
import io.trove.backend.entity.ShipmentDO;
import io.trove.backend.entity.ShipmentEventDO;
import io.trove.backend.mapper.ChainAssetMapper;
import io.trove.backend.mapper.ChainEventMapper;
import io.trove.backend.mapper.CustodyItemMapper;
import io.trove.backend.mapper.MarketListingMapper;
import io.trove.backend.mapper.RedemptionDraftMapper;
import io.trove.backend.mapper.RedemptionReceiptMapper;
import io.trove.backend.mapper.ShipmentEventMapper;
import io.trove.backend.mapper.ShipmentMapper;
import io.trove.backend.service.FinalizedTokenOwnershipService;
import io.trove.backend.service.RedemptionChainGateway;
import io.trove.backend.service.RedemptionChainGateway.ChainException;
import io.trove.backend.service.RedemptionChainGateway.Finalized;
import io.trove.backend.service.RedemptionChainGateway.Prepared;
import io.trove.backend.service.RedemptionChainGateway.Target;
import io.trove.backend.service.RedemptionExecutionService;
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
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * 在数据库冻结收件草稿后发出兑换协签交易，最终确认后原子写入履约任务。
 * Issues a co-signed redemption after freezing delivery details and atomically indexes fulfillment after finality.
 */
@Service
public class RedemptionExecutionServiceImpl implements RedemptionExecutionService {

    /** 持久化草稿状态和竞争写入的有限重试次数。 / Persisted draft states and bounded retry count for contention. */
    private static final String DRAFT = "DRAFT";
    private static final String SIGNING = "SIGNING";
    private static final String CONFIRMED = "CONFIRMED";
    private static final String EXPIRED = "EXPIRED";
    private static final String FAILED = "FAILED";
    private static final int TRANSITION_ATTEMPTS = 3;

    /** 兑换和首条履约事件的稳定名称。 / Stable names for redemption and its initial fulfillment event. */
    private static final String ITEM_REDEEMED = "ITEM_REDEEMED";
    private static final String SHIPMENT_READY = "READY";
    private static final String SHIPMENT_READY_KEY = "redemption-ready";

    /** 已验收库存、NFT 与市场托管的读模型。 / Read models for custody, NFT binding, and market escrow. */
    private final ChainAssetMapper assets;
    private final CustodyItemMapper custody;
    private final MarketListingMapper listings;

    /** 收件草稿及已验证的兑换、发货和事件投影。 / Address drafts and verified redemption, shipment, and event projections. */
    private final RedemptionDraftMapper drafts;
    private final RedemptionReceiptMapper receipts;
    private final ChainEventMapper chainEvents;
    private final ShipmentMapper shipments;
    private final ShipmentEventMapper shipmentEvents;

    /** 链上授权、最终持有校验及公开事件序列化。 / Chain authorization, finalized ownership, and public event serialization. */
    private final RedemptionChainGateway chain;
    private final FinalizedTokenOwnershipService ownership;
    private final JsonMapper json;
    private final TransactionTemplate writes;

    /**
     * 注入兑换签名和投影依赖。 / Wires dependencies for redemption signing and projection.
     *
     * @param assets NFT Mint 投影 / NFT mint projection
     * @param custody 仓库库存 / warehouse inventory
     * @param listings 托管挂单投影 / escrow listing projection
     * @param drafts 持有人收件草稿 / holder delivery drafts
     * @param receipts 最终兑换凭证 / finalized redemption receipts
     * @param chainEvents 已核验链上事件 / verified chain events
     * @param shipments 发货任务 / shipment tasks
     * @param shipmentEvents 履约时间线 / fulfillment timeline
     * @param chain 按会话网络核验链上兑换 / on-chain redemption verification bound to the session cluster
     * @param ownership 最新最终持有地址读取 / finalized ownership lookup
     * @param json 公开事件载荷序列化器 / serializer for public event payloads
     * @param transactions 原子提交兑换与发货投影的事务管理器 / transaction manager for atomic projection
     */
    public RedemptionExecutionServiceImpl(ChainAssetMapper assets, CustodyItemMapper custody,
            MarketListingMapper listings, RedemptionDraftMapper drafts, RedemptionReceiptMapper receipts,
            ChainEventMapper chainEvents, ShipmentMapper shipments, ShipmentEventMapper shipmentEvents,
            RedemptionChainGateway chain, FinalizedTokenOwnershipService ownership, JsonMapper json,
            PlatformTransactionManager transactions) {
        this.assets = assets;
        this.custody = custody;
        this.listings = listings;
        this.drafts = drafts;
        this.receipts = receipts;
        this.chainEvents = chainEvents;
        this.shipments = shipments;
        this.shipmentEvents = shipmentEvents;
        this.chain = chain;
        this.ownership = ownership;
        this.json = json;
        this.writes = new TransactionTemplate(transactions);
        // 唯一键错误后，必须在已回滚事务外读取竞争完成的等价结果。
        // A duplicate-key failure must roll back before inspecting an equivalent concurrent result.
        writes.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** {@inheritDoc} */
    @Override
    public Transaction prepare(WalletSessionService.Identity identity, UUID draftId) {
        for (int attempt = 0; attempt < TRANSITION_ATTEMPTS; attempt++) {
            var draft = ownedDraft(identity, draftId);
            if (CONFIRMED.equals(draft.status())) {
                throw new RedemptionExecutionException(Error.ALREADY_REDEEMED);
            }
            if (!DRAFT.equals(draft.status()) && !SIGNING.equals(draft.status())) {
                throw new RedemptionExecutionException(Error.DRAFT_NOT_SIGNABLE);
            }

            // 签名窗口关闭后先比较最终高度并复核凭证，再决定能否重试或改收件资料。
            // After a signing window closes, check final height and the receipt before allowing edits or a retry.
            if (SIGNING.equals(draft.status()) && signingExpired(draft)) {
                var previous = confirmDraft(draft, null);
                if (previous.status() == Status.CONFIRMED) {
                    throw new RedemptionExecutionException(Error.ALREADY_REDEEMED);
                }
                continue;
            }

            var checkedAt = now();
            if (!draft.expiresAt().isAfter(checkedAt)) {
                // 如果另一个请求已推进草稿，重新读取它的实际签名窗口。
                // Reload the actual signing window if a concurrent request advanced the draft.
                if (DRAFT.equals(draft.status()) && !expireEditable(draft, checkedAt)) {
                    continue;
                }
                throw new RedemptionExecutionException(Error.DRAFT_NOT_SIGNABLE);
            }

            var target = target(draft);
            requireEligible(target);
            requireOwnership(target);
            var prepared = prepareOnChain(target, draft);
            if (DRAFT.equals(draft.status())) {
                // 只在比较并更新同一版本成功后交出部分签名，防止协签期间覆盖收件资料。
                // Return a partially signed transaction only after claiming the same version to prevent editing mid-signature.
                var claimedAt = nextWriteTime(draft);
                int changed = drafts.update(version(draft).gt(RedemptionDraftDO::getExpiresAt, claimedAt)
                        .set(RedemptionDraftDO::getStatus, SIGNING)
                        .set(RedemptionDraftDO::getSigningBlockhash, prepared.blockhash())
                        .set(RedemptionDraftDO::getLastValidBlockHeight,
                                BigInteger.valueOf(prepared.lastValidBlockHeight()))
                        .set(RedemptionDraftDO::getSubmittedTxSignature, null)
                        .set(RedemptionDraftDO::getUpdatedAt, claimedAt));
                if (changed == 0) {
                    continue;
                }
            } else {
                // 同一窗口重试使用同一块哈希，并检查该窗口读链期间仍未被推进。
                // Repeat signatures use the same blockhash and require the same window to remain active after RPC.
                var current = ownedDraft(identity, draftId);
                if (!SIGNING.equals(current.status())
                        || !Objects.equals(current.signingBlockhash(), draft.signingBlockhash())
                        || !current.expiresAt().isAfter(now())) {
                    continue;
                }
            }
            return new Transaction(draftId, target.network(), target.itemId(), target.redeemerWallet(),
                    target.mintAddress(), prepared.receiptAddress(), prepared.serializedTransaction(),
                    prepared.blockhash(), Long.toString(prepared.lastValidBlockHeight()));
        }
        throw new RedemptionExecutionException(Error.CONCURRENT_UPDATE);
    }

    /** {@inheritDoc} */
    @Override
    public Confirmation confirm(WalletSessionService.Identity identity, UUID draftId, String signature) {
        if (signature != null && !SolanaWalletUtil.isTransactionSignature(signature)) {
            throw new RedemptionExecutionException(Error.INVALID_REQUEST);
        }
        return confirmDraft(ownedDraft(identity, draftId), signature);
    }

    /** {@inheritDoc} */
    @Override
    public void recoverPending(UUID draftId) {
        var draft = drafts.selectById(draftId);
        if (draft != null && SIGNING.equals(draft.status())) {
            // 调度器的依据是已存草稿和链上凭证，客户端提供的未验证签名不能阻断恢复。
            // The job uses the stored draft and receipt so an unverified client signature cannot block recovery.
            confirmDraft(draft, null);
        }
    }

    /**
     * 核验认证范围并读取同一个网络及钱包的草稿。 / Reads a draft only inside the authenticated wallet and network scope.
     *
     * @param identity 会话身份 / session identity
     * @param draftId 草稿引用 / draft reference
     * @return 归属已验证的草稿 / draft with verified ownership
     */
    private RedemptionDraftDO ownedDraft(WalletSessionService.Identity identity, UUID draftId) {
        if (identity == null) {
            throw new RedemptionExecutionException(Error.AUTHENTICATION_REQUIRED);
        }
        var draft = drafts.selectOne(Wrappers.lambdaQuery(RedemptionDraftDO.class)
                .eq(RedemptionDraftDO::getDraftId, draftId).eq(RedemptionDraftDO::getNetwork, identity.network())
                .eq(RedemptionDraftDO::getRedeemerWallet, identity.walletAddress()));
        if (draft == null) {
            throw new RedemptionExecutionException(Error.DRAFT_NOT_FOUND);
        }
        return draft;
    }

    /**
     * 构造仅含链上公开引用的核验对象。 / Builds the verification target with only public chain references.
     *
     * @param draft 已查到的持有人草稿 / loaded holder draft
     * @return 稳定的链上兑换对象 / stable on-chain redemption target
     */
    private Target target(RedemptionDraftDO draft) {
        var asset = assets.selectOne(Wrappers.lambdaQuery(ChainAssetDO.class)
                .eq(ChainAssetDO::getNetwork, draft.network()).eq(ChainAssetDO::getItemId, draft.itemId()));
        if (asset == null) {
            throw new RedemptionExecutionException(Error.ASSET_INELIGIBLE);
        }
        return new Target(draft.network(), draft.itemId(), draft.draftId(), draft.redeemerWallet(), asset.mintAddress());
    }

    /**
     * 签名前重新读取库存和活动托管。 / Revalidates inventory and active escrow before approving a signature.
     *
     * @param target 已验证 Mint 绑定的兑换对象 / redemption target with a verified mint binding
     */
    private void requireEligible(Target target) {
        var item = custody.selectById(target.itemId());
        if (item == null || !"IN_VAULT".equals(item.state())
                || listings.exists(Wrappers.lambdaQuery(MarketListingDO.class)
                        .eq(MarketListingDO::getNetwork, target.network()).eq(MarketListingDO::getItemId, target.itemId())
                        .eq(MarketListingDO::getStatus, "ACTIVE"))) {
            throw new RedemptionExecutionException(Error.ASSET_INELIGIBLE);
        }
        if (receipt(target.network(), target.itemId()) != null) {
            throw new RedemptionExecutionException(Error.ALREADY_REDEEMED);
        }
    }

    /**
     * 按最终确认持仓复核当前持有人，关联代币账户由网关再独立校验。
     * Verifies finalized ownership. The gateway independently verifies the associated token account.
     *
     * @param target 当前钱包及目标 Mint / current wallet and target mint
     */
    private void requireOwnership(Target target) {
        try {
            if (!ownership.ownedMints(target.network(), target.redeemerWallet()).mintAddresses().contains(target.mintAddress())) {
                throw new RedemptionExecutionException(Error.ASSET_NOT_OWNED);
            }
        } catch (FinalizedTokenOwnershipService.Unavailable exception) {
            throw new RedemptionExecutionException(Error.OWNERSHIP_UNAVAILABLE);
        }
    }

    /**
     * 在事务外构造新窗口或原样构造当前窗口的 Solana 交易。
     * Constructs the transaction for a fresh or existing signing window outside a database transaction.
     *
     * @param target 当前认证钱包及藏品 / authenticated wallet and item
     * @param draft 已保存的草稿及签名窗口 / persisted draft and signing window
     * @return 网关生成的部分签名交易 / partially signed gateway transaction
     */
    private Prepared prepareOnChain(Target target, RedemptionDraftDO draft) {
        try {
            boolean existing = SIGNING.equals(draft.status());
            String blockhash = existing ? draft.signingBlockhash() : null;
            Long height = existing ? draft.lastValidBlockHeight().longValueExact() : null;
            var prepared = chain.prepare(target, blockhash, height);
            if (existing && (!blockhash.equals(prepared.blockhash()) || height != prepared.lastValidBlockHeight())) {
                throw new RedemptionExecutionException(Error.CHAIN_UNAVAILABLE);
            }
            return prepared;
        } catch (ChainException exception) {
            throw mapped(exception);
        }
    }
    /**
     * 根据已索引结果或独立最终确认检查草稿并推进状态。
     * Advances the draft using the indexed result or an independent finality check.
     *
     * @param draft 已授权访问的草稿快照 / authorized snapshot of the draft
     * @param signature 可选的客户端原交易签名 / optional original client transaction signature
     * @return 安全状态及已确认的发货单 / safe status and finalized shipment
     */
    private Confirmation confirmDraft(RedemptionDraftDO draft, String signature) {
        var indexed = indexedConfirmation(draft, signature);
        if (indexed != null) {
            return indexed;
        }
        if (!SIGNING.equals(draft.status())) {
            boolean deadlinePassed = !draft.expiresAt().isAfter(now());
            if (DRAFT.equals(draft.status()) && deadlinePassed) {
                if (!expireEditable(draft, now())) {
                    return concurrentConfirmation(draft, signature);
                }
                return state(draft, Status.EXPIRED, null);
            }
            return switch (draft.status()) {
                case DRAFT -> state(draft, Status.DRAFT, null);
                case EXPIRED -> state(draft, Status.EXPIRED, null);
                case FAILED -> state(draft, Status.FAILED, draft.submittedTxSignature());
                default -> throw new RedemptionExecutionException(Error.DRAFT_NOT_SIGNABLE);
            };
        }

        // 给定签名只是查证线索，未验证签名不被当作成功或停止后台 PDA 补查的依据。
        // A supplied signature is only a lookup hint and cannot prove success or stop PDA recovery.
        var target = target(draft);
        Optional<Finalized> proof;
        boolean failed = false;
        try {
            proof = chain.findFinalized(target, signature);
        } catch (ChainException exception) {
            if (exception.failure() != RedemptionChainGateway.Failure.FAILED || signature == null) {
                throw mapped(exception);
            }
            failed = true;
            proof = Optional.empty();
        }
        if (proof.isPresent()) {
            var finalized = proof.orElseThrow();
            if (signature != null && !signature.equals(finalized.signature())) {
                throw new RedemptionExecutionException(Error.CHAIN_MISMATCH);
            }
            return project(draft, target, finalized);
        }
        if (!signingExpired(draft)) {
            rememberSignature(draft, signature);
            return state(draft, Status.PENDING, signature == null ? draft.submittedTxSignature() : signature);
        }

        // 读取最终高度之后再查永久凭证，避免最终确认和释放私有资料发生竞争。
        // Read the permanent receipt after observing final height to avoid racing finality against release.
        try {
            var recovered = chain.findFinalized(target, null);
            if (recovered.isPresent()) {
                return project(draft, target, recovered.orElseThrow());
            }
        } catch (ChainException exception) {
            throw mapped(exception);
        }
        var transitionAt = nextWriteTime(draft);
        Status next = !draft.expiresAt().isAfter(transitionAt) ? Status.EXPIRED : failed ? Status.FAILED : Status.DRAFT;
        var transition = version(draft)
                .set(RedemptionDraftDO::getStatus, next.name())
                .set(RedemptionDraftDO::getSigningBlockhash, null)
                .set(RedemptionDraftDO::getLastValidBlockHeight, null)
                .set(RedemptionDraftDO::getSubmittedTxSignature, failed ? signature : null)
                .set(RedemptionDraftDO::getUpdatedAt, transitionAt);
        if (next != Status.DRAFT) {
            transition.set(RedemptionDraftDO::getRecipientCiphertext, null);
        }
        if (drafts.update(transition) != 1) {
            return concurrentConfirmation(draft, signature);
        }
        return state(draft, next, failed ? signature : null);
    }

    /**
     * 判断保存的块哈希是否超过已最终确认的区块高度。 / Checks whether the stored blockhash has expired at finalized height.
     *
     * @param draft 保存的签名窗口 / stored signing window
     * @return 最后有效高度已过去时为真 / true after the last valid block height
     */
    private boolean signingExpired(RedemptionDraftDO draft) {
        try {
            return BigInteger.valueOf(chain.finalizedBlockHeight(draft.network()))
                    .compareTo(draft.lastValidBlockHeight()) > 0;
        } catch (ChainException exception) {
            throw mapped(exception);
        }
    }

    /**
     * 草稿在协签之前超过应用期限时移除收件密文。
     * Removes delivery ciphertext when an unsigned draft exceeds its application deadline.
     *
     * @param draft 草稿快照 / draft snapshot
     * @param checkedAt UTC 应用期限判断时间 / UTC time used to check the application deadline
     * @return 同一版本草稿已成功过期时为真 / true when the same draft version was expired successfully
     */
    private boolean expireEditable(RedemptionDraftDO draft, OffsetDateTime checkedAt) {
        return drafts.update(version(draft).le(RedemptionDraftDO::getExpiresAt, checkedAt)
                .set(RedemptionDraftDO::getStatus, EXPIRED)
                .set(RedemptionDraftDO::getRecipientCiphertext, null)
                .set(RedemptionDraftDO::getUpdatedAt, nextWriteTime(draft))) == 1;
    }

    /**
     * 记录客户端提供的待查签名，后台仍独立查询永久凭证。
     * Remembers a client-provided signature without replacing independent permanent-receipt recovery.
     *
     * @param draft 签名窗口快照 / signing window snapshot
     * @param signature 通过格式验证的客户端签名或空 / well-formed client-provided signature or null
     */
    private void rememberSignature(RedemptionDraftDO draft, String signature) {
        if (signature != null && !signature.equals(draft.submittedTxSignature())) {
            drafts.update(version(draft)
                    .set(RedemptionDraftDO::getSubmittedTxSignature, signature)
                    .set(RedemptionDraftDO::getUpdatedAt, nextWriteTime(draft)));
        }
    }

    /**
     * 锁定本次草稿状态版本，令事件、凭证和唯一发货任务一起提交。
     * Claims this draft version so the chain event, receipt and single shipment commit together.
     *
     * @param draft 待最终确认的草稿 / draft awaiting finalization
     * @param target 已校验的钱包和 NFT 绑定 / verified wallet and NFT binding
     * @param proof 独立核验成功的最终链上凭证 / independently verified finalized proof
     * @return 可重复获取的履约确认 / replayable fulfillment confirmation
     */
    private Confirmation project(RedemptionDraftDO draft, Target target, Finalized proof) {
        // 本地投影前复核链上证明满足稳定索引键和地址约束。
        // Recheck stable index keys and addresses before persisting the proof.
        if (!SolanaWalletUtil.isTransactionSignature(proof.signature()) || !SolanaWalletUtil.isAddress(proof.receiptAddress())
                || !SolanaWalletUtil.isAddress(proof.programId()) || proof.slot() < 0 || proof.eventIndex() < 0) {
            throw new RedemptionExecutionException(Error.CHAIN_MISMATCH);
        }
        try {
            return Objects.requireNonNull(writes.execute(transaction -> {
                var recordedAt = nextWriteTime(draft);
                // 状态比较更新先占用草稿行，任何后续投影失败都会回滚。
                // The compare-and-set claims the draft row first and rolls back if any projection write fails.
                int claimed = drafts.update(version(draft)
                        .set(RedemptionDraftDO::getStatus, CONFIRMED)
                        .set(RedemptionDraftDO::getSubmittedTxSignature, proof.signature())
                        .set(RedemptionDraftDO::getUpdatedAt, recordedAt));
                if (claimed != 1) {
                    return concurrentConfirmation(draft, proof.signature());
                }

                // 只允许将公开的链上引用写入事件，收件密文保留在私有草稿，实物出库由仓库推进。
                // Index only public chain references, retain ciphertext in the private draft, and leave dispatch to the warehouse.
                var payload = json.writeValueAsString(Map.of(
                        "itemId", target.itemId(), "draftId", target.draftId(), "mintAddress", target.mintAddress(),
                        "redeemerWallet", target.redeemerWallet(), "receiptAddress", proof.receiptAddress()));
                chainEvents.insert(new ChainEventDO(target.network(), proof.signature(), proof.eventIndex(),
                        proof.programId(), ITEM_REDEEMED, BigInteger.valueOf(proof.slot()), proof.blockTime(),
                        payload, recordedAt));
                receipts.insert(new RedemptionReceiptDO(target.network(), target.itemId(), target.draftId(),
                        target.redeemerWallet(), target.mintAddress(), proof.receiptAddress(), proof.signature(),
                        proof.eventIndex(), recordedAt));

                var shipmentId = UUID.randomUUID();
                shipments.insert(new ShipmentDO(shipmentId, target.network(), target.itemId(), SHIPMENT_READY,
                        null, null, null, null, recordedAt, recordedAt));
                shipmentEvents.insert(new ShipmentEventDO(shipmentId, SHIPMENT_READY_KEY, SHIPMENT_READY,
                        null, null, recordedAt));
                return new Confirmation(draft.draftId(), Status.CONFIRMED, proof.signature(),
                        shipmentId, proof.receiptAddress());
            }));
        } catch (DuplicateKeyException conflict) {
            return concurrentConfirmation(draft, proof.signature());
        }
    }

    /**
     * 针对相同草稿重放已写入的确认，其他竞争结果由客户端重试。
     * Replays a persisted confirmation for the same draft and lets clients retry other races.
     *
     * @param draft 已授权访问的草稿 / authorized draft
     * @param signature 当前请求核验的签名 / signature being verified by the current request
     * @return 已写入的同一确认 / the same persisted confirmation
     */
    private Confirmation concurrentConfirmation(RedemptionDraftDO draft, String signature) {
        var indexed = indexedConfirmation(draft, signature);
        if (indexed != null) {
            return indexed;
        }
        throw new RedemptionExecutionException(Error.CONCURRENT_UPDATE);
    }

    /**
     * 重放同一钱包和草稿的已确认凭证及发货单。
     * Replays a finalized receipt and shipment for the same wallet and draft.
     *
     * @param draft 已授权访问的草稿 / authorized draft
     * @param signature 可选的请求交易签名 / optional requested transaction signature
     * @return 已完成结果，尚无凭证时为空 / prior completed result or null before indexing
     */
    private Confirmation indexedConfirmation(RedemptionDraftDO draft, String signature) {
        var receipt = receipt(draft.network(), draft.itemId());
        if (receipt == null) {
            return null;
        }
        if (!draft.draftId().equals(receipt.draftId()) || !draft.redeemerWallet().equals(receipt.redeemerWallet())) {
            // 已确认另一份草稿消耗该实物，先前持有人的草稿可终止并删除密文。
            // A different finalized draft consumed this item, so a former holder's draft may close and release its ciphertext.
            if (SIGNING.equals(draft.status()) || DRAFT.equals(draft.status())) {
                drafts.update(version(draft).set(RedemptionDraftDO::getStatus, FAILED)
                        .set(RedemptionDraftDO::getRecipientCiphertext, null)
                        .set(RedemptionDraftDO::getSubmittedTxSignature, null)
                        .set(RedemptionDraftDO::getSigningBlockhash, null)
                        .set(RedemptionDraftDO::getLastValidBlockHeight, null)
                        .set(RedemptionDraftDO::getUpdatedAt, nextWriteTime(draft)));
            }
            throw new RedemptionExecutionException(Error.ALREADY_REDEEMED);
        }
        if (signature != null && !signature.equals(receipt.txSignature())) {
            throw new RedemptionExecutionException(Error.CHAIN_MISMATCH);
        }
        var shipment = shipments.selectOne(Wrappers.lambdaQuery(ShipmentDO.class)
                .eq(ShipmentDO::getNetwork, draft.network()).eq(ShipmentDO::getItemId, draft.itemId()));
        if (shipment == null) {
            throw new RedemptionExecutionException(Error.CHAIN_UNAVAILABLE);
        }
        return new Confirmation(draft.draftId(), Status.CONFIRMED, receipt.txSignature(),
                shipment.shipmentId(), receipt.receiptAddress());
    }

    /**
     * 按复合键查询实物对应的唯一凭证。 / Reads the item's unique receipt by its composite key.
     *
     * @param network 当前 Solana 网络 / active Solana cluster
     * @param itemId 当前实物 / current physical item
     * @return 已索引凭证，无结果时为空 / indexed receipt or null
     */
    private RedemptionReceiptDO receipt(String network, UUID itemId) {
        return receipts.selectOne(Wrappers.lambdaQuery(RedemptionReceiptDO.class)
                .eq(RedemptionReceiptDO::getNetwork, network).eq(RedemptionReceiptDO::getItemId, itemId));
    }

    /**
     * 为同一归属及数据库版本构造有条件更新。 / Builds a scoped update for the same owner and database version.
     *
     * @param draft 预计原有状态和版本 / expected original state and version
     * @return MyBatis-Plus 条件更新 / MyBatis-Plus conditional update
     */
    private static LambdaUpdateWrapper<RedemptionDraftDO> version(RedemptionDraftDO draft) {
        return Wrappers.lambdaUpdate(RedemptionDraftDO.class)
                .eq(RedemptionDraftDO::getDraftId, draft.draftId()).eq(RedemptionDraftDO::getNetwork, draft.network())
                .eq(RedemptionDraftDO::getRedeemerWallet, draft.redeemerWallet())
                .eq(RedemptionDraftDO::getStatus, draft.status()).eq(RedemptionDraftDO::getUpdatedAt, draft.updatedAt());
    }

    /**
     * 返回一个未建立发货单的确认结果。 / Returns a confirmation without a created shipment.
     *
     * @param draft 草稿来源 / source draft
     * @param status 对外状态 / public status
     * @param signature 用于查证的签名，可为空 / signature for lookup, nullable
     * @return 不泄露收件资料的状态 / state without delivery information
     */
    private static Confirmation state(RedemptionDraftDO draft, Status status, String signature) {
        return new Confirmation(draft.draftId(), status, signature, null, null);
    }

    /**
     * 将独立网关错误转为脱敏业务失败。 / Converts an independent gateway error into a sanitized business failure.
     *
     * @param exception 链上核验失败 / chain verification failure
     * @return 固定提示的兑换异常 / redemption exception with fixed feedback
     */
    private static RedemptionExecutionException mapped(ChainException exception) {
        return new RedemptionExecutionException(switch (exception.failure()) {
            case UNAVAILABLE -> Error.CHAIN_UNAVAILABLE;
            case MISMATCH, FAILED -> Error.CHAIN_MISMATCH;
            case ALREADY_REDEEMED -> Error.ALREADY_REDEEMED;
            case INELIGIBLE -> Error.ASSET_NOT_OWNED;
        });
    }

    /** @return 与 PostgreSQL 微秒精度一致的 UTC 时间 / UTC time at PostgreSQL microsecond precision */
    private static OffsetDateTime now() {
        return OffsetDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
    }

    /**
     * 保证每次状态变更的数据库版本严格递增。 / Ensures a strictly increasing database version on each transition.
     *
     * @param draft 当前存储的草稿 / currently stored draft
     * @return 本次更新的 UTC 微秒时间 / UTC microsecond timestamp for this write
     */
    private static OffsetDateTime nextWriteTime(RedemptionDraftDO draft) {
        var current = now();
        return current.isAfter(draft.updatedAt()) ? current : draft.updatedAt().plus(1, ChronoUnit.MICROS);
    }
}