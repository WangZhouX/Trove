# 仓库接口

本目录提供仓库权限校验、寄存队列和详情查询，以及登记收货、验收、拒收和退件的请求方法。寄存单类型在 [寄存功能目录](../../consignments/README.md) 中共用，页面负责按服务端状态呈现操作。

This directory provides warehouse access checks, consignment queue and detail queries, and requests to receive, approve, reject, or return an item. The [consignment feature](../../consignments/README.md) supplies the shared record types. The page selects available actions from the backend state.

## 铸造 NFT

- [prepareConsignmentMint](prepareConsignmentMint.ts) 为已验收寄存单准备后端授权交易，返回网络、固定接收人及 Mint。
- [confirmConsignmentMint](confirmConsignmentMint.ts) 按已提交的签名核验最终确认，或按入库实物登记补查链上结果。

## 出库与履约

- [listWarehouseShipments](listWarehouseShipments.ts) 按当前会话网络、状态和分页读取任务。
- [getWarehouseShipmentRecipient](getWarehouseShipmentRecipient.ts) 仅在主动查看单笔任务时加载私有收件资料。
- [recordWarehouseShipmentEvent](recordWarehouseShipmentEvent.ts) 记录发货、签收、异常及异常解除，同一请求重试复用事件键。
