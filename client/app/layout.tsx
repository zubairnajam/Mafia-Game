import type { Metadata, Viewport } from 'next';
import { DM_Sans, Playfair_Display, Rye, Special_Elite } from 'next/font/google';
import './globals.css';

// next/font self-hosts the fonts at build time: no render-blocking request to Google.
const display = Playfair_Display({
  variable: '--font-display',
  subsets: ['latin'],
  weight: ['700', '900'],
  style: ['normal', 'italic'],
  display: 'swap',
});
const body = DM_Sans({
  variable: '--font-body',
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
});

// Vintage trading-card lettering: embossed title + typewriter plaque
const banner = Rye({ variable: '--font-banner', subsets: ['latin'], weight: '400', display: 'swap' });
const plaque = Special_Elite({ variable: '--font-plaque', subsets: ['latin'], weight: '400', display: 'swap' });

export const metadata: Metadata = {
  title: 'Mafia — A Game of Deception & Trust',
  description: 'Real-time multiplayer Mafia. Create a room, share the code, find the killers.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg', apple: '/icon.svg' },
  appleWebApp: { capable: true, title: 'Mafia', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content', // keep the chat box above the on-screen keyboard
  themeColor: '#07060a',
};

const SW_REGISTER = `
if ('serviceWorker' in navigator && location.hostname !== 'localhost') {
  window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${banner.variable} ${plaque.variable}`}>
      <body>
        {children}
        <script dangerouslySetInnerHTML={{ __html: SW_REGISTER }} />
      </body>
    </html>
  );
}
