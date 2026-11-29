use anchor_lang::prelude::*;

/// 首次固定价挂单，账户本身是 NFT 托管账户的 Token 权限方。
/// First fixed-price listing and the token authority of its NFT escrow account.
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

    /// 当前指令为首次挂售分配的固定编号。
    /// Fixed listing number assigned by the first-listing instruction.
    pub const FIRST_NO: u64 = 1;

    /// 挂单初始报价版本。
    /// Initial listing quote revision.
    pub const INITIAL_REVISION: u64 = 0;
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
