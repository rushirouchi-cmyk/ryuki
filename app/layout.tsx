import type { ReactNode } from 'react';
import '../src/ui/styles.css';

export const metadata = { title: '採用KPI管理' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
