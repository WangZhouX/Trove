package io.trove.backend.api;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/** 盲盒市场和仓库奖池工作台的 HTTP 字段。 / HTTP models for the blind-box marketplace and warehouse prize pools. */
public final class BlindBoxCatalogApi {

    /** 公共接口与仓库复核可见的系列信息。 / Series fields for public browsing and warehouse preview.
     * @param seriesId 系列编号 / series ID
     * @param network Solana 网络 / Solana network
     * @param title 买家看到的系列名称 / buyer-facing series title
     * @param description 可选的公开简介 / optional public description
     * @param publicCoverUri 可选的公开封面 / optional public cover
     * @param priceLamports 每盒价格的 lamports 十进制文本 / lamports per box as a decimal string
     * @param status 系列发布状态，复核可包含草稿 / lifecycle status, including drafts during preview
     * @param initialTotal 初始件数，复核时按当期库存计算 / initial unit count, computed from draft inventory for preview
     * @param availableCount 当前仍可接受订单的库存数量，暂停状态仍可展示剩余数量 / remaining unheld inventory, also shown when paused
     * @param availability 买家购买按钮可用状态 / buyer-facing purchase availability
     * @param publishedAt 发布时间，草稿复核为空 / publication time, null during draft preview
     * @param variants 详情或复核中的款式列表，市场摘要省略 / variants in detail or preview, omitted from summaries
     */
    public record PublicSeries(UUID seriesId, String network, String title, String description, String publicCoverUri,
                               String priceLamports, String status, int initialTotal, long availableCount,
                               String availability, OffsetDateTime publishedAt,
                               @JsonInclude(JsonInclude.Include.NON_NULL) List<PublicVariant> variants) {
    }

    /** 公开款式与固定初始件数。 / Public variant and its fixed initial unit count.
     * @param variantId 款式编号 / variant ID
     * @param rarity 稀有度等级 / rarity tier
     * @param title 买家名称，隐藏款返回通用名称 / buyer-facing title, generic for secret variants
     * @param publicImageUri 公开图片，隐藏款为空 / public image, null for secret variants
     * @param initialQuantity 发布时本款初始件数 / variant unit count at publication
     * @param displayOrder 页面显示排序 / display order
     */
    public record PublicVariant(UUID variantId, String rarity, String title, String publicImageUri,
                                int initialQuantity, int displayOrder) {
    }

    /** 系列草稿的新建表单。 / Create-series draft form.
     * @param title 系列名称 / series title
     * @param priceLamports 每盒价格的 lamports 十进制文本 / lamports per box as a decimal string
     * @param description 可选公开简介 / optional public description
     * @param publicCoverUri 可选公开封面 / optional public cover
     */
    public record SeriesRequest(String title, String priceLamports, String description, String publicCoverUri) {
    }

    /** 草稿的新款式表单。 / Draft variant creation form.
     * @param title 款式名称 / variant title
     * @param rarity 普通、稀有或隐藏 / standard, rare, or secret
     * @param publicImageUri 可选公开图 / optional public image
     * @param displayOrder 可选显示顺序，默认零 / optional display order, zero by default
     */
    public record VariantRequest(String title, String rarity, String publicImageUri, Integer displayOrder) {
    }

    /** 关联已验收实物或新建仓库奖品档案的请求。 / Enroll an accepted stock item or register a new warehouse prize.
     * @param variantId 目标系列中的款式编号 / variant ID within the release
     * @param itemId 已建档实物编号，首次建档时为空 / existing custody item ID, null for new intake
     * @param category 首次建档的实物品类 / physical category for new intake
     * @param identityKind 首次建档的凭据类型 / evidence kind for new intake
     * @param identityIssuer 签发机构或生产厂商 / issuer or manufacturer
     * @param identityNumber 证书或序列号 / certificate number or serial
     * @param displayTitle 已验收名称 / verified title
     * @param verifiedCondition 已验收品相 / verified condition
     * @param warehouseLocation 当前仓位 / current warehouse location
     * @param publicImageUri 可选公开封面 / optional public image
     */
    public record InventoryRequest(UUID variantId, UUID itemId, String category, String identityKind,
                                   String identityIssuer, String identityNumber, String displayTitle,
                                   String verifiedCondition, String warehouseLocation, String publicImageUri) {
    }

