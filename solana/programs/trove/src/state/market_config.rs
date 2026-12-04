use anchor_lang::prelude::*;

/// Trove 市场的管理、铸造和兑换权限。
/// Administrative, mint and redemption permissions for the Trove market.
#[account]
#[derive(InitSpace)]
pub struct MarketConfig {
    /// 初始化集合的市场管理员，即初始化时的程序升级权限持有人。
    /// Market administrator who initializes the collection, initially the program upgrade authority.
    pub authority: Pubkey,
    /// 支付铸造费用并签名的仓管钱包。
    /// Warehouse wallet that pays mint costs and signs the transaction.
    pub operator: Pubkey,
    /// 核验入库记录或私有兑换草稿后协签交易的后端授权公钥。
    /// Backend authorization key that co-signs after verifying intake or a private redemption draft.
    pub mint_authorizer: Pubkey,
}

impl MarketConfig {
    /// 市场配置地址的固定种子。配置 PDA 同时签署集合与 NFT 元数据操作。
    /// Fixed market PDA seed. This PDA also signs collection and NFT metadata operations.
    pub const SEED: &'static [u8] = b"market";

    /// 唯一 Trove 集合 Mint 地址的固定种子。
    /// Fixed seed of the single Trove collection mint.
    pub const COLLECTION_SEED: &'static [u8] = b"collection";
}
