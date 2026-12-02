# 盲盒奖池管理

`/warehouse/blind-box` 为库管员提供独立奖池工作区。入口向后端核对当前已签名钱包、网络与角色。待授权、授权失败及账户切换时，工作区会清除原表单与系列选择。

在「新建系列」中保存草稿后，依次打开「款式」「实物库存」和「发布复核」。复核显示公开售价、总数、各款件数与初始概率。发布后，库管可暂停或恢复发售，并在「系列订单」核对链上付款及领取状态。款式资料和库存编辑仅在草稿期间开放。

在「款式」的某一行点击「上传图片」或「更换图片」，选择 WebP 后点击「保存图片」。草稿、已发布和已暂停的系列都可维护图片，每款可保存一张，最大 512 KiB（524,288 字节）。已公开的款式保存图片后，系列详情会显示新图。

- `BlindBoxWarehousePage.tsx` 负责权限、系列列表和草稿入口。
- `BlindBoxWarehouseSeries.tsx` 管理系列资料、状态切换、分区和刷新。
- `BlindBoxWarehouseInventory.tsx`、`BlindBoxWarehouseVariants.tsx`、`BlindBoxWarehousePreview.tsx`、`BlindBoxWarehouseOrders.tsx` 各负责相应工作区。
- [API 和 DTO](../../features/blind-box-warehouse/README.md) 按接口拆分，样式存放在 [styles](styles/README.md)。

使用已获授权的钱包签名后进入该路由。在前端根目录运行 `npm run build` 验证类型与构建。
