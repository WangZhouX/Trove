package io.trove.backend.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 用户寄存品与仓库盲盒奖品验收后的实物档案、仓位及出库状态。
 * Custody record, storage location and outbound status for accepted consignments and warehouse prizes.
 *
 * @param itemId 实物稳定 UUID，对应链上 itemId，验收后复用及保留。
 *        Stable physical-item UUID corresponding to on-chain itemId and retained after acceptance.
 * @param consignmentId 已验收寄存单的 UUID，仓库自有的盲盒实物没有关联单据，值为空。
 *        Accepted consignment UUID, null for a warehouse-owned blind-box item.
 * @param physicalIdentity 核验后的永久唯一键，普通寄存沿用对应寄存单的规范化标识。
 *        Permanent verified identity key, matching the consignment's canonical identity for a consigned item.
 * @param displayTitle 验真后允许公开的藏品标题。
 *        Collectible title approved for public display after verification.
 * @param verifiedCondition 仓管员核验后的品相。
 *        Physical condition verified by warehouse staff.
 * @param publicImageUri 经仓库审核且移除私人资料的公开封面 URI，可空表示尚无公开图。
 *        Approved public cover URI with private content removed, null when no public image is available.
 * @param warehouseLocation 库管使用的实物仓位编码，出库后保留最后仓位。
 *        Internal warehouse location code, retaining the last location after checkout.
 * @param state 实物状态，IN_VAULT 为在库，SHIPPED_OUT 为已出库。
 *        Physical status, IN_VAULT for stored items and SHIPPED_OUT after warehouse release.
 * @param createdAt 实物验收并建立入库记录的时间。
 *        Time the item was accepted and its custody record created.
 * @param shippedOutAt 仓库登记实物出库的时间，空值表示仍在库。
 *        Recorded warehouse release time, null while in storage.
 * @param updatedAt 后端最近一次更新在库记录的时间。
 *        Most recent custody update time maintained by the backend.
 * @param originType 实物来源代码，CONSIGNMENT 表示普通寄存，BLIND_BOX 表示仓库登记的盲盒奖品。
 *        Custody origin code, CONSIGNMENT for a consigned item or BLIND_BOX for a warehouse prize.
 * @param category 实物品类代码，CARD 表示收藏卡，TOY 表示潮玩。
 *        Physical collectible category code, CARD for a collectible card or TOY for an art toy.
 */
@TableName("custody_item")
public record CustodyItemDO(
        @TableId(value = "item_id", type = IdType.INPUT) UUID itemId,
        @TableField("consignment_id") UUID consignmentId,
        @TableField("physical_identity") String physicalIdentity,
        @TableField("display_title") String displayTitle,
        @TableField("verified_condition") String verifiedCondition,
        @TableField("public_image_uri") String publicImageUri,
        @TableField("warehouse_location") String warehouseLocation,
        @TableField("state") String state,
        @TableField("created_at") OffsetDateTime createdAt,
        @TableField("shipped_out_at") OffsetDateTime shippedOutAt,
        @TableField("updated_at") OffsetDateTime updatedAt,
        @TableField("origin_type") String originType,
        @TableField("category") String category
) {

    /** @return 实物保管状态 / physical custody state */
    public String getState() {
        return state;
    }
    /** @return 仓库登记的首次出库时间，仍在库时为空 / initial dispatch time recorded by the warehouse, null while in vault */
    public OffsetDateTime getShippedOutAt() {
        return shippedOutAt;
    }
    /** @return 在库记录最后更新时间 / latest update time on the custody record */
    public OffsetDateTime getUpdatedAt() {
        return updatedAt;
    }

    /**
     * 供 MyBatis-Plus Lambda 查询读取 {@code item_id} 主键列。
     * Exposes the primary-key column {@code item_id} for MyBatis-Plus Lambda queries.
     *
     * @return 主键列的当前值。 The current primary-key value.
     */
    public UUID getItemId() {
        return itemId;
    }

    /** @return 寄存单 UUID，仓库盲盒实物为空 / consignment UUID, null for warehouse blind-box stock */
    public UUID getConsignmentId() {
        return consignmentId;
    }

    /** @return 实物唯一键，用于查验历史入库记录。 / Physical identity key for prior custody checks. */
    public String getPhysicalIdentity() {
        return physicalIdentity;
    }

    /** @return 核验后公开的藏品标题 / verified public collectible title */
    public String getDisplayTitle() {
        return displayTitle;
    }

    /** @return 已核验的实物品相 / verified physical condition */
    public String getVerifiedCondition() {
        return verifiedCondition;
    }

    /** @return 审核后的公开封面 URI，未设置时为空 / approved public cover URI, or null if unset */
    public String getPublicImageUri() {
        return publicImageUri;
    }

    /** @return 仓库内部使用的实物仓位编码 / internal warehouse storage location code */
    public String getWarehouseLocation() {
        return warehouseLocation;
    }

    /** @return 寄存或盲盒实物的来源代码 / consignment or blind-box custody origin code */
    public String getOriginType() {
        return originType;
    }

    /** @return 实物档案中的藏品品类代码 / collectible category code from the custody record */
    public String getCategory() {
        return category;
    }
}
