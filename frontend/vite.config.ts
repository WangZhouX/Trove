import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    // 预构建按需加载的铸造依赖，避免首次准备交易时刷新工作台会话。
    // Prebundle lazy mint dependencies so first transaction preparation does not reload the workbench session.
    include: ["@solana/web3.js", "bs58"],
  },
});
