import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
import { fileURLToPath } from "node:url";

// Shared types/logic live in ../shared and are used by both frontend and backend.
const shared = fileURLToPath(new URL("../shared/src/index.ts", import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@starlink/shared": shared } },
  css: { postcss: { plugins: [tailwindcss(), autoprefixer()] } },
  server: { port: 5173, host: true },
});
