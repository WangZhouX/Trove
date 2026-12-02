# 盲盒奖池管理功能

[API 目录](api/README.md) 按 HTTP 操作提供库管员请求。请求从钱包 Bearer 会话取得网络和角色。系列、款式和实物模型在 `warehouseBlindBoxTypes.ts` 定义，订单视图复用买家盲盒模型。页面位于 [pages/blind-box-warehouse](../../pages/blind-box-warehouse/README.md)。

The [API directory](api/README.md) exposes one operator request per HTTP operation. The backend derives the network and role from the Bearer wallet session. Series, variant, and physical stock models live in `warehouseBlindBoxTypes.ts`. Warehouse orders reuse the buyer order model.
