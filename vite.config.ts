import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileSyncPlugin } from "./server/fileSyncPlugin";

export default defineConfig({
  plugins: [react(), fileSyncPlugin()],
  server: {
    port: 5173,
  },
});
