use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, Token, TokenAccount};

use crate::{
    errors::TroveError,
    state::{ItemRecord, ItemRedeemed, MarketConfig, RedemptionReceipt},
};

/// 兑现实物需要持有人和后端共同授权，并创建一件实物唯一的链上凭证。
/// Physical redemption requires holder and backend approval and creates a unique receipt per item.
#[derive(Accounts)]
#[instruction(item_id: [u8; 16])]
pub struct Redeem<'info> {
    /// 签署销毁 NFT 的当前持有人，同时支付兑换凭证的账户租金。
    /// Current holder who signs the NFT burn and pays rent for the redemption receipt.
    #[account(mut)]
    pub redeemer: Signer<'info>,

    /// 与市场配置绑定的后端授权签名人，必须独立于持有人。
    /// Backend approver bound to the market configuration, distinct from the holder.
    #[account(
        constraint = mint_authorizer.key() != redeemer.key() @ TroveError::InvalidRedemptionAuthorizer,
    )]
    pub mint_authorizer: Signer<'info>,

    /// 当前程序唯一的市场配置，升级时沿用原有账户和审核公钥。
    /// Canonical market config; an upgrade retains the existing account and approval key.
    #[account(
        seeds = [MarketConfig::SEED],
        bump,
        has_one = mint_authorizer @ TroveError::InvalidRedemptionAuthorizer,
    )]
    pub market_config: Account<'info, MarketConfig>,

    /// 按实物 UUID 派生的登记 PDA，将本次兑换锁定到该实物原有的 NFT。
    /// Item registry PDA derived from the intake UUID, binding redemption to its original NFT.
    #[account(
        seeds = [ItemRecord::SEED, item_id.as_ref()],
        bump,
        has_one = mint @ TroveError::InvalidRedemptionMint,
    )]
    pub item_record: Account<'info, ItemRecord>,

    /// 本实物的经典 SPL Token Mint，销毁一枚未分割 NFT 后供应量归零。
    /// Classic SPL mint for this item; burning the one indivisible NFT leaves zero supply.
    #[account(
        mut,
        seeds = [ItemRecord::MINT_SEED, item_id.as_ref()],
        bump,
        constraint = mint.decimals == 0 && mint.supply == 1 @ TroveError::InvalidRedemptionMint,
    )]
    pub mint: Account<'info, Mint>,

    /// 当前持有人的规范 ATA，直接持有一枚 NFT。挂售托管账户不能用于兑换。
    /// The current holder's canonical ATA containing one NFT. A listing's escrow cannot fund redemption.
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = redeemer,
        associated_token::token_program = token_program,
        constraint = redeemer_token.amount == 1 @ TroveError::InvalidRedemptionBalance,
    )]
    pub redeemer_token: Account<'info, TokenAccount>,

    /// 按实物 UUID 单次创建的永久凭证，后续兑换无法用新草稿覆盖。
    /// Permanent receipt created once for the item UUID; a different draft cannot replace it.
    #[account(
        init,
        payer = redeemer,
        space = RedemptionReceipt::DISCRIMINATOR.len() + RedemptionReceipt::INIT_SPACE,
        seeds = [RedemptionReceipt::SEED, item_id.as_ref()],
        bump,
    )]
    pub redemption_receipt: Account<'info, RedemptionReceipt>,

    /// 执行持有人签名销毁的经典 SPL Token 程序。
    /// Classic SPL Token program performing the holder-authorized burn.
    pub token_program: Program<'info, Token>,

    /// 为唯一兑换凭证分配账户的系统程序。
    /// System program allocating the unique redemption receipt account.
    pub system_program: Program<'info, System>,
}

/// 销毁 NFT 并保存兑换凭证，任一步失败都回滚本次兑换。
/// Burns the NFT and saves the redemption receipt; any failure rolls back the redemption.
///
/// context 绑定持有人、后端签名、原藏品 Mint 和兑换凭证。
/// context binds the holder, backend approval, original item mint and redemption receipt.
/// item_id 为实物 UUID 原始字节，draft_id 为随机草稿 UUID 原始字节。
/// item_id is the physical item's raw UUID; draft_id is the opaque draft's raw UUID.
/// 成功时保存凭证并发出事件，零 UUID 或销毁失败时返回错误。
/// Saves a receipt and emits an event on success, or returns an error for nil UUIDs or a failed burn.
pub fn handle(context: Context<Redeem>, item_id: [u8; 16], draft_id: [u8; 16]) -> Result<()> {
    require!(item_id != [0; 16], TroveError::InvalidItemId);
    require!(draft_id != [0; 16], TroveError::InvalidRedemptionDraft);
    let accounts = context.accounts;

    // 销毁仅由代币所有者签名。供 NFT 查询的元数据仍可保留，Mint 供应量变为 0。
    // Only the token owner signs the burn. NFT metadata remains readable and the mint supply becomes zero.
    token::burn(
        CpiContext::new(
            accounts.token_program.key(),
            Burn {
                mint: accounts.mint.to_account_info(),
                from: accounts.redeemer_token.to_account_info(),
                authority: accounts.redeemer.to_account_info(),
            },
        ),
        1,
    )?;

    // 仅记录链上对账需要的 UUID 和公钥，收件资料由后端在私有草稿中保管。
    // Record only UUIDs and public keys required for reconciliation; delivery data stays in the private draft.
    let mint = accounts.mint.key();
    let redeemer = accounts.redeemer.key();
    accounts.redemption_receipt.set_inner(RedemptionReceipt {
        item_id,
        draft_id,
        mint,
        redeemer,
    });
    emit!(ItemRedeemed {
        item_id,
        draft_id,
        mint,
        redeemer,
        receipt: accounts.redemption_receipt.key(),
    });
    Ok(())
}
