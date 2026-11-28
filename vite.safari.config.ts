import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL("./safari/web", import.meta.url));

export default defineConfig({
  root,
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../../dist-safari",
    emptyOutDir: true,
    target: "safari17",
    rollupOptions: {
      input: {
        popup: fileURLToPath(new URL("./safari/web/popup.html", import.meta.url)),
        archive: fileURLToPath(new URL("./safari/web/archive.html", import.meta.url)),
        background: fileURLToPath(new URL("./safari/web/background.ts", import.meta.url)),
        capture: fileURLToPath(new URL("./safari/web/capture.ts", import.meta.url)),
      },
      output: {
        entryFileNames: (chunk) => chunk.name === "capture" || chunk.name === "background"
          ? `${chunk.name}.js`
          : "assets/[name]-[hash].js",
      },
    },
  },
});
