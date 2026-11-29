use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, TransferChecked},
};

use crate::{
    errors::TroveError,
    state::{ItemRecord, Listing, ListingOpened},
};

/// 首次挂售已登记 NFT 的账户与权限约束。
/// Accounts and authorization required to open the first listing for a registered NFT.
#[derive(Accounts)]
#[instruction(item_id: [u8; 16])]
pub struct ListItem<'info> {
    /// 当前 NFT 持有人签名，并支付挂单与新托管账户的租金。
    /// The current NFT holder signs and funds the listing and any new escrow account.
    #[account(mut)]
    pub seller: Signer<'info>,

    /// 由实物 UUID 派生的 Trove 登记记录，将当前指令与唯一 Mint 绑定。
    /// Trove registry derived from the item UUID, binding this instruction to its unique mint.
    #[account(
        seeds = [ItemRecord::SEED, item_id.as_ref()],
        bump,
        has_one = mint @ TroveError::InvalidListingMint,
    )]
    pub item_record: Account<'info, ItemRecord>,

    /// 已登记的传统 SPL NFT Mint，精度为 0，供给恰好一枚。
    /// Registered classic SPL NFT mint with zero decimals and exactly one token in supply.
    #[account(
        constraint = mint.decimals == 0 && mint.supply == 1 @ TroveError::InvalidListingMint,
    )]
    pub mint: Account<'info, Mint>,

    /// 由签名卖家直接控制并持有一枚该 NFT 的 Token 账户。
    /// Token account directly controlled by the signing seller and holding this one NFT.
    #[account(
        mut,
        constraint = seller_token.owner == seller.key() @ TroveError::InvalidListingOwner,
        constraint = seller_token.mint == mint.key() @ TroveError::InvalidListingMint,
        constraint = seller_token.amount == 1 @ TroveError::InvalidListingBalance,
    )]
    pub seller_token: Account<'info, TokenAccount>,

    /// 按实物 UUID 和编号 1 创建挂单。该 PDA 的唯一性拒绝重复挂售。
    /// Creates the listing from the item UUID and number 1. The unique PDA rejects duplicate listings.
    #[account(
        init,
        payer = seller,
        space = Listing::DISCRIMINATOR.len() + Listing::INIT_SPACE,
        seeds = [Listing::SEED, item_id.as_ref(), Listing::FIRST_NO.to_le_bytes().as_ref()],
        bump,
    )]
    pub listing: Account<'info, Listing>,

    /// 托管账户的 Token 权限由挂单 PDA 持有，允许复用已预建的空关联账户。
    /// The listing PDA holds token authority over escrow, allowing a previously created empty ATA to be reused.
    #[account(
        init_if_needed,
        payer = seller,
        associated_token::mint = mint,
        associated_token::authority = listing,
        associated_token::token_program = token_program,
    )]
    pub escrow_token: Account<'info, TokenAccount>,

    /// 用于校验、托管转账的传统 SPL Token 程序。
    /// Classic SPL Token program used for validation and the escrow transfer.
    pub token_program: Program<'info, Token>,

    /// 创建和校验规范托管 ATA 的关联账户程序。
    /// Associated token program used to create and validate the canonical escrow ATA.
    pub associated_token_program: Program<'info, AssociatedToken>,

    /// 创建挂单和托管账户的系统程序。
    /// System Program used to create the listing and escrow accounts.
    pub system_program: Program<'info, System>,
}

/// 转入一枚 NFT，并在同一指令内创建有效的固定价挂单。
/// Transfers one NFT into escrow and creates an active fixed-price listing in the same instruction.
///
/// context 带有卖家签名和受约束的 SPL Token 账户。
/// context provides the seller signature and constrained SPL Token accounts.
/// item_id 是已登记 UUID，price_lamports 是正整数 lamports 报价。
/// item_id is the registered UUID and price_lamports is a positive integer asking price in lamports.
/// 托管转账和记录全部完成后返回成功。失败则回滚本笔交易。
/// Returns success after both escrow and listing write complete. Any failure rolls back the transaction.
pub fn handle(context: Context<ListItem>, item_id: [u8; 16], price_lamports: u64) -> Result<()> {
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
        Listing::FIRST_NO,
        price_lamports,
    )
}

