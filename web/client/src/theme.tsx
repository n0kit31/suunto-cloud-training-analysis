import React, { createContext, useContext, useLayoutEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useLanguage } from './i18n';

type Theme = 'light' | 'dark';
const preference = 'suunto-web-theme';

function storedTheme(): Theme {
  try {
    const stored = localStorage.getItem(preference);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Without browser storage the system setting decides.
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#1f1c1e' : '#ffffff');
}

// Applied while the script loads, so the first paint already uses the saved theme.
applyTheme(storedTheme());

type ThemeState = { theme: Theme; setTheme: (theme: Theme) => void };
const ThemeContext = createContext<ThemeState | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(storedTheme);
  useLayoutEffect(() => applyTheme(theme), [theme]);
  const value = useMemo<ThemeState>(() => ({
    theme,
    setTheme: (next) => {
      setTheme(next);
      try {
        localStorage.setItem(preference, next);
      } catch {
        // The current page still switches theme if browser storage is unavailable.
      }
    },
  }), [theme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const state = useContext(ThemeContext);
  if (!state) throw new Error('The theme provider is missing.');
  return state;
}

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const { t } = useLanguage();
  const dark = theme === 'dark';
  const Icon = dark ? Sun : Moon;
  return <button type="button" className="theme-toggle" aria-label={t('Ciemny motyw')} aria-pressed={dark}
    title={t(dark ? 'Włącz jasny motyw' : 'Włącz ciemny motyw')} onClick={() => setTheme(dark ? 'light' : 'dark')}>
    <Icon size={17} aria-hidden="true" />
  </button>;
}
