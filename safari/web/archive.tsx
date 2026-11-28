import { createRoot } from "react-dom/client";
import { SafariArchive } from "../../src/safari/SafariArchive";
import "../../src/safari/mobile.css";

const root = createRoot(document.getElementById("root")!);

async function renderArchive() {
  if (import.meta.env.DEV && new URLSearchParams(location.search).has("demo")) {
    const { seedDemoData } = await import("../../src/data/db");
    await seedDemoData();
  }
  root.render(<SafariArchive />);
}

void renderArchive();
