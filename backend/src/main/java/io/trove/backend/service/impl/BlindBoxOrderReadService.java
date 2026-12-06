package io.trove.backend.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import io.trove.backend.api.BlindBoxException;
import io.trove.backend.api.BlindBoxOrderApi.*;
import io.trove.backend.entity.*;
import io.trove.backend.mapper.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * 从同一数据库快照读取订单，依开盒权限投影奖品。
 * Reads orders from a consistent snapshot and projects prizes according to the reveal state.
 */
@Service
class BlindBoxOrderReadService {

    /** 开盒筛选每次读取的候选订单上限。 / Maximum number of orders read per opening-filter batch. */
    private static final int OPENING_FILTER_BATCH = 128;

    /** 支持订单付款、开盒状态和系列标题的查询。 / Reads payment, opening state and batch titles. */
    private final BlindBoxOrderMapper orders;
    private final BlindBoxOpeningMapper openings;
    private final BlindBoxSeriesMapper series;
    /** 仅补齐实际开盒记录所需的实物和链上绑定。 / Hydrates custody and chain bindings for revealed prizes only. */
    private final BlindBoxInventoryMapper inventories;
    private final BlindBoxVariantMapper variants;
    private final CustodyItemMapper custody;
    private final ChainAssetMapper assets;
    private final ChainEventMapper events;

    /**
     * 注入订单及关联投影。 / Connects order and related projections.
     * @param orders 订单 Mapper / order mapper
     * @param openings 开盒 Mapper / opening mapper
     * @param series 系列 Mapper / series mapper
     * @param inventories 入池库存 Mapper / prize inventory mapper
     * @param variants 款式 Mapper / variant mapper
     * @param custody 实物 Mapper / physical custody mapper
     * @param assets 已铸造 NFT 绑定 Mapper / indexed NFT binding mapper
     * @param events 最终确认事件 Mapper / finalized event mapper
     */
    BlindBoxOrderReadService(BlindBoxOrderMapper orders, BlindBoxOpeningMapper openings, BlindBoxSeriesMapper series,
                             BlindBoxInventoryMapper inventories, BlindBoxVariantMapper variants, CustodyItemMapper custody,
                             ChainAssetMapper assets, ChainEventMapper events) {
        this.orders = orders;
        this.openings = openings;
        this.series = series;
        this.inventories = inventories;
        this.variants = variants;
        this.custody = custody;
        this.assets = assets;
        this.events = events;
    }

