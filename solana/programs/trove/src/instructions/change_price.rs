use anchor_lang::prelude::*;

use crate::{
    errors::TroveError,
    state::{Listing, ListingPriceChanged},
};

/// 仅挂单卖家可更新同一实物和编号派生的挂单。
/// Only the listing's seller can reprice the listing derived from the item and sequence number.
#[derive(Accounts)]
#[instruction(item_id: [u8; 16], listing_no: u64)]
pub struct ChangePrice<'info> {
    /// 记录在挂单内的卖家签名。
    /// Signature of the seller recorded in the listing.
    pub seller: Signer<'info>,

    /// 使用实物 UUID 和挂单序号锁定的有效挂单。
    /// The target active listing derived from the item UUID and listing number.
    #[account(
        mut,
        seeds = [Listing::SEED, item_id.as_ref(), listing_no.to_le_bytes().as_ref()],
        bump,
        has_one = seller @ TroveError::InvalidListingSeller,
    )]
    pub listing: Account<'info, Listing>,
}

/// 写入正整数的新报价，并推进版本以阻止按旧报价成交。
/// Stores a new positive quote and advances its revision to reject attempts at the old quote.
///
/// context 绑定持有挂单的卖家签名与可写挂单。
/// context binds the recorded seller signature and writable listing.
/// item_id 和 listing_no 是审核后的实物 UUID 与挂单编号。
/// item_id and listing_no identify the reviewed physical item and listing.
/// expected_revision 是签名前看到的版本，new_price_lamports 是新报价。
/// expected_revision is the reviewed quote revision and new_price_lamports is the new asking price.
/// 当前挂单有效且版本一致时返回成功，任何失败都不会修改价格。
/// Returns success for a matching active listing. Any error leaves its price unchanged.
pub fn handle(
    context: Context<ChangePrice>,
    item_id: [u8; 16],
    listing_no: u64,
    expected_revision: u64,
    new_price_lamports: u64,
) -> Result<()> {
    let listing = &mut context.accounts.listing;
    listing.require_current(item_id, listing_no, expected_revision)?;
    require!(new_price_lamports > 0, TroveError::InvalidListingPrice);

    // 价格和版本在同一指令内更新，使旧审核不能用于购买或覆盖新报价。
    // Update price and revision in the same instruction so stale reviews cannot buy or overwrite the new quote.
    listing.revision = listing
        .revision
        .checked_add(1)
        .ok_or(TroveError::ListingCounterOverflow)?;
    listing.price_lamports = new_price_lamports;

    emit!(ListingPriceChanged {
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
