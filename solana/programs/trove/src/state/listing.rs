use anchor_lang::prelude::*;

use crate::errors::TroveError;

/// 固定价挂单，账户本身是 NFT 托管账户的 Token 权限方。
/// A fixed-price listing and the token authority of its NFT escrow account.
#[account]
#[derive(InitSpace)]
pub struct Listing {
    /// 对应仓库入库的实物 UUID，采用标准 UUID 原始字节顺序。
    /// Custody item UUID in its standard raw byte order.
    pub item_id: [u8; 16],
    /// 该实物唯一的传统 SPL Token NFT Mint。
    /// The unique classic SPL Token NFT mint for the item.
    pub mint: Pubkey,
    /// 发起挂售且交付 NFT 的钱包。
    /// Wallet that opened the listing and deposited the NFT.
    pub seller: Pubkey,
    /// 由本挂单 PDA 持有的规范关联 Token 账户。
    /// Canonical associated token account owned by this listing PDA.
    pub escrow_token: Pubkey,
    /// 持久化的挂单编号。首次挂售使用 1。
    /// Persistent listing number. The first listing uses 1.
    pub listing_no: u64,
    /// 报价版本，创建时从 0 开始。
    /// Quote revision, starting at zero on creation.
    pub revision: u64,
    /// 固定报价，以整数 lamports 计。
    /// Fixed asking price in integer lamports.
    pub price_lamports: u64,
    /// 托管完成且挂单有效时为 true。
    /// True when the NFT is in escrow and the listing is active.
    pub active: bool,
}

impl Listing {
    /// 挂单 PDA 前缀，随后附加实物 UUID 和小端挂单编号。
    /// Listing PDA prefix followed by the item UUID and little-endian listing number.
    pub const SEED: &'static [u8] = b"listing";

    /// 首次挂售分配的固定编号。
    /// Fixed number assigned to the first listing.
    pub const FIRST_NO: u64 = 1;

    /// 挂单初始报价版本。
    /// Initial listing quote revision.
    pub const INITIAL_REVISION: u64 = 0;

    /// 确认挂单仍有效且与调用人签名的报价版本一致。
    /// Confirms the listing is active at the quote revision that the caller signed.
    ///
    /// item_id 和 listing_no 是签名时审核的挂单标识。
    /// item_id and listing_no identify the reviewed listing.
    /// expected_revision 是客户端审核的当前报价版本。
    /// expected_revision is the revision reviewed by the client.
    /// 已关闭或版本变化时返回错误，以阻止陈旧交易。
    /// Returns an error for closed listings or changed revisions, preventing stale transactions.
    pub(crate) fn require_current(
        &self,
        item_id: [u8; 16],
        listing_no: u64,
        expected_revision: u64,
    ) -> Result<()> {
        require!(
            self.item_id == item_id && self.listing_no == listing_no,
            TroveError::InvalidListingNumber
        );
        require!(self.active, TroveError::ListingInactive);
        require_eq!(
            self.revision,
            expected_revision,
            TroveError::StaleListingRevision
        );
        Ok(())
    }
}

/// NFT 转入托管后发出的挂售信息，供最终确认后索引。
/// Listing details emitted after the NFT enters escrow, for indexing after finalization.
#[event]
pub struct ListingOpened {
    /// 已托管藏品的实物 UUID 原始字节。
    /// Raw physical-item UUID bytes of the collectible held in escrow.
    pub item_id: [u8; 16],
    /// 已进入托管的 NFT Mint。
    /// Mint address of the NFT moved into escrow.
    pub mint: Pubkey,
    /// 交付 NFT 并签署交易的卖家地址。
    /// Seller wallet that deposited the NFT and signed the transaction.
    pub seller: Pubkey,
    /// 本笔交易初始化的挂单 PDA。
    /// Listing PDA initialized by the transaction.
    pub listing: Pubkey,
    /// 持有一枚 NFT 的挂单托管账户。
    /// Listing escrow token account holding one NFT.
    pub escrow_token: Pubkey,
    /// 挂单的链上编号，首次为 1。
    /// On-chain listing number, with 1 for the first listing.
    pub listing_no: u64,
    /// 创建时的报价版本，初始为 0。
    /// Quote revision on creation, initially zero.
    pub revision: u64,
    /// 链上固定报价，以整数 lamports 计。
    /// On-chain fixed asking price in integer lamports.
    pub price_lamports: u64,
}

