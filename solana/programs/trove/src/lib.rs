//! Trove 的 Anchor 程序入口。
//! Anchor entry point for the Trove program.

use anchor_lang::prelude::*;

pub mod errors;
pub mod instructions;
pub mod state;

pub use instructions::*;

// 构建使用的公开程序地址，与 Anchor.toml 中的 Localnet 配置一致。
// Public program address for builds, matching the Localnet configuration in Anchor.toml.
declare_id!("Aksy3SzNJhz65n3UfwJGjPJd2gsTRvuVrKur19ryfEQT");

/// 向客户端公开 Trove 的链上指令。
/// Exposes the Trove on-chain instructions to clients.
#[program]
pub mod trove {
    use super::*;

    /// 返回成功，用于验证程序入口和生成的 IDL。
    /// Returns success to verify the program entry point and generated IDL.
    ///
    /// `context` 包含发起调用的钱包签名。
    /// `context` contains the signature of the calling wallet.
    /// 校验调用人签名后返回成功。
    /// Returns success after validating the caller signature.
    pub fn ping(context: Context<Ping>) -> Result<()> {
        instructions::ping::handle(context)
    }

    /// 创建唯一市场配置，成功后允许指定的仓管员和后端共同授权铸造。
    /// Creates the single market config and enables the designated operator and backend to co-authorize minting.
    ///
    /// `context` 校验市场 PDA 以及当前程序的升级权限签名。
    /// `context` verifies the market PDA and the current program upgrade authority signature.
    /// `operator` 是仓管钱包，`mint_authorizer` 是后端独立的授权公钥。
    /// `operator` is the warehouse wallet and `mint_authorizer` is the backend's separate authorization key.
    /// 配置写入后返回成功，权限无效或配置已存在时返回错误。
    /// Returns success after saving config, or an error for invalid authority or an existing config.
    pub fn initialize_market(
        context: Context<InitializeMarket>,
        operator: Pubkey,
        mint_authorizer: Pubkey,
    ) -> Result<()> {
        instructions::initialize_market::handle(context, operator, mint_authorizer)
    }

    /// 为 Trove 创建唯一的 Metaplex 集合 NFT，成功后可验证单件藏品的集合归属。
    /// Creates the single Metaplex collection NFT for Trove so that individual collectibles can be verified.
    ///
    /// `context` 包含市场管理员签名及集合账户，`uri` 引用公开的集合元数据。
    /// `context` includes the authority signature and collection accounts, and `uri` references public collection metadata.
    /// 集合写入后返回成功，账户或元数据校验失败时回滚。
    /// Returns success after collection creation and rolls back on invalid accounts or metadata.
    pub fn initialize_collection(
        context: Context<InitializeCollection>,
        uri: String,
    ) -> Result<()> {
        instructions::initialize_collection::handle(context, uri)
    }

    /// 登记已验收实物、铸造一枚 NFT 到寄存人钱包并校验 Trove 集合。
    /// Registers accepted intake, mints one NFT to the depositor, and verifies its Trove collection.
    ///
    /// `context` 需要仓管员与后端授权方签名，并绑定寄存人钱包与确定性账户。
    /// `context` requires warehouse and backend authorization signatures and binds the depositor and deterministic accounts.
    /// `item_id` 为实物 UUID 原始字节，`name` 和 `uri` 为 NFT 的公开元数据。
    /// `item_id` contains the physical item's raw UUID bytes, and `name` and `uri` are public NFT metadata.
    /// 铸造、集合验证和登记全部完成后返回成功，重复登记或任一步失败会回滚。
    /// Returns success after minting, collection verification, and registration. Duplicate registration or any failure rolls back.
    pub fn register_and_mint(
        context: Context<RegisterAndMint>,
        item_id: [u8; 16],
        name: String,
        uri: String,
    ) -> Result<()> {
        instructions::register_and_mint::handle(context, item_id, name, uri)
    }

    /// 创建首次固定价挂单，并把该藏品 NFT 转入同一挂单的程序托管账户。
    /// Opens the first fixed-price listing and moves the collectible NFT into that listing's program escrow.
    ///
    /// context 提供签名卖家、NFT 来源账户、挂单和托管账户。
    /// context supplies the signing seller, NFT source account, listing and escrow accounts.
    /// item_id 为实物 UUID 原始字节，price_lamports 为正整数 lamports 报价。
    /// item_id is the physical item's raw UUID and price_lamports is a positive integer asking price in lamports.
    /// 挂单与 NFT 托管同时成功，账户校验或转账失败时本笔交易回滚。
    /// The listing and NFT custody succeed together or roll back when checks or transfer fail.
    pub fn list_item(
        context: Context<ListItem>,
        item_id: [u8; 16],
        price_lamports: u64,
    ) -> Result<()> {
        instructions::list_item::handle(context, item_id, price_lamports)
    }
}
