# 盲盒市场与订单

| 路由 | 页面 |
| --- | --- |
| /blind-box | 公共系列列表，按当前 Solana 网络与页码查询已发布或暂停的系列。 |
| /blind-box/series/:seriesId | 系列详情、原始发售量、当前库存、公开款式与初始概率。 |
| /blind-box/orders | 当前签名钱包的订单列表，支持付款与领取状态筛选和分页。 |
| /blind-box/orders/:orderId | 本人订单、已索引付款回执及开盒与领取状态。 |

公开列表和详情使用同一组 TanStack Query 查询键。私有订单需要 Phantom 签名登录，查询按钱包和网络隔离，401 会清理当前会话。后端返回 404 时以相同方式显示不存在和无权访问。盲盒支付、前端开盒及链上领取还待联调，页面展示真实订单与已有结果。

款式图片在系列详情中独立加载。库管上传的 WebP 由后端从 PostgreSQL 读取，买家打开已发布或已暂停的系列详情后即可看到。

接口封装在 [features/blind-box](../../features/blind-box/README.md)。图片与样式分放于 [assets](assets/README.md) 和 [styles](styles/README.md)。运行或构建命令见 [前端说明](../../../README.md)。
