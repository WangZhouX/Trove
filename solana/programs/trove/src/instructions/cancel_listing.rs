use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    errors::TroveError,
    state::{Listing, ListingCancelled},
};

use super::listing_escrow;

/// 取消挂单并将托管 NFT 安全退回挂单卖家的账户约束。
/// Account constraints for closing a listing and returning the escrowed NFT to its seller.
#[derive(Accounts)]
#[instruction(item_id: [u8; 16], listing_no: u64)]
pub struct CancelListing<'info> {
    /// 同意撤单的原卖家，如需重建其接收 ATA 由该钱包支付所需余额。
    /// Original seller authorizing cancellation and paying for the receiving ATA if it must be recreated.
    #[account(mut)]
    pub seller: Signer<'info>,

    /// 记录卖家、Mint 和托管地址的确切挂单。
    /// Exact listing that binds the seller, mint and escrow account.
    #[account(
        mut,
        seeds = [Listing::SEED, item_id.as_ref(), listing_no.to_le_bytes().as_ref()],
        bump,
        has_one = seller @ TroveError::InvalidListingSeller,
        has_one = mint @ TroveError::InvalidListingMint,
        has_one = escrow_token @ TroveError::InvalidListingEscrow,
    )]
    pub listing: Account<'info, Listing>,

    /// 该挂单托管的零精度 NFT Mint。
    /// Zero-decimal NFT mint held in this listing's escrow.
    #[account(
        constraint = mint.decimals == 0 && mint.supply == 1 @ TroveError::InvalidListingMint,
    )]
    pub mint: Account<'info, Mint>,

    /// 被挂单 PDA 控制的规范托管 ATA。
    /// Canonical escrow ATA whose token authority is the listing PDA.
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = listing,
        associated_token::token_program = token_program,
    )]
    pub escrow_token: Account<'info, TokenAccount>,

    /// 卖家的规范接收 ATA，允许复用已有账户。
    /// Canonical receiving ATA of the seller, allowing an existing account to be reused.
    #[account(
        init_if_needed,
        payer = seller,
        associated_token::mint = mint,
        associated_token::authority = seller,
        associated_token::token_program = token_program,
    )]
    pub seller_token: Account<'info, TokenAccount>,

    /// 执行 NFT 转账的经典 SPL Token 程序。
    /// Classic SPL Token program executing the NFT transfer.
    pub token_program: Program<'info, Token>,

    /// 创建与核对接收 ATA 的关联代币账户程序。
    /// Associated token account program for creation and validation of recipient ATA.
    pub associated_token_program: Program<'info, AssociatedToken>,

    /// 接收 ATA 不存在时调用的系统程序。
    /// System program used if the receiving ATA does not exist.
    pub system_program: Program<'info, System>,
}

/// 将 NFT 退回卖家，随即关闭挂单。
/// Returns the NFT to the seller and closes the listing.
///
/// context 包含卖家签名、当前挂单、托管和卖家接收账户。
/// context includes the seller signature, listing, escrow and seller receiving account.
/// item_id 和 listing_no 是审核后的实物 UUID 与挂单编号。
/// item_id and listing_no identify the reviewed physical item and listing.
/// expected_revision 是卖家审核并签名的当前报价版本。
/// expected_revision is the quote revision reviewed and signed by the seller.
/// 转账与关闭均成功后返回，失效挂单、旧版本或转移失败时回滚。
/// Returns after both transfer and closure, or rolls back for an inactive listing, stale quote or transfer failure.
pub fn handle(
    context: Context<CancelListing>,
    item_id: [u8; 16],
    listing_no: u64,
    expected_revision: u64,
) -> Result<()> {
    let accounts = context.accounts;
    let listing = &mut accounts.listing;
    listing.require_current(item_id, listing_no, expected_revision)?;
    listing_escrow::release(
        listing,
        &accounts.escrow_token,
        &accounts.mint,
        &accounts.seller_token,
        &accounts.token_program,
        context.bumps.listing,
    )?;

    // 保留关闭的挂单 PDA 和空托管 ATA，用于连续挂单编号和链上核对。
    // Retain the inactive listing PDA and empty escrow ATA for sequential re-listing and on-chain reconciliation.
    listing.active = false;
    emit!(ListingCancelled {
        item_id: listing.item_id,
        mint: listing.mint,
        seller: listing.seller,
        listing: listing.key(),
        escrow_token: listing.escrow_token,
        listing_no: listing.listing_no,
        revision: listing.revision,
        price_lamports: listing.price_lamports,
    });
    Ok(())
}
