package io.trove.backend.service.impl;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import io.trove.backend.api.BlindBoxCatalogApi.*;
import io.trove.backend.api.BlindBoxException;
import io.trove.backend.api.MarketApi.PageResult;
import io.trove.backend.config.BlindBoxTreasuryPolicy;
import io.trove.backend.entity.*;
import io.trove.backend.mapper.*;
import io.trove.backend.service.BlindBoxCatalogService;
import io.trove.backend.service.BlindBoxLocks;
import io.trove.backend.service.WalletAccountRoleService;
import io.trove.backend.service.WalletSessionService.Identity;
import io.trove.backend.utils.PhysicalIdentityUtil;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.math.BigInteger;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/** 实现真实库存驱动的盲盒目录及发售管理。 / Manages the blind-box catalog and releases backed by physical inventory. */
@Service
public class BlindBoxCatalogServiceImpl implements BlindBoxCatalogService {

    /** 系列状态及公开范围。 / Series lifecycle states and public visibility. */
    private static final String DRAFT = "DRAFT";
    private static final String PUBLISHED = "PUBLISHED";
    private static final String PAUSED = "PAUSED";
    private static final Set<String> PUBLIC_STATUSES = Set.of(PUBLISHED, PAUSED);

    /** 库存状态、待付款状态和仓库来源。 / Stock state, pending payment state, and warehouse origin. */
    private static final String AVAILABLE = "AVAILABLE";
    private static final String PENDING_PAYMENT = "PENDING_PAYMENT";
    private static final String BLIND_BOX = "BLIND_BOX";
    private static final String IN_VAULT = "IN_VAULT";

    /** 分页、绑定参数和 Solana 金额上限。 / Bounds on page size, bound arguments, and Solana amounts. */
    private static final int MAX_PAGE_SIZE = 100;
    private static final int LOOKUP_BATCH_SIZE = 250;
    private static final BigInteger MAX_LAMPORTS = BigInteger.ONE.shiftLeft(64).subtract(BigInteger.ONE);

    /** PATCH 表单的允许字段。 / Accepted fields for each patch. */
    private static final Set<String> SERIES_FIELDS = Set.of("title", "description", "publicCoverUri", "priceLamports");
    private static final Set<String> VARIANT_FIELDS = Set.of("title", "rarity", "publicImageUri", "displayOrder");
    private static final Set<String> STOCK_FIELDS = Set.of("variantId", "displayTitle", "verifiedCondition",
            "warehouseLocation", "publicImageUri");

    /** 系列、款式、逐件库存和待付款占位。 / Release, variant, per-item stock, and outstanding payment holds. */
    private final BlindBoxSeriesMapper series;
    private final BlindBoxVariantMapper variants;
    /** 专用于图片读取及二进制内容更新。 / Used for image reads and binary updates. */
    private final BlindBoxVariantImageMapper variantImages;
    private final BlindBoxInventoryMapper inventory;
    private final BlindBoxOrderMapper orders;

    /** 实物档案、同编号寄存和已铸造资产。 / Custody records, matching consignments, and finalized mints. */
    private final CustodyItemMapper custody;
    private final ConsignmentMapper consignments;
    private final ChainAssetMapper assets;

    /** 共享事务锁和受信收款地址来源。 / Shared transaction locks and trusted treasury source. */
    private final BlindBoxLocks locks;
    private final BlindBoxTreasuryPolicy treasury;

    /**
     * 注入目录、在库来源及事务控制。 / Inject the catalog, custody sources, and transaction controls.
     * @param series 系列 Mapper / series mapper
     * @param variants 款式元数据 Mapper / variant metadata mapper
     * @param variantImages 款式图片 Mapper / variant image mapper
     * @param inventory 库存 Mapper / stock mapper
     * @param orders 订单 Mapper / order mapper
     * @param custody 仓库档案 Mapper / custody mapper
     * @param consignments 普通寄存 Mapper / consignment mapper
     * @param assets 已铸造资产 Mapper / finalized asset mapper
     * @param locks 变更互斥 / mutation locks
     * @param treasury 按网络选取收款钱包 / per-network treasury selection
     */
    public BlindBoxCatalogServiceImpl(BlindBoxSeriesMapper series, BlindBoxVariantMapper variants,
                                      BlindBoxVariantImageMapper variantImages, BlindBoxInventoryMapper inventory, BlindBoxOrderMapper orders,
                                      CustodyItemMapper custody, ConsignmentMapper consignments, ChainAssetMapper assets,
                                      BlindBoxLocks locks, BlindBoxTreasuryPolicy treasury) {
        this.series = series;
        this.variants = variants;
        this.variantImages = variantImages;
        this.inventory = inventory;
        this.orders = orders;
        this.custody = custody;
        this.consignments = consignments;
        this.assets = assets;
        this.locks = locks;
        this.treasury = treasury;
    }

    /** {@inheritDoc} */
    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResult<PublicSeries> listPublic(String network, int page, int size) {
        validatePage(page, size);
        var result = series.selectPage(new Page<>(page, size), Wrappers.<BlindBoxSeriesDO>lambdaQuery()
                .eq(BlindBoxSeriesDO::getNetwork, network(network)).in(BlindBoxSeriesDO::getStatus, PUBLIC_STATUSES)
                .orderByDesc(BlindBoxSeriesDO::getPublishedAt, BlindBoxSeriesDO::getSeriesId));
        return new PageResult<>(result.getRecords().stream().map(row -> publicSeries(row, row.initialTotal(), null)).toList(),
                page, size, result.getTotal());
    }

    /** {@inheritDoc} */
    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PublicSeries getPublic(String network, UUID seriesId) {
        var row = requireSeries(network(network), seriesId);
        if (!PUBLIC_STATUSES.contains(row.status())) {
            throw missingSeries();
        }
        var lineup = variantRows(seriesId).stream()
                .map(variant -> publicVariant(variant, variant.initialQuantity())).toList();
        return publicSeries(row, row.initialTotal(), lineup);
    }

