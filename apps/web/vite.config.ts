import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        // 127.0.0.1, not "localhost" - Node resolves "localhost" to the IPv6
        // loopback (::1) first on this machine, but the API only binds
        // IPv4, so the proxy got ECONNREFUSED on every request.
        target: "http://127.0.0.1:4000",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
      // Published landing pages (apps/api/src/modules/pages/publicPagesRoutes.ts)
      // are meant to be shared as clean public URLs with no /api/ prefix, so
      // they get their own proxy entry instead of riding the rewritten /api
      // one - no path rewrite, since the backend route is already /public/...
      "/public": {
        target: "http://127.0.0.1:4000",
        changeOrigin: true,
      },
    },
  },
});
