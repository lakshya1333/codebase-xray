import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import './globals.css';
import { Analytics } from '@/components/Analytics';

export const metadata: Metadata = {
  title: 'Codebase X-Ray — understand any repository',
  description: 'Turn a public GitHub repository into an interactive architecture map, with execution flows, API routes and a guided walkthrough.',
};
export const viewport: Viewport = { themeColor: '#080a0f' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body>{children}<Analytics /></body>
    </html>
  );
}
