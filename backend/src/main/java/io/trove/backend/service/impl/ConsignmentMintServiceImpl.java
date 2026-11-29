package io.trove.backend.service.impl;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import io.trove.backend.api.ConsignmentMintApi;
import io.trove.backend.api.ConsignmentMintException;
import io.trove.backend.entity.ChainAssetDO;
import io.trove.backend.entity.ChainEventDO;
import io.trove.backend.entity.ConsignmentDO;
import io.trove.backend.entity.CustodyItemDO;
import io.trove.backend.mapper.ChainAssetMapper;
import io.trove.backend.mapper.ChainEventMapper;
import io.trove.backend.mapper.ConsignmentMapper;
import io.trove.backend.mapper.CustodyItemMapper;
import io.trove.backend.service.ConsignmentMintGateway;
import io.trove.backend.service.ConsignmentMintGateway.FinalizedMint;
import io.trove.backend.service.ConsignmentMintGateway.MintSubject;
import io.trove.backend.service.ConsignmentMintService;
import io.trove.backend.service.WalletSessionService;
import io.trove.backend.utils.SolanaWalletUtil;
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

import static io.trove.backend.api.ConsignmentMintException.Error.INVALID_MINT_REQUEST;
import static io.trove.backend.api.ConsignmentMintException.Error.MINT_ALREADY_ON_CHAIN;
import static io.trove.backend.api.ConsignmentMintException.Error.MINT_CONSIGNMENT_NOT_FOUND;
import static io.trove.backend.api.ConsignmentMintException.Error.MINT_NETWORK_CONFLICT;
import static io.trove.backend.api.ConsignmentMintException.Error.MINT_STATUS_CONFLICT;
import static io.trove.backend.api.ConsignmentMintException.Error.MINT_TRANSACTION_MISMATCH;

/** 从在库实物确定铸造对象，只索引已核验的最终确认事实。 / Resolves mint subjects from custody and indexes only verified finalized facts. */
@Service
public class ConsignmentMintServiceImpl implements ConsignmentMintService {

    /** 验收完成、尚未索引铸造的寄存状态。 / Consignment state after approval and before mint indexing. */
    private static final String PENDING_MINT = "APPROVED_PENDING_MINT";
    /** 已索引最终确认铸造的寄存状态。 / Consignment state after finalized mint indexing. */
    private static final String MINTED = "MINTED";
    /** 可安全铸造 NFT 的在库状态。 / Physical custody state eligible for NFT minting. */
    private static final String IN_VAULT = "IN_VAULT";
    /** 与 Anchor IDL 一致的铸造事件名称。 / Mint event name from the Anchor IDL. */
    private static final String MINT_EVENT_TYPE = "ItemMinted";

    /** 寄存单及第一次授权的铸造网络。 / Consignment and its initially authorized mint network. */
    private final ConsignmentMapper consignments;
    /** 已核验的实物编号和公开标题。 / Verified physical identity and public title. */
    private final CustodyItemMapper custody;
    /** NFT 和实物的最终确认绑定。 / Finalized binding between NFT and physical item. */
    private final ChainAssetMapper assets;
    /** 作为投影来源的最终确认事件。 / Finalized events that provide projection provenance. */
    private final ChainEventMapper events;
    /** 受信任的交易准备和链上证据核验。 / Trusted transaction preparation and on-chain evidence verification. */
    private final ConsignmentMintGateway mintChain;
    /** 将允许索引的公开事件字段转成 JSON。 / Serializes allowlisted public event fields as JSON. */
    private final JsonMapper json;
    /** 只覆盖短时数据库写入的事务。 / Short transaction for database writes only. */
    private final TransactionTemplate writes;

