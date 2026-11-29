use anchor_lang::{prelude::*, solana_program::program::invoke_signed};
use anchor_spl::{
    associated_token::AssociatedToken,
    metadata::{
        mpl_token_metadata::instructions::VerifyCollection, MasterEditionAccount, Metadata,
        MetadataAccount,
    },
    token::{Mint, Token, TokenAccount},
};

use super::nft_cpi::{mint_one, validate_metadata, MintNft};
use crate::{
    errors::TroveError,
    state::{ItemMinted, ItemRecord, MarketConfig},
};

/// 已验收实体藏品铸造 NFT 所需的账户。
/// Accounts required to mint an NFT for an accepted physical collectible.
#[derive(Accounts)]
#[instruction(item_id: [u8; 16])]
pub struct RegisterAndMint<'info> {
    /// 检查两种授权签名，并以被验证的集合更新权限签署 CPI。
    /// Checks both authorizing signatures and signs CPIs as the verified collection update authority.
    #[account(
        seeds = [MarketConfig::SEED],
        bump,
        has_one = operator @ TroveError::InvalidOperator,
        has_one = mint_authorizer @ TroveError::InvalidMintAuthorizer,
    )]
    pub config: Account<'info, MarketConfig>,

    /// 发起铸造并支付费用的仓管员 Phantom 钱包。
    /// Warehouse operator's Phantom wallet initiating and paying for the mint.
    #[account(mut)]
    pub operator: Signer<'info>,

    /// 验收入库后对交易原文共签的后端独立授权公钥。
    /// Separate backend authorization key co-signing the full transaction after acceptance.
    pub mint_authorizer: Signer<'info>,

    /// NFT 的寄存人接收钱包，通过后端签名与本次交易绑定。
    /// Depositor wallet receiving the NFT, bound to the transaction by the backend signature.
    #[account(constraint = recipient.key() != Pubkey::default() @ TroveError::InvalidRecipient)]
    pub recipient: SystemAccount<'info>,

    /// 以实物 UUID 创建的唯一记录，重复登记时 Anchor 拒绝再次初始化。
    /// Unique registry entry derived from the physical item's UUID. Anchor rejects reinitialization.
    #[account(
        init,
        payer = operator,
        space = ItemRecord::DISCRIMINATOR.len() + ItemRecord::INIT_SPACE,
        seeds = [ItemRecord::SEED, item_id.as_ref()],
        bump,
    )]
    pub item_record: Account<'info, ItemRecord>,

    /// 由同一 UUID 派生的独立 NFT Mint。
    /// Distinct NFT mint derived from the same UUID.
    #[account(
        init,
        payer = operator,
        seeds = [ItemRecord::MINT_SEED, item_id.as_ref()],
        bump,
        mint::decimals = 0,
        mint::authority = config,
        mint::freeze_authority = config,
        mint::token_program = token_program,
    )]
    pub mint: Account<'info, Mint>,

    /// 此标准 Mint 和寄存人唯一对应的 Token 关联账户。
    /// Canonical token account for this standard mint and depositor.
    #[account(
        init,
        payer = operator,
        associated_token::mint = mint,
        associated_token::authority = recipient,
        associated_token::token_program = token_program,
    )]
    pub recipient_token_account: Account<'info, TokenAccount>,

    /// CHECK: 约束为此 Mint 的官方 Metaplex 元数据 PDA，由 Metaplex CPI 创建。
    /// CHECK: Constrained to this mint's official Metaplex metadata PDA, created by Metaplex CPI.
    #[account(
        mut,
        seeds = [b"metadata", token_metadata_program.key().as_ref(), mint.key().as_ref()],
        bump,
        seeds::program = token_metadata_program.key(),
    )]
    pub metadata: UncheckedAccount<'info>,

    /// CHECK: 约束为此 Mint 的官方 Metaplex 主版 PDA，由 Metaplex CPI 创建。
    /// CHECK: Constrained to this mint's official Metaplex master edition PDA, created by Metaplex CPI.
    #[account(
        mut,
        seeds = [b"metadata", token_metadata_program.key().as_ref(), mint.key().as_ref(), b"edition"],
        bump,
        seeds::program = token_metadata_program.key(),
    )]
    pub master_edition: UncheckedAccount<'info>,

    /// Trove 的唯一集合 Mint。
    /// The single Trove collection mint.
    #[account(seeds = [MarketConfig::COLLECTION_SEED], bump)]
    pub collection_mint: Account<'info, Mint>,

    /// 官方 Trove 集合元数据，用于检查集合的更新权限和归属关系。
    /// Official Trove collection metadata used to check the update authority and membership.
    #[account(
        mut,
        seeds = [b"metadata", token_metadata_program.key().as_ref(), collection_mint.key().as_ref()],
        bump,
        seeds::program = token_metadata_program.key(),
    )]
    pub collection_metadata: Account<'info, MetadataAccount>,

    /// 官方 Trove 集合主版，用于验证集合本身是合法 NFT。
    /// Official Trove collection master edition confirming the collection itself is a valid NFT.
    #[account(
        seeds = [b"metadata", token_metadata_program.key().as_ref(), collection_mint.key().as_ref(), b"edition"],
        bump,
        seeds::program = token_metadata_program.key(),
    )]
    pub collection_master_edition: Account<'info, MasterEditionAccount>,

    /// 官方 Metaplex Token Metadata 程序。
    /// Official Metaplex Token Metadata program.
    pub token_metadata_program: Program<'info, Metadata>,
    /// 传统 SPL Token 程序。
    /// Classic SPL Token program.
    pub token_program: Program<'info, Token>,
    /// 创建寄存人 Token 关联账户的程序。
    /// Program that creates the depositor's associated token account.
    pub associated_token_program: Program<'info, AssociatedToken>,
    /// 分配本次铸造账户的系统程序。
    /// System Program allocating the mint and registry accounts.
    pub system_program: Program<'info, System>,
    /// 元数据和主版账户创建使用的免租金参数。
    /// Rent-exemption parameters for metadata and master edition account creation.
    pub rent: Sysvar<'info, Rent>,
}

