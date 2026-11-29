# 收藏 API

`getMyCollection.ts` 调用 `GET /api/v1/collection/me`。后端从 Bearer 会话确定钱包和网络。响应的 `HELD` 代表最终确认的直接持有，`LISTED` 代表已索引的卖家托管。挂单报价保留为 lamports 十进制文本。

直接持有的藏品带有 `nextListingNo`，供再次挂售使用。出售中的藏品按 `activeListing` 提供当前报价与版本。
