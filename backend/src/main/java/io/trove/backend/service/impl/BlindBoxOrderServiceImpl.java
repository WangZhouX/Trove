package io.trove.backend.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import io.trove.backend.api.BlindBoxException;
import io.trove.backend.api.BlindBoxOrderApi.*;
import io.trove.backend.entity.*;
import io.trove.backend.mapper.*;
import io.trove.backend.service.BlindBoxChainGateway;
import io.trove.backend.service.BlindBoxChainGateway.*;
import io.trove.backend.service.BlindBoxLocks;
import io.trove.backend.service.BlindBoxOrderService;
import io.trove.backend.service.WalletAccountRoleService;
import io.trove.backend.service.WalletSessionService.Identity;
import io.trove.backend.utils.SolanaWalletUtil;
import io.trove.backend.utils.SolanaWireUtil;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * 应用经链上核验的付款和领取事实，将实物分配、事件和订单变更提交到同一事务。
 * Applies verified payment and claim facts, committing prize allocation, events and order changes together.
 */
@Service
public class BlindBoxOrderServiceImpl implements BlindBoxOrderService {

    /** 保存到现有事件索引的付款和铸造事件类型。 / Payment and mint event types recorded in the existing event index. */
    private static final String PAYMENT_EVENT = "BlindBoxPurchased";
    private static final String MINT_EVENT = "BlindBoxClaimed";
    /** 可向买家公开的最终领取失败码。 / Finalized claim failure code safe to show to the buyer. */
    private static final String TRANSACTION_FAILED = "BLIND_BOX_TRANSACTION_FAILED";
    /** 每次对账处理的最大订单条数。 / Maximum number of orders per reconciliation pass. */
    private static final int SCAN_SIZE = 16;
    /** 本地可信的按件随机来源及对账日志。 / Trusted local random source for prize selection and reconciliation logger. */
    private final SecureRandom random = new SecureRandom();
    private final Logger logger = LoggerFactory.getLogger(BlindBoxOrderServiceImpl.class);

    /** 共用订单视图和短事务，取得系列锁后不访问 RPC。 / Shared order views and short writes without RPC under batch locks. */
    private final BlindBoxOrderReadService reads;
    private final TransactionTemplate writes;
    private final BlindBoxLocks locks;
    /** 订单、开盒、系列、库存、实物及链上索引的 Mapper。 / Mappers for order, opening, batch, prize, custody and chain projections. */
    private final BlindBoxOrderMapper orders;
    private final BlindBoxOpeningMapper openings;
    private final BlindBoxSeriesMapper series;
    private final BlindBoxInventoryMapper inventories;
    private final CustodyItemMapper custody;
    private final ChainEventMapper events;
    private final ChainAssetMapper assets;
    /** 序列化允许字段的事件内容。 / Serializes allowlisted event payloads. */
    private final JsonMapper json;
    /** 可选链上适配器及各网络部署程序。 / Optional chain adapter and configured programs by network. */
    private final ObjectProvider<BlindBoxChainGateway> chain;
    private final Map<String, String> programs;
    /** 两种对账的游标，扫描结束回绕。 / Cursors that wrap when payment and claim scans reach the end. */
    private UUID lastPaymentOrder;
    private UUID lastOpeningOrder;

    /**
     * 装配订单、事务和链上依赖。 / Wires the order, transaction and chain dependencies.
     * @param reads 订单视图 / order views
     * @param transactions 数据库事务管理器 / database transaction manager
     * @param locks PostgreSQL 写入锁 / PostgreSQL write locks
     * @param orders 订单 Mapper / order mapper
     * @param openings 开盒 Mapper / opening mapper
     * @param series 系列 Mapper / batch mapper
     * @param inventories 奖池库存 Mapper / prize inventory mapper
     * @param custody 实物 Mapper / custody mapper
     * @param events 最终链上事件 Mapper / finalized chain event mapper
     * @param assets 实物 NFT 绑定 Mapper / item NFT binding mapper
     * @param json 事件序列化器 / event serializer
     * @param chain 可选的盲盒链上适配 / optional blind-box chain adapter
     * @param localnetProgram 可选的 Localnet Trove 程序 / optional Localnet Trove program
     * @param devnetProgram 可选的 Devnet Trove 程序 / optional Devnet Trove program
     */
    public BlindBoxOrderServiceImpl(BlindBoxOrderReadService reads, PlatformTransactionManager transactions,
                                    BlindBoxLocks locks, BlindBoxOrderMapper orders, BlindBoxOpeningMapper openings,
                                    BlindBoxSeriesMapper series, BlindBoxInventoryMapper inventories,
                                    CustodyItemMapper custody, ChainEventMapper events, ChainAssetMapper assets,
                                    JsonMapper json, ObjectProvider<BlindBoxChainGateway> chain,
                                    @Value("${trove.solana.localnet-trove-program-id:}") String localnetProgram,
                                    @Value("${trove.solana.devnet-trove-program-id:}") String devnetProgram) {
        this.reads = reads;
        this.writes = new TransactionTemplate(transactions);
        this.locks = locks;
        this.orders = orders;
        this.openings = openings;
        this.series = series;
        this.inventories = inventories;
        this.custody = custody;
        this.events = events;
        this.assets = assets;
        this.json = json;
        this.chain = chain;
        this.programs = Map.of("localnet", localnetProgram, "devnet", devnetProgram);
    }

