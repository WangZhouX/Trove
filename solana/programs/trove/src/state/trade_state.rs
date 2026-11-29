use anchor_lang::prelude::*;

/// 按实物记录首次成交和转售所需的累计成交数，兼容升级前铸造的藏品。
/// Per-item lifetime sale counter for classifying first sales and resales of previously minted collectibles.
#[account]
#[derive(InitSpace)]
pub struct TradeState {
    /// 最终成交总数，以已完成的 Trove 购买指令计。默认 0，首次成交后为 1。
    /// Lifetime successful Trove purchases, starting at zero and becoming one on the first sale.
    pub sale_count: u64,
}

impl TradeState {
    /// 成交状态 PDA 前缀，后接实物 UUID 原始字节。
    /// Trade state PDA prefix followed by the physical item's raw UUID bytes.
    pub const SEED: &'static [u8] = b"trade";
}
