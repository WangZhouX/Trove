use anchor_lang::{
    prelude::*,
    system_program::{self, Transfer},
};

use crate::{
    errors::TroveError,
    state::{BlindBoxPaid, BlindBoxPaymentReceipt, MarketConfig},
};

/// 固定报价盲盒付款的买家、后端授权、收款和凭证账户。
/// Buyer, backend approval, treasury and receipt accounts for a fixed-price blind-box payment.
#[derive(Accounts)]
#[instruction(order_id: [u8; 16])]
pub struct PayBlindBox<'info> {
    /// Phantom 钱包支付订单全额、交易费和新凭证的账户租金。
    /// Phantom wallet funding the order amount, transaction fee and new receipt rent.
    #[account(mut)]
    pub buyer: Signer<'info>,

    /// 独立于买家的后端授权方，为订单金额、收款方和期限协签。
    /// Backend authorizer distinct from the buyer, co-signing the order amount, treasury and deadline.
    #[account(
        constraint = payment_authorizer.key() != buyer.key() @ TroveError::InvalidBlindBoxPaymentAuthorizer,
    )]
    pub payment_authorizer: Signer<'info>,

    /// 已部署的规范市场配置，沿用既有后端授权公钥。
    /// Canonical deployed market configuration with the existing backend authorization key.
    #[account(
        seeds = [MarketConfig::SEED],
        bump,
        constraint = market_config.mint_authorizer == payment_authorizer.key() @ TroveError::InvalidBlindBoxPaymentAuthorizer,
    )]
    pub market_config: Account<'info, MarketConfig>,

    /// 后端在同一交易中批准的系统收款账户，必须独立于买家。
    /// System treasury approved by the backend in the same transaction, distinct from the buyer.
    #[account(
        mut,
        constraint = treasury.key() != buyer.key() @ TroveError::InvalidBlindBoxTreasury,
    )]
    pub treasury: SystemAccount<'info>,

    /// 订单 UUID 唯一派生且只能初始化一次的付款凭证。
    /// The one-time payment receipt derived from the order UUID.
    #[account(
        init,
        payer = buyer,
        space = BlindBoxPaymentReceipt::DISCRIMINATOR.len() + BlindBoxPaymentReceipt::INIT_SPACE,
        seeds = [BlindBoxPaymentReceipt::SEED, order_id.as_ref()],
        bump,
    )]
    pub payment_receipt: Account<'info, BlindBoxPaymentReceipt>,

    /// 原生 SOL 转账和凭证账户分配所使用的系统程序。
    /// System program for the native SOL transfer and receipt allocation.
    pub system_program: Program<'info, System>,
}

/// 按授权报价转账并记录永久凭证，失败时原子回滚。
/// Transfers the authorized price and records a permanent receipt, rolling back atomically on failure.
///
/// `context` 绑定买家、后端协签及系统收款账户。
/// `context` binds the buyer, backend co-signer and system treasury.
/// `order_id` 与 `series_id` 是订单及系列 UUID 原始字节。
/// `order_id` and `series_id` are the raw order and series UUID bytes.
/// `price_lamports` 是正整数报价，`expires_at_slot` 是可付款的最后一个槽。
/// `price_lamports` is the positive integer quote and `expires_at_slot` is the last payable slot.
/// 全额转账、保存唯一凭证并发出事件后返回成功。
/// Returns success after transferring the full quote, recording the unique receipt and emitting the event.
pub fn handle(
    context: Context<PayBlindBox>,
    order_id: [u8; 16],
    series_id: [u8; 16],
    price_lamports: u64,
    expires_at_slot: u64,
) -> Result<()> {
    require!(
        order_id != [0; 16] && series_id != [0; 16],
        TroveError::InvalidBlindBoxPaymentId
    );
    require!(price_lamports > 0, TroveError::InvalidBlindBoxPaymentPrice);

    // 截止槽与后端订单绑定，旧区块哈希续签也不能使授权过期后重新生效。
    // The deadline binds the order and cannot be extended by refreshing its transaction blockhash.
    require!(
        Clock::get()?.slot <= expires_at_slot,
        TroveError::BlindBoxPaymentExpired
    );

    let accounts = context.accounts;
    // 后端协签绑定收款方，CPI 使用买家的签名把整个授权报价付到该钱包。
    // The backend signature binds the treasury, and CPI uses the buyer signature to pay it in full.
    system_program::transfer(
        CpiContext::new(
            accounts.system_program.key(),
            Transfer {
                from: accounts.buyer.to_account_info(),
                to: accounts.treasury.to_account_info(),
            },
        ),
        price_lamports,
    )?;

    // 凭证和转账同一笔交易落地，便于最终确认后按 PDA 恢复付款。
    // The receipt and transfer settle together so finalized payment can be recovered from the PDA.
    let buyer = accounts.buyer.key();
    let treasury = accounts.treasury.key();
    accounts.payment_receipt.set_inner(BlindBoxPaymentReceipt {
        order_id,
        series_id,
        buyer,
        treasury,
        price_lamports,
        expires_at_slot,
    });
    emit!(BlindBoxPaid {
        order_id,
        series_id,
        buyer,
        treasury,
        price_lamports,
        expires_at_slot,
        payment_receipt: accounts.payment_receipt.key(),
    });
    Ok(())
}
