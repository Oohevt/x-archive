import { ArchiveWorkspace } from "./components/ArchiveWorkspace";
import { useArchive } from "./hooks/useArchive";

export default function App() {
  const archive = useArchive();
  return <ArchiveWorkspace {...archive} />;
}
