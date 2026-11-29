import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    // 预构建按需加载的铸造依赖，避免首次准备交易时刷新工作台会话。
    // Prebundle lazy mint dependencies so first transaction preparation does not reload the workbench session.
    include: ["@solana/web3.js", "bs58"],
  },
  server: {
    fs: {
      // 浏览器开发服务器只额外读取仓库内供盲盒预览复用的演示数据。
      // Allow the development server to read the shared demo fixtures used by the blind-box preview.
      allow: [fileURLToPath(new URL(".", import.meta.url)), fileURLToPath(new URL("../demo-data", import.meta.url))],
    },
  },
});
