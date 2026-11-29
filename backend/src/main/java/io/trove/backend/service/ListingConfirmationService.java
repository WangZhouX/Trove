package io.trove.backend.service;

import io.trove.backend.api.ListingApi;

import java.util.UUID;

/** 核验 NFT 托管并同步有效挂单。 / Verifies NFT escrow and synchronizes an active listing. */
public interface ListingConfirmationService {

    /**
     * 核对并幂等同步当前卖家创建的固定价挂单。 / Verifies and idempotently indexes a fixed-price listing created by the seller.
     *
     * @param identity 挂售发起人会话，包含钱包与网络 / seller session containing wallet and cluster
     * @param itemId 挂售的实物 UUID / UUID of the physical item for sale
     * @param signature 挂售交易的 Base58 签名，按实物补查时为空 / Base58 listing signature, null for item-based recovery
     * @param listingNo 挂单编号，空值用于首笔挂单 / listing number, null for the first listing
     * @return 等待最终确认或已完成索引的状态 / pending finality or completed indexing
     */
    ListingApi.Confirmation confirm(WalletSessionService.Identity identity, UUID itemId, String signature, String listingNo);
}
