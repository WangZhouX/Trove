use anchor_lang::prelude::*;

/// 链上登记某件实体藏品的唯一 Mint 和初始接收人。
/// On-chain registry of a physical collectible's unique mint and initial recipient.
#[account]
#[derive(InitSpace)]
pub struct ItemRecord {
    /// 由仓库验收生成的 UUID 原始 16 字节，保持 UUID 的标准字节顺序。
    /// Raw 16-byte UUID of the accepted intake, in standard UUID byte order.
    pub item_id: [u8; 16],
    /// 这件实体藏品的唯一 SPL Token Mint。
    /// Unique SPL Token mint for this physical collectible.
    pub mint: Pubkey,
    /// 初始接收 NFT 的寄存人钱包。当前持有人可从 SPL Token 账户读取。
    /// Original depositor's NFT wallet. Current ownership can be read from SPL Token accounts.
    pub recipient: Pubkey,
    /// 铸造时校验通过的 Trove 集合 Mint。
    /// Trove collection mint verified during registration.
    pub collection_mint: Pubkey,
}

impl ItemRecord {
    /// 藏品记录 PDA 的前缀，后接原始 UUID 字节。
    /// Item record PDA prefix followed by the raw UUID bytes.
    pub const SEED: &'static [u8] = b"item";

    /// 藏品 Mint PDA 的前缀，后接同一组原始 UUID 字节。
    /// Item mint PDA prefix followed by the same raw UUID bytes.
    pub const MINT_SEED: &'static [u8] = b"mint";
}

/// 只有在 NFT 入账且集合验证成功后才记录的事件。
/// Event logged only after the recipient receives the NFT and collection verification succeeds.
#[event]
pub struct ItemMinted {
    /// 已验收的实体藏品 UUID。
    /// UUID of the accepted physical collectible.
    pub item_id: [u8; 16],
    /// SPL Token Mint 公钥。
    /// SPL Token mint address.
    pub mint: Pubkey,
    /// 初始接收 NFT 的寄存人钱包。
    /// Depositor wallet initially receiving the NFT.
    pub recipient: Pubkey,
    /// 在同一交易中创建的登记 PDA。
    /// Registry PDA created in the same transaction.
    pub item_record: Pubkey,
    /// 已验证的集合 Mint。
    /// Verified collection mint.
    pub collection_mint: Pubkey,
    /// 同意铸造并支付费用的仓管员钱包。
    /// Warehouse wallet that approved and paid for the mint.
    pub operator: Pubkey,
}