    /** {@inheritDoc} */
    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public byte[] readPublicVariantImage(String network, UUID seriesId, UUID variantId) {
        // 先在同一读快照中检查网络、发售状态和隐藏款，再读取图片正文。
        // Check the network, release state, and secret rarity in the same snapshot before fetching the bytes.
        var release = requireSeries(network(network), seriesId);
        if (!PUBLIC_STATUSES.contains(release.status())) {
            throw missingSeries();
        }
        var variant = requireVariant(seriesId, variantId);
        if ("SECRET".equals(variant.rarity())) {
            throw missingResource("找不到该款式图片。");
        }
        var image = variantImages.selectOne(Wrappers.<BlindBoxVariantImageDO>lambdaQuery()
                .eq(BlindBoxVariantImageDO::getVariantId, variantId)
                .eq(BlindBoxVariantImageDO::getSeriesId, seriesId)
                .isNotNull(BlindBoxVariantImageDO::getImageBytes));
        if (image == null) {
            throw missingResource("找不到该款式图片。");
        }
        return image.imageBytes();
    }

    /** {@inheritDoc} */
    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResult<WarehouseSeries> listWarehouse(Identity actor, String status, int page, int size) {
        validatePage(page, size);
        String filter = optionalValue(status, Set.of(DRAFT, PUBLISHED, PAUSED), "系列状态");
        var result = series.selectPage(new Page<>(page, size), Wrappers.<BlindBoxSeriesDO>lambdaQuery()
                .eq(BlindBoxSeriesDO::getNetwork, operatorNetwork(actor))
                .eq(filter != null, BlindBoxSeriesDO::getStatus, filter)
                .orderByDesc(BlindBoxSeriesDO::getCreatedAt, BlindBoxSeriesDO::getSeriesId));
        return new PageResult<>(result.getRecords().stream().map(this::warehouseSeries).toList(),
                page, size, result.getTotal());
    }

