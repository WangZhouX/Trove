package io.trove.backend.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 款式图片专用数据库映射，普通目录查询使用独立的款式元数据映射。
 * Dedicated mapping for variant images, separate from catalog metadata reads.
 *
 * @param variantId 款式主键 / variant primary key
 * @param seriesId 款式所属系列 / owning release ID
 * @param imageBytes 经过校验的 WebP 图片正文 / validated WebP image bytes
 * @param publicImageUri 图片读取地址 / image read URL
 * @param updatedAt 图片和款式记录的更新时间 / update time for the image and variant record
 */
@TableName("blind_box_variant")
public record BlindBoxVariantImageDO(
        @TableId(value = "variant_id", type = IdType.INPUT) UUID variantId,
        @TableField("series_id") UUID seriesId,
        @TableField("image_bytes") byte[] imageBytes,
        @TableField("public_image_uri") String publicImageUri,
        @TableField("updated_at") OffsetDateTime updatedAt
) {

    /** @return 款式主键 / variant primary key */
    public UUID getVariantId() {
        return variantId;
    }

    /** @return 款式所属系列 / owning release ID */
    public UUID getSeriesId() {
        return seriesId;
    }

    /** @return 经过校验的 WebP 图片正文 / validated WebP image bytes */
    public byte[] getImageBytes() {
        return imageBytes;
    }

    /** @return 图片读取地址 / image read URL */
    public String getPublicImageUri() {
        return publicImageUri;
    }

    /** @return 款式记录更新时间 / variant record update time */
    public OffsetDateTime getUpdatedAt() {
        return updatedAt;
    }
}
