/** プレビュー用（単一HTML）の入口。本番は Next.js の app/ から同じ画面を出す */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { SheetReader } from '../sync/sources';
import App from './App';
import { mcpReader } from './mcpReader';

function Root() {
  const [reader, setReader] = useState<SheetReader | null | undefined>(undefined);
  useEffect(() => {
    const t = setTimeout(() => setReader((r: SheetReader | null | undefined) => (r === undefined ? null : r)), 12000);
    mcpReader().then(r => setReader(() => r)).catch(() => setReader(null));
    return () => clearTimeout(t);
  }, []);
  return <App reader={reader} />;
}

createRoot(document.getElementById('root')!).render(<Root />);
