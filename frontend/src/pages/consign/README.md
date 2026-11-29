# 寄存页面 / Consignment Page

`/consign` 使用当前 Phantom 签名会话提交卡牌或潮玩寄存，筛选本人记录，并展开一笔申请查看收货、验收和退件信息。验收后详情显示后端分配的实物编号。

`/consign` uses the current signed-in Phantom session to submit cards or toys, filter the depositor's records, and review the receipt, inspection, and return details. Approved records show the assigned custody item ID.

提交失败后，未改动的表单用同一请求编号重试。退出或切换钱包会取消旧页面的请求，由新会话重新加载本人记录。

An unchanged form reuses its request UUID after a failed submission. Sign-out or a wallet switch cancels the old page's requests and loads the depositor's records under the new session.

「待寄入」详情支持补传 JPEG 或 PNG 原图，每张最多 5 MiB，每单最多 8 张。详情按当前会话读取私有图像，离开时取消请求并释放预览。验收后显示下一步铸造状态，已铸造记录可跳转「我的收藏」。

Awaiting-arrival details accept JPEG or PNG originals, up to 5 MiB each and eight per record. Fetch private photos with the current session, cancel requests, and release image previews on departure. Approved details show the upcoming mint, and minted records link to My Collection.
