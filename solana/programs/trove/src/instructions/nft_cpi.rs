use anchor_lang::{prelude::*, solana_program::program::invoke_signed};
use anchor_spl::{
    metadata::{
        self,
        mpl_token_metadata::{
            instructions::VerifyCollection,
            types::{Collection, DataV2},
        },
        CreateMasterEditionV3, CreateMetadataAccountsV3,
    },
    token::{self, MintTo},
};

use crate::errors::TroveError;

/// 适用于每件藏品和集合的公开 SPL NFT 符号。
/// Public SPL NFT symbol used for individual collectibles and the collection.
const NFT_SYMBOL: &str = "TROVE";

/// Metaplex 以 UTF-8 字节限制名称长度。
/// Metaplex limits the name length in UTF-8 bytes.
const MAX_NAME_BYTES: usize = 32;

/// Metaplex 以 UTF-8 字节限制 URI 长度。
/// Metaplex limits the URI length in UTF-8 bytes.
const MAX_URI_BYTES: usize = 200;

/// 校验可写入链上的公开元数据，成功时交给 Metaplex 创建。
/// Validates public metadata before passing it to Metaplex for creation.
///
/// `name` 是公开藏品或集合名称，`uri` 是其公开 JSON 引用。
/// `name` is the public collectible or collection name, and `uri` is its public JSON reference.
/// 两个字段均符合 Metaplex 的输入边界才返回成功。
/// Returns success only when both fields meet the Metaplex input limits.
pub fn validate_metadata(name: &str, uri: &str) -> Result<()> {
    require!(
        !name.trim().is_empty()
            && name.len() <= MAX_NAME_BYTES
            && !name.chars().any(char::is_control),
        TroveError::InvalidMetadataName
    );

    // 数据 URI 可在 Devnet 独立展示无敏感内容的最小 JSON 元数据。
    // A data URI can supply self-contained, minimal Devnet JSON without private information.
    let allowed_prefixes = ["https://", "ipfs://", "data:application/json;base64,"];
    require!(
        uri.len() <= MAX_URI_BYTES
            && allowed_prefixes.iter().any(|prefix| {
                uri.strip_prefix(prefix)
                    .is_some_and(|suffix| !suffix.is_empty())
            })
            && !uri
                .chars()
                .any(|character| character.is_whitespace() || character.is_control()),
        TroveError::InvalidMetadataUri
    );
    Ok(())
}

/// 创建集合 NFT 和藏品 NFT 共用的 CPI 账户。
/// Common CPI accounts for creating both collection and individual NFTs.
pub struct MintNft<'info> {
    /// Metaplex Token Metadata 程序，由调用方的 Anchor 约束验证。
    /// Metaplex Token Metadata program checked by the caller's Anchor constraints.
    pub metadata_program: Pubkey,
    /// SPL Token 程序，由调用方的 Anchor 约束验证。
    /// SPL Token program checked by the caller's Anchor constraints.
    pub token_program: AccountInfo<'info>,
    /// NFT 的官方 Metaplex 元数据 PDA。
    /// Official Metaplex metadata PDA of the NFT.
    pub metadata: AccountInfo<'info>,
    /// NFT 的官方 Metaplex 主版 PDA。
    /// Official Metaplex master edition PDA of the NFT.
    pub edition: AccountInfo<'info>,
    /// 小数位为零的 NFT Mint。
    /// Zero-decimal NFT mint.
    pub mint: AccountInfo<'info>,
    /// 接收单枚 NFT 的关联账户。
    /// Associated token account receiving the single NFT.
    pub token_account: AccountInfo<'info>,
    /// 市场配置 PDA，签署 Mint 和元数据操作。
    /// Market config PDA that signs mint and metadata operations.
    pub authority: AccountInfo<'info>,
    /// 支付账户租金的签名者。
    /// Signer who pays account rent.
    pub payer: AccountInfo<'info>,
    /// 为元数据和主版分配账户的系统程序。
    /// System program allocating metadata and edition accounts.
    pub system_program: AccountInfo<'info>,
    /// Metaplex 创建 PDA 使用的租金系统变量。
    /// Rent sysvar for Metaplex PDA allocation.
    pub rent: AccountInfo<'info>,
}

