import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "/app/",
  test: {
    // Playwright owns e2e/*.spec.js; vitest must not try to run them.
    exclude: ["e2e/**", "node_modules/**"],
  },
  build: {
    outDir: "../static/app",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/participation": "http://localhost:8080",
      "/identity": "http://localhost:8080",
      "/profile": "http://localhost:8080",
      "/journal": "http://localhost:8080",
      "/privacy": "http://localhost:8080",
      "/community": "http://localhost:8080",
      "/reporting.js": "http://localhost:8080",
      "/account-page.js": "http://localhost:8080",
      "/avatars.js": "http://localhost:8080",
      "/account.css": "http://localhost:8080",
      "/contributions.js": "http://localhost:8080",
      "/world":  "http://localhost:8080",
      "/node":   "http://localhost:8080",
      "/image":  "http://localhost:8080",
      "/speech": "http://localhost:8080",
      "/speak":  "http://localhost:8080",
      "/puzzle": "http://localhost:8080",
      "/wayback": "http://localhost:8080",
      "/agent":  "http://localhost:8080",
      "/health": "http://localhost:8080",
      "/ws":     { target: "ws://localhost:8080", ws: true },
    },
  },
});
