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

    /// 由 NFT 当前持有人接续上一笔已结束挂单，创建新挂单并托管 NFT。
    /// Opens a new listing after the preceding listing closes and escrows the current holder's NFT.
    ///
    /// context 绑定上一笔挂单、新托管账户和卖家签名。
    /// context binds the preceding listing, new escrow account and seller signature.
    /// item_id 是实物 UUID，listing_no 是新编号，price_lamports 是整数报价。
    /// item_id is the physical item's UUID, listing_no is the new sequence, and price_lamports is the integer quote.
    /// 返回托管和挂单的原子执行结果。编号跳跃、重复或 NFT 不在卖家账户时失败。
    /// Returns the atomic escrow and listing result. Skipped numbers, duplicates and absent NFT holdings fail.
    pub fn relist_item(
        context: Context<RelistItem>,
        item_id: [u8; 16],
        listing_no: u64,
        price_lamports: u64,
    ) -> Result<()> {
        instructions::relist_item::handle(context, item_id, listing_no, price_lamports)
    }

    /// 卖家调整有效挂单的报价，并按一次递增推进版本。
    /// Seller updates an active listing price and advances its quote revision once.
    ///
    /// context 提供挂单和预先绑定的卖家签名。
    /// context provides the listing and bound seller signature.
    /// item_id 和 listing_no 一起锁定挂单。expected_revision 是审核版本，new_price_lamports 是新报价。
    /// item_id and listing_no select the listing. expected_revision is the reviewed revision and new_price_lamports is the new quote.
    /// 价格及版本同时写入。不存在、已无效或过期报价时失败。
    /// Price and revision are saved together. Missing, inactive or stale listings fail.
    pub fn change_price(
        context: Context<ChangePrice>,
        item_id: [u8; 16],
        listing_no: u64,
        expected_revision: u64,
        new_price_lamports: u64,
    ) -> Result<()> {
        instructions::change_price::handle(
            context,
            item_id,
            listing_no,
            expected_revision,
            new_price_lamports,
        )
    }

    /// 卖家取消有效挂单，NFT 退回其规范 Token 账户。
    /// Seller cancels an active listing and receives its NFT in their canonical token account.
    ///
    /// context 包含签名卖家及托管和返还账户。
    /// context includes the signing seller, escrow and receiving accounts.
    /// item_id 与 listing_no 是挂单标识，expected_revision 是卖家审核的报价版本。
    /// item_id and listing_no identify the listing and expected_revision is the seller's reviewed revision.
    /// 返回关闭挂单和返还 NFT 的原子执行结果。
    /// Returns the atomic result of closing the listing and returning the NFT.
    pub fn cancel_listing(
        context: Context<CancelListing>,
        item_id: [u8; 16],
        listing_no: u64,
        expected_revision: u64,
    ) -> Result<()> {
        instructions::cancel_listing::handle(context, item_id, listing_no, expected_revision)
    }

    /// 买家用审核并签名的固定报价购买 NFT。
    /// Buyer purchases the NFT at the fixed quote they reviewed and signed.
    ///
    /// context 绑定买家、收款卖家、NFT 托管及接收账户。
    /// context binds the buyer, paid seller, escrow and receiving accounts.
    /// item_id 和 listing_no 锁定挂单，expected_revision 与 expected_price_lamports 是审核的版本和金额。
    /// item_id and listing_no select the listing, while expected_revision and expected_price_lamports fix the reviewed quote.
    /// 付款、转移、计数和关闭均成功后返回成功，任一步失败则回滚。
    /// Returns success after payment, NFT transfer, counter increment and closure, or rolls back on any failure.
    pub fn buy(
        context: Context<Buy>,
        item_id: [u8; 16],
        listing_no: u64,
        expected_revision: u64,
        expected_price_lamports: u64,
    ) -> Result<()> {
        instructions::buy::handle(
            context,
            item_id,
            listing_no,
            expected_revision,
            expected_price_lamports,
        )
    }

    /// 由当前持有人和后端审核方签名，原子销毁 NFT 并保存一次性兑换凭证。
    /// Atomically burns an NFT and records its one-time redemption receipt with holder and backend signatures.
    ///
    /// context 包含两份签名、原藏品登记、持有人 ATA 和唯一凭证 PDA。
    /// context supplies both signatures, the original item registry, the holder ATA and the unique receipt PDA.
    /// item_id 是实物 UUID，draft_id 是不包含个人资料的随机草稿 UUID。
    /// item_id names the physical item; draft_id is a random draft UUID without personal information.
    /// 凭证已存在、授权错误或销毁失败时，整个交易回滚。
    /// Rolls back the transaction on duplicate receipt, invalid authorization or burn failure.
    pub fn redeem(context: Context<Redeem>, item_id: [u8; 16], draft_id: [u8; 16]) -> Result<()> {
        instructions::redeem::handle(context, item_id, draft_id)
    }

    /// 买家和后端协签支付盲盒报价，并原子建立本订单的唯一付款凭证。
    /// Atomically settles the blind-box quote and records a unique order receipt with buyer and backend signatures.
    ///
    /// `context` 绑定付款方、审核方、市场、收款钱包及凭证。
    /// `context` binds the payer, authorizer, market, treasury and receipt.
    /// `order_id` 与 `series_id` 是订单及系列的原始 UUID 字节。
    /// `order_id` and `series_id` are the raw UUID bytes of the order and its series.
    /// `price_lamports` 为审核金额，`expires_at_slot` 为最后一个可执行槽。
    /// `price_lamports` is the approved amount, and `expires_at_slot` is the last executable slot.
    /// 支付超时、重复或链上转账失败时回滚。
    /// The transaction rolls back if the payment expires, duplicates an order or fails to transfer.
    pub fn pay_blind_box(
        context: Context<PayBlindBox>,
        order_id: [u8; 16],
        series_id: [u8; 16],
        price_lamports: u64,
        expires_at_slot: u64,
    ) -> Result<()> {
        instructions::pay_blind_box::handle(
            context,
            order_id,
            series_id,
            price_lamports,
            expires_at_slot,
        )
    }

    /// 签名领取已付款订单对应的唯一实物 NFT。
    /// Co-signs the unique physical prize NFT claim for a paid order.
    ///
    /// `context` 绑定付款钱包、后端审核及对应的付款、领取和铸造账户。
    /// `context` binds the paid wallet, backend approval and payment, claim, and mint accounts.
    /// `order_id` 是订单 UUID，`item_id` 是已分配的实物 UUID，均为原始字节。
    /// `order_id` and `item_id` are the raw UUID bytes of the order and assigned item.
    /// `name` 和 `uri` 是 NFT 的公开显示名称与元数据 URI。
    /// `name` and `uri` are the public NFT display name and metadata URI.
    /// 只有 NFT 铸造到付款钱包且永久凭证保存后才成功。
    /// Succeeds only after minting to the paid wallet and writing the permanent claim receipt.
    pub fn claim_blind_box(
        context: Context<ClaimBlindBox>,
        order_id: [u8; 16],
        item_id: [u8; 16],
        name: String,
        uri: String,
    ) -> Result<()> {
        instructions::claim_blind_box::handle(context, order_id, item_id, name, uri)
    }
}