    /** {@inheritDoc} */
    @Override
    public Checkout create(Identity identity, CreateRequest request) {
        if (request == null || request.seriesId() == null || request.clientRequestId() == null
                || request.expectedPriceLamports() == null || !request.expectedPriceLamports().matches("[1-9][0-9]{0,19}")) {
            throw invalid();
        }
        var price = new BigInteger(request.expectedPriceLamports());
        if (!unsigned(price)) {
            throw invalid();
        }
        var existing = findRequest(identity, request.clientRequestId());
        if (existing != null) {
            return replay(identity, request, price, existing);
        }

        // 先准备付款，再在数据库短事务占库存，且只返回已落库订单的精确交易。
        // Prepare payment before holding stock, and return only the exact payment for a committed order.
        var batch = findSeries(identity.network(), request.seriesId());
        checkPurchasable(batch, price);
        // 拒绝收款钱包给自己付款，避免占位后才发现链上不能成交。
        // Reject a payment to the buyer itself before holding inventory for an unpayable order.
        if (identity.walletAddress().equals(batch.treasuryWallet())) {
            throw error(HttpStatus.CONFLICT, "BLIND_BOX_BUYER_IS_TREASURY", "请切换到买家钱包，收款钱包不能购买该系列。");
        }
        var gateway = requireGateway();
        var terms = new PaymentTerms(UUID.randomUUID(), batch.seriesId(), identity.network(), requireProgram(identity.network()),
                identity.walletAddress(), batch.treasuryWallet(), price);
        var window = gateway.paymentWindow(terms);
        if (window == null || !SolanaWalletUtil.isAddress(window.receiptAddress()) || !unsigned(window.expiresAtSlot())) {
            throw unavailable();
        }
        var subject = new PaymentSubject(terms, window);
        var transaction = paymentTransaction(gateway, subject);
        var reserved = Objects.requireNonNull(writes.execute(tx -> reserve(identity, request.clientRequestId(), subject)));
        if (!terms.orderId().equals(reserved.orderId())) {
            return replay(identity, request, price, reserved);
        }
        return new Checkout(get(identity, reserved.orderId()), transaction, true);
    }

    /** {@inheritDoc} */
    @Override
    public PageResult<BuyerOrder> list(Identity identity, OrderStatus status, OpeningStatus openingStatus, int page, int size) {
        return reads.page(identity.network(), identity.walletAddress(), null, status, openingStatus, page, size);
    }

    /** {@inheritDoc} */
    @Override
    public BuyerOrder get(Identity identity, UUID orderId) {
        return reads.one(identity.network(), identity.walletAddress(), null, orderId);
    }

    /** {@inheritDoc} */
    @Override
    public PageResult<BuyerOrder> listWarehouse(Identity identity, UUID seriesId, OrderStatus status,
                                                OpeningStatus openingStatus, String buyerWallet, int page, int size) {
        requireWarehouse(identity);
        findSeries(identity.network(), seriesId);
        if (buyerWallet != null && !SolanaWalletUtil.isAddress(buyerWallet)) {
            throw invalid();
        }
        return reads.page(identity.network(), buyerWallet, seriesId, status, openingStatus, page, size);
    }

    /** {@inheritDoc} */
    @Override
    public BuyerOrder getWarehouse(Identity identity, UUID seriesId, UUID orderId) {
        requireWarehouse(identity);
        findSeries(identity.network(), seriesId);
        return reads.one(identity.network(), null, seriesId, orderId);
    }

    /** {@inheritDoc} */
    @Override
    public BuyerOrder confirmPayment(Identity identity, UUID orderId, String signature) {
        checkSignature(signature);
        var order = findOwn(identity, orderId);
        if (pending(order)) {
            synchronizePayment(requireGateway(), order, signature);
        }
        return get(identity, orderId);
    }

    /** {@inheritDoc} */
    @Override
    public BuyerOrder open(Identity identity, UUID orderId) {
        var attempted = findOwn(identity, orderId);
        writes.executeWithoutResult(tx -> {
            // 重复点击在同一系列的锁内读取原揭晓记录，暂停发售不影响已付款订单。
            // Replay the original reveal under the batch lock. Pausing does not block paid openings.
            locks.lockSeries(attempted.seriesId());
            var order = findOwn(identity, orderId);
            requirePaid(order);
            if (openings.selectById(orderId) == null) {
                var item = prizeItem(order);
                var program = verifiedProgram(order);
                var now = now();
                openings.insert(new BlindBoxOpeningDO(orderId, OpeningStatus.MINT_PENDING.name(),
                        derive(program, "mint", item.itemId()), null, null, now, now, null));
            }
        });
        return get(identity, orderId);
    }

    /** {@inheritDoc} */
    @Override
    public Claim claimTransaction(Identity identity, UUID orderId) {
        var order = findOwn(identity, orderId);
        var opening = requireOpening(order);
        if (completed(opening)) {
            return new Claim(get(identity, orderId), null);
        }
        var gateway = requireGateway();
        var subject = claimSubject(order, opening);
        synchronizeClaim(gateway, order, subject, null);
        var current = get(identity, orderId);
        if (current.opening().status() == OpeningStatus.COMPLETED) {
            return new Claim(current, null);
        }
        var transaction = gateway.prepareClaim(subject);
        if (transaction == null || !validTransaction(transaction.transactionBase64(), transaction.lastValidBlockHeight())
                || !subject.itemId().equals(transaction.itemId()) || !order.buyerWallet().equals(transaction.recipientWallet())
                || !subject.itemRecordAddress().equals(transaction.itemRecordAddress())
                || !subject.expectedMintAddress().equals(transaction.expectedMintAddress())) {
            throw unavailable();
        }
        return new Claim(current, transaction);
    }

