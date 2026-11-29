//! Trove 铸造和挂售的业务校验错误。
//! Business validation errors for Trove minting and listing.

use anchor_lang::prelude::*;

/// 可由前端和索引服务识别的程序错误。
/// Program errors recognizable by frontend and indexing services.
#[error_code]
pub enum TroveError {
    /// 市场初始化缺少本程序的升级权限。
    /// Market initialization requires the upgrade authority of this program.
    #[msg("Only the deployed Trove program upgrade authority can initialize the market")]
    InvalidUpgradeAuthority,
    /// 只有市场管理员可以创建集合。
    /// The market administrator is required to create the collection.
    #[msg("The signer is not the Trove market authority")]
    InvalidMarketAuthority,
    /// 仓管签名不属于已授权的仓管钱包。
    /// Warehouse signature does not belong to the configured operator.
    #[msg("The signer is not the Trove warehouse operator")]
    InvalidOperator,
    /// 后端签名不属于已配置的入库审核授权密钥。
    /// Backend signature does not belong to the configured intake authorization key.
    #[msg("The signer is not the Trove mint authorizer")]
    InvalidMintAuthorizer,
    /// 两种铸造权限必须由不同的非默认公钥承担。
    /// Mint permissions require two distinct non-default public keys.
    #[msg("The warehouse operator and mint authorizer must be distinct non-default keys")]
    InvalidMintRoles,
    /// 藏品必须使用验收产生的非零 UUID。
    /// Collectible registration requires a non-zero UUID from intake.
    #[msg("The item UUID must not be nil")]
    InvalidItemId,
    /// 接收人必须是可接收 NFT 的钱包地址。
    /// The recipient must be a wallet address capable of receiving an NFT.
    #[msg("The NFT recipient must be a non-default wallet address")]
    InvalidRecipient,
    /// Metaplex 名称不能超过 32 个 UTF-8 字节，也不能为空。
    /// Metaplex name can contain up to 32 UTF-8 bytes and must be nonempty.
    #[msg("The NFT name must contain 1 to 32 UTF-8 bytes and no control characters")]
    InvalidMetadataName,
    /// Metaplex URI 必须是有效的公开元数据引用。
    /// Metaplex URI must contain a public metadata reference.
    #[msg("The metadata URI must contain 1 to 200 UTF-8 bytes and no whitespace or control characters")]
    InvalidMetadataUri,
    /// 挂售价格必须是正整数 lamports。
    /// A listing's asking price must be a positive integer in lamports.
    #[msg("The listing price must be greater than zero lamports")]
    InvalidListingPrice,
    /// 藏品登记、SPL NFT Mint 和来源账户必须指向同一枚 NFT。
    /// The item registry, SPL NFT mint and source account must identify the same NFT.
    #[msg("The listing mint must be the registered zero-decimal Trove NFT with supply one")]
    InvalidListingMint,
    /// 当前 Token 账户的权限方必须是签名的卖家。
    /// The current token authority must be the signing seller.
    #[msg("The seller must own the token account used to open the listing")]
    InvalidListingOwner,
    /// 来源账户必须持有一枚该 NFT。
    /// The source account must hold one token for this NFT.
    #[msg("The seller token account must hold exactly one NFT")]
    InvalidListingBalance,
    /// 挂售前规范托管账户需要为空。
    /// The canonical escrow account must be empty before listing.
    #[msg("The listing escrow must be empty before accepting the NFT")]
    NonemptyListingEscrow,
}
