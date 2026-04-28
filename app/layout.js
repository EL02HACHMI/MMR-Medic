import './globals.css';
import { Toaster } from '@/components/ui/sonner';

export const metadata = {
  title: 'MMR-Medic — Diagnose your ruined LP',
  description: 'AI-powered League of Legends MMR diagnostics. Fix your +18/-22 LP gains with data-driven coaching.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-background text-foreground antialiased">
        {children}
        <Toaster richColors position="top-center" />
      </body>
    </html>
  );
}
