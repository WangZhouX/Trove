# 寄存接口

每个接口文件声明请求、响应和调用方法。创建请求由调用页面生成 UUID，相同提交重试时复用该 UUID。

Each endpoint file defines the request, response, and client call. The page creates a request UUID and reuses it when retrying the same submission.

照片列表和原图按寄存人或库管权限读取。上传接口将一张 JPEG 或 PNG 作为原始请求体发送，响应记录已保存的照片编号和顺序。前端按会话读取照片，后端需要配置 `TROVE_PRIVATE_PHOTO_DIR`，用于保存私有原图。

Photo entries and originals are fetched under depositor or warehouse authorization. Upload one JPEG or PNG as the raw request body and receive its saved ID and position. Viewers fetch each original with the active session. Configure `TROVE_PRIVATE_PHOTO_DIR` on the backend to store private originals.