    /**
     * 按网络、可选钱包和系列查订单。 / Looks up an order by network and optional wallet and batch restrictions.
     * @param network 会话网络 / session network
     * @param buyerWallet 买家要求的所属钱包，库管查询为空 / required buyer wallet, null for warehouse reads
     * @param seriesId 可选系列边界 / optional series scope
     * @param orderId 订单编号 / order ID
     * @return 敏感字段已过滤的订单 / order with sensitive fields filtered
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public BuyerOrder one(String network, String buyerWallet, UUID seriesId, UUID orderId) {
        BlindBoxOrderDO entry = orders.selectOne(scope(network, buyerWallet, seriesId)
                .eq(BlindBoxOrderDO::getOrderId, orderId));
        if (entry == null) {
            throw new BlindBoxException(HttpStatus.NOT_FOUND, "BLIND_BOX_ORDER_NOT_FOUND", "找不到该盲盒订单。");
        }
        return views(network, List.of(entry)).getFirst();
    }

    /**
     * 稳定分页读取买家或库管订单。 / Reads stable pages of buyer or warehouse orders.
     * @param network 会话网络 / session network
     * @param buyerWallet 买家钱包边界或库管筛选 / buyer scope or warehouse filter
     * @param seriesId 可选系列边界 / optional series scope
     * @param status 付款状态筛选 / optional payment state filter
     * @param openingStatus 开盒状态筛选 / optional opening state filter
     * @param page 从 1 开始的页码 / one-based page
     * @param size 当页条数 / page size
     * @return 当前页及总数 / page and total count
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResult<BuyerOrder> page(String network, String buyerWallet, UUID seriesId, OrderStatus status,
                                       OpeningStatus openingStatus, int page, int size) {
        if (page < 1 || size < 1 || size > 100 || (openingStatus != null && status != null && status != OrderStatus.PAID)) {
            throw new BlindBoxException(HttpStatus.BAD_REQUEST, "BLIND_BOX_INVALID_REQUEST", "请核对订单筛选或分页参数。");
        }
        if (openingStatus != null) {
            return byOpening(network, buyerWallet, seriesId, openingStatus, page, size);
        }
        var query = scope(network, buyerWallet, seriesId)
                .eq(status != null, BlindBoxOrderDO::getStatus, status == null ? null : status.name())
                .orderByDesc(BlindBoxOrderDO::getCreatedAt).orderByDesc(BlindBoxOrderDO::getOrderId);
        var result = orders.selectPage(new Page<>(page, size), query);
        return new PageResult<>(views(network, result.getRecords()), page, size, result.getTotal());
    }

    /**
     * 在同一个读快照内按开盒状态分页，批量查每组订单的开盒记录。
     * Pages by opening state within one read snapshot, looking up each batch of opening records together.
     *
     * @param network 会话网络 / session network
     * @param buyerWallet 可选买家钱包范围 / optional buyer-wallet scope
     * @param seriesId 可选系列范围 / optional release scope
     * @param status 已付款订单要匹配的开盒状态 / opening state to match on paid orders
     * @param page 从 1 开始的页码 / one-based page
     * @param size 单页条数 / page size
     * @return 开盒筛选后的当前页和精确总数 / filtered page and exact count
     */
    private PageResult<BuyerOrder> byOpening(String network, String buyerWallet, UUID seriesId, OpeningStatus status,
                                            int page, int size) {
        long offset = (page - 1L) * size;
        long matches = 0;
        var selected = new ArrayList<BlindBoxOrderDO>(size);
        BlindBoxOrderDO cursor = null;
        while (true) {
            var query = scope(network, buyerWallet, seriesId).eq(BlindBoxOrderDO::getStatus, OrderStatus.PAID.name());
            if (cursor != null) {
                // 以时间和 UUID 继续读取，避免偏移扫描和同一时间点的重复。
                // Continue by timestamp and UUID to avoid offset scans and duplicates at the same timestamp.
                var issuedAt = cursor.createdAt();
                var lastId = cursor.orderId();
                query.and(older -> older.lt(BlindBoxOrderDO::getCreatedAt, issuedAt)
                        .or(sameTime -> sameTime.eq(BlindBoxOrderDO::getCreatedAt, issuedAt)
                                .lt(BlindBoxOrderDO::getOrderId, lastId)));
            }
            var candidates = orders.selectPage(new Page<>(1, OPENING_FILTER_BATCH, false),
                    query.orderByDesc(BlindBoxOrderDO::getCreatedAt).orderByDesc(BlindBoxOrderDO::getOrderId)).getRecords();
            if (candidates.isEmpty()) {
                break;
            }
            var reveals = index(openings.selectByIds(keys(candidates, BlindBoxOrderDO::orderId)), BlindBoxOpeningDO::orderId);
            for (var order : candidates) {
                var opening = reveals.get(order.orderId());
                boolean matching = status == OpeningStatus.UNOPENED ? opening == null
                        : opening != null && status.name().equals(opening.status());
                if (matching) {
                    if (matches >= offset && selected.size() < size) {
                        selected.add(order);
                    }
                    matches++;
                }
            }
            if (candidates.size() < OPENING_FILTER_BATCH) {
                break;
            }
            cursor = candidates.getLast();
        }
        return new PageResult<>(views(network, selected), page, size, matches);
    }

