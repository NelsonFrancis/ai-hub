import { defineConfig, createLogger } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
// Builds ONE self-contained index.html (easy to share, works from a file or any host).
// In development, /api calls go to the Node server on port 8080 (`npm run dev` starts both).

// When the API server is down, Vite prints a long stack trace for every /api request. Print one clear line instead.
const logger = createLogger();
let warned = false;
const logError = logger.error;
logger.error = (msg, opts) => {
  if (msg.includes("http proxy error")) {
    if (!warned) { warned = true; logger.warn("\n  The API server on port 8080 isn't answering — check the [api] lines above for the reason (often MongoDB or .env).\n"); }
    return;
  }
  logError(msg, opts);
};

export default defineConfig({ plugins: [react(), viteSingleFile()], base: "./", build: { target: "es2020", cssCodeSplit: false }, customLogger: logger,
  server: { proxy: { "/api": { target: "http://localhost:8080", configure: proxy => {
    // answer the app with a clear JSON error instead of an empty 500
    proxy.on("error", (_err, _req, res) => {
      const r = res as import("node:http").ServerResponse;
      if (!r.headersSent) { r.writeHead(503, { "Content-Type": "application/json" }); r.end(JSON.stringify({ error: "The API server isn't running. Start it with npm run dev." })); }
    });
  } } } } });