    /** {@inheritDoc} */
    @Override
    public BuyerOrder confirmClaim(Identity identity, UUID orderId, String signature) {
        checkSignature(signature);
        var order = findOwn(identity, orderId);
        var opening = requireOpening(order);
        if (!completed(opening)) {
            try {
                synchronizeClaim(requireGateway(), order, claimSubject(order, opening), signature);
            } catch (BlindBoxException failure) {
                if (failure.status() == HttpStatus.UNPROCESSABLE_CONTENT
                        && TRANSACTION_FAILED.equals(failure.response().code())) {
                    // 只记录已核验失败，避免覆盖并发完成的领取。 / Record verified failures only while the claim is pending.
                    openings.update(Wrappers.<BlindBoxOpeningDO>lambdaUpdate()
                            .eq(BlindBoxOpeningDO::getOrderId, orderId)
                            .eq(BlindBoxOpeningDO::getStatus, OpeningStatus.MINT_PENDING.name())
                            .set(BlindBoxOpeningDO::getLastErrorCode, TRANSACTION_FAILED)
                            .set(BlindBoxOpeningDO::getUpdatedAt, now()));
                }
                throw failure;
            }
        }
        return get(identity, orderId);
    }


    /**
     * 在请求键和系列锁内复查并占用一盒容量。 / Rechecks and holds capacity under the request and release locks.
     * @param identity 当前买家 / current buyer
     * @param requestId 买家本次请求 UUID / client request UUID
     * @param subject 在事务外准备好的固定报价 / fixed quote prepared outside the transaction
     * @return 新订单或同键竞争产生的订单 / new order or existing winner for the same key
     */
    private BlindBoxOrderDO reserve(Identity identity, UUID requestId, PaymentSubject subject) {
        var terms = subject.terms();
        locks.lockOrderRequest(identity.network(), identity.walletAddress(), requestId);
        var existing = findRequest(identity, requestId);
        if (existing != null) {
            return existing;
        }
        locks.lockSeries(terms.seriesId());
        var batch = findSeries(identity.network(), terms.seriesId());
        checkPurchasable(batch, terms.priceLamports());
        if (!terms.treasuryWallet().equals(batch.treasuryWallet())) {
            throw conflict("收款信息已更新，请重新下单。");
        }

        // 只占数量，未确认付款的订单没有实物编号。
        // Hold one unit of capacity and leave the exact prize unassigned until payment finalizes.
        long physicalAvailable = inventories.selectCount(availableStock(terms.seriesId()));
        long holds = orders.selectCount(Wrappers.<BlindBoxOrderDO>lambdaQuery()
                .eq(BlindBoxOrderDO::getSeriesId, terms.seriesId())
                .eq(BlindBoxOrderDO::getStatus, OrderStatus.PENDING_PAYMENT.name()));
        if (physicalAvailable <= holds) {
            throw error(HttpStatus.CONFLICT, "BLIND_BOX_STOCK_UNAVAILABLE", "当前没有可下单的盲盒。");
        }

        var now = now();
        var entry = new BlindBoxOrderDO(terms.orderId(), terms.seriesId(), terms.network(), terms.buyerWallet(),
                requestId, terms.priceLamports(), terms.treasuryWallet(), OrderStatus.PENDING_PAYMENT.name(),
                subject.window().expiresAtSlot(), subject.window().receiptAddress(), null, null, null,
                now, now, null, null);
        orders.insert(entry);
        return entry;
    }

    /**
     * 判定请求是否完全相同，重签付款前先补查状态。 / Confirms an exact replay and reconciles before offering a fresh signature.
     * @param identity 当前买家 / current buyer
     * @param request 原始重试请求 / replay input
     * @param price 已验证的买家报价 / validated buyer price
     * @param order 命中请求键的订单 / committed order for the key
     * @return 原订单及可用的付款交易 / original order with any available payment transaction
     */
    private Checkout replay(Identity identity, CreateRequest request, BigInteger price, BlindBoxOrderDO order) {
        if (!request.seriesId().equals(order.seriesId()) || !price.equals(order.priceLamports())) {
            throw error(HttpStatus.CONFLICT, "BLIND_BOX_REQUEST_CONFLICT", "该请求号已对应另一笔下单请求。");
        }
        if (!pending(order)) {
            return new Checkout(get(identity, order.orderId()), null, false);
        }
        var gateway = requireGateway();
        synchronizePayment(gateway, order, null);
        var view = get(identity, order.orderId());
        return new Checkout(view, view.status() == OrderStatus.PENDING_PAYMENT
                ? paymentTransaction(gateway, paymentSubject(order, requireProgram(order.network()))) : null, false);
    }

