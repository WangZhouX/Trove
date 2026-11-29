use anchor_lang::prelude::*;

use crate::{errors::TroveError, program::Trove, state::MarketConfig};

/// 初始化唯一市场配置需要的账户。
/// Accounts required to initialize the single market config.
#[derive(Accounts)]
pub struct InitializeMarket<'info> {
    /// 保存市场权限的唯一 PDA，一次性创建。
    /// Single-use PDA that stores the market permissions.
    #[account(
        init,
        payer = authority,
        space = MarketConfig::DISCRIMINATOR.len() + MarketConfig::INIT_SPACE,
        seeds = [MarketConfig::SEED],
        bump,
    )]
    pub config: Account<'info, MarketConfig>,

    /// 先校验程序升级权限，此签名钱包同时支付配置账户租金。
    /// Verified program upgrade authority signer who pays config rent.
    #[account(mut)]
    pub authority: Signer<'info>,

    /// 当前 Trove 可执行程序，约束防止传入其他程序的升级权限。
    /// Executable Trove program. The constraint rejects another program's upgrade authority.
    #[account(
        constraint = program.programdata_address()? == Some(program_data.key()) @ TroveError::InvalidUpgradeAuthority,
    )]
    pub program: Program<'info, Trove>,

    /// 当前程序的升级权限数据账户。
    /// Current program's upgrade authority data account.
    #[account(
        constraint = program_data.upgrade_authority_address == Some(authority.key()) @ TroveError::InvalidUpgradeAuthority,
    )]
    pub program_data: Account<'info, ProgramData>,

    /// 分配配置 PDA 的系统程序。
    /// System Program that allocates the config PDA.
    pub system_program: Program<'info, System>,
}

/// 校验两份独立签名的公钥并写入市场配置。
/// Validates independent signing keys and saves the market config.
///
/// `context` 提供已校验的管理员，`operator` 与 `mint_authorizer` 为待保存的权限公钥。
/// `context` supplies a verified administrator, and `operator` and `mint_authorizer` are role keys to store.
/// 权限值无效时返回错误，成功时保存首次配置。
/// Returns an error for invalid role keys or saves the initial config on success.
pub fn handle(
    context: Context<InitializeMarket>,
    operator: Pubkey,
    mint_authorizer: Pubkey,
) -> Result<()> {
    // 拒绝将仓管操作和后端审核交给同一密钥，也拒绝空权限。
    // Require independent keys for warehouse operations and backend review, and reject missing roles.
    require!(
        operator != Pubkey::default()
            && mint_authorizer != Pubkey::default()
            && operator != mint_authorizer,
        TroveError::InvalidMintRoles
    );
    context.accounts.config.set_inner(MarketConfig {
        authority: context.accounts.authority.key(),
        operator,
        mint_authorizer,
    });
    Ok(())
}
