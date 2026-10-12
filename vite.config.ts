import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
// Builds ONE self-contained index.html (easy to share, works from a file or any host).
// In development, /api calls go to the Node server (`npm run dev:server`, port 8080).
export default defineConfig({ plugins: [react(), viteSingleFile()], base: "./", build: { target: "es2020", cssCodeSplit: false },
  server: { proxy: { "/api": "http://localhost:8080" } } });
