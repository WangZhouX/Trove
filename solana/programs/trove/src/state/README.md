# Trove 链上账户与事件

- `market_config.rs` 保存市场管理员、仓管和后端铸造授权公钥。
- `item_record.rs` 保存已验收藏品与唯一 NFT 的关联，并定义供后端索引的 `ItemMinted` 事件。
- `listing.rs` 保存固定价挂单、卖家和 NFT 托管账户，定义 `ListingOpened` 事件。