    /**
     * 校验网关提供的付款事实并应用变更。 / Validates and applies the gateway's payment facts.
     * @param gateway 事务外访问的链上适配器 / chain adapter accessed outside the transaction
     * @param order 当前待付款订单 / current pending order
     * @param signature 可空的 RPC 定位线索 / optional RPC lookup hint
     */
    private void synchronizePayment(BlindBoxChainGateway gateway, BlindBoxOrderDO order, String signature) {
        var subject = paymentSubject(order, requireProgram(order.network()));
        var check = gateway.inspectPayment(subject, signature);
        if (check instanceof FinalizedPayment payment) {
            if (!subject.equals(payment.subject()) || !matchesEvent(subject.terms(), payment.event())
                    || payment.event().slot().compareTo(subject.window().expiresAtSlot()) > 0) {
                throw mismatch();
            }
            // 锁内重读状态，重复回调不会抽取第二件实物。
            // Recheck state under the lock so replayed callbacks cannot draw another unit.
            safeWrite(() -> writes.executeWithoutResult(tx -> allocate(order, payment.event())));
        } else if (check instanceof AbsentPayment absence && unsigned(absence.finalizedSlot())
                && absence.finalizedSlot().compareTo(order.expiresAtSlot()) > 0) {
            writes.executeWithoutResult(tx -> expire(order));
        } else if (check == null) {
            throw unavailable();
        }
    }

    /**
     * 原子写付款事件并分配一件仍在库的实物。 / Atomically saves the payment event and allocates one physical item.
     * @param attempted 事务外完成核验的订单 / input order after chain verification outside the transaction
     * @param event 最终成功事件位置 / finalized successful event location
     */
    private void allocate(BlindBoxOrderDO attempted, Event event) {
        locks.lockSeries(attempted.seriesId());
        var order = orders.selectById(attempted.orderId());
        if (!pending(order)) {
            if (OrderStatus.PAID.name().equals(order.status()) && event.signature().equals(order.paymentTxSignature())
                    && event.eventIndex() == order.paymentEventIndex()) {
                return;
            }
            throw conflict("订单付款状态已变更，请刷新后核对。");
        }

        // 在已排序的候选实物中用安全随机行号抽取，事务锁串行化同批次分配。
        // Draw a secure random offset into ordered candidates while holding the batch write lock.
        var candidates = availableStock(order.seriesId());
        long count = inventories.selectCount(candidates);
        if (count <= 0) {
            throw conflict("已付款订单未找到可分配实物，请联系库管核对。");
        }
        var selected = inventories.selectPage(new Page<>(random.nextLong(count) + 1, 1, false),
                candidates.orderByAsc(BlindBoxInventoryDO::getInventoryId)).getRecords().getFirst();
        requirePrizeCustody(custody.selectById(selected.itemId()));
        var at = now();
        saveEvent(event, PAYMENT_EVENT, at, Map.of("orderId", order.orderId(), "seriesId", order.seriesId(),
                "buyerWallet", order.buyerWallet(), "treasuryWallet", order.treasuryWallet(),
                "priceLamports", order.priceLamports().toString(), "receiptAddress", order.paymentReceiptAddress()));
        requireUpdated(inventories.update(Wrappers.<BlindBoxInventoryDO>lambdaUpdate()
                .eq(BlindBoxInventoryDO::getInventoryId, selected.inventoryId())
                .eq(BlindBoxInventoryDO::getStatus, "AVAILABLE").set(BlindBoxInventoryDO::getStatus, "ALLOCATED")
                .set(BlindBoxInventoryDO::getUpdatedAt, at)));
        requireUpdated(orders.update(Wrappers.<BlindBoxOrderDO>lambdaUpdate()
                .eq(BlindBoxOrderDO::getOrderId, order.orderId())
                .eq(BlindBoxOrderDO::getStatus, OrderStatus.PENDING_PAYMENT.name())
                .set(BlindBoxOrderDO::getStatus, OrderStatus.PAID.name())
                .set(BlindBoxOrderDO::getPaymentTxSignature, event.signature())
                .set(BlindBoxOrderDO::getPaymentEventIndex, event.eventIndex())
                .set(BlindBoxOrderDO::getAllocatedInventoryId, selected.inventoryId())
                .set(BlindBoxOrderDO::getPaidAt, at).set(BlindBoxOrderDO::getUpdatedAt, at)));
    }

    /**
     * 释放已证明过期未付款的占位。 / Releases capacity after proving the unpaid order has expired.
     * @param order 已证明上链截止且无回执的订单 / order with proven expiry and absence of its receipt
     */
    private void expire(BlindBoxOrderDO order) {
        locks.lockSeries(order.seriesId());
        var at = now();
        orders.update(Wrappers.<BlindBoxOrderDO>lambdaUpdate()
                .eq(BlindBoxOrderDO::getOrderId, order.orderId())
                .eq(BlindBoxOrderDO::getStatus, OrderStatus.PENDING_PAYMENT.name())
                .set(BlindBoxOrderDO::getStatus, OrderStatus.EXPIRED.name())
                .set(BlindBoxOrderDO::getExpiredAt, at).set(BlindBoxOrderDO::getUpdatedAt, at));
    }

    /**
     * 核验领取后的实际到账信息。 / Validates finalized NFT delivery metadata.
     * @param gateway 当前链上适配器 / active chain adapter
     * @param order 已付款订单 / paid order
     * @param subject 同一订单及实物的领取主题 / claim subject for this order and item
     * @param signature 可选的交易签名线索 / optional transaction signature hint
     */
    private void synchronizeClaim(BlindBoxChainGateway gateway, BlindBoxOrderDO order, ClaimSubject subject, String signature) {
        gateway.findClaim(subject, signature).ifPresent(proof -> {
            if (!matchesEvent(subject.payment().terms(), proof.event())
                    || !order.orderId().equals(proof.orderId()) || !subject.itemId().equals(proof.itemId())
                    || !order.paymentReceiptAddress().equals(proof.receiptAddress())
                    || !order.buyerWallet().equals(proof.recipientWallet())
                    || !subject.itemRecordAddress().equals(proof.itemRecordAddress())
                    || !subject.expectedMintAddress().equals(proof.mintAddress())
                    || !subject.collectionMintAddress().equals(proof.collectionMintAddress())) {
                throw mismatch();
            }
            safeWrite(() -> writes.executeWithoutResult(tx -> completeClaim(order, proof)));
        });
    }