    /**
     * 装配数据库投影、网络核验及写事务。 / Wires database projections, network verification and write transactions.
     *
     * @param consignments 寄存单 Mapper / consignment mapper
     * @param custody 在库实物 Mapper / physical custody mapper
     * @param assets 链上 NFT 绑定 Mapper / on-chain NFT binding mapper
     * @param events 最终确认事件 Mapper / finalized event mapper
     * @param mintChain Solana 铸造网关 / Solana mint gateway
     * @param json 事件载荷序列化器 / event payload serializer
     * @param transactionManager PostgreSQL 事务管理器 / PostgreSQL transaction manager
     */
    public ConsignmentMintServiceImpl(
            ConsignmentMapper consignments, CustodyItemMapper custody, ChainAssetMapper assets,
            ChainEventMapper events, ConsignmentMintGateway mintChain, JsonMapper json,
            PlatformTransactionManager transactionManager
    ) {
        this.consignments = consignments;
        this.custody = custody;
        this.assets = assets;
        this.events = events;
        this.mintChain = mintChain;
        this.json = json;
        this.writes = new TransactionTemplate(transactionManager);
        // 返回已授权交易前先提交网络保留，避免调用方事务延后提交或回滚。
        // Commit the network reservation before releasing a signed transaction, independently of any caller transaction.
        this.writes.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** {@inheritDoc} */
    @Override
    public ConsignmentMintApi.Transaction prepare(WalletSessionService.Identity identity, UUID consignmentId) {
        var target = loadTarget(identity, consignmentId);
        if (MINTED.equals(target.consignment().status())) {
            throw new ConsignmentMintException(MINT_ALREADY_ON_CHAIN);
        }

        // 先完成 RPC 再抢占网络，网络不可用时仍保留首次准备的选择。
        // Complete RPC before reserving the network so failed preparation does not bind a cluster.
        var prepared = mintChain.prepare(target.subject());
        writes.executeWithoutResult(status -> reserveNetwork(identity, consignmentId));
        return new ConsignmentMintApi.Transaction(
                target.subject().network(), consignmentId, target.subject().itemId(), target.subject().recipientWallet(),
                prepared.mintAddress(), prepared.itemRecordAddress(), prepared.transactionBase64(), prepared.lastValidBlockHeight());
    }

    /** {@inheritDoc} */
    @Override
    public ConsignmentMintApi.Confirmation confirm(WalletSessionService.Identity identity, UUID consignmentId, String signature) {
        if (signature != null && !SolanaWalletUtil.isTransactionSignature(signature)) {
            throw new ConsignmentMintException(INVALID_MINT_REQUEST);
        }

        var target = loadTarget(identity, consignmentId);
        if (MINTED.equals(target.consignment().status())) {
            return replay(target, signature);
        }

        // RPC 核验不持有 PostgreSQL 行锁。 / Keep PostgreSQL row locks out of the RPC verification path.
        var finalized = mintChain.findFinalized(target.subject(), signature);
        if (finalized.isEmpty()) {
            return new ConsignmentMintApi.Confirmation(
                    target.subject().network(), consignmentId, target.subject().itemId(), target.subject().recipientWallet(),
                    signature, ConsignmentMintApi.Status.PENDING, null, null);
        }

        FinalizedMint mint = finalized.orElseThrow();
        validateFinalized(target, signature, mint);
        return writes.execute(status -> project(target, identity, mint));
    }

    /**
     * 用寄存单和在库记录确定实物及接收钱包。 / Resolves the item and recipient from the consignment and custody record.
     *
     * @param identity 仓库会话身份 / warehouse session identity
     * @param consignmentId 寄存单 UUID / consignment UUID
     * @return 带源状态及可信铸造参数的业务对象 / mint target with its source state and trusted mint parameters
     */
    private MintTarget loadTarget(WalletSessionService.Identity identity, UUID consignmentId) {
        var consignment = requireConsignment(identity, consignmentId);
        var storedItem = custody.selectOne(Wrappers.lambdaQuery(CustodyItemDO.class)
                .eq(CustodyItemDO::getConsignmentId, consignmentId));
        if (storedItem == null || PENDING_MINT.equals(consignment.status()) && !IN_VAULT.equals(storedItem.state())) {
            throw new ConsignmentMintException(MINT_STATUS_CONFLICT);
        }
        return new MintTarget(consignment, new MintSubject(identity.network(), storedItem.itemId(),
                consignment.depositorWallet(), identity.walletAddress(), storedItem.displayTitle()));
    }

    /**
     * 校验寄存状态与会话网络对该记录的铸造权限。 / Checks consignment eligibility and its mint network against the session.
     *
     * @param identity 仓库会话身份 / warehouse session identity
     * @param consignmentId 寄存单 UUID / consignment UUID
     * @return 存在且状态、网络合规的寄存单 / existing consignment with eligible status and network
     */
    private ConsignmentDO requireConsignment(WalletSessionService.Identity identity, UUID consignmentId) {
        var consignment = consignments.selectById(consignmentId);
        if (consignment == null) {
            throw new ConsignmentMintException(MINT_CONSIGNMENT_NOT_FOUND);
        }
        if (!PENDING_MINT.equals(consignment.status()) && !MINTED.equals(consignment.status())) {
            throw new ConsignmentMintException(MINT_STATUS_CONFLICT);
        }
        if (consignment.mintNetwork() != null && !consignment.mintNetwork().equals(identity.network())) {
            throw new ConsignmentMintException(MINT_NETWORK_CONFLICT);
        }
        return consignment;
    }

    /**
     * 仅在没有其它网络先占时保留网络。 / Reserves the cluster unless another network bound the consignment first.
     *
     * @param identity 仓库会话身份 / warehouse session identity
     * @param consignmentId 寄存单 UUID / consignment UUID
     */
    private void reserveNetwork(WalletSessionService.Identity identity, UUID consignmentId) {
        // 同时准备的两个网络只会有一方拿到可广播交易；同网络重试复用保留。
        // Only one cluster can receive a broadcastable transaction; retries on that cluster reuse the reservation.
        int updated = consignments.update(Wrappers.lambdaUpdate(ConsignmentDO.class)
                .eq(ConsignmentDO::getConsignmentId, consignmentId)
                .eq(ConsignmentDO::getStatus, PENDING_MINT)
                .isNull(ConsignmentDO::getMintNetwork)
                .set(ConsignmentDO::getMintNetwork, identity.network()));
        if (updated == 0 && MINTED.equals(requireConsignment(identity, consignmentId).status())) {
            throw new ConsignmentMintException(MINT_ALREADY_ON_CHAIN);
        }
    }

    /**
     * 检查核验结果所关联的用户输入和数据库所需字段。 / Validates request bindings and fields required by the finalized projection.
     *
     * @param target 预期的寄存单及铸造对象 / expected consignment and mint subject
     * @param requestedSignature 已校验格式的可选签名 / optional structurally valid transaction signature
     * @param mint 网关核验的最终确认事实 / finalized evidence verified by the gateway
     */
    private static void validateFinalized(MintTarget target, String requestedSignature, FinalizedMint mint) {
        if (!target.subject().recipientWallet().equals(mint.recipientWallet())
                || requestedSignature != null && !requestedSignature.equals(mint.signature())
                || !SolanaWalletUtil.isTransactionSignature(mint.signature())
                || !SolanaWalletUtil.isAddress(mint.programId())
                || !SolanaWalletUtil.isAddress(mint.mintAddress())
                || !SolanaWalletUtil.isAddress(mint.itemRecordAddress())
                || !SolanaWalletUtil.isAddress(mint.collectionMintAddress())
                || mint.slot() < 0 || mint.eventIndex() < 0) {
            throw new ConsignmentMintException(MINT_TRANSACTION_MISMATCH);
        }
    }

    /**
     * 在同一事务内推进寄存状态并插入事件与 NFT 绑定。 / Advances consignment status and inserts the event and NFT binding atomically.
     *
     * @param target 待索引的寄存单及已核验实物 / consignment and verified item to index
     * @param identity 仓库会话身份 / warehouse session identity
     * @param mint 经 Solana 网关验证的最终确认铸造事实 / finalized mint verified by the Solana gateway
     * @return 已提交索引或并发重试的同一结果 / indexed result or an equivalent concurrent replay
     */
    private ConsignmentMintApi.Confirmation project(
            MintTarget target, WalletSessionService.Identity identity, FinalizedMint mint
    ) {
        var consignmentId = target.consignment().consignmentId();
        var network = target.subject().network();
        var indexedAt = OffsetDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
        var originalUpdatedAt = target.consignment().updatedAt();
        var updatedAt = indexedAt.isBefore(originalUpdatedAt) ? originalUpdatedAt : indexedAt;

        // 先按源状态更新以取得行锁，并发确认同一实物时只会写一套投影。
        // Lock the row through a source-state transition so concurrent confirmations write one projection.
        int updated = consignments.update(Wrappers.lambdaUpdate(ConsignmentDO.class)
                .eq(ConsignmentDO::getConsignmentId, consignmentId)
                .eq(ConsignmentDO::getStatus, PENDING_MINT)
                .and(value -> value.isNull(ConsignmentDO::getMintNetwork)
                        .or().eq(ConsignmentDO::getMintNetwork, network))
                .set(ConsignmentDO::getMintNetwork, network)
                .set(ConsignmentDO::getStatus, MINTED)
                .set(ConsignmentDO::getUpdatedAt, updatedAt));
        if (updated == 0) {
            var current = loadTarget(identity, consignmentId);
            if (!MINTED.equals(current.consignment().status())) {
                throw new ConsignmentMintException(MINT_STATUS_CONFLICT);
            }
            return replay(current, mint.signature());
        }

        // 事件载荷仅保存公开链上字段，不包含物流、仓位或原始申报信息。
        // Store only public on-chain fields, excluding shipping, warehouse location and the original submission.
        var itemId = target.subject().itemId();
        String payload = json.writeValueAsString(Map.of(
                "itemId", itemId, "mintAddress", mint.mintAddress(),
                "itemRecordAddress", mint.itemRecordAddress(), "recipientWallet", mint.recipientWallet(),
                "collectionMintAddress", mint.collectionMintAddress()));
        var event = new ChainEventDO(network, mint.signature(), mint.eventIndex(), mint.programId(), MINT_EVENT_TYPE,
                BigInteger.valueOf(mint.slot()), mint.blockTime(), payload, indexedAt);
        var asset = new ChainAssetDO(network, itemId, mint.mintAddress(), mint.itemRecordAddress(),
                mint.collectionMintAddress(), mint.recipientWallet(), mint.signature(), mint.eventIndex());

        // 先写事件再写引用它的链上资产；任一步失败都会回滚寄存状态。
        // Write the event before its dependent asset; a failure in either insert rolls back the workflow transition.
        events.insert(event);
        assets.insert(asset);
        return completed(consignmentId, asset);
    }

    /**
     * 重放同一实物与链上签名已完成的结果，不重复创建投影。 / Replays the same already indexed item and signature without inserting again.
     *
     * @param target 已铸造的寄存单和实物 / minted consignment and item
     * @param signature 可选的签名，提供时须与已经索引的签名匹配 / optional signature that must match the indexed signature
     * @return 数据库保存的最终确认结果 / persisted finalized mint result
     */
    private ConsignmentMintApi.Confirmation replay(MintTarget target, String signature) {
        var asset = assets.selectOne(Wrappers.lambdaQuery(ChainAssetDO.class)
                .eq(ChainAssetDO::getNetwork, target.subject().network())
                .eq(ChainAssetDO::getItemId, target.subject().itemId()));
        if (asset == null || !target.subject().recipientWallet().equals(asset.mintedToWallet())) {
            throw new ConsignmentMintException(MINT_STATUS_CONFLICT);
        }
        if (signature != null && !asset.mintTxSignature().equals(signature)) {
            throw new ConsignmentMintException(MINT_TRANSACTION_MISMATCH);
        }
        return completed(target.consignment().consignmentId(), asset);
    }

    /**
     * 从已索引投影构建供仓库显示的铸造结果。 / Builds the warehouse confirmation response from the indexed projection.
     *
     * @param consignmentId 与投影对应的寄存单 UUID / consignment UUID related to the projection
     * @param asset 已索引的实物 NFT 绑定 / indexed physical-item NFT binding
     * @return 仓库显示的最终确认结果 / finalized result shown in the warehouse
     */
    private static ConsignmentMintApi.Confirmation completed(UUID consignmentId, ChainAssetDO asset) {
        return new ConsignmentMintApi.Confirmation(asset.network(), consignmentId, asset.itemId(), asset.mintedToWallet(),
                asset.mintTxSignature(), ConsignmentMintApi.Status.MINTED, asset.mintAddress(), asset.itemRecordAddress());
    }

    /**
     * 将寄存状态和对应铸造对象成对传递。 / Carries the consignment state together with its mint subject.
     *
     * @param consignment 铸造流程对应的寄存单 / consignment for the mint workflow
     * @param subject 确定的链上网络、实物和参与钱包 / resolved network, physical item and participating wallets
     */
    private record MintTarget(ConsignmentDO consignment, MintSubject subject) {
    }
}