    /** {@inheritDoc} */
    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public WarehouseSeries getWarehouse(Identity actor, UUID seriesId) {
        return warehouseSeries(requireSeries(operatorNetwork(actor), seriesId));
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public WarehouseSeries createSeries(Identity actor, SeriesRequest request) {
        String network = operatorNetwork(actor);
        if (request == null) {
            throw invalid("请提供系列资料。");
        }
        // 收款方由服务端按网络配置。 / The server supplies the treasury for the session network.
        var now = now();
        var row = new BlindBoxSeriesDO(UUID.randomUUID(), network, required(request.title(), 120, "系列名称"),
                optional(request.description(), 500, "简介"), optional(request.publicCoverUri(), 1024, "封面"),
                price(request.priceLamports()), treasury.resolve(network), DRAFT, null,
                actor.walletAddress(), null, now, now, null, null);
        series.insert(row);
        return warehouseSeries(row);
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public WarehouseSeries updateSeries(Identity actor, UUID seriesId, JsonNode body) {
        patch(body, SERIES_FIELDS);
        var row = lockDraft(actor, seriesId);
        // 显式 null 可以清空可选值。 / Explicit JSON null clears an optional property.
        series.update(Wrappers.<BlindBoxSeriesDO>lambdaUpdate().eq(BlindBoxSeriesDO::getSeriesId, seriesId)
                .set(BlindBoxSeriesDO::getTitle, required(field(body, "title", row.title()), 120, "系列名称"))
                .set(BlindBoxSeriesDO::getDescription, optional(field(body, "description", row.description()), 500, "简介"))
                .set(BlindBoxSeriesDO::getPublicCoverUri, optional(field(body, "publicCoverUri", row.publicCoverUri()), 1024, "封面"))
                .set(BlindBoxSeriesDO::getPriceLamports, price(field(body, "priceLamports", row.priceLamports().toString())))
                .set(BlindBoxSeriesDO::getUpdatedAt, mutationTime(row.updatedAt())));
        return warehouseSeries(requireSeries(row.network(), seriesId));
    }

    /** {@inheritDoc} */
    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<WarehouseVariant> listVariants(Identity actor, UUID seriesId) {
        requireSeries(operatorNetwork(actor), seriesId);
        // 使用同一读快照查询整批款式和实物件数。 / Read a release's variants and inventory counts in one snapshot.
        var counts = stockCounts(stockRows(seriesId));
        return variantRows(seriesId).stream().map(row -> warehouseVariant(row, counts.getOrDefault(row.variantId(), 0))).toList();
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public WarehouseVariant createVariant(Identity actor, UUID seriesId, VariantRequest request) {
        if (request == null) {
            throw invalid("请提供款式资料。");
        }
        lockDraft(actor, seriesId);
        // 件数由实物入池和发布决定。 / Enrollment and publication determine the counts.
        var now = now();
        var row = new BlindBoxVariantDO(UUID.randomUUID(), seriesId, required(request.title(), 120, "款式名称"),
                optional(request.publicImageUri(), 1024, "款式图片"), rarity(request.rarity()), null,
                displayOrder(request.displayOrder() == null ? 0 : request.displayOrder()), now, now);
        try {
            variants.insert(row);
        } catch (DuplicateKeyException exception) {
            throw statusConflict("同系列的款式名称已存在。");
        }
        return warehouseVariant(row, 0);
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public WarehouseVariant updateVariant(Identity actor, UUID seriesId, UUID variantId, JsonNode body) {
        patch(body, VARIANT_FIELDS);
        lockDraft(actor, seriesId);
        var row = requireVariant(seriesId, variantId);
        var imageUri = optional(field(body, "publicImageUri", row.publicImageUri()), 1024, "款式图片");
        if (!Objects.equals(imageUri, row.publicImageUri())) {
            // 草稿改用其他链接或清空链接时，在同一事务中同步清除原图片正文。
            // Clear the previous bytes in the same transaction when a draft changes or clears its link.
            variantImages.update(Wrappers.<BlindBoxVariantImageDO>lambdaUpdate()
                    .eq(BlindBoxVariantImageDO::getVariantId, variantId)
                    .eq(BlindBoxVariantImageDO::getSeriesId, seriesId)
                    .isNotNull(BlindBoxVariantImageDO::getImageBytes)
                    .set(BlindBoxVariantImageDO::getImageBytes, null));
        }
        try {
            variants.update(Wrappers.<BlindBoxVariantDO>lambdaUpdate().eq(BlindBoxVariantDO::getVariantId, variantId)
                    .set(BlindBoxVariantDO::getTitle, required(field(body, "title", row.title()), 120, "款式名称"))
                    .set(BlindBoxVariantDO::getRarity, rarity(field(body, "rarity", row.rarity())))
                    .set(BlindBoxVariantDO::getPublicImageUri, imageUri)
                    .set(BlindBoxVariantDO::getDisplayOrder, orderField(body, row.displayOrder()))
                    .set(BlindBoxVariantDO::getUpdatedAt, mutationTime(row.updatedAt())));
        } catch (DuplicateKeyException exception) {
            throw statusConflict("同系列的款式名称已存在。");
        }
        return warehouseVariant(requireVariant(seriesId, variantId), countVariantStock(variantId));
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public void uploadVariantImage(Identity actor, UUID seriesId, UUID variantId, byte[] imageBytes) {
        // 使用同一系列锁串行化草稿编辑、发布和图片替换，并校验库管会话所属网络。
        // Serialize draft edits, publication, and photo replacements with the same release lock and validate the session network.
        var release = lockRelease(actor, seriesId);
        var variant = requireVariant(seriesId, variantId);
        // 每次替换都给买家和库管一个新地址，以便浏览器重新加载图片。
        // Give buyers and warehouse staff a new URL on every replacement so browsers re-fetch the image.
        var imageUri = "/api/v1/blind-box-series/" + seriesId + "/variants/" + variantId
                + "/image?network=" + release.network() + "&v=" + UUID.randomUUID();
        variantImages.update(Wrappers.<BlindBoxVariantImageDO>lambdaUpdate()
                .eq(BlindBoxVariantImageDO::getVariantId, variantId)
                .eq(BlindBoxVariantImageDO::getSeriesId, seriesId)
                .set(BlindBoxVariantImageDO::getImageBytes, imageBytes)
                .set(BlindBoxVariantImageDO::getPublicImageUri, imageUri)
                .set(BlindBoxVariantImageDO::getUpdatedAt, mutationTime(variant.updatedAt())));
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public void deleteVariant(Identity actor, UUID seriesId, UUID variantId) {
        lockDraft(actor, seriesId);
        requireVariant(seriesId, variantId);
        if (countVariantStock(variantId) > 0) {
            throw statusConflict("请先移出此款式的实物。");
        }
        variants.deleteById(variantId);
    }


    /** {@inheritDoc} */
    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResult<WarehouseInventory> listInventory(Identity actor, UUID seriesId, UUID variantId, String status,
                                                        int page, int size) {
        validatePage(page, size);
        requireSeries(operatorNetwork(actor), seriesId);
        if (variantId != null) {
            requireVariant(seriesId, variantId);
        }
        String filter = optionalValue(status, Set.of(AVAILABLE, "ALLOCATED", "ISSUED"), "库存状态");
        var result = inventory.selectPage(new Page<>(page, size), Wrappers.<BlindBoxInventoryDO>lambdaQuery()
                .eq(BlindBoxInventoryDO::getSeriesId, seriesId)
                .eq(variantId != null, BlindBoxInventoryDO::getVariantId, variantId)
                .eq(filter != null, BlindBoxInventoryDO::getStatus, filter)
                .orderByDesc(BlindBoxInventoryDO::getRegisteredAt, BlindBoxInventoryDO::getInventoryId));
        var items = custodyItems(result.getRecords().stream().map(BlindBoxInventoryDO::itemId).toList());
        return new PageResult<>(result.getRecords().stream()
                .map(row -> warehouseInventory(row, items.get(row.itemId()))).toList(), page, size, result.getTotal());
    }

    /** {@inheritDoc} */
    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public WarehouseInventory getInventory(Identity actor, UUID seriesId, UUID inventoryId) {
        requireSeries(operatorNetwork(actor), seriesId);
        var row = requireInventory(seriesId, inventoryId);
        return warehouseInventory(row, requireCustody(row.itemId()));
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public WarehouseInventory addInventory(Identity actor, UUID seriesId, InventoryRequest request) {
        if (request == null || request.variantId() == null) {
            throw invalid("请提供款式和验收资料。");
        }
        lockDraft(actor, seriesId);
        requireVariant(seriesId, request.variantId());

        // 两条登记路径都锁物理编号，防止跨批次入池。 / Both paths lock the physical identity before enrolling a piece.
        var item = request.itemId() == null ? registerCustody(request) : attachCustody(request);
        if (inventory.exists(Wrappers.<BlindBoxInventoryDO>lambdaQuery().eq(BlindBoxInventoryDO::getItemId, item.itemId()))) {
            throw duplicateItem();
        }
        var now = now();
        var row = new BlindBoxInventoryDO(UUID.randomUUID(), seriesId, request.variantId(), item.itemId(), AVAILABLE,
                actor.walletAddress(), now, now);
        try {
            inventory.insert(row);
        } catch (DuplicateKeyException exception) {
            throw duplicateItem();
        }
        return warehouseInventory(row, item);
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public WarehouseInventory updateInventory(Identity actor, UUID seriesId, UUID inventoryId, JsonNode body) {
        patch(body, STOCK_FIELDS);
        lockDraft(actor, seriesId);
        var row = requireDraftInventory(seriesId, inventoryId);
        var item = requireCustody(row.itemId());
        locks.lockPhysicalIdentity(item.physicalIdentity());

        // 保持实物档案身份，可更正验收资料或调整款式。 / Retain custody identity while correcting details or changing the variant.
        UUID variantId = body.get("variantId") == null ? row.variantId() : patchVariantId(body);
        requireVariant(seriesId, variantId);
        var time = mutationTime(row.updatedAt().isAfter(item.updatedAt()) ? row.updatedAt() : item.updatedAt());
        custody.update(Wrappers.<CustodyItemDO>lambdaUpdate().eq(CustodyItemDO::getItemId, item.itemId())
                .set(CustodyItemDO::getDisplayTitle, required(field(body, "displayTitle", item.displayTitle()), 120, "验收名称"))
                .set(CustodyItemDO::getVerifiedCondition, required(field(body, "verifiedCondition", item.verifiedCondition()), 120, "品相"))
                .set(CustodyItemDO::getWarehouseLocation, required(field(body, "warehouseLocation", item.warehouseLocation()), 100, "仓位"))
                .set(CustodyItemDO::getPublicImageUri, optional(field(body, "publicImageUri", item.publicImageUri()), 1024, "实物图片"))
                .set(CustodyItemDO::getUpdatedAt, time));
        inventory.update(Wrappers.<BlindBoxInventoryDO>lambdaUpdate().eq(BlindBoxInventoryDO::getInventoryId, inventoryId)
                .set(BlindBoxInventoryDO::getVariantId, variantId).set(BlindBoxInventoryDO::getUpdatedAt, time));
        return warehouseInventory(requireInventory(seriesId, inventoryId), requireCustody(item.itemId()));
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public void deleteInventory(Identity actor, UUID seriesId, UUID inventoryId) {
        lockDraft(actor, seriesId);
        var row = requireDraftInventory(seriesId, inventoryId);
        locks.lockPhysicalIdentity(requireCustody(row.itemId()).physicalIdentity());
        inventory.deleteById(inventoryId);
    }

    /** {@inheritDoc} */
    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PublishPreview preview(Identity actor, UUID seriesId) {
        var row = requireSeries(operatorNetwork(actor), seriesId);
        requireDraft(row);
        var snapshot = publicationSnapshot(seriesId);
        var publicVariants = snapshot.variants().stream()
                .map(variant -> publicVariant(variant, snapshot.counts().getOrDefault(variant.variantId(), 0))).toList();
        return new PublishPreview(publicSeries(row, snapshot.total(), publicVariants),
                snapshot.blockingCodes().isEmpty(), snapshot.blockingCodes());
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public WarehouseSeries publish(Identity actor, UUID seriesId) {
        var row = lockRelease(actor, seriesId);
        if (PUBLISHED.equals(row.status())) {
            return warehouseSeries(row);
        }
        requireDraft(row);
        var snapshot = publicationSnapshot(seriesId);
        if (!snapshot.blockingCodes().isEmpty()) {
            throw statusConflict("请核对复核页面列出的库存或款式问题后再发布。");
        }

        // 从同一库存快照冻结概率分子、分母。 / Freeze odds numerators and denominator from one inventory snapshot.
        var time = mutationTime(row.updatedAt());
        for (var variant : snapshot.variants()) {
            variants.update(Wrappers.<BlindBoxVariantDO>lambdaUpdate()
                    .eq(BlindBoxVariantDO::getVariantId, variant.variantId())
                    .set(BlindBoxVariantDO::getInitialQuantity, snapshot.counts().get(variant.variantId()))
                    .set(BlindBoxVariantDO::getUpdatedAt, time.isBefore(variant.updatedAt()) ? variant.updatedAt() : time));
        }
        series.update(Wrappers.<BlindBoxSeriesDO>lambdaUpdate().eq(BlindBoxSeriesDO::getSeriesId, seriesId)
                .set(BlindBoxSeriesDO::getStatus, PUBLISHED)
                .set(BlindBoxSeriesDO::getInitialTotal, snapshot.total())
                .set(BlindBoxSeriesDO::getPublishedByWallet, actor.walletAddress())
                .set(BlindBoxSeriesDO::getPublishedAt, time).set(BlindBoxSeriesDO::getUpdatedAt, time));
        return warehouseSeries(requireSeries(row.network(), seriesId));
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public WarehouseSeries pause(Identity actor, UUID seriesId) {
        return salesState(actor, seriesId, PUBLISHED, PAUSED);
    }

    /** {@inheritDoc} */
    @Override
    @Transactional
    public WarehouseSeries resume(Identity actor, UUID seriesId) {
        return salesState(actor, seriesId, PAUSED, PUBLISHED);
    }

    /**
     * 调整新订单的可用状态，保留已有授权。 / Change new-order availability while retaining previous authorizations.
     * @param actor 库管会话 / operator identity
     * @param id 系列编号 / release ID
     * @param source 允许的原状态 / expected source state
     * @param target 目标状态 / target state
     * @return 更新后的系列 / updated release
     */
    private WarehouseSeries salesState(Identity actor, UUID id, String source, String target) {
        var row = lockRelease(actor, id);
        if (target.equals(row.status())) {
            return warehouseSeries(row);
        }
        if (!source.equals(row.status())) {
            throw statusConflict("当前状态不允许此发售操作。");
        }
        var time = mutationTime(row.updatedAt());
        series.update(Wrappers.<BlindBoxSeriesDO>lambdaUpdate().eq(BlindBoxSeriesDO::getSeriesId, id)
                .set(BlindBoxSeriesDO::getStatus, target).set(BlindBoxSeriesDO::getUpdatedAt, time)
                .set(BlindBoxSeriesDO::getPausedAt, PAUSED.equals(target) ? time : null));
        return warehouseSeries(requireSeries(row.network(), id));
    }

    /** @param request 已验收的新实物资料 / verified new item details
     * @return 新建仓库自有实物档案 / newly registered warehouse-owned custody
     */
    private CustodyItemDO registerCustody(InventoryRequest request) {
        String category = value(request.category(), Set.of("CARD", "TOY"), "藏品品类");
        String identity;
        try {
            identity = PhysicalIdentityUtil.canonical(request.identityKind(), request.identityIssuer(), request.identityNumber());
        } catch (IllegalArgumentException exception) {
            throw invalid("实物凭据不符合编号规则。");
        }
        // 与普通寄存共用判重锁，避免跨来源并发登记。 / Share the intake lock with consignments to prevent cross-source duplicates.
        locks.lockPhysicalIdentity(identity);
        if (custody.exists(Wrappers.<CustodyItemDO>lambdaQuery().eq(CustodyItemDO::getPhysicalIdentity, identity))
                || consignments.exists(Wrappers.<ConsignmentDO>lambdaQuery()
                .eq(ConsignmentDO::getPhysicalIdentity, identity).ne(ConsignmentDO::getStatus, "RETURNED"))) {
            throw duplicateItem();
        }
        var now = now();
        var item = new CustodyItemDO(UUID.randomUUID(), null, identity,
                required(request.displayTitle(), 120, "验收名称"), required(request.verifiedCondition(), 120, "实物品相"),
                optional(request.publicImageUri(), 1024, "实物图片"), required(request.warehouseLocation(), 100, "仓位"),
                IN_VAULT, now, null, now, BLIND_BOX, category);
        try {
            custody.insert(item);
        } catch (DuplicateKeyException exception) {
            throw duplicateItem();
        }
        return item;
    }

    /** @param request 关联已建档实物的请求 / enrollment by existing custody ID
     * @return 仍在库且没有铸造记录的实物 / in-vault custody without an existing mint
     */
    private CustodyItemDO attachCustody(InventoryRequest request) {
        if (request.category() != null || request.identityKind() != null || request.identityIssuer() != null
                || request.identityNumber() != null || request.displayTitle() != null || request.verifiedCondition() != null
                || request.warehouseLocation() != null || request.publicImageUri() != null) {
            throw invalid("关联已验收实物时只需提供实物档案编号和款式编号。");
        }
        var existing = requireCustody(request.itemId());
        locks.lockPhysicalIdentity(existing.physicalIdentity());
        var item = requireCustody(request.itemId());
        if (!eligibleCustody(item) || assets.exists(Wrappers.<ChainAssetDO>lambdaQuery()
                .eq(ChainAssetDO::getItemId, item.itemId()))) {
            throw statusConflict("仅支持在库且尚未铸造的仓库奖品。");
        }
        return item;
    }


    /** @param id 待发布系列 / release under review
     * @return 概率分子、分母和阻塞条件 / odds numerator, denominator, and blockers
     */
    private PublicationSnapshot publicationSnapshot(UUID id) {
        var allVariants = variantRows(id);
        var stock = stockRows(id);
        var counts = stockCounts(stock);
        List<String> blockers = new ArrayList<>();
        if (allVariants.isEmpty() || stock.isEmpty()) {
            blockers.add("BLIND_BOX_EMPTY_POOL");
        }
        if (allVariants.stream().anyMatch(variant -> !counts.containsKey(variant.variantId()))) {
            blockers.add("BLIND_BOX_EMPTY_VARIANT");
        }
        // 逐件核查实物仍在库且未绑定资产。 / Check each physical piece is still in custody and has no asset binding.
        var itemIds = stock.stream().map(BlindBoxInventoryDO::itemId).toList();
        var items = custodyItems(itemIds);
        if (stock.stream().anyMatch(row -> !AVAILABLE.equals(row.status()) || !eligibleCustody(items.get(row.itemId())))
                || anyMinted(itemIds)) {
            blockers.add("BLIND_BOX_INELIGIBLE_ITEM");
        }
        return new PublicationSnapshot(allVariants, counts, stock.size(), List.copyOf(blockers));
    }

    /** 发布所需的数据库快照。 / Database snapshot used for publication.
     * @param variants 批次里的款式 / variants in the release
     * @param counts 每款库存件数 / stock units per variant
     * @param total 总件数 / aggregate physical count
     * @param blockingCodes 发布阻塞码 / publication blockers
     */
    private record PublicationSnapshot(List<BlindBoxVariantDO> variants, Map<UUID, Integer> counts, int total,
                                       List<String> blockingCodes) {
    }

    /** @param item 仓库实物档案 / custody row
     * @return 仓库自有且仍在库 / whether warehouse-owned and in custody
     */
    private static boolean eligibleCustody(CustodyItemDO item) {
        return item != null && BLIND_BOX.equals(item.originType()) && IN_VAULT.equals(item.state());
    }

    /** @param ids 实物档案 / custody record IDs
     * @return 任一实物已有资产时为真 / true if any item already has an asset
     */
    private boolean anyMinted(List<UUID> ids) {
        for (int start = 0; start < ids.size(); start += LOOKUP_BATCH_SIZE) {
            var batch = ids.subList(start, Math.min(start + LOOKUP_BATCH_SIZE, ids.size()));
            if (assets.exists(Wrappers.<ChainAssetDO>lambdaQuery().in(ChainAssetDO::getItemId, batch))) {
                return true;
            }
        }
        return false;
    }

    /** @param ids 实物编号 / custody IDs
     * @return 按编号索引的档案 / custody keyed by ID
     */
    private Map<UUID, CustodyItemDO> custodyItems(List<UUID> ids) {
        var rows = new ArrayList<CustodyItemDO>();
        for (int start = 0; start < ids.size(); start += LOOKUP_BATCH_SIZE) {
            rows.addAll(custody.selectByIds(ids.subList(start, Math.min(start + LOOKUP_BATCH_SIZE, ids.size()))));
        }
        return rows.stream().collect(Collectors.toMap(CustodyItemDO::itemId, Function.identity()));
    }

    /** @param rows 批次库存 / batch inventory
     * @return 每个款式的实物件数 / physical count per variant
     */
    private static Map<UUID, Integer> stockCounts(List<BlindBoxInventoryDO> rows) {
        return rows.stream().collect(Collectors.groupingBy(BlindBoxInventoryDO::variantId, Collectors.summingInt(row -> 1)));
    }

    /** @param id 系列编号 / release ID
     * @return 此系列登记的逐件库存 / physical stock enrolled in the release
     */
    private List<BlindBoxInventoryDO> stockRows(UUID id) {
        return inventory.selectList(Wrappers.<BlindBoxInventoryDO>lambdaQuery().eq(BlindBoxInventoryDO::getSeriesId, id));
    }

    /** @param id 款式编号 / variant ID
     * @return 该款式的实物件数 / enrolled count for the variant
     */
    private long countVariantStock(UUID id) {
        return inventory.selectCount(Wrappers.<BlindBoxInventoryDO>lambdaQuery().eq(BlindBoxInventoryDO::getVariantId, id));
    }

    /** 当前空闲件数及关联的未完成占位。 / Unallocated units and outstanding payment holds.
     * @param unallocated 尚未分配的库存件数 / unallocated stock count
     * @param holds 仍待支付的占位数 / outstanding payment holds
     */
    private record Availability(long unallocated, long holds) {
        /** @return 对买家显示的非负可售数量 / nonnegative buyer-facing available count */
        long availableCount() {
            return Math.max(0, unallocated - holds);
        }
    }

    /** @param id 系列编号 / release ID
     * @return 剩余实物与待付款占位 / unallocated units and outstanding holds
     */
    private Availability availability(UUID id) {
        // 只在链上核对并更新订单后释放占位。 / Release capacity after reconciliation records the updated order state.
        long unallocated = inventory.selectCount(Wrappers.<BlindBoxInventoryDO>lambdaQuery()
                .eq(BlindBoxInventoryDO::getSeriesId, id).eq(BlindBoxInventoryDO::getStatus, AVAILABLE));
        long holds = orders.selectCount(Wrappers.<BlindBoxOrderDO>lambdaQuery()
                .eq(BlindBoxOrderDO::getSeriesId, id).eq(BlindBoxOrderDO::getStatus, PENDING_PAYMENT));
        return new Availability(unallocated, holds);
    }

    /** @param row 系列实体 / series row
     * @param initial 初始或草稿预览总件数 / initial or draft preview total
     * @param lineup 详情款式列表，摘要为空 / detail variants, null for a summary
     * @return 买家可见摘要或详情 / buyer-visible summary or detail
     */
    private PublicSeries publicSeries(BlindBoxSeriesDO row, int initial, List<PublicVariant> lineup) {
        var counts = availability(row.seriesId());
        String display = AVAILABLE;
        if (PAUSED.equals(row.status())) {
            display = PAUSED;
        } else if (counts.unallocated() == 0) {
            display = "SOLD_OUT";
        } else if (counts.availableCount() == 0) {
            display = "TEMPORARILY_UNAVAILABLE";
        }
        return new PublicSeries(row.seriesId(), row.network(), row.title(), row.description(), row.publicCoverUri(),
                row.priceLamports().toString(), row.status(), initial, counts.availableCount(), display, row.publishedAt(), lineup);
    }

    /** @param row 款式实体 / variant row
     * @param quantity 公开初始件数 / published initial count
     * @return 已隐藏秘密名称与图像的款式 / public variant with secret details concealed
     */
    private static PublicVariant publicVariant(BlindBoxVariantDO row, int quantity) {
        boolean secret = "SECRET".equals(row.rarity());
        return new PublicVariant(row.variantId(), row.rarity(), secret ? "隐藏款" : row.title(),
                secret ? null : row.publicImageUri(), quantity, row.displayOrder());
    }

    /** @param row 系列实体 / series row
     * @return 含仓库统计的管理响应 / warehouse response with stock statistics
     */
    private WarehouseSeries warehouseSeries(BlindBoxSeriesDO row) {
        var counts = availability(row.seriesId());
        // 草稿没有付款占位和已分配库存，总量等于登记可分配件数。 / In draft, all registered units are unallocated.
        long total = row.initialTotal() == null ? counts.unallocated() : row.initialTotal();
        return new WarehouseSeries(row.seriesId(), row.network(), row.title(), row.description(), row.publicCoverUri(),
                row.priceLamports().toString(), row.treasuryWallet(), row.status(), row.initialTotal(), row.createdByWallet(),
                row.publishedByWallet(), row.createdAt(), row.updatedAt(), row.publishedAt(), row.pausedAt(), total,
                counts.availableCount());
    }

    /** @param row 款式实体 / variant row
     * @param count 当前登记件数 / enrolled unit count
     * @return 库管款式响应 / warehouse variant response
     */
    private static WarehouseVariant warehouseVariant(BlindBoxVariantDO row, long count) {
        return new WarehouseVariant(row.variantId(), row.seriesId(), row.title(), row.rarity(), row.publicImageUri(),
                row.initialQuantity(), row.displayOrder(), count);
    }

    /** @param row 库存实体 / stock row
     * @param item 关联在库档案 / linked custody row
     * @return 库管库存响应 / warehouse stock response
     */
    private static WarehouseInventory warehouseInventory(BlindBoxInventoryDO row, CustodyItemDO item) {
        return new WarehouseInventory(row.inventoryId(), row.seriesId(), row.variantId(), row.itemId(), row.status(),
                row.registeredByWallet(), row.registeredAt(), row.updatedAt(), item.category(), item.physicalIdentity(),
                item.displayTitle(), item.verifiedCondition(), item.warehouseLocation(), item.publicImageUri());
    }

    /** @param id 系列编号 / release ID
     * @return 按展示顺序读取的款式 / variants in display order
     */
    private List<BlindBoxVariantDO> variantRows(UUID id) {
        return variants.selectList(Wrappers.<BlindBoxVariantDO>lambdaQuery().eq(BlindBoxVariantDO::getSeriesId, id)
                .orderByAsc(BlindBoxVariantDO::getDisplayOrder, BlindBoxVariantDO::getVariantId));
    }

    /** @param network 会话或公开网络 / session or public query network
     * @param id 系列编号 / release ID
     * @return 所选网络中的系列 / release within the requested network
     */
    private BlindBoxSeriesDO requireSeries(String network, UUID id) {
        var row = series.selectOne(Wrappers.<BlindBoxSeriesDO>lambdaQuery().eq(BlindBoxSeriesDO::getSeriesId, id)
                .eq(BlindBoxSeriesDO::getNetwork, network));
        if (row == null) {
            throw missingSeries();
        }
        return row;
    }

    /** @param actor 库管会话 / operator identity
     * @param id 系列编号 / release ID
     * @return 持共享事务锁的系列 / release under the shared transaction lock
     */
    private BlindBoxSeriesDO lockRelease(Identity actor, UUID id) {
        String network = operatorNetwork(actor);
        locks.lockSeries(id);
        return requireSeries(network, id);
    }

    /** @param actor 库管会话 / operator identity
     * @param id 系列编号 / release ID
     * @return 已加锁的草稿 / locked draft
     */
    private BlindBoxSeriesDO lockDraft(Identity actor, UUID id) {
        var row = lockRelease(actor, id);
        requireDraft(row);
        return row;
    }

    /** @param row 待操作系列 / release to modify */
    private static void requireDraft(BlindBoxSeriesDO row) {
        if (!DRAFT.equals(row.status())) {
            throw statusConflict("只有草稿可以修改和复核。");
        }
    }

    /** @param seriesId 所属系列 / owning release
     * @param id 款式编号 / variant ID
     * @return 同批次款式 / variant within the specified release
     */
    private BlindBoxVariantDO requireVariant(UUID seriesId, UUID id) {
        var row = variants.selectOne(Wrappers.<BlindBoxVariantDO>lambdaQuery().eq(BlindBoxVariantDO::getVariantId, id)
                .eq(BlindBoxVariantDO::getSeriesId, seriesId));
        if (row == null) {
            throw missingResource("找不到该系列的款式。");
        }
        return row;
    }

    /** @param seriesId 所属系列 / owning release
     * @param id 库存编号 / stock ID
     * @return 同批次逐件库存 / per-item stock within the specified release
     */
    private BlindBoxInventoryDO requireInventory(UUID seriesId, UUID id) {
        var row = inventory.selectOne(Wrappers.<BlindBoxInventoryDO>lambdaQuery()
                .eq(BlindBoxInventoryDO::getInventoryId, id).eq(BlindBoxInventoryDO::getSeriesId, seriesId));
        if (row == null) {
            throw missingResource("找不到该系列的库存。");
        }
        return row;
    }

    /** @param seriesId 所属系列 / owning release
     * @param id 库存编号 / stock ID
     * @return 草稿中仍可修改的库存 / editable inventory entry
     */
    private BlindBoxInventoryDO requireDraftInventory(UUID seriesId, UUID id) {
        var row = requireInventory(seriesId, id);
        if (!AVAILABLE.equals(row.status())) {
            throw statusConflict("已分配或发放的实物不能更改。");
        }
        return row;
    }

    /** @param itemId 实物档案编号 / custody ID
     * @return 已验收档案 / accepted custody record
     */
    private CustodyItemDO requireCustody(UUID itemId) {
        var item = custody.selectById(itemId);
        if (item == null) {
            throw missingResource("找不到该实物档案。");
        }
        return item;
    }


    /** @param actor 钱包会话 / wallet session
     * @return 库管会话的网络 / warehouse session network
     */
    private static String operatorNetwork(Identity actor) {
        if (actor == null) {
            throw new BlindBoxException(HttpStatus.UNAUTHORIZED, "WALLET_SIGN_IN_REQUIRED", "请先登录钱包。");
        }
        if (!actor.roles().contains(WalletAccountRoleService.WAREHOUSE_OPERATOR)) {
            throw new BlindBoxException(HttpStatus.FORBIDDEN, "WAREHOUSE_ROLE_REQUIRED", "当前钱包没有仓库权限。");
        }
        return network(actor.network());
    }

    /** @param name 查询网络 / query network
     * @return 已验证网络 / verified network
     */
    private static String network(String name) {
        return value(name, Set.of("devnet", "localnet"), "网络");
    }

    /** @param name 表单稀有度 / submitted rarity
     * @return 已验证稀有度 / verified rarity
     */
    private static String rarity(String name) {
        return value(name, Set.of("STANDARD", "RARE", "SECRET"), "稀有度");
    }

    /** @param value 表单排序值 / submitted display order
     * @return 非负排序 / nonnegative display order
     */
    private static int displayOrder(int value) {
        if (value < 0) {
            throw invalid("展示顺序不可为负数。");
        }
        return value;
    }

    /** @param body PATCH 表单 / patch request body
     * @param current 未传值时的排序 / current order when omitted
     * @return 可写入的非负顺序 / valid nonnegative order
     */
    private static int orderField(JsonNode body, int current) {
        JsonNode node = body.get("displayOrder");
        if (node == null) {
            return current;
        }
        if (!node.isIntegralNumber() || !node.canConvertToInt()) {
            throw invalid("展示顺序应为整数。");
        }
        return displayOrder(node.intValue());
    }

    /** @param body PATCH 表单 / patch request body
     * @return 通过格式校验的款式编号 / validated variant ID
     */
    private static UUID patchVariantId(JsonNode body) {
        String raw = required(field(body, "variantId", null), 36, "款式编号");
        try {
            UUID parsed = UUID.fromString(raw);
            if (!parsed.toString().equalsIgnoreCase(raw)) {
                throw invalid("款式编号格式无效。");
            }
            return parsed;
        } catch (IllegalArgumentException exception) {
            throw invalid("款式编号格式无效。");
        }
    }

    /** @param value 十进制 lamports 文本 / decimal lamports string
     * @return 大于零且可由链上 u64 表示的金额 / positive amount representable as on-chain u64
     */
    private static BigInteger price(String value) {
        if (value == null || !value.matches("[0-9]{1,20}")) {
            throw invalid("售价应为正整数 lamports 文本。");
        }
        BigInteger amount = new BigInteger(value);
        if (amount.signum() <= 0 || amount.compareTo(MAX_LAMPORTS) > 0) {
            throw invalid("售价超出允许范围。");
        }
        return amount;
    }

    /** @param body PATCH 对象 / patch object
     * @param supported 可修改字段白名单 / allowed mutation fields
     */
    private static void patch(JsonNode body, Set<String> supported) {
        if (body == null || !body.isObject() || body.propertyNames().isEmpty()
                || !supported.containsAll(body.propertyNames())) {
            throw invalid("PATCH 需要至少一个可修改字段。");
        }
    }

    /** @param body PATCH 对象 / patch object
     * @param name 键名 / property name
     * @param current 省略时保留的值 / value retained when omitted
     * @return 未传、显式空值和文本对应的结果 / omitted, explicit-null, or supplied value
     */
    private static String field(JsonNode body, String name, String current) {
        var field = body.get(name);
        if (field == null) {
            return current;
        }
        if (field.isNull()) {
            return null;
        }
        if (!field.isString()) {
            throw invalid(name + " 应为字符串。");
        }
        return field.asString();
    }

    /** @param input 请求值 / request value
     * @param allowed 可选枚举值 / allowed enum strings
     * @param fieldName 可读字段名 / human-readable field label
     * @return 已校验且非空的取值 / validated nonnull value
     */
    private static String value(String input, Set<String> allowed, String fieldName) {
        if (input == null || !allowed.contains(input)) {
            throw invalid(fieldName + "无效。");
        }
        return input;
    }

    /** @param input 可选请求值 / optional query value
     * @param allowed 非空时支持的枚举值 / accepted enum strings when provided
     * @param fieldName 可读字段名 / human-readable field label
     * @return 已验证值或空 / validated or null query value
     */
    private static String optionalValue(String input, Set<String> allowed, String fieldName) {
        return input == null ? null : value(input, allowed, fieldName);
    }

    /** @param input 必填文本 / required text
     * @param max 最大字符数 / maximum code-point count
     * @param fieldName 可读字段名 / human-readable field label
     * @return 去掉外侧空白的文本 / trimmed nonblank text
     */
    private static String required(String input, int max, String fieldName) {
        String checked = optional(input, max, fieldName);
        if (checked == null) {
            throw invalid(fieldName + "不能为空。");
        }
        return checked;
    }

    /** @param input 可空文本 / nullable text
     * @param max 最大字符数 / maximum code-point count
     * @param fieldName 可读字段名 / human-readable field label
     * @return 去掉外侧空白的文本或空 / trimmed nonblank text or null
     */
    private static String optional(String input, int max, String fieldName) {
        if (input == null) {
            return null;
        }
        String checked = input.strip();
        if (checked.isEmpty() || checked.codePointCount(0, checked.length()) > max || checked.indexOf(0) >= 0) {
            throw invalid(fieldName + "不能为空白、过长或包含无效字符。");
        }
        return checked;
    }

    /** @param page 从一开始的页码 / one-based page number
     * @param size 单页行数 / page size
     */
    private static void validatePage(int page, int size) {
        if (page < 1 || size < 1 || size > MAX_PAGE_SIZE) {
            throw invalid("分页参数超出允许范围。");
        }
    }

    /** @return 当前 UTC 时间 / current UTC timestamp */
    private static OffsetDateTime now() {
        return OffsetDateTime.now(ZoneOffset.UTC);
    }

    /** @param previous 上次更新时刻 / previous mutation timestamp
     * @return 当前或上次时刻中较晚者 / later of current and previous timestamps
     */
    private static OffsetDateTime mutationTime(OffsetDateTime previous) {
        var current = now();
        return current.isBefore(previous) ? previous : current;
    }

    /** @param message 可展示的校验提示 / client-safe validation message
     * @return 参数错误 / input error
     */
    private static BlindBoxException invalid(String message) {
        return new BlindBoxException(HttpStatus.BAD_REQUEST, "BLIND_BOX_INVALID_REQUEST", message);
    }

    /** @return 当前范围内没有该系列 / missing release in the current scope */
    private static BlindBoxException missingSeries() {
        return new BlindBoxException(HttpStatus.NOT_FOUND, "BLIND_BOX_SERIES_NOT_FOUND", "找不到该系列。");
    }

    /** @param message 可展示的提示 / client-safe not-found message
     * @return 资源不存在 / missing resource error
     */
    private static BlindBoxException missingResource(String message) {
        return new BlindBoxException(HttpStatus.NOT_FOUND, "BLIND_BOX_RESOURCE_NOT_FOUND", message);
    }

    /** @param message 可展示的状态提示 / client-safe lifecycle feedback
     * @return 状态冲突 / lifecycle conflict
     */
    private static BlindBoxException statusConflict(String message) {
        return new BlindBoxException(HttpStatus.CONFLICT, "BLIND_BOX_STATUS_CONFLICT", message);
    }

    /** @return 实物编号占用冲突 / occupied physical identity or stock entry */
    private static BlindBoxException duplicateItem() {
        return new BlindBoxException(HttpStatus.CONFLICT, "BLIND_BOX_DUPLICATE_PHYSICAL_ITEM",
                "实物已登记或已由有效寄存单占用。");
    }
}