    /** 库管系列摘要和库存统计。 / Warehouse release summary and inventory counts.
     * @param seriesId 系列编号 / release ID
     * @param network Solana 网络 / Solana network
     * @param title 系列名称 / series title
     * @param description 可选公开简介 / optional public description
     * @param publicCoverUri 可选公开封面 / optional public cover
     * @param priceLamports 每盒 lamports 价格 / price per box in lamports
     * @param treasuryWallet 该批次锁定的收款地址 / treasury wallet fixed for the release
     * @param status 草稿、发售中或暂停 / draft, on sale, or paused
     * @param initialTotal 发布后冻结件数，草稿为空 / published unit count, null on drafts
     * @param createdByWallet 创建库管员 / creating operator wallet
     * @param publishedByWallet 发布库管员，草稿为空 / publishing operator wallet, null on drafts
     * @param createdAt 创建时间 / creation time
     * @param updatedAt 条款或状态的更新时间 / terms or lifecycle update time
     * @param publishedAt 首次发布时间 / initial publication time
     * @param pausedAt 当前暂停的起始时间 / start time of the current pause
     * @param inventoryCount 批次中全部登记实物 / total registered physical units
     * @param availableCount 仍未被占位的件数 / number not held by pending orders
     */
    public record WarehouseSeries(UUID seriesId, String network, String title, String description,
                                  String publicCoverUri, String priceLamports, String treasuryWallet,
                                  String status, Integer initialTotal, String createdByWallet,
                                  String publishedByWallet, OffsetDateTime createdAt, OffsetDateTime updatedAt,
                                  OffsetDateTime publishedAt, OffsetDateTime pausedAt, long inventoryCount,
                                  long availableCount) {
    }

    /** 仓库款式、真实名称和初始件数。 / Warehouse variant, actual title and initial count.
     * @param variantId 款式编号 / variant ID
     * @param seriesId 系列编号 / release ID
     * @param title 实际款式名 / actual variant title
     * @param rarity 稀有度 / rarity tier
     * @param publicImageUri 可选公开图片 / optional public image
     * @param initialQuantity 发布后固定件数，草稿为空 / frozen count after publication, null in draft
     * @param displayOrder 展示排序 / display order
     * @param inventoryCount 当前关联的实物数 / number of enrolled physical items
     */
    public record WarehouseVariant(UUID variantId, UUID seriesId, String title, String rarity, String publicImageUri,
                                   Integer initialQuantity, int displayOrder, long inventoryCount) {
    }

    /** 仅库管可读的逐件奖池和实物资料。 / Individual prize stock and private custody data for warehouse staff.
     * @param inventoryId 奖池库存记录编号 / prize inventory ID
     * @param seriesId 系列编号 / release ID
     * @param variantId 款式编号 / variant ID
     * @param itemId 稳定的实物档案编号 / stable custody item ID
     * @param status 可分配、已分配或已发放 / available, allocated, or issued
     * @param registeredByWallet 登记库管员钱包 / registering operator wallet
     * @param registeredAt 登记时间 / enrollment time
     * @param updatedAt 最近一次更新 / latest update
     * @param category 藏品品类 / physical category
     * @param physicalIdentity 库管核验用的实物唯一键 / physical identity used for verification
     * @param displayTitle 公开实物标题 / public item title
     * @param verifiedCondition 验收后的品相 / verified physical condition
     * @param warehouseLocation 私有仓位 / private warehouse location
     * @param publicImageUri 可选公开实物图 / optional public image of the item
     */
    public record WarehouseInventory(UUID inventoryId, UUID seriesId, UUID variantId, UUID itemId, String status,
                                     String registeredByWallet, OffsetDateTime registeredAt, OffsetDateTime updatedAt,
                                     String category, String physicalIdentity, String displayTitle,
                                     String verifiedCondition, String warehouseLocation, String publicImageUri) {
    }

    /** 复核页面的数据及发布阻塞原因。 / Release preview and publication blockers.
     * @param series 买家视角的系列与款式 / buyer-facing release and variants
     * @param publishable 当前库存可否发布 / whether the current inventory can be published
     * @param blockingCodes 未通过的稳定业务检查 / stable codes for unmet publication checks
     */
    public record PublishPreview(PublicSeries series, boolean publishable, List<String> blockingCodes) {
    }

    private BlindBoxCatalogApi() {
    }
}
