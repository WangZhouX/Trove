# 数据访问层

本包的 15 个 `XxxMapper` 接口与现有 PostgreSQL 表一一对应，并继承 MyBatis-Plus 的 `BaseMapper<XxxDO>`。例如 [ChainEventMapper](ChainEventMapper.java) 对应 [ChainEventDO](../entity/ChainEventDO.java)。

已使用的 Mapper 包括钱包身份、挑战、角色、寄存单、在库实物、链上事件与资产、市场挂单与成交，以及兑换草稿、凭证、发货和物流事件。查询统一使用 MyBatis-Plus Lambda API。寄存列表使用数据库分页，在库实物按当前页的寄存单编号批量查出。按复合主键查询、更新或删除单行时，Lambda 条件须匹配全部键列。例如 `chain_event` 需要同时匹配 `network`、`tx_signature` 和 `event_index`。事务边界由[服务层](../service/README.md)负责。

## 盲盒

盲盒系列、款式、逐件库存、订单和开盒分别由 `BlindBoxSeriesMapper`、`BlindBoxVariantMapper`、`BlindBoxInventoryMapper`、`BlindBoxOrderMapper`、`BlindBoxOpeningMapper` 映射。业务查询使用 MyBatis-Plus Lambda。
