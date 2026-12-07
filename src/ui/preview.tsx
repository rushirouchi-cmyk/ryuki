/** プレビュー用（単一HTML）の入口。本番は Next.js の app/ から同じ画面を出す */
import { createRoot } from 'react-dom/client';
import AdsApp from './AdsApp';

createRoot(document.getElementById('root')!).render(<AdsApp />);
