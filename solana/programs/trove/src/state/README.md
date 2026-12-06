# Trove 链上账户与事件

- `market_config.rs` 保存市场管理员、仓管和后端铸造授权公钥。
- `item_record.rs` 保存已验收藏品与唯一 NFT 的关联，并定义供后端索引的 `ItemMinted` 事件。
- `listing.rs` 保存固定价挂单、卖家和 NFT 托管账户，定义首次挂售、改价、撤单和成交事件，供最终确认同步使用。
- `trade_state.rs` 按实物记录已完成的 Trove 购买次数，用于区分首次成交与转售。首次购买时初始化此账户，原有实物记录和挂单结构沿用原来的布局。
- `redemption_receipt.rs` 按实物保存一次性兑换凭证，并定义供最终确认同步使用的 `ItemRedeemed` 事件。 / Records a one-time redemption per item and defines the finalized `ItemRedeemed` event.
- `blind_box_payment_receipt.rs` 按订单保存一次性付款凭证，并定义供最终确认同步使用的 `BlindBoxPaid`。 / Records a one-time payment per order and defines the finalized `BlindBoxPaid` event.
- `blind_box_claim_receipt.rs` 按订单记录唯一领取的实物与 NFT Mint，并定义 `BlindBoxClaimed`。 / Records the unique item and NFT mint claimed per order and defines `BlindBoxClaimed`.
