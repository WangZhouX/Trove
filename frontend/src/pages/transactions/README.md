# 交易回执页面

路由 `/transactions/:signature` 使用登录钱包查询权限范围内的已索引回执。事件区提供区块时间及可展开的程序地址、事件序号和区块槽，暂时没有可见回执时可以重试。请求类型位于 `features/transactions/api/`，页面样式位于 `styles/`。
