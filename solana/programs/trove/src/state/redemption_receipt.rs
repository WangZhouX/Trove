use anchor_lang::prelude::*;

/// 一件实体藏品只能有一份持久的链上兑换凭证。
/// A physical collectible can have exactly one persistent on-chain redemption receipt.
#[account]
#[derive(InitSpace)]
pub struct RedemptionReceipt {
    /// 实物登记的 UUID 原始 16 字节，使用标准 UUID 字节顺序。
    /// The intake UUID as 16 raw bytes in standard UUID byte order.
    pub item_id: [u8; 16],
    /// 后端收件草稿的随机公开引用。它不包含收件人信息。
    /// Opaque public UUID reference to the backend draft. It contains no recipient information.
    pub draft_id: [u8; 16],
    /// 本次兑换所销毁 NFT 对应的 Mint 公钥。
    /// Mint address of the NFT burned for this redemption.
    pub mint: Pubkey,
    /// 签署销毁指令的当前持有人公钥。
    /// Current holder who signed the burn.
    pub redeemer: Pubkey,
}

impl RedemptionReceipt {
    /// 兑换凭证 PDA 的前缀，后接实物 UUID 原始字节。
    /// Redemption receipt PDA prefix followed by the raw item UUID bytes.
    pub const SEED: &'static [u8] = b"redemption";
}

/// 同一笔交易成功销毁 NFT 并登记兑换凭证后记录。
/// Emitted after the NFT is burned and the receipt recorded in the same transaction.
#[event]
pub struct ItemRedeemed {
    /// 兑换的实体藏品 UUID。
    /// UUID of the physical collectible being redeemed.
    pub item_id: [u8; 16],
    /// 与发货资料关联的随机草稿 UUID。
    /// Random draft UUID linked to private delivery details.
    pub draft_id: [u8; 16],
    /// 已销毁 NFT 对应的 Mint。
    /// Mint of the burned NFT.
    pub mint: Pubkey,
    /// 完成兑换的持有人公钥。
    /// Holder public key that performed the redemption.
    pub redeemer: Pubkey,
    /// 本次交易创建的唯一兑换凭证 PDA。
    /// Unique redemption receipt PDA created by this transaction.
    pub receipt: Pubkey,
}
