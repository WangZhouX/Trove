use anchor_lang::{
    prelude::*,
    system_program::{self, Transfer},
};
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    errors::TroveError,
    state::{Listing, ListingPurchased, TradeState},
};

use super::listing_escrow;

/// 原子结算时买家的签名、卖家收款和 NFT 交割账户。
/// Buyer signature, seller payment and NFT settlement accounts for an atomic purchase.
#[derive(Accounts)]
#[instruction(item_id: [u8; 16], listing_no: u64)]
pub struct Buy<'info> {
    /// 签署购买的买家，支付成交款及新建账户所需余额。
    /// Buyer authorizing the purchase, paying the seller and funding new accounts.
    #[account(mut)]
    pub buyer: Signer<'info>,

    /// 成交款直接付到挂单记录的卖家系统账户。
    /// Sale proceeds go directly to the listed seller's system account.
    #[account(mut)]
    pub seller: SystemAccount<'info>,

    /// 买家审核的挂单，限定卖家、Mint 和托管账户。
    /// Reviewed listing, binding the seller, mint and escrow account.
    #[account(
        mut,
        seeds = [Listing::SEED, item_id.as_ref(), listing_no.to_le_bytes().as_ref()],
        bump,
        has_one = seller @ TroveError::InvalidListingSeller,
        has_one = mint @ TroveError::InvalidListingMint,
        has_one = escrow_token @ TroveError::InvalidListingEscrow,
    )]
    pub listing: Account<'info, Listing>,

    /// 购买得到的唯一零精度 NFT Mint。
    /// The unique zero-decimal NFT mint received by this purchase.
    #[account(
        constraint = mint.decimals == 0 && mint.supply == 1 @ TroveError::InvalidListingMint,
    )]
    pub mint: Account<'info, Mint>,

    /// 挂单 PDA 控制的规范托管 ATA。
    /// The canonical escrow ATA under the listing PDA's token authority.
    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = listing,
        associated_token::token_program = token_program,
    )]
    pub escrow_token: Account<'info, TokenAccount>,

    /// 买家的规范 NFT 接收 ATA，可能需要首次创建。
    /// Buyer's canonical receiving ATA, created if needed.
    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = mint,
        associated_token::authority = buyer,
        associated_token::token_program = token_program,
    )]
    pub buyer_token: Account<'info, TokenAccount>,

    /// 每件实物独立的累计成交计数账户，首次成交时创建。
    /// Per-item lifetime purchase counter, created on the first successful sale.
    #[account(
        init_if_needed,
        payer = buyer,
        space = TradeState::DISCRIMINATOR.len() + TradeState::INIT_SPACE,
        seeds = [TradeState::SEED, item_id.as_ref()],
        bump,
    )]
    pub trade_state: Account<'info, TradeState>,

    /// 执行托管 NFT 转移的经典 SPL Token 程序。
    /// Classic SPL Token program transferring the escrowed NFT.
    pub token_program: Program<'info, Token>,

    /// 创建并校验买家 ATA 的关联代币账户程序。
    /// Associated token account program creating and validating the buyer ATA.
    pub associated_token_program: Program<'info, AssociatedToken>,

    /// 创建账户并将整数 lamports 付给卖家的系统程序。
    /// System program creating accounts and transferring the integer lamport price to seller.
    pub system_program: Program<'info, System>,
}

/// 按买家审核的报价原子交割 SOL 和 NFT，关闭挂单并推进成交次数。
/// Atomically settles SOL and NFT at the reviewed quote, closes the listing and increments the lifetime counter.
///
/// context 包含买家签名、绑定的卖家、托管、买家 ATA 与成交计数账户。
/// context contains the buyer signature, bound seller, escrow, buyer ATA and trade counter.
/// item_id 和 listing_no 是审核后的实物 UUID 与挂单编号。
/// item_id and listing_no identify the reviewed physical item and listing.
/// expected_revision 和 expected_price_lamports 是买家审核的版本及整数报价。
/// expected_revision and expected_price_lamports are the revision and integer price reviewed by the buyer.
/// 支付、转移及账户更新全部完成后返回成功，否则整笔交易回滚。
/// Returns success after both transfers and account updates complete, otherwise the transaction rolls back.
pub fn handle(
    context: Context<Buy>,
    item_id: [u8; 16],
    listing_no: u64,
    expected_revision: u64,
    expected_price_lamports: u64,
) -> Result<()> {
    let accounts = context.accounts;
    let listing = &mut accounts.listing;
    listing.require_current(item_id, listing_no, expected_revision)?;
    require_eq!(
        listing.price_lamports,
        expected_price_lamports,
        TroveError::StaleListingPrice
    );
    require_keys_neq!(
        accounts.buyer.key(),
        listing.seller,
        TroveError::SelfPurchase
    );

    // 先校验累计成交数不会溢出，付款和 NFT 交割成功后再写入。
    // Check for counter overflow before settlement and persist the increment after both transfers.
    let sale_count = accounts
        .trade_state
        .sale_count
        .checked_add(1)
        .ok_or(TroveError::ListingCounterOverflow)?;

    // 当前无平台费或版税，买家直接向卖家支付完整成交价。
    // With no marketplace fee or royalty, the buyer pays the entire quoted price directly to the seller.
    system_program::transfer(
        CpiContext::new(
            accounts.system_program.key(),
            Transfer {
                from: accounts.buyer.to_account_info(),
                to: accounts.seller.to_account_info(),
            },
        ),
        expected_price_lamports,
    )?;

    // 若托管转移失败，本次原生 SOL 支付也会在同一交易内回滚。
    // If the escrow transfer fails, the native SOL payment rolls back in the same transaction.
    listing_escrow::release(
        listing,
        &accounts.escrow_token,
        &accounts.mint,
        &accounts.buyer_token,
        &accounts.token_program,
        context.bumps.listing,
    )?;

    // 保留已关闭挂单和空托管账户，同一挂单仅可结算一次。
    // Preserve the closed listing and empty escrow accounts. A listing can settle only once.
    listing.active = false;
    accounts.trade_state.sale_count = sale_count;
    emit!(ListingPurchased {
        item_id: listing.item_id,
        mint: listing.mint,
        seller: listing.seller,
        listing: listing.key(),
        escrow_token: listing.escrow_token,
        listing_no: listing.listing_no,
        revision: listing.revision,
        price_lamports: listing.price_lamports,
        buyer: accounts.buyer.key(),
        sale_count,
    });
    Ok(())
}