/// 原子创建不可编辑的 Metaplex 元数据、铸造一枚 Token 并禁止印制副本。
/// Atomically creates immutable Metaplex metadata, mints a single token, and prevents printed copies.
///
/// `accounts` 包含已检查地址的 Mint、接收账户及元数据账户。`authority_seeds` 签署市场 PDA。
/// `accounts` contains address-checked mint, recipient, and metadata accounts. `authority_seeds` signs for the market PDA.
/// `name` 和 `uri` 为公开元数据。`collection` 为空时创建集合本身，否则先登记待验证的集合归属。
/// `name` and `uri` are public metadata. A missing `collection` creates the collection itself. Providing a collection records unverified membership.
/// 返回主版创建结果，任一 CPI 返回错误时回滚整笔交易。
/// Returns the master edition creation result and rolls back the transaction if any CPI fails.
pub fn mint_one<'info>(
    accounts: MintNft<'info>,
    authority_seeds: &[&[&[u8]]],
    name: String,
    uri: String,
    collection: Option<Pubkey>,
) -> Result<()> {
    metadata::create_metadata_accounts_v3(
        CpiContext::new_with_signer(
            accounts.metadata_program,
            CreateMetadataAccountsV3 {
                metadata: accounts.metadata.clone(),
                mint: accounts.mint.clone(),
                mint_authority: accounts.authority.clone(),
                payer: accounts.payer.clone(),
                update_authority: accounts.authority.clone(),
                system_program: accounts.system_program.clone(),
                rent: accounts.rent.clone(),
            },
            authority_seeds,
        ),
        DataV2 {
            name,
            symbol: NFT_SYMBOL.to_owned(),
            uri,
            seller_fee_basis_points: 0,
            creators: None,
            collection: collection.map(|key| Collection {
                verified: false,
                key,
            }),
            uses: None,
        },
        false,
        true,
        None,
    )?;

    // 创建主版会接管 Mint 权限，必须在创建主版前向接收账户铸造唯一一枚。
    // Master edition creation takes over mint authority, so mint the single token into the recipient account first.
    token::mint_to(
        CpiContext::new_with_signer(
            *accounts.token_program.key,
            MintTo {
                mint: accounts.mint.clone(),
                to: accounts.token_account,
                authority: accounts.authority.clone(),
            },
            authority_seeds,
        ),
        1,
    )?;

    // 主版供应上限 0 禁止任何增印副本。
    // A master edition cap of zero prevents any printed copies.
    metadata::create_master_edition_v3(
        CpiContext::new_with_signer(
            accounts.metadata_program,
            CreateMasterEditionV3 {
                edition: accounts.edition,
                mint: accounts.mint,
                update_authority: accounts.authority.clone(),
                mint_authority: accounts.authority,
                payer: accounts.payer,
                metadata: accounts.metadata,
                token_program: accounts.token_program,
                system_program: accounts.system_program,
                rent: accounts.rent,
            },
            authority_seeds,
        ),
        Some(0),
    )
}

/// 用于验证 Trove 集合归属的受约束账户。
/// Checked accounts used to verify Trove collection membership.
pub struct NftCollection<'info> {
    /// 唯一 Trove 集合 Mint。
    /// Canonical Trove collection mint.
    pub mint: AccountInfo<'info>,
    /// 集合的 Metaplex 元数据 PDA。
    /// Metaplex metadata PDA of the collection.
    pub metadata: AccountInfo<'info>,
    /// 集合的 Metaplex 主版 PDA。
    /// Metaplex master edition PDA of the collection.
    pub master_edition: AccountInfo<'info>,
    /// 创建 NFT 及验证集合所调用的 Metaplex 程序。
    /// Metaplex program used for creation and collection verification.
    pub metadata_program: AccountInfo<'info>,
}

/// 创建单枚 NFT 并验证已校验的 Trove 集合。
/// Creates one NFT and verifies membership in the checked Trove collection.
///
/// `accounts` 为铸造账户，`collection` 为已验地址的集合账户。
/// `accounts` are the mint accounts and `collection` contains the address-checked collection accounts.
/// `authority_seeds` 由两种铸造路径共用的市场 PDA 签名。
/// `authority_seeds` sign for the market PDA used by both mint entry points.
/// `name` 和 `uri` 是校验后的公开元数据。
/// `name` and `uri` are validated public metadata inputs.
/// 返回集合验证的执行结果，任一 CPI 失败时交易整体回滚。
/// Returns the collection verification result; any CPI failure rolls back the transaction.
pub fn mint_in_collection<'info>(
    accounts: MintNft<'info>,
    collection: NftCollection<'info>,
    authority_seeds: &[&[&[u8]]],
    name: String,
    uri: String,
) -> Result<()> {
    // 铸造消耗账户参数，集合验证复用其中的元数据、市场权限和费用支付方。
    // Minting consumes the account arguments; collection verification reuses metadata, market authority and payer.
    let metadata = accounts.metadata.clone();
    let authority = accounts.authority.clone();
    let payer = accounts.payer.clone();
    mint_one(
        accounts,
        authority_seeds,
        name,
        uri,
        Some(*collection.mint.key),
    )?;

    let mut verify = VerifyCollection {
        metadata: *metadata.key,
        collection_authority: *authority.key,
        payer: *payer.key,
        collection_mint: *collection.mint.key,
        collection: *collection.metadata.key,
        collection_master_edition_account: *collection.master_edition.key,
        collection_authority_record: None,
    }
    .instruction();
    // Metaplex 仅检查市场 PDA 的签名，集合授权账户在两条入口都保持只读。
    // Metaplex checks the market PDA signature while both entry points keep the authority read-only.
    verify.accounts[1].is_writable = false;
    invoke_signed(
        &verify,
        &[
            metadata,
            authority,
            payer,
            collection.mint,
            collection.metadata,
            collection.master_edition,
            collection.metadata_program,
        ],
        authority_seeds,
    )?;
    Ok(())
}
