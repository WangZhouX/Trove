use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{errors::TroveError, state::Listing};

/// 由挂单 PDA 签名，把托管中的一枚 NFT 发往已经绑定的接收 ATA。
/// Releases one NFT from escrow to the already-validated recipient ATA with the listing PDA signature.
///
/// listing 是拥有托管 Token 权限的挂单，escrow_token 与 mint 是该挂单所绑定的账户。
/// listing is the escrow token authority, and escrow_token and mint are the accounts bound to it.
/// recipient_token 是卖家或买家的规范接收账户，token_program 是经典 SPL Token 程序。
/// recipient_token is the canonical seller or buyer ATA, and token_program is the classic SPL Token program.
/// listing_bump 由 Anchor 按此挂单种子验证，供 CPI 重建程序签名。
/// listing_bump is verified by Anchor against the listing seeds and recreates the CPI signer.
/// 托管余额和转账均成功时返回成功，并保留余额为零的托管账户。
/// Returns success on valid escrow balance and transfer, retaining the empty escrow account.
pub(super) fn release<'info>(
    listing: &Account<'info, Listing>,
    escrow_token: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    recipient_token: &Account<'info, TokenAccount>,
    token_program: &Program<'info, Token>,
    listing_bump: u8,
) -> Result<()> {
    require_eq!(escrow_token.amount, 1, TroveError::InvalidListingEscrow);

    // 仅用这一笔挂单的 PDA 授权转账，无法从别的挂单划转。
    // Authorize the transfer with only this listing's PDA, which cannot move tokens from another listing.
    let listing_no = listing.listing_no.to_le_bytes();
    let bump = [listing_bump];
    let seeds: &[&[u8]] = &[Listing::SEED, &listing.item_id, &listing_no, &bump];
    token::transfer_checked(
        CpiContext::new_with_signer(
            token_program.key(),
            TransferChecked {
                from: escrow_token.to_account_info(),
                mint: mint.to_account_info(),
                to: recipient_token.to_account_info(),
                authority: listing.to_account_info(),
            },
            &[seeds],
        ),
        1,
        0,
    )
}
