use anchor_lang::prelude::*;

/// 永久冻结订单与实物 NFT 的对应关系，一笔付款只允许领取一次。
/// Permanent order-to-collectible binding allowing only one claim from a payment.
#[account]
#[derive(InitSpace)]
pub struct BlindBoxClaimReceipt {
    /// 已领取订单 UUID 的原始 16 字节。
    /// The claimed order UUID as 16 raw bytes.
    pub order_id: [u8; 16],
    /// 已领取实物 UUID 的原始 16 字节。
    /// The claimed physical item's UUID as 16 raw bytes.
    pub item_id: [u8; 16],
    /// 对应已付款订单的永久凭证公钥。
    /// Public key of the permanent receipt for the paid order.
    pub payment_receipt: Pubkey,
    /// 签署领取并接收 NFT 的买家。
    /// Buyer who signed the claim and received the NFT.
    pub buyer: Pubkey,
    /// 已领取实物的唯一 NFT Mint。
    /// Unique NFT mint for the claimed physical item.
    pub mint: Pubkey,
}

impl BlindBoxClaimReceipt {
    /// 领取凭证 PDA 固定种子，后接订单 UUID 的原始字节。
    /// Fixed claim receipt PDA seed followed by the raw order UUID.
    pub const SEED: &'static [u8] = b"blind_box_claim";
}

/// 奖品到账、集合验证和永久领取凭证都成功后发出。
/// Emitted after prize delivery, collection verification and permanent claim recording succeed.
#[event]
pub struct BlindBoxClaimed {
    /// 已领取订单 UUID 的原始字节。
    /// Raw UUID bytes of the claimed order.
    pub order_id: [u8; 16],
    /// 已领取实物 UUID 的原始字节。
    /// Raw UUID bytes of the claimed physical item.
    pub item_id: [u8; 16],
    /// 证明原订单已付款的凭证公钥。
    /// Receipt public key proving payment for the original order.
    pub payment_receipt: Pubkey,
    /// 签署领取并接收 NFT 的钱包公钥。
    /// Public key of the wallet that signed the claim and received the NFT.
    pub buyer: Pubkey,
    /// 与实物 UUID 对应的规范链上登记。
    /// Canonical on-chain record derived from the physical item's UUID.
    pub item_record: Pubkey,
    /// 对应奖品所锚定的唯一 Mint。
    /// Unique mint bound to the prize.
    pub mint: Pubkey,
    /// 已验证的 Trove 集合 Mint。
    /// Verified Trove collection mint.
    pub collection_mint: Pubkey,
    /// 此订单规范且一次性的领取凭证 PDA。
    /// Canonical one-time claim receipt PDA for this order.
    pub claim_receipt: Pubkey,
}
