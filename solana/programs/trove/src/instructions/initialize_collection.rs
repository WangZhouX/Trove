use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    metadata::Metadata,
    token::{Mint, Token, TokenAccount},
};

use super::nft_cpi::{mint_one, validate_metadata, MintNft};
use crate::{errors::TroveError, state::MarketConfig};

/// Trove 集合在支持 NFT 的钱包和浏览器中使用的名称。
/// Trove collection name shown by NFT-enabled wallets and explorers.
const COLLECTION_NAME: &str = "Trove Collection";

/// 创建唯一 Trove 集合 NFT 的账户。
/// Accounts for creating the single Trove collection NFT.
#[derive(Accounts)]
pub struct InitializeCollection<'info> {
    /// 保存市场管理员的配置 PDA，也是集合的元数据管理权限。
    /// Config PDA storing the market admin and serving as the collection update authority.
    #[account(
        seeds = [MarketConfig::SEED],
        bump,
        has_one = authority @ TroveError::InvalidMarketAuthority,
    )]
    pub config: Account<'info, MarketConfig>,

    /// 市场管理员签名钱包，支付集合账户租金。
    /// Market admin signer paying collection account rent.
    #[account(mut)]
    pub authority: Signer<'info>,

    /// 唯一集合 Mint，小数位为零，用市场配置 PDA 授权首次铸造。
    /// Single collection mint with zero decimals and the config PDA as initial authority.
    #[account(
        init,
        payer = authority,
        seeds = [MarketConfig::COLLECTION_SEED],
        bump,
        mint::decimals = 0,
        mint::authority = config,
        mint::freeze_authority = config,
        mint::token_program = token_program,
    )]
    pub collection_mint: Account<'info, Mint>,

    /// 由市场配置 PDA 持有的集合 Token 关联账户。
    /// Collection associated token account held by the market config PDA.
    #[account(
        init,
        payer = authority,
        associated_token::mint = collection_mint,
        associated_token::authority = config,
        associated_token::token_program = token_program,
    )]
    pub collection_token_account: Account<'info, TokenAccount>,

    /// CHECK: 用 Metaplex 种子约束地址，由 Metaplex CPI 创建集合元数据。
    /// CHECK: Metaplex seeds constrain the address. The Metaplex CPI creates collection metadata.
    #[account(
        mut,
        seeds = [b"metadata", token_metadata_program.key().as_ref(), collection_mint.key().as_ref()],
        bump,
        seeds::program = token_metadata_program.key(),
    )]
    pub collection_metadata: UncheckedAccount<'info>,

    /// CHECK: 用 Metaplex 种子约束地址，由 Metaplex CPI 创建集合主版。
    /// CHECK: Metaplex seeds constrain the address. The Metaplex CPI creates the collection master edition.
    #[account(
        mut,
        seeds = [b"metadata", token_metadata_program.key().as_ref(), collection_mint.key().as_ref(), b"edition"],
        bump,
        seeds::program = token_metadata_program.key(),
    )]
    pub collection_master_edition: UncheckedAccount<'info>,

    /// 官方 Metaplex Token Metadata 程序。
    /// Official Metaplex Token Metadata program.
    pub token_metadata_program: Program<'info, Metadata>,
    /// 传统 SPL Token 程序。
    /// Classic SPL Token program.
    pub token_program: Program<'info, Token>,
    /// 创建配置 PDA 的 Token 关联账户。
    /// Creates the config PDA's associated token account.
    pub associated_token_program: Program<'info, AssociatedToken>,
    /// 分配集合账户的系统程序。
    /// System Program that allocates collection accounts.
    pub system_program: Program<'info, System>,
    /// 集合账户创建使用的免租金参数。
    /// Rent-exemption parameters for collection account creation.
    pub rent: Sysvar<'info, Rent>,
}

/// 校验集合元数据并创建一枚由市场配置持有的集合 NFT。
/// Validates collection metadata and creates one collection token held by the market config.
///
/// `context` 包含通过权限校验的市场管理员和集合账户，`uri` 是公开元数据引用。
/// `context` holds the verified market authority and collection accounts, and `uri` is a public metadata reference.
/// 返回集合铸造结果，CPI 失败会回滚初始化。
/// Returns the collection mint result and rolls back initialization on CPI failure.
pub fn handle(context: Context<InitializeCollection>, uri: String) -> Result<()> {
    validate_metadata(COLLECTION_NAME, &uri)?;

    // 配置 PDA 的派生 bump 与种子用于签署 CPI，以下账户来自已验证的 Anchor 上下文。
    // The configured PDA bump and seed authorize CPI signing with the validated Anchor accounts below.
    let market_bump = [context.bumps.config];
    let market_signer: &[&[u8]] = &[MarketConfig::SEED, &market_bump];
    let accounts = &context.accounts;
    mint_one(
        MintNft {
            metadata_program: accounts.token_metadata_program.key(),
            token_program: accounts.token_program.to_account_info(),
            metadata: accounts.collection_metadata.to_account_info(),
            edition: accounts.collection_master_edition.to_account_info(),
            mint: accounts.collection_mint.to_account_info(),
            token_account: accounts.collection_token_account.to_account_info(),
            authority: accounts.config.to_account_info(),
            payer: accounts.authority.to_account_info(),
            system_program: accounts.system_program.to_account_info(),
            rent: accounts.rent.to_account_info(),
        },
        &[market_signer],
        COLLECTION_NAME.to_owned(),
        uri,
        None,
    )
}
