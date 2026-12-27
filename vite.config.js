import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const API_PORT = process.env.PORT || 3001;

// ডেভ মোডে Vite (5173) থেকে /api ও /socket.io রিকোয়েস্ট ব্যাকএন্ড (3001) এ পাঠানো হয়।
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": { target: `http://localhost:${API_PORT}`, changeOrigin: true },
      "/socket.io": { target: `http://localhost:${API_PORT}`, ws: true, changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
