import React, { lazy, Suspense, useState } from 'react';
import { useTheme } from '@/components/theme-provider';
import useAuthStore from '@/store/useAuthStore';
import LandingNavbar from '@/components/v2/landing/LandingNavbar';
import LandingHero from '@/components/v2/landing/LandingHero';
import LandingBentoGrid from '@/components/v2/landing/LandingBentoGrid';
import LandingFooterContact from '@/components/v2/landing/LandingFooterContact';

const SupportChatPopover = lazy(() => import('@/components/v2/SupportChatPopover'));

export default function LandingV2() {
  const { theme, setTheme } = useTheme();
  const [chatOpen, setChatOpen] = useState(false);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token);
  const hasSession =
    isAuthenticated ||
    Boolean(token || localStorage.getItem('token') || sessionStorage.getItem('token'));

  const isDark =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const handleToggleTheme = () => setTheme(isDark ? 'light' : 'dark');

  return (
    <div className="min-h-screen overflow-x-hidden bg-background text-foreground">
      <LandingNavbar
        hasSession={hasSession}
        isDark={isDark}
        onToggleTheme={handleToggleTheme}
      />
      <main>
        <LandingHero hasSession={hasSession} />
        <LandingBentoGrid />
      </main>
      <LandingFooterContact hasSession={hasSession} />
      <Suspense fallback={null}>
        <SupportChatPopover
          mode="visitor"
          pathname="/"
          open={chatOpen}
          onOpenChange={setChatOpen}
        />
      </Suspense>
    </div>
  );
}
