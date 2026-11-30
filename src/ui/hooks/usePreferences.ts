import { useCallback, useEffect, useState } from 'react';

export type ThemePreference = 'system' | 'dark' | 'light';
export type ContrastPreference = 'system' | 'high' | 'normal';

const THEME_KEY = 'dv.theme';
const CONTRAST_KEY = 'dv.contrast';

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return value !== null && (allowed as readonly string[]).includes(value)
      ? (value as T)
      : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode / blocked storage: preference just won't persist.
  }
}

/** Theme + contrast preference, applied as data attributes on <html> (see index.css). */
export function usePreferences() {
  const [theme, setThemeState] = useState<ThemePreference>(() =>
    read(THEME_KEY, ['system', 'dark', 'light'] as const, 'system'),
  );
  const [contrast, setContrastState] = useState<ContrastPreference>(() =>
    read(CONTRAST_KEY, ['system', 'high', 'normal'] as const, 'system'),
  );

  // The retro design is a single light theme; the stored theme choice is kept only for
  // compatibility and no longer changes the page.
  useEffect(() => {
    document.documentElement.removeAttribute('data-theme');
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    if (contrast === 'system') root.removeAttribute('data-contrast');
    else root.setAttribute('data-contrast', contrast);
  }, [contrast]);

  const setTheme = useCallback((value: ThemePreference) => {
    setThemeState(value);
    write(THEME_KEY, value);
  }, []);
  const setContrast = useCallback((value: ContrastPreference) => {
    setContrastState(value);
    write(CONTRAST_KEY, value);
  }, []);

  return { theme, setTheme, contrast, setContrast };
}
