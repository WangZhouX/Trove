package io.trove.backend.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 同一盲盒批次的款式、稀有度和发布时冻结的数量。
 * Prize variants, rarity tiers, and counts frozen when a blind-box release is published.
 *
 * @param variantId 后端生成的款式 UUID。
 *        Server-generated variant UUID.
 * @param seriesId 款式归属的批次 UUID。
 *        UUID of the owning release batch.
 * @param title 实际款式名称，同批次内唯一，隐藏款的买家视图使用隐藏标签。
 *        Actual variant title, unique in the batch, with a generic label shown to buyers for secret variants.
 * @param publicImageUri 审核通过的款式图片 URI，空值表示未配置，隐藏款在开盒前保密。
 *        Approved variant image URI, null if unset and withheld for secret variants before opening.
 * @param rarity 稀有度标签，STANDARD、RARE、SECRET 分别代表常规款、稀有款、隐藏款。
 *        Rarity label: STANDARD, RARE, or SECRET.
 * @param initialQuantity 发布时该款式的实物件数，参与计算初始概率，草稿为空。
 *        Physical count for the variant at publication, used for initial odds and null in a draft.
 * @param displayOrder 同一批次内的非负展示顺序，从 0 开始，按款式 UUID 稳定排序。
 *        Nonnegative display order starting at zero, with variant UUID as a stable tie-breaker.
 * @param createdAt 款式记录创建时间。
 *        Time the variant record was created.
 * @param updatedAt 款式记录最近一次更新时间。
 *        Time of the latest variant record update.
 */
@TableName("blind_box_variant")
public record BlindBoxVariantDO(
        @TableId(value = "variant_id", type = IdType.INPUT) UUID variantId,
        @TableField("series_id") UUID seriesId,
        @TableField("title") String title,
        @TableField("public_image_uri") String publicImageUri,
        @TableField("rarity") String rarity,
        @TableField("initial_quantity") Integer initialQuantity,
        @TableField("display_order") int displayOrder,
        @TableField("created_at") OffsetDateTime createdAt,
        @TableField("updated_at") OffsetDateTime updatedAt
) {

    /** @return 后端生成的款式 UUID。 / Server-generated variant UUID. */
    public UUID getVariantId() {
        return variantId;
    }

    /** @return 款式归属的批次 UUID。 / UUID of the owning release batch. */
    public UUID getSeriesId() {
        return seriesId;
    }

    /** @return 实际款式名称，同批次内唯一，隐藏款的买家视图使用隐藏标签。 / Actual variant title, unique in the batch, with a generic label shown to buyers for secret variants. */
    public String getTitle() {
        return title;
    }

    /** @return 审核通过的款式图片 URI，空值表示未配置，隐藏款在开盒前保密。 / Approved variant image URI, null if unset and withheld for secret variants before opening. */
    public String getPublicImageUri() {
        return publicImageUri;
    }

    /**
     * 实物封面优先，常规和稀有款可复用上架后公开的款式图片。
     * Prefers the physical-item cover, with a published variant image fallback for non-secret prizes.
     * @param itemImage 已审核的实物封面，可为空 / approved physical cover, nullable
     * @return 可公开的图片引用，可为空 / public image reference, nullable
     */
    public String publicCoverFor(String itemImage) {
        return itemImage == null && !"SECRET".equals(rarity) ? publicImageUri : itemImage;
    }

    /** @return 稀有度标签，STANDARD、RARE、SECRET 分别代表常规款、稀有款、隐藏款。 / Rarity label: STANDARD, RARE, or SECRET. */
    public String getRarity() {
        return rarity;
    }

    /** @return 发布时该款式的实物件数，参与计算初始概率，草稿为空。 / Physical count for the variant at publication, used for initial odds and null in a draft. */
    public Integer getInitialQuantity() {
        return initialQuantity;
    }

    /** @return 同一批次内的非负展示顺序，从 0 开始，按款式 UUID 稳定排序。 / Nonnegative display order starting at zero, with variant UUID as a stable tie-breaker. */
    public int getDisplayOrder() {
        return displayOrder;
    }

    /** @return 款式记录创建时间。 / Time the variant record was created. */
    public OffsetDateTime getCreatedAt() {
        return createdAt;
    }

    /** @return 款式记录最近一次更新时间。 / Time of the latest variant record update. */
    public OffsetDateTime getUpdatedAt() {
        return updatedAt;
    }
}