/// 铸造单件 NFT、验证集合并在最后写入登记账户与事件。
/// Mints one NFT, verifies its collection, then writes the registry account and event.
///
/// `context` 提供双签和受约束的各账户，`item_id` 是已验收实物 UUID。
/// `context` supplies both signatures and checked accounts, and `item_id` identifies the accepted physical item.
/// `name` 和 `uri` 是存入 Metaplex 的公开名称和 JSON 引用。
/// `name` and `uri` are the public name and JSON reference stored in Metaplex.
/// 完成全部 CPI 后返回成功，任何校验或 CPI 错误都会回滚登记和铸造。
/// Returns success after all CPIs and rolls back registration and minting on any validation or CPI error.
pub fn handle(
    context: Context<RegisterAndMint>,
    item_id: [u8; 16],
    name: String,
    uri: String,
) -> Result<()> {
    require!(item_id != [0; 16], TroveError::InvalidItemId);
    validate_metadata(&name, &uri)?;

    // 配置 PDA 的 bump 和种子签署 CPI，只使用 Anchor 已校验的账户和集合 Mint。
    // The config PDA bump and seed sign CPIs using only Anchor-validated accounts and the collection mint.
    let market_bump = [context.bumps.config];
    let market_signer: &[&[u8]] = &[MarketConfig::SEED, &market_bump];
    let accounts = context.accounts;
    let collection_mint = accounts.collection_mint.key();
    mint_one(
        MintNft {
            metadata_program: accounts.token_metadata_program.key(),
            token_program: accounts.token_program.to_account_info(),
            metadata: accounts.metadata.to_account_info(),
            edition: accounts.master_edition.to_account_info(),
            mint: accounts.mint.to_account_info(),
            token_account: accounts.recipient_token_account.to_account_info(),
            authority: accounts.config.to_account_info(),
            payer: accounts.operator.to_account_info(),
            system_program: accounts.system_program.to_account_info(),
            rent: accounts.rent.to_account_info(),
        },
        &[market_signer],
        name,
        uri,
        Some(collection_mint),
    )?;

    // 验证交易只能使用本项目集合，任意 CPI 失败时创建的账户和铸造一并回滚。
    // The CPI verifies only the Trove collection. Any failure rolls back created accounts and the mint.
    let mut verify = VerifyCollection {
        metadata: accounts.metadata.key(),
        collection_authority: accounts.config.key(),
        payer: accounts.operator.key(),
        collection_mint,
        collection: accounts.collection_metadata.key(),
        collection_master_edition_account: accounts.collection_master_edition.key(),
        collection_authority_record: None,
    }
    .instruction();
    // 该 Metaplex 处理器仅检查配置 PDA 的签名，写入的只有 NFT 元数据。
    // This Metaplex handler only checks the config PDA signature and writes the item's metadata.
    verify.accounts[1].is_writable = false;
    invoke_signed(
        &verify,
        &[
            accounts.metadata.to_account_info(),
            accounts.config.to_account_info(),
            accounts.operator.to_account_info(),
            accounts.collection_mint.to_account_info(),
            accounts.collection_metadata.to_account_info(),
            accounts.collection_master_edition.to_account_info(),
            accounts.token_metadata_program.to_account_info(),
        ],
        &[market_signer],
    )?;

    // 保存最终铸造的 Mint 和原始接收钱包，用于确认交易与入库档案的对应关系。
    // Persist the minted address and initial recipient to match the finalized transaction to the intake record.
    let mint = accounts.mint.key();
    let recipient = accounts.recipient.key();
    accounts.item_record.set_inner(ItemRecord {
        item_id,
        mint,
        recipient,
        collection_mint,
    });
    emit!(ItemMinted {
        item_id,
        mint,
        recipient,
        item_record: accounts.item_record.key(),
        collection_mint,
        operator: accounts.operator.key(),
    });
    Ok(())
}
