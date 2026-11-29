use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    errors::TroveError,
    state::{ItemRecord, Listing},
};

use super::list_item::{open_listing, OpeningAccounts};

/// 重新挂售的账户约束。当前持有人将 NFT 放入新挂单的托管账户。
/// Re-listing account constraints. The current holder deposits into the new listing's escrow.
#[derive(Accounts)]
#[instruction(item_id: [u8; 16], listing_no: u64)]
pub struct RelistItem<'info> {
    /// NFT 当前持有人，支付本次挂单和托管账户所需的链上余额。
    /// Current NFT holder, funding the new listing and escrow accounts.
    #[account(mut)]
    pub seller: Signer<'info>,

    /// Trove 藏品登记，用实物 UUID 锁定 Mint，并要求新编号从 2 开始。
    /// Trove item record binding the UUID to the mint and requiring a new sequence number of at least two.
    #[account(
        seeds = [ItemRecord::SEED, item_id.as_ref()],
        bump,
        has_one = mint @ TroveError::InvalidListingMint,
        constraint = listing_no > Listing::FIRST_NO @ TroveError::InvalidListingNumber,
    )]
    pub item_record: Account<'info, ItemRecord>,

    /// 实物对应的零精度经典 SPL NFT Mint，供给为一。
    /// Classic zero-decimal NFT mint for the physical item, with supply one.
    #[account(
        constraint = mint.decimals == 0 && mint.supply == 1 @ TroveError::InvalidListingMint,
    )]
    pub mint: Account<'info, Mint>,

    /// 由当前卖家直接控制并持有该 NFT 的来源账户。
    /// Source token account holding the NFT under the current seller's direct authority.
    #[account(
        mut,
        constraint = seller_token.owner == seller.key() @ TroveError::InvalidListingOwner,
        constraint = seller_token.mint == mint.key() @ TroveError::InvalidListingMint,
        constraint = seller_token.amount == 1 @ TroveError::InvalidListingBalance,
    )]
    pub seller_token: Account<'info, TokenAccount>,

    /// 当前实物与新序号唯一派生的挂单账户。
    /// Unique listing account derived from the item UUID and new sequence number.
    #[account(
        init,
        payer = seller,
        space = Listing::DISCRIMINATOR.len() + Listing::INIT_SPACE,
        seeds = [Listing::SEED, item_id.as_ref(), listing_no.to_le_bytes().as_ref()],
        bump,
    )]
    pub listing: Account<'info, Listing>,

    /// 付款前持有一枚 NFT 的新托管 ATA，挂单 PDA 持有 Token 权限。
    /// New escrow ATA that holds one NFT before payment, with the listing PDA as token authority.
    #[account(
        init_if_needed,
        payer = seller,
        associated_token::mint = mint,
        associated_token::authority = listing,
        associated_token::token_program = token_program,
    )]
    pub escrow_token: Account<'info, TokenAccount>,

    /// 执行 NFT 向托管账户转移的经典 SPL Token 程序。
    /// Classic SPL Token program transferring the NFT into escrow.
    pub token_program: Program<'info, Token>,

    /// 创建和校验规范托管 ATA 的关联代币账户程序。
    /// Associated token account program for creating and validating canonical escrow.
    pub associated_token_program: Program<'info, AssociatedToken>,

    /// 创建新挂单与托管 ATA 的系统程序。
    /// System program for creating the new listing and escrow ATA.
    pub system_program: Program<'info, System>,

    /// 必须提供同一实物的上一笔已结束挂单，防止跳号或重用旧挂单。
    /// The preceding inactive listing for the same item prevents skipped or reused listing numbers.
    #[account(
        seeds = [Listing::SEED, item_id.as_ref(), listing_no.saturating_sub(1).to_le_bytes().as_ref()],
        bump,
        has_one = mint @ TroveError::InvalidListingMint,
        constraint = !previous_listing.active @ TroveError::PreviousListingActive,
    )]
    pub previous_listing: Account<'info, Listing>,
}

/// 由当前 NFT 持有人打开顺序接续的新挂单。
/// Opens the next sequential listing on behalf of the current NFT holder.
///
/// context 提供上一笔已结束挂单、新账户和当前卖家的签名。
/// context provides the preceding inactive listing, new accounts and current seller's signature.
/// item_id 是实物 UUID，listing_no 是新序号，price_lamports 是正整数报价。
/// item_id is the item UUID, listing_no is the new sequence number, and price_lamports is a positive quote.
/// 托管及新挂单均写入后返回成功，账户或转账校验失败时回滚。
/// Returns success after escrow and listing creation, or rolls back on invalid accounts or transfer failure.
pub fn handle(
    context: Context<RelistItem>,
    item_id: [u8; 16],
    listing_no: u64,
    price_lamports: u64,
) -> Result<()> {
    // 复用首笔挂售的 Token 转账及事件逻辑，新的报价版本从零开始。
    // Reuse first-listing transfer and event behavior, starting the new quote at revision zero.
    let accounts = context.accounts;
    open_listing(
        OpeningAccounts {
            seller: &accounts.seller,
            mint: &accounts.mint,
            seller_token: &accounts.seller_token,
            listing: &mut accounts.listing,
            escrow_token: &accounts.escrow_token,
            token_program: &accounts.token_program,
        },
        item_id,
        listing_no,
        price_lamports,
    )
}
