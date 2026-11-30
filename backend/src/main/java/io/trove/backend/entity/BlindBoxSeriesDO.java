package io.trove.backend.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.math.BigInteger;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * 统一售价、同一网络发售的盲盒批次及其发布信息。
 * Blind-box release batch with a single price, network, and publication record.
 *
 * @param seriesId 后端生成的批次 UUID。
 *        Server-generated release batch UUID.
 * @param network 付款和 NFT 发放共用的 Solana 网络。
 *        Solana network for both payment and NFT delivery.
 * @param title 面向买家展示的系列标题。
 *        Series title displayed to buyers.
 * @param description 面向买家的系列简介，空值表示没有简介。
 *        Public series description, null when omitted.
 * @param publicCoverUri 审核通过的公开封面 URI，空值表示没有公开封面。
 *        Approved public cover URI, null when no cover is available.
 * @param priceLamports 每盒以 lamports 计的正数售价，1 SOL 等于 1,000,000,000 lamports，发布后冻结。
 *        Positive price per box in lamports, where 1 SOL equals 1,000,000,000 lamports, frozen on publication.
 * @param treasuryWallet 接收付款的 Solana Base58 钱包地址，来自服务端配置并随发布冻结。
 *        Base58 Solana payment recipient from server configuration, frozen on publication.
 * @param status 批次运营状态，DRAFT 为草稿，PUBLISHED 为发售，PAUSED 为暂停接新单。
 *        Lifecycle status: DRAFT, PUBLISHED for release, or PAUSED for suspended new orders.
 * @param initialTotal 发布时入池实物总件数，作为初始概率分母，草稿为空。
 *        Physical item count at publication used as the denominator for initial odds, null in a draft.
 * @param createdByWallet 创建该草稿的库管员钱包地址。
 *        Wallet of the warehouse operator who created the draft.
 * @param publishedByWallet 确认发布的库管员钱包地址，草稿为空。
 *        Wallet of the warehouse operator who confirmed publication, null in a draft.
 * @param createdAt 批次记录创建时间。
 *        Time the release record was created.
 * @param updatedAt 批次记录最近一次更新时间。
 *        Time of the latest release record update.
 * @param publishedAt 首次确认发布的时间，草稿为空。
 *        First confirmed publication time, null in a draft.
 * @param pausedAt 本次暂停发售的时间，当前未暂停时为空。
 *        Time of the current sales pause, null when not paused.
 */
@TableName("blind_box_series")
public record BlindBoxSeriesDO(
        @TableId(value = "series_id", type = IdType.INPUT) UUID seriesId,
        @TableField("network") String network,
        @TableField("title") String title,
        @TableField("description") String description,
        @TableField("public_cover_uri") String publicCoverUri,
        @TableField("price_lamports") BigInteger priceLamports,
        @TableField("treasury_wallet") String treasuryWallet,
        @TableField("status") String status,
        @TableField("initial_total") Integer initialTotal,
        @TableField("created_by_wallet") String createdByWallet,
        @TableField("published_by_wallet") String publishedByWallet,
        @TableField("created_at") OffsetDateTime createdAt,
        @TableField("updated_at") OffsetDateTime updatedAt,
        @TableField("published_at") OffsetDateTime publishedAt,
        @TableField("paused_at") OffsetDateTime pausedAt
) {

    /** @return 后端生成的批次 UUID。 / Server-generated release batch UUID. */
    public UUID getSeriesId() {
        return seriesId;
    }

    /** @return 付款和 NFT 发放共用的 Solana 网络。 / Solana network for both payment and NFT delivery. */
    public String getNetwork() {
        return network;
    }

    /** @return 面向买家展示的系列标题。 / Series title displayed to buyers. */
    public String getTitle() {
        return title;
    }

    /** @return 面向买家的系列简介，空值表示没有简介。 / Public series description, null when omitted. */
    public String getDescription() {
        return description;
    }

    /** @return 审核通过的公开封面 URI，空值表示没有公开封面。 / Approved public cover URI, null when no cover is available. */
    public String getPublicCoverUri() {
        return publicCoverUri;
    }

    /** @return 每盒以 lamports 计的正数售价，1 SOL 等于 1,000,000,000 lamports，发布后冻结。 / Positive price per box in lamports, where 1 SOL equals 1,000,000,000 lamports, frozen on publication. */
    public BigInteger getPriceLamports() {
        return priceLamports;
    }

    /** @return 接收付款的 Solana Base58 钱包地址，来自服务端配置并随发布冻结。 / Base58 Solana payment recipient from server configuration, frozen on publication. */
    public String getTreasuryWallet() {
        return treasuryWallet;
    }

    /** @return 批次运营状态，DRAFT 为草稿，PUBLISHED 为发售，PAUSED 为暂停接新单。 / Lifecycle status: DRAFT, PUBLISHED for release, or PAUSED for suspended new orders. */
    public String getStatus() {
        return status;
    }

    /** @return 发布时入池实物总件数，作为初始概率分母，草稿为空。 / Physical item count at publication used as the denominator for initial odds, null in a draft. */
    public Integer getInitialTotal() {
        return initialTotal;
    }

    /** @return 创建该草稿的库管员钱包地址。 / Wallet of the warehouse operator who created the draft. */
    public String getCreatedByWallet() {
        return createdByWallet;
    }

    /** @return 确认发布的库管员钱包地址，草稿为空。 / Wallet of the warehouse operator who confirmed publication, null in a draft. */
    public String getPublishedByWallet() {
        return publishedByWallet;
    }

    /** @return 批次记录创建时间。 / Time the release record was created. */
    public OffsetDateTime getCreatedAt() {
        return createdAt;
    }

    /** @return 批次记录最近一次更新时间。 / Time of the latest release record update. */
    public OffsetDateTime getUpdatedAt() {
        return updatedAt;
    }

    /** @return 首次确认发布的时间，草稿为空。 / First confirmed publication time, null in a draft. */
    public OffsetDateTime getPublishedAt() {
        return publishedAt;
    }

    /** @return 本次暂停发售的时间，当前未暂停时为空。 / Time of the current sales pause, null when not paused. */
    public OffsetDateTime getPausedAt() {
        return pausedAt;
    }
}