/// 首次挂售和重新挂售共用的已校验账户。
/// Validated accounts shared by first listings and re-listings.
pub(crate) struct OpeningAccounts<'accounts, 'info> {
    /// 提供 NFT 转账签名的卖家。 / Seller authorizing the NFT transfer.
    pub seller: &'accounts Signer<'info>,
    /// Trove 登记的 NFT Mint。 / NFT mint registered with Trove.
    pub mint: &'accounts Account<'info, Mint>,
    /// 持有一枚 NFT 的卖家账户。 / Seller token account holding one NFT.
    pub seller_token: &'accounts Account<'info, TokenAccount>,
    /// 本笔新建的挂单及其 PDA。 / This instruction's newly created listing and PDA.
    pub listing: &'accounts mut Account<'info, Listing>,
    /// 由该挂单持有 Token 权限的托管 ATA。 / Escrow ATA whose token authority is the listing.
    pub escrow_token: &'accounts Account<'info, TokenAccount>,
    /// 执行托管转账的经典 SPL Token 程序。 / Classic SPL Token program executing the escrow transfer.
    pub token_program: &'accounts Program<'info, Token>,
}

/// 托管 NFT 并记录新挂单，首次挂售和重新挂售均使用此逻辑。
/// Escrows the NFT and records a new listing for both initial and subsequent listings.
///
/// accounts 已校验卖家、Mint、NFT 来源及规范托管目标。
/// accounts provides the validated seller, mint, NFT source and canonical escrow destination.
/// item_id 是实物 UUID，listing_no 是选定的挂单编号，price_lamports 是整数报价。
/// item_id is the collectible UUID, listing_no is the selected listing number, and price_lamports is its integer quote.
/// 转账与记录全部完成后返回成功，报价或托管状态无效时返回错误。
/// Returns success after transfer and recording, or an error for invalid price or escrow state.
pub(crate) fn open_listing(
    accounts: OpeningAccounts<'_, '_>,
    item_id: [u8; 16],
    listing_no: u64,
    price_lamports: u64,
) -> Result<()> {
    require!(price_lamports > 0, TroveError::InvalidListingPrice);

    // 预创建的规范托管 ATA 可以复用，进入托管时必须为空。
    // A precreated canonical escrow ATA can be reused when empty.
    require!(
        accounts.escrow_token.amount == 0,
        TroveError::NonemptyListingEscrow
    );

    // 用当前卖家的签名将一枚账户绑定的 NFT 转入托管。
    // Use the current seller's signature to deposit the account-bound NFT into escrow.
    token::transfer_checked(
        CpiContext::new(
            accounts.token_program.key(),
            TransferChecked {
                from: accounts.seller_token.to_account_info(),
                mint: accounts.mint.to_account_info(),
                to: accounts.escrow_token.to_account_info(),
                authority: accounts.seller.to_account_info(),
            },
        ),
        1,
        0,
    )?;

    // 从已校验账户读取 Mint、卖家与托管地址，事件和账户共用同一份报价。
    // Read the mint, seller and escrow addresses from validated accounts, using one quote in state and event.
    let mint = accounts.mint.key();
    let seller = accounts.seller.key();
    let listing = accounts.listing.key();
    let escrow_token = accounts.escrow_token.key();
    accounts.listing.set_inner(Listing {
        item_id,
        mint,
        seller,
        escrow_token,
        listing_no,
        revision: Listing::INITIAL_REVISION,
        price_lamports,
        active: true,
    });
    emit!(ListingOpened {
        item_id,
        mint,
        seller,
        listing,
        escrow_token,
        listing_no,
        revision: Listing::INITIAL_REVISION,
        price_lamports,
    });

    Ok(())
}