    /**
     * 构造订单查询中共享的会话范围。 / Builds the shared session scope used by order queries.
     * @param network 必须匹配的 Solana 网络 / required Solana cluster
     * @param wallet 可选买家钱包 / optional buyer wallet
     * @param seriesId 可选系列编号 / optional series ID
     * @return 受权限范围限制的 Lambda 查询 / scoped Lambda query
     */
    private static LambdaQueryWrapper<BlindBoxOrderDO> scope(String network, String wallet, UUID seriesId) {
        return Wrappers.<BlindBoxOrderDO>lambdaQuery().eq(BlindBoxOrderDO::getNetwork, network)
                .eq(wallet != null, BlindBoxOrderDO::getBuyerWallet, wallet)
                .eq(seriesId != null, BlindBoxOrderDO::getSeriesId, seriesId);
    }

    /**
     * 批量补齐当页系列、付款与已揭晓奖品。 / Batch hydrates series, payments and revealed prizes for a page.
     * @param network 该页统一网络 / cluster shared by the page
     * @param entries 已查询的订单行 / scoped order rows
     * @return 按输入顺序映射的受限视图 / restricted views preserving input order
     */
    private List<BuyerOrder> views(String network, List<BlindBoxOrderDO> entries) {
        if (entries.isEmpty()) {
            return List.of();
        }
        var batches = index(series.selectByIds(keys(entries, BlindBoxOrderDO::seriesId)), BlindBoxSeriesDO::seriesId);
        var reveals = index(openings.selectByIds(keys(entries, BlindBoxOrderDO::orderId)), BlindBoxOpeningDO::orderId);
        // 待开盒订单不会查询奖品资料，防止在 API 响应中提前泄露。
        // Unopened orders do not hydrate prize data, preventing a premature reveal in the API response.
        var revealedOrders = entries.stream().filter(order -> reveals.containsKey(order.orderId())).toList();
        var inventoryIds = keys(revealedOrders, BlindBoxOrderDO::allocatedInventoryId);
        var stock = inventoryIds.isEmpty() ? Collections.<UUID, BlindBoxInventoryDO>emptyMap()
                : index(inventories.selectByIds(inventoryIds), BlindBoxInventoryDO::inventoryId);
        var itemIds = keys(stock.values(), BlindBoxInventoryDO::itemId);
        var variantIds = keys(stock.values(), BlindBoxInventoryDO::variantId);
        var pieces = itemIds.isEmpty() ? Collections.<UUID, CustodyItemDO>emptyMap()
                : index(custody.selectByIds(itemIds), CustodyItemDO::itemId);
        var kinds = variantIds.isEmpty() ? Collections.<UUID, BlindBoxVariantDO>emptyMap()
                : index(variants.selectByIds(variantIds), BlindBoxVariantDO::variantId);
        var minted = itemIds.isEmpty() ? Collections.<UUID, ChainAssetDO>emptyMap()
                : index(assets.selectList(Wrappers.<ChainAssetDO>lambdaQuery()
                        .eq(ChainAssetDO::getNetwork, network).in(ChainAssetDO::getItemId, itemIds)), ChainAssetDO::itemId);
        var signatures = keys(entries, BlindBoxOrderDO::paymentTxSignature);
        var payments = signatures.isEmpty() ? Collections.<EventKey, ChainEventDO>emptyMap()
                : index(events.selectList(Wrappers.<ChainEventDO>lambdaQuery()
                        .eq(ChainEventDO::getNetwork, network).in(ChainEventDO::getTxSignature, signatures)),
                        event -> new EventKey(event.txSignature(), event.eventIndex()));
        return entries.stream().map(order -> {
            var opening = reveals.get(order.orderId());
            OpeningView openingView = null;
            if (opening != null) {
                var inventory = stock.get(order.allocatedInventoryId());
                if (inventory == null || !OrderStatus.PAID.name().equals(order.status())) {
                    throw inconsistentOrder();
                }
                openingView = visiblePrize(opening, pieces.get(inventory.itemId()),
                        kinds.get(inventory.variantId()), minted.get(inventory.itemId()));
            }
            PaymentReceipt receipt = null;
            if (order.paymentTxSignature() != null) {
                var event = payments.get(new EventKey(order.paymentTxSignature(), order.paymentEventIndex()));
                if (event == null) {
                    throw inconsistentOrder();
                }
                receipt = new PaymentReceipt(order.paymentReceiptAddress(), event.txSignature(), event.eventIndex(),
                        event.slot().toString());
            }
            return new BuyerOrder(order.orderId(), order.seriesId(), batches.get(order.seriesId()).title(), network,
                    order.buyerWallet(), order.clientRequestId(), 1, order.priceLamports().toString(),
                    OrderStatus.valueOf(order.status()), order.expiresAtSlot().toString(), order.createdAt(),
                    order.paidAt(), order.expiredAt(), receipt, openingView);
        }).toList();
    }

