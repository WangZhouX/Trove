//! Trove 铸造、挂售和成交的业务校验错误。
//! Business validation errors for Trove minting, listing and settlement.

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
    /// 已结束的挂单不能再改价、撤单或成交。
    /// A closed listing cannot be repriced, cancelled or purchased.
    #[msg("The listing is no longer active")]
    ListingInactive,
    /// 签名交易中的报价版本与当前挂单不符。
    /// The quote revision in the signed transaction differs from the current listing.
    #[msg("The listing revision has changed")]
    StaleListingRevision,
    /// 买家签名确认的报价与当前报价不符。
    /// The buyer's signed quote differs from the current asking price.
    #[msg("The listing price has changed")]
    StaleListingPrice,
    /// 挂单兼容性校验失败，或重新挂售未提供上一笔挂单。
    /// The listing identifiers are inconsistent or the immediate predecessor is missing.
    #[msg("The listing identifiers or preceding listing do not match")]
    InvalidListingNumber,
    /// 上一笔挂单仍在托管中，因此不能重新挂售。
    /// A collectible cannot be re-listed while its previous listing is active.
    #[msg("The previous listing is still active")]
    PreviousListingActive,
    /// 报价版本或成交次数已经达到 u64 上限。
    /// The quote revision or sale count has reached the u64 bound.
    #[msg("The listing revision or sale count would overflow")]
    ListingCounterOverflow,
    /// 同一钱包不能同时作为买家和卖家。
    /// A single wallet cannot be both buyer and seller.
    #[msg("The buyer must be different from the seller")]
    SelfPurchase,
    /// 卖家签名或买家提供的收款地址必须与链上挂单记录一致。
    /// Seller signer or supplied payment recipient must match the stored listing.
    #[msg("The seller does not match the listing")]
    InvalidListingSeller,
    /// 完成挂单时必须使用本挂单的规范托管账户和其中的一枚 NFT。
    /// Settlement requires the listing's canonical escrow account and its one NFT.
    #[msg("The listing escrow must be canonical and hold exactly one NFT")]
    InvalidListingEscrow,
    /// 兑换的审核签名必须来自独立的已配置后端授权密钥。
    /// Redemption approval requires the distinct, configured backend authorization key.
    #[msg("Redemption requires the configured authorizer, distinct from the redeemer")]
    InvalidRedemptionAuthorizer,
    /// 兑换只接受本实物登记的零精度 Mint，且供应量须为一枚。
    /// Redemption requires the registered zero-decimal mint with supply of one.
    #[msg("Redemption requires the registered zero-decimal Trove NFT with supply one")]
    InvalidRedemptionMint,
    /// 兑换人必须直接持有待销毁的一枚 NFT。
    /// The redeemer must directly hold the one NFT being burned.
    #[msg("The redeemer token account must hold exactly one NFT")]
    InvalidRedemptionBalance,
    /// 兑换草稿公开引用必须是非零 UUID。
    /// The public redemption draft reference must be a non-nil UUID.
    #[msg("The redemption draft UUID must not be nil")]
    InvalidRedemptionDraft,
    /// 盲盒付款审核方必须是市场配置中的独立后端授权钱包。
    /// Blind-box payment requires the distinct backend authorizer configured on the market.
    #[msg("Blind-box payment requires the configured authorizer, distinct from the buyer")]
    InvalidBlindBoxPaymentAuthorizer,
    /// 买家不得兼任盲盒收款钱包。
    /// The buyer cannot be the blind-box treasury.
    #[msg("The blind-box treasury must be different from the buyer")]
    InvalidBlindBoxTreasury,
    /// 盲盒订单及系列须使用非零 UUID。
    /// The blind-box order and series require non-nil UUIDs.
    #[msg("The blind-box order and series UUIDs must not be nil")]
    InvalidBlindBoxPaymentId,
    /// 盲盒付款报价须以正整数 lamports 表示。
    /// The blind-box payment quote must be a positive whole-lamport amount.
    #[msg("The blind-box price must be positive")]
    InvalidBlindBoxPaymentPrice,
    /// 当前执行槽超过订单批准的最后付款槽。
    /// The execution slot is past the last slot approved for this order.
    #[msg("The blind-box payment window has expired")]
    BlindBoxPaymentExpired,
    /// 盲盒领取人必须是原付款凭证记录的买家。
    /// The claim signer must be the buyer recorded in the payment receipt.
    #[msg("Only the buyer recorded in the blind-box payment can claim its prize")]
    InvalidBlindBoxClaimBuyer,
    /// 领取的订单必须和付款凭证绑定的订单一致。
    /// The claimed order must match the order bound in the payment receipt.
    #[msg("The blind-box claim order does not match its payment receipt")]
    InvalidBlindBoxClaimOrder,
}