    /**
     * 同一事务发布 NFT 绑定、领取完成及库存发放状态。 / Commits the NFT binding, completed claim and issued stock together.
     * @param attempted 已核验领取的订单 / order with a verified claim
     * @param proof 交易中的最终领取证据 / finalized delivery evidence in the transaction
     */
    private void completeClaim(BlindBoxOrderDO attempted, FinalizedClaim proof) {
        locks.lockSeries(attempted.seriesId());
        var order = orders.selectById(attempted.orderId());
        var opening = requireOpening(order);
        if (completed(opening)) {
            if (opening.expectedMintAddress().equals(proof.mintAddress())
                    && opening.mintTxSignature().equals(proof.event().signature())) {
                return;
            }
            throw conflict("订单已经登记了另一笔领取回执。");
        }
        var inventory = assignedPrize(order);
        if (!inventory.itemId().equals(proof.itemId()) || !opening.expectedMintAddress().equals(proof.mintAddress())) {
            throw mismatch();
        }
        var event = proof.event();
        var at = now();
        saveEvent(event, MINT_EVENT, at, Map.of("orderId", order.orderId(), "itemId", proof.itemId(),
                "mintAddress", proof.mintAddress(), "recipientWallet", proof.recipientWallet()));
        var binding = new ChainAssetDO(order.network(), proof.itemId(), proof.mintAddress(), proof.itemRecordAddress(),
                proof.collectionMintAddress(), order.buyerWallet(), event.signature(), event.eventIndex());
        var existing = assets.selectOne(Wrappers.<ChainAssetDO>lambdaQuery()
                .eq(ChainAssetDO::getNetwork, order.network()).eq(ChainAssetDO::getItemId, proof.itemId()));
        if (existing == null) {
            assets.insert(binding);
        } else if (!binding.equals(existing)) {
            throw conflict("实物已经登记了另一项 NFT 绑定。");
        }
        requireUpdated(openings.update(Wrappers.<BlindBoxOpeningDO>lambdaUpdate()
                .eq(BlindBoxOpeningDO::getOrderId, order.orderId())
                .eq(BlindBoxOpeningDO::getStatus, OpeningStatus.MINT_PENDING.name())
                .set(BlindBoxOpeningDO::getStatus, OpeningStatus.COMPLETED.name())
                .set(BlindBoxOpeningDO::getMintTxSignature, event.signature())
                .set(BlindBoxOpeningDO::getLastErrorCode, null)
                .set(BlindBoxOpeningDO::getCompletedAt, at).set(BlindBoxOpeningDO::getUpdatedAt, at)));
        requireUpdated(inventories.update(Wrappers.<BlindBoxInventoryDO>lambdaUpdate()
                .eq(BlindBoxInventoryDO::getInventoryId, inventory.inventoryId())
                .eq(BlindBoxInventoryDO::getStatus, "ALLOCATED")
                .set(BlindBoxInventoryDO::getStatus, "ISSUED").set(BlindBoxInventoryDO::getUpdatedAt, at)));
    }

    /**
     * 写入允许字段的链上索引事件并核对去重命中。 / Persists allowlisted event data and verifies an existing match.
     * @param event 最终确认事件 / finalized event
     * @param type 稳定事件名 / stable event name
     * @param at 索引写入时间 / indexing timestamp
     * @param payload 仅保留可公开业务字段 / allowlisted public fields
     */
    private void saveEvent(Event event, String type, OffsetDateTime at, Map<String, Object> payload) {
        var existing = findEvent(event.network(), event.signature(), event.eventIndex());
        var payloadJson = json.writeValueAsString(payload);
        if (existing == null) {
            events.insert(new ChainEventDO(event.network(), event.signature(), event.eventIndex(), event.programId(),
                    type, event.slot(), event.blockTime(), payloadJson, at));
        } else if (!type.equals(existing.eventType()) || !event.programId().equals(existing.programId())
                || !event.slot().equals(existing.slot())
                || !json.readTree(payloadJson).equals(json.readTree(existing.payload()))) {
            throw conflict("该链上事件已经用于其他结果。");
        }
    }

    /** @param write 已有事务边界的投影写入 / projection write with its own transaction boundary */
    private static void safeWrite(Runnable write) {
        try {
            write.run();
        } catch (DataIntegrityViolationException conflict) {
            throw conflict("链上凭证或实物已被登记，请刷新订单后核对。");
        }
    }


    /**
     * 构造后端已分配奖品的链上领取主题。 / Builds the on-chain claim subject for the assigned prize.
     * @param order 已付款订单 / paid order
     * @param opening 对应的一次性开盒记录 / single opening record
     * @return 绑定同一实物和买家的领取主题 / claim bound to the same item and buyer
     */
    private ClaimSubject claimSubject(BlindBoxOrderDO order, BlindBoxOpeningDO opening) {
        var item = prizeItem(order);
        var program = verifiedProgram(order);
        var mint = derive(program, "mint", item.itemId());
        if (!mint.equals(opening.expectedMintAddress())) {
            throw conflict("登记的奖品 Mint 与领取记录不一致。");
        }
        return new ClaimSubject(paymentSubject(order, program), item.itemId(), derive(program, "item", item.itemId()),
                mint, SolanaWireUtil.findProgramAddress(program, "collection".getBytes(StandardCharsets.UTF_8)),
                item.displayTitle(), item.publicImageUri());
    }

