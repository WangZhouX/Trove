use anchor_lang::prelude::*;

/// 按盲盒订单保存的永久付款凭证，同一订单只有一个地址。
/// Permanent blind-box payment receipt with one address per order.
#[account]
#[derive(InitSpace)]
pub struct BlindBoxPaymentReceipt {
    /// 后端订单 UUID 的原始 16 字节。
    /// The backend order UUID as 16 raw bytes.
    pub order_id: [u8; 16],
    /// 订单所购盲盒系列 UUID 的原始 16 字节。
    /// The purchased blind-box series UUID as 16 raw bytes.
    pub series_id: [u8; 16],
    /// 买家和实际付款钱包的公钥。
    /// Public key of the buyer wallet that actually paid.
    pub buyer: Pubkey,
    /// 授权收款钱包的公钥。
    /// Public key of the authorized treasury wallet.
    pub treasury: Pubkey,
    /// 转入收款钱包的完整金额，单位为 lamports。
    /// Full amount transferred to the treasury, in lamports.
    pub price_lamports: u64,
    /// 授权订单付款的最后一个区块槽，包含该槽。
    /// Last slot in which the payment is authorized, inclusive.
    pub expires_at_slot: u64,
}

impl BlindBoxPaymentReceipt {
    /// 付款凭证 PDA 的固定种子，后接订单 UUID 原始字节。
    /// Fixed payment receipt PDA seed followed by raw order UUID bytes.
    pub const SEED: &'static [u8] = b"blind_box_payment";
}

/// 在同一笔交易完成 SOL 转账并写入付款凭证后发出。
/// Emitted after transferring SOL and writing the payment receipt in one transaction.
#[event]
pub struct BlindBoxPaid {
    /// 已支付的订单 UUID 原始字节。
    /// Raw UUID bytes of the paid order.
    pub order_id: [u8; 16],
    /// 已购系列 UUID 原始字节。
    /// Raw UUID bytes of the purchased series.
    pub series_id: [u8; 16],
    /// 签名并支付的买家。
    /// Signing buyer who made the payment.
    pub buyer: Pubkey,
    /// 实际收到款项的授权收款钱包。
    /// Authorized treasury that received the payment.
    pub treasury: Pubkey,
    /// 确认的付款金额，单位为 lamports。
    /// Confirmed purchase amount, in lamports.
    pub price_lamports: u64,
    /// 本订单的授权截止槽，包含该槽。
    /// Payment authorization slot deadline, inclusive.
    pub expires_at_slot: u64,
    /// 按订单 UUID 派生的凭证公钥。
    /// Public key of the receipt derived from the order UUID.
    pub payment_receipt: Pubkey,
}
