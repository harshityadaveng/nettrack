import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  base: "./",
  plugins: [react()],
  publicDir: false,
  build: {
    outDir: "dist-widget",
    emptyOutDir: true,
    minify: "esbuild",
    rollupOptions: {
      input: {
        widget: path.resolve(__dirname, "widget.html"),
      },
    },
  },
});