    /**
     * 使用原付款事件核对领取必须使用的 Trove 程序。
     * Confirms that the claim targets the Trove program that recorded the original payment.
     * @param order 已付款且已索引事件的订单 / paid order with an indexed event
     * @return 付款证据确认的 Trove 程序 / Trove program verified by the payment proof
     */
    private String verifiedProgram(BlindBoxOrderDO order) {
        var event = findEvent(order.network(), order.paymentTxSignature(), order.paymentEventIndex());
        var configured = programs.get(order.network());
        if (event == null || !PAYMENT_EVENT.equals(event.eventType()) || !SolanaWalletUtil.isAddress(event.programId())
                || (SolanaWalletUtil.isAddress(configured) && !configured.equals(event.programId()))) {
            throw conflict("订单缺少已核验的 Trove 付款事件。");
        }
        return event.programId();
    }

    /** @param id 系列标识 / release ID
     *  @return 可分配库存查询 / allocatable stock query */
    private static LambdaQueryWrapper<BlindBoxInventoryDO> availableStock(UUID id) {
        return Wrappers.<BlindBoxInventoryDO>lambdaQuery().eq(BlindBoxInventoryDO::getSeriesId, id)
                .eq(BlindBoxInventoryDO::getStatus, "AVAILABLE");
    }

    /** @param identity 当前买家 / current buyer
     *  @param requestId 买家原业务幂等键 / buyer's original idempotency key
     *  @return 当前会话已有的订单，可空 / existing order in this scope or null */
    private BlindBoxOrderDO findRequest(Identity identity, UUID requestId) {
        return orders.selectOne(Wrappers.<BlindBoxOrderDO>lambdaQuery()
                .eq(BlindBoxOrderDO::getNetwork, identity.network()).eq(BlindBoxOrderDO::getBuyerWallet, identity.walletAddress())
                .eq(BlindBoxOrderDO::getClientRequestId, requestId));
    }

    /** @param identity 当前认证买家 / current authenticated buyer
     *  @param id 订单标识 / order ID
     *  @return 会话网络和钱包均匹配的业务记录 / order matching both network and wallet */
    private BlindBoxOrderDO findOwn(Identity identity, UUID id) {
        var result = orders.selectOne(Wrappers.<BlindBoxOrderDO>lambdaQuery().eq(BlindBoxOrderDO::getOrderId, id)
                .eq(BlindBoxOrderDO::getNetwork, identity.network())
                .eq(BlindBoxOrderDO::getBuyerWallet, identity.walletAddress()));
        if (result == null) {
            throw error(HttpStatus.NOT_FOUND, "BLIND_BOX_ORDER_NOT_FOUND", "找不到该盲盒订单。");
        }
        return result;
    }

    /** @param network 会话网络 / session network
     *  @param id 系列标识 / release ID
     *  @return 符合网络边界的系列 / release within the network scope */
    private BlindBoxSeriesDO findSeries(String network, UUID id) {
        var result = series.selectById(id);
        if (result == null || !network.equals(result.network())) {
            throw error(HttpStatus.NOT_FOUND, "BLIND_BOX_SERIES_NOT_FOUND", "找不到该盲盒系列。");
        }
        return result;
    }

    /** @param network 事件网络 / event cluster
     *  @param signature 交易签名 / transaction signature
     *  @param index 从零开始的交易内事件序号 / zero-based event ordinal
     *  @return 已索引事件，可空 / indexed event or null */
    private ChainEventDO findEvent(String network, String signature, int index) {
        return events.selectOne(Wrappers.<ChainEventDO>lambdaQuery().eq(ChainEventDO::getNetwork, network)
                .eq(ChainEventDO::getTxSignature, signature).eq(ChainEventDO::getEventIndex, index));
    }

    /** @param order 已付款且分配库存的订单 / paid order with a stock allocation
     *  @return 已分配的同系列库存 / allocated stock from the same release */
    private BlindBoxInventoryDO assignedPrize(BlindBoxOrderDO order) {
        requirePaid(order);
        var prize = inventories.selectById(order.allocatedInventoryId());
        if (prize == null || !order.seriesId().equals(prize.seriesId())
                || (!"ALLOCATED".equals(prize.status()) && !"ISSUED".equals(prize.status()))) {
            throw conflict("订单尚无一致的实物分配记录。");
        }
        return prize;
    }

    /** @param order 已分配奖品的订单 / order with assigned prize
     *  @return 可发放的仓库实物 / warehouse item eligible for delivery */
    private CustodyItemDO prizeItem(BlindBoxOrderDO order) {
        return requirePrizeCustody(custody.selectById(assignedPrize(order).itemId()));
    }

    /** @param item 仓库实物记录 / warehouse custody record
     *  @return 未出库的仓库盲盒奖品 / eligible vaulted blind-box prize */
    private static CustodyItemDO requirePrizeCustody(CustodyItemDO item) {
        if (item == null || !"BLIND_BOX".equals(item.originType()) || !"IN_VAULT".equals(item.state())) {
            throw conflict("奖品未处于可发放的仓库状态。");
        }
        return item;
    }