/// 改价成功后记录新的报价和报价版本。
/// New price and quote revision emitted after a successful reprice.
#[event]
pub struct ListingPriceChanged {
    /// 对应入库实物的 UUID 原始字节。
    /// Raw UUID bytes of the physical collectible.
    pub item_id: [u8; 16],
    /// 被该挂单托管的 NFT Mint。
    /// Mint of the NFT held by this listing.
    pub mint: Pubkey,
    /// 创建挂单时锁定的卖家公钥。
    /// Seller address bound when the listing opened.
    pub seller: Pubkey,
    /// 该次操作所针对的挂单 PDA。
    /// Listing PDA targeted by the instruction.
    pub listing: Pubkey,
    /// 该挂单派生的规范托管账户。
    /// Canonical token escrow address of the listing.
    pub escrow_token: Pubkey,
    /// 此藏品的挂单编号，从 1 开始。
    /// Listing sequence number for the item, starting at one.
    pub listing_no: u64,
    /// 此次操作完成后的报价版本。
    /// Quote revision after this operation succeeds.
    pub revision: u64,
    /// 此次操作记录的挂单报价，单位 lamports。
    /// Listing quote recorded by this operation, in lamports.
    pub price_lamports: u64,
}

/// NFT 已返还卖家并结束挂单后记录撤单。
/// Cancellation emitted after the NFT returns to its seller and the listing closes.
#[event]
pub struct ListingCancelled {
    /// 对应入库实物的 UUID 原始字节。
    /// Raw UUID bytes of the physical collectible.
    pub item_id: [u8; 16],
    /// 被该挂单托管的 NFT Mint。
    /// Mint of the NFT held by this listing.
    pub mint: Pubkey,
    /// 创建挂单时锁定的卖家公钥。
    /// Seller address bound when the listing opened.
    pub seller: Pubkey,
    /// 该次操作所针对的挂单 PDA。
    /// Listing PDA targeted by the instruction.
    pub listing: Pubkey,
    /// 该挂单派生的规范托管账户。
    /// Canonical token escrow address of the listing.
    pub escrow_token: Pubkey,
    /// 此藏品的挂单编号，从 1 开始。
    /// Listing sequence number for the item, starting at one.
    pub listing_no: u64,
    /// 此次操作完成后的报价版本。
    /// Quote revision after this operation succeeds.
    pub revision: u64,
    /// 此次操作记录的挂单报价，单位 lamports。
    /// Listing quote recorded by this operation, in lamports.
    pub price_lamports: u64,
}

/// 价款与 NFT 均成功交割后记录买家和累计成交数。
/// Buyer and lifetime sale count emitted after successful payment and NFT settlement.
#[event]
pub struct ListingPurchased {
    /// 对应入库实物的 UUID 原始字节。
    /// Raw UUID bytes of the physical collectible.
    pub item_id: [u8; 16],
    /// 被该挂单托管的 NFT Mint。
    /// Mint of the NFT held by this listing.
    pub mint: Pubkey,
    /// 创建挂单时锁定的卖家公钥。
    /// Seller address bound when the listing opened.
    pub seller: Pubkey,
    /// 该次操作所针对的挂单 PDA。
    /// Listing PDA targeted by the instruction.
    pub listing: Pubkey,
    /// 该挂单派生的规范托管账户。
    /// Canonical token escrow address of the listing.
    pub escrow_token: Pubkey,
    /// 此藏品的挂单编号，从 1 开始。
    /// Listing sequence number for the item, starting at one.
    pub listing_no: u64,
    /// 此次操作完成后的报价版本。
    /// Quote revision after this operation succeeds.
    pub revision: u64,
    /// 此次操作记录的挂单报价，单位 lamports。
    /// Listing quote recorded by this operation, in lamports.
    pub price_lamports: u64,
    /// 支付成交价并收取 NFT 的买家钱包。
    /// Buyer wallet that paid the sale price and received the NFT.
    pub buyer: Pubkey,
    /// 含本笔的累计成交数，1 表示首次成交，大于 1 表示转售。
    /// Lifetime purchases including this one, with one for first sale and larger values for resales.
    pub sale_count: u64,
}
