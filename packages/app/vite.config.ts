import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import rootPackage from "../../package.json" with { type: "json" };

// Tauri loads the dev server on a fixed port (src-tauri/tauri.conf.json → build.devUrl).
export default defineConfig({
  plugins: [react()],
  // Single source of the app version (also used by the installer, see src/version.ts).
  define: { __APP_VERSION__: JSON.stringify(rootPackage.version) },
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
});
