/** プレビュー用（単一HTML）の入口。本番は Next.js の app/ から同じ画面を出す */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { SheetReader } from '../sync/sources';
import App from './App';
import type { SheetWriter } from '../sync/sources';
import { mcpReader, mcpWriter } from './mcpReader';
import { mcpDriveFolder, type DriveFolder } from './mcpDrive';
import { claudeAskJson, type AskJson } from './aiSample';

function Root() {
  const [reader, setReader] = useState<SheetReader | null | undefined>(undefined);
  const [writer, setWriter] = useState<SheetWriter | null>(null);
  const [drive, setDrive] = useState<DriveFolder | null | undefined>(undefined);
  const [ask, setAsk] = useState<AskJson | null | undefined>(undefined);
  useEffect(() => {
    const t = setTimeout(() => { setReader((r: SheetReader | null | undefined) => (r === undefined ? null : r)); setDrive(d => (d === undefined ? null : d)); }, 12000);
    mcpReader().then(r => setReader(() => r)).catch(() => setReader(null));
    mcpWriter().then(w => setWriter(() => w)).catch(() => setWriter(null));
    mcpDriveFolder().then(d => setDrive(d)).catch(() => setDrive(null));
    claudeAskJson().then(a => setAsk(() => a)).catch(() => setAsk(null));
    return () => clearTimeout(t);
  }, []);
  return <App reader={reader} writer={writer} drive={drive} ask={ask} />;
}

createRoot(document.getElementById('root')!).render(<Root />);