    /** @param order 当前订单 / current order
     *  @return 已付款订单的开盒记录 / opening of a paid order */
    private BlindBoxOpeningDO requireOpening(BlindBoxOrderDO order) {
        requirePaid(order);
        var opening = openings.selectById(order.orderId());
        if (opening == null) {
            throw conflict("请先开盒后再领取 NFT。");
        }
        return opening;
    }

    /** @param order 需要核对付款的订单 / order whose payment must be verified */
    private static void requirePaid(BlindBoxOrderDO order) {
        if (!OrderStatus.PAID.name().equals(order.status()) || order.allocatedInventoryId() == null
                || order.paymentTxSignature() == null || order.paymentEventIndex() == null) {
            throw conflict("请先完成并确认盲盒付款。");
        }
    }

    /** @param order 当前订单 / current order
     *  @return 仍占用待付款库存时为真 / true while holding unpaid capacity */
    private static boolean pending(BlindBoxOrderDO order) {
        return OrderStatus.PENDING_PAYMENT.name().equals(order.status());
    }

    /** @param opening 开盒记录 / opening record
     *  @return 已铸造并索引时为真 / true once the mint is finalized and indexed */
    private static boolean completed(BlindBoxOpeningDO opening) {
        return OpeningStatus.COMPLETED.name().equals(opening.status());
    }

    /** @param order 已保存的订单 / committed order
     *  @param program 核验使用的 Trove 程序 / Trove program used for verification
     *  @return 包含原始付款报价的核验主题 / verification subject with the original quote */
    private static PaymentSubject paymentSubject(BlindBoxOrderDO order, String program) {
        return new PaymentSubject(new PaymentTerms(order.orderId(), order.seriesId(), order.network(), program,
                order.buyerWallet(), order.treasuryWallet(), order.priceLamports()),
                new PaymentWindow(order.paymentReceiptAddress(), order.expiresAtSlot()));
    }

    /** @param gateway 当前链上适配器 / active chain adapter
     *  @param subject 交易绑定的原订单 / original order bound to the transaction
     *  @return 可供买家复核和签名的付款交易 / payment transaction for buyer review and signing */
    private static PaymentTransaction paymentTransaction(BlindBoxChainGateway gateway, PaymentSubject subject) {
        var result = gateway.preparePayment(subject);
        if (result == null || !validTransaction(result.transactionBase64(), result.lastValidBlockHeight())
                || !subject.window().receiptAddress().equals(result.receiptAddress())
                || !subject.terms().treasuryWallet().equals(result.treasuryWallet())) {
            throw unavailable();
        }
        return result;
    }

    /** @param encoded Base64 交易数据 / Base64 transaction data
     *  @param height 该次区块哈希的有效高度 / last valid blockhash height
     *  @return 交易值格式正确时为真 / true when the transaction fields have valid structure */
    private static boolean validTransaction(String encoded, String height) {
        return encoded != null && !encoded.isBlank() && height != null && height.matches("[0-9]{1,20}")
                && unsigned(new BigInteger(height));
    }

    /** @param terms 订单固定网络和程序 / immutable order network and program
     *  @param event 已核对的链上事件 / verified chain event
     *  @return 关键事件元数据匹配时为真 / true when essential event metadata matches */
    private static boolean matchesEvent(PaymentTerms terms, Event event) {
        return event != null && terms.network().equals(event.network()) && terms.programId().equals(event.programId())
                && SolanaWalletUtil.isTransactionSignature(event.signature()) && event.eventIndex() >= 0 && unsigned(event.slot());
    }

    /** @param program Trove 程序 / Trove program
     *  @param prefix 与链上铸造共用的 ASCII 种子 / ASCII seed shared with on-chain minting
     *  @param itemId 实物 UUID / physical item UUID
     *  @return 从 16 字节 UUID 派生的 PDA / PDA derived from the 16-byte UUID */
    private static String derive(String program, String prefix, UUID itemId) {
        var uuid = ByteBuffer.allocate(16).putLong(itemId.getMostSignificantBits()).putLong(itemId.getLeastSignificantBits()).array();
        return SolanaWireUtil.findProgramAddress(program, prefix.getBytes(StandardCharsets.UTF_8), uuid);
    }

    /** @return 已部署的适配器，无适配器时返回 503 错误 / deployed adapter, failing with 503 when absent */
    private BlindBoxChainGateway requireGateway() {
        var gateway = chain.getIfAvailable();
        if (gateway == null) {
            throw unavailable();
        }
        return gateway;
    }

    /** @param network 当前网络 / current network
     *  @return 已配置的程序公钥 / configured program public key */
    private String requireProgram(String network) {
        String program = programs.get(network);
        if (!SolanaWalletUtil.isAddress(program)) {
            throw unavailable();
        }
        return program;
    }

    /** @param batch 当前系列 / current release
     *  @param price 买家核对过的单价 / unit price approved by the buyer */
    private static void checkPurchasable(BlindBoxSeriesDO batch, BigInteger price) {
        if ("DRAFT".equals(batch.status())) {
            throw error(HttpStatus.NOT_FOUND, "BLIND_BOX_SERIES_NOT_FOUND", "找不到该盲盒系列。");
        }
        if (!"PUBLISHED".equals(batch.status())) {
            throw error(HttpStatus.CONFLICT, "BLIND_BOX_NOT_ON_SALE", "该盲盒系列当前暂停发售。");
        }
        if (!price.equals(batch.priceLamports())) {
            throw error(HttpStatus.CONFLICT, "BLIND_BOX_PRICE_CHANGED", "售价已变更，请刷新确认。");
        }
    }