    /**
     * 构造奖品公开资料与已确认 Mint。 / Builds the approved prize metadata and finalized mint.
     * @param opening 当前开盒记录 / current opening record
     * @param item 实物档案 / physical item record
     * @param variant 当前款式 / prize variant
     * @param asset 已索引的 NFT 绑定，待领取时可空 / indexed NFT binding, nullable before delivery
     * @return 买家或库管在开盒后可以查看的状态 / state visible to the buyer or operator after reveal
     */
    private static OpeningView visiblePrize(BlindBoxOpeningDO opening, CustodyItemDO item,
                                            BlindBoxVariantDO variant, ChainAssetDO asset) {
        var status = OpeningStatus.valueOf(opening.status());
        boolean complete = status == OpeningStatus.COMPLETED;
        if (item == null || variant == null || (complete && (asset == null
                || !opening.expectedMintAddress().equals(asset.mintAddress())
                || !opening.mintTxSignature().equals(asset.mintTxSignature())))) {
            throw inconsistentOrder();
        }
        return new OpeningView(status, opening.openedAt(), opening.completedAt(), new Prize(item.itemId(),
                variant.variantId(), item.displayTitle(), variant.rarity(), item.category(), variant.publicCoverFor(item.publicImageUri())),
                complete ? asset.mintAddress() : null, complete ? asset.mintTxSignature() : null,
                opening.lastErrorCode());
    }

    /**
     * 抽取关联查询所需的非空去重键。 / Extracts distinct, nonnull keys for one related query.
     * @param rows 查询页的来源记录 / page of source rows
     * @param key 关联键提取器 / relation key extractor
     * @param <T> 来源记录类型 / source record type
     * @param <K> 键类型 / key type
     * @return 可用于 IN 或主键查询的键 / keys usable in IN or primary-key lookups
     */
    private static <T, K> List<K> keys(Collection<T> rows, Function<T, K> key) {
        return rows.stream().map(key).filter(Objects::nonNull).distinct().toList();
    }

    /**
     * 按关系主键组织记录。 / Indexes related rows by their relation keys.
     * @param rows 已查出的关系行 / retrieved relation rows
     * @param key 唯一索引键提取器 / unique key extractor
     * @param <T> 行类型 / row type
     * @param <K> 键类型 / key type
     * @return 供组装视图的查询索引 / index for view assembly
     */
    private static <T, K> Map<K, T> index(List<T> rows, Function<T, K> key) {
        return rows.stream().collect(Collectors.toMap(key, Function.identity()));
    }

    /**
     * 报告手动或不完整索引造成的关联缺失。 / Reports a missing relation in a manual or incomplete index.
     * @return 稳定的订单状态冲突错误 / stable order-state conflict error
     */
    private static BlindBoxException inconsistentOrder() {
        return new BlindBoxException(HttpStatus.CONFLICT, "BLIND_BOX_STATUS_CONFLICT", "订单关联记录不完整，请稍后重新核对。");
    }

    /**
     * 标记同一笔链上交易中的事件。 / Identifies an event within one on-chain transaction.
     * @param signature Base58 交易签名 / Base58 transaction signature
     * @param index 从 0 开始的事件序号 / zero-based event ordinal
     */
    private record EventKey(String signature, int index) { }
}
