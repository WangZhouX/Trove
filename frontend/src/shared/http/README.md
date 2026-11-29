# HTTP 客户端

`apiFetch` 负责 Trove 后端地址、JSON 请求、Bearer 会话和 HTTP 错误转换。功能接口在 `src/features/<业务>/api/` 中声明自己的请求、响应类型与路径。

私有照片上传通过 `apiFetch` 发送原始 `File` 或 `Blob` 并接收 JSON。图像下载使用 `apiFetchBlob`，复用 Bearer、取消和错误处理。页面在离开或切换钱包时释放用于预览的对象 URL。