    /** @param identity 当前会话身份 / current session identity */
    private static void requireWarehouse(Identity identity) {
        if (!identity.roles().contains(WalletAccountRoleService.WAREHOUSE_OPERATOR)) {
            throw error(HttpStatus.FORBIDDEN, "WAREHOUSE_ROLE_REQUIRED", "当前钱包没有仓库权限。");
        }
    }

    /** @param signature 可选链上查询的线索 / optional chain lookup hint */
    private static void checkSignature(String signature) {
        if (signature != null && !SolanaWalletUtil.isTransactionSignature(signature)) {
            throw invalid();
        }
    }

    /** @param count 状态约束下发生变更的行数 / number of rows matching a guarded mutation */
    private static void requireUpdated(int count) {
        if (count != 1) {
            throw conflict("订单或库存已改变，请刷新后重试。");
        }
    }

    /** @param value 金额、槽或区块高度 / amount, slot or block height
     *  @return 是有效链上 u64 时为真 / true for a valid on-chain u64 */
    private static boolean unsigned(BigInteger value) {
        return value != null && value.signum() >= 0 && value.bitLength() <= 64;
    }

    /** @return UTC 写入时间 / UTC write timestamp */
    private static OffsetDateTime now() {
        return OffsetDateTime.now(ZoneOffset.UTC);
    }

    /** @return 盲盒请求参数错误 / invalid blind-box request error */
    private static BlindBoxException invalid() {
        return error(HttpStatus.BAD_REQUEST, "BLIND_BOX_INVALID_REQUEST", "请核对盲盒订单请求参数。");
    }

    /** @return 链上适配未配置或暂时不可用错误 / unconfigured or temporarily unavailable chain error */
    private static BlindBoxException unavailable() {
        return error(HttpStatus.SERVICE_UNAVAILABLE, "BLIND_BOX_CHAIN_UNAVAILABLE", "盲盒链上付款或领取暂不可用。");
    }

    /** @return 链上证明与原订单不符错误 / chain proof mismatch error */
    private static BlindBoxException mismatch() {
        return error(HttpStatus.UNPROCESSABLE_CONTENT, "BLIND_BOX_TRANSACTION_MISMATCH", "链上凭证与当前盲盒订单不匹配。");
    }

    /** @param message 可展示的状态提示 / user-facing state message
     *  @return 订单或相关投影的状态冲突 / order or projection state conflict */
    private static BlindBoxException conflict(String message) {
        return error(HttpStatus.CONFLICT, "BLIND_BOX_STATUS_CONFLICT", message);
    }

    /** @param status HTTP 状态 / HTTP status
     *  @param code 稳定业务错误编码 / stable domain error code
     *  @param message 可展示的提示 / user-safe message
     *  @return 统一盲盒业务异常 / standard blind-box domain exception */
    private static BlindBoxException error(HttpStatus status, String code, String message) {
        return new BlindBoxException(status, code, message);
    }

    /**
     * 分页补查未确认付款及待领取订单，适配未部署时跳过。
     * Reconciles pending payments and claims in bounded pages once a gateway is available.
     */
    @Scheduled(fixedDelayString = "${trove.blind-box.reconcile-delay-ms:30000}")
    public void reconcile() {
        var gateway = chain.getIfAvailable();
        if (gateway == null) {
            return;
        }
        var pending = orders.selectPage(new Page<>(1, SCAN_SIZE, false), Wrappers.<BlindBoxOrderDO>lambdaQuery()
                .eq(BlindBoxOrderDO::getStatus, OrderStatus.PENDING_PAYMENT.name())
                .gt(lastPaymentOrder != null, BlindBoxOrderDO::getOrderId, lastPaymentOrder)
                .orderByAsc(BlindBoxOrderDO::getOrderId)).getRecords();
        lastPaymentOrder = pending.size() == SCAN_SIZE ? pending.getLast().orderId() : null;
        for (var order : pending) {
            reconcileOrder(order.orderId(), () -> synchronizePayment(gateway, order, null));
        }
        var pendingOpenings = openings.selectPage(new Page<>(1, SCAN_SIZE, false), Wrappers.<BlindBoxOpeningDO>lambdaQuery()
                .eq(BlindBoxOpeningDO::getStatus, OpeningStatus.MINT_PENDING.name())
                .gt(lastOpeningOrder != null, BlindBoxOpeningDO::getOrderId, lastOpeningOrder)
                .orderByAsc(BlindBoxOpeningDO::getOrderId)).getRecords();
        lastOpeningOrder = pendingOpenings.size() == SCAN_SIZE ? pendingOpenings.getLast().orderId() : null;
        for (var opening : pendingOpenings) {
            reconcileOrder(opening.orderId(), () -> {
                var order = orders.selectById(opening.orderId());
                synchronizeClaim(gateway, order, claimSubject(order, opening), null);
            });
        }
    }

    /** @param id 对账订单标识 / reconciliation order ID
     *  @param operation 单笔订单的链上对账操作 / reconciliation operation for one order */
    private void reconcileOrder(UUID id, Runnable operation) {
        try {
            operation.run();
        } catch (BlindBoxException unresolved) {
            // 暂不能核对的状态不变，下次继续处理。 / Keep unresolved states unchanged for the next pass.
            logger.debug("Blind-box reconciliation pending for order {}", id);
        }
    }
}
