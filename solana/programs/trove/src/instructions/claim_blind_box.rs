use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    metadata::{MasterEditionAccount, Metadata, MetadataAccount},
    token::{Mint, Token, TokenAccount},
};

use super::nft_cpi::{mint_in_collection, validate_metadata, MintNft, NftCollection};
use crate::{
    errors::TroveError,
    state::{
        BlindBoxClaimReceipt, BlindBoxClaimed, BlindBoxPaymentReceipt, ItemRecord, MarketConfig,
    },
};

/// 买家领取已付款且由后端分配的单件盲盒奖品。
/// Buyer claims one backend-assigned prize from a paid blind-box order.
#[derive(Accounts)]
#[instruction(order_id: [u8; 16], item_id: [u8; 16])]
pub struct ClaimBlindBox<'info> {
    /// 原有唯一的市场配置，校验后端授权并签署集合验证。
    /// Existing canonical market config checking backend approval and signing collection verification.
    #[account(
        seeds = [MarketConfig::SEED],
        bump,
        has_one = mint_authorizer @ TroveError::InvalidMintAuthorizer,
    )]
    pub config: Account<'info, MarketConfig>,

    /// 付款凭证中登记的原买家，签名并支付铸造及领取账户租金。
    /// Original buyer from the payment receipt, signing and paying mint and claim account rent.
    #[account(mut)]
    pub buyer: Signer<'info>,

    /// 确认订单开盒后选中的实物 UUID 并协签同一笔交易的后端。
    /// Backend co-signer approving the physical item assigned when the order was opened.
    #[account(
        constraint = mint_authorizer.key() != buyer.key() @ TroveError::InvalidMintAuthorizer,
    )]
    pub mint_authorizer: Signer<'info>,

    /// 只读付款凭证。原付款截止槽不会限制已付款订单的领取。
    /// Read-only payment receipt. Its payment deadline does not restrict fulfillment of a paid order.
    #[account(
        seeds = [BlindBoxPaymentReceipt::SEED, order_id.as_ref()],
        bump,
        has_one = buyer @ TroveError::InvalidBlindBoxClaimBuyer,
        constraint = payment_receipt.order_id == order_id @ TroveError::InvalidBlindBoxClaimOrder,
    )]
    pub payment_receipt: Account<'info, BlindBoxPaymentReceipt>,

    /// 按订单而非实物派生，仅能初始化一次，防止重复授权领取另一件实物。
    /// Derived from the order, allowing initialization once even if the same order is reauthorized for a different item.
    #[account(
        init,
        payer = buyer,
        space = BlindBoxClaimReceipt::DISCRIMINATOR.len() + BlindBoxClaimReceipt::INIT_SPACE,
        seeds = [BlindBoxClaimReceipt::SEED, order_id.as_ref()],
        bump,
    )]
    pub claim_receipt: Account<'info, BlindBoxClaimReceipt>,

    /// 以实物 UUID 创建的唯一记录，重复登记时 Anchor 拒绝再次初始化。
    /// Unique registry entry derived from the physical item's UUID. Anchor rejects reinitialization.
    #[account(
        init,
        payer = buyer,
        space = ItemRecord::DISCRIMINATOR.len() + ItemRecord::INIT_SPACE,
        seeds = [ItemRecord::SEED, item_id.as_ref()],
        bump,
    )]
    pub item_record: Account<'info, ItemRecord>,

    /// 由同一 UUID 派生的独立 NFT Mint。
    /// Distinct NFT mint derived from the same UUID.
    #[account(
        init,
        payer = buyer,
        seeds = [ItemRecord::MINT_SEED, item_id.as_ref()],
        bump,
        mint::decimals = 0,
        mint::authority = config,
        mint::freeze_authority = config,
        mint::token_program = token_program,
    )]
    pub mint: Account<'info, Mint>,

    /// 此标准 Mint 和买家唯一对应的 Token 关联账户。
    /// Canonical token account for this standard mint and buyer.
    #[account(
        init,
        payer = buyer,
        associated_token::mint = mint,
        associated_token::authority = buyer,
        associated_token::token_program = token_program,
    )]
    pub buyer_token_account: Account<'info, TokenAccount>,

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
    /// 创建买家 Token 关联账户的程序。
    /// Program that creates the buyer's associated token account.
    pub associated_token_program: Program<'info, AssociatedToken>,
    /// 分配本次铸造账户的系统程序。
    /// System Program allocating the mint and registry accounts.
    pub system_program: Program<'info, System>,
    /// 元数据和主版账户创建使用的免租金参数。
    /// Rent-exemption parameters for metadata and master edition account creation.
    pub rent: Sysvar<'info, Rent>,
}

