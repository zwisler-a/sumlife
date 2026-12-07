import { afterEach, describe, expect, it } from 'vitest';
import { applyTheme, effectiveTheme, readThemeChoice, saveThemeChoice } from './theme';

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe('theme (ADR-0073)', () => {
  it('defaults to light', () => {
    expect(readThemeChoice()).toBe('light');
    applyTheme();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute(
      'content',
      '#f4f6f8',
    );
  });

  it('stores the choice and applies dark', () => {
    saveThemeChoice('dark');
    expect(readThemeChoice()).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')).toHaveAttribute(
      'content',
      '#111418',
    );
  });

  it('ignores unknown stored values', () => {
    localStorage.setItem('sumlife.theme', 'neon');
    expect(readThemeChoice()).toBe('light');
  });

  it('system follows prefers-color-scheme', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('dark'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      expect(effectiveTheme('system')).toBe('dark');
    } finally {
      window.matchMedia = original;
    }
  });
});