/// 为付款钱包铸造一枚已验证集合的奖品 NFT，并原子保存领取凭证。
/// Atomically mints one verified collection prize NFT for the payment wallet and records the claim receipt.
///
/// `context` 提供买家与后端签名、付款及领取凭证、实物登记与 Mint。
/// `context` supplies the buyer and backend signatures, payment and claim receipts, registry and mint.
/// `order_id` 和 `item_id` 使用标准 UUID 原始字节。
/// `order_id` and `item_id` use standard raw UUID bytes.
/// `name` 和 `uri` 为已审核且公开的 NFT 名称和元数据地址。
/// `name` and `uri` are the approved public NFT name and metadata URI.
/// NFT、实物登记和凭证在同一笔交易确认，校验失败时一起回滚。
/// The NFT, registry and receipt settle together and roll back on any failed check.
pub fn handle(
    context: Context<ClaimBlindBox>,
    order_id: [u8; 16],
    item_id: [u8; 16],
    name: String,
    uri: String,
) -> Result<()> {
    require!(item_id != [0; 16], TroveError::InvalidItemId);
    validate_metadata(&name, &uri)?;

    // 复用市场 PDA 共用的 NFT 铸造和验证 CPI，接收账户只能是买家的规范 ATA。
    // Reuse the market PDA's common mint and verification CPIs with the buyer's canonical ATA as recipient.
    let market_bump = [context.bumps.config];
    let market_signer: &[&[u8]] = &[MarketConfig::SEED, &market_bump];
    let accounts = context.accounts;
    let collection_mint = accounts.collection_mint.key();
    mint_in_collection(
        MintNft {
            metadata_program: accounts.token_metadata_program.key(),
            token_program: accounts.token_program.to_account_info(),
            metadata: accounts.metadata.to_account_info(),
            edition: accounts.master_edition.to_account_info(),
            mint: accounts.mint.to_account_info(),
            token_account: accounts.buyer_token_account.to_account_info(),
            authority: accounts.config.to_account_info(),
            payer: accounts.buyer.to_account_info(),
            system_program: accounts.system_program.to_account_info(),
            rent: accounts.rent.to_account_info(),
        },
        NftCollection {
            mint: accounts.collection_mint.to_account_info(),
            metadata: accounts.collection_metadata.to_account_info(),
            master_edition: accounts.collection_master_edition.to_account_info(),
            metadata_program: accounts.token_metadata_program.to_account_info(),
        },
        &[market_signer],
        name,
        uri,
    )?;

    // 领取的实物使用与仓库铸造一致的登记格式，以支持后续挂售和兑换。
    // Use the normal custody registry format so claimed items can later be listed or redeemed.
    let mint = accounts.mint.key();
    let buyer = accounts.buyer.key();
    let payment_receipt = accounts.payment_receipt.key();
    accounts.item_record.set_inner(ItemRecord {
        item_id,
        mint,
        recipient: buyer,
        collection_mint,
    });
    accounts.claim_receipt.set_inner(BlindBoxClaimReceipt {
        order_id,
        item_id,
        payment_receipt,
        buyer,
        mint,
    });
    emit!(BlindBoxClaimed {
        order_id,
        item_id,
        payment_receipt,
        buyer,
        item_record: accounts.item_record.key(),
        mint,
        collection_mint,
        claim_receipt: accounts.claim_receipt.key(),
    });
    Ok(())
}
