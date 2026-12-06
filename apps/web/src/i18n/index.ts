import { de, type Messages } from './de';

/** All dot-separated paths to string leaves of T, e.g. "nav.today". */
export type MessageKey<T = Messages, Prefix extends string = ''> = {
  [K in keyof T & string]: T[K] extends string
    ? `${Prefix}${K}`
    : MessageKey<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type MessageParams = Record<string, string | number>;

const numberFormat = new Intl.NumberFormat('de-DE');

function lookup(key: string): string | undefined {
  let node: unknown = de;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/**
 * Translates a key into German. `{name}` placeholders are replaced by `params`; numbers are
 * formatted with de-DE grouping/decimals. Unknown keys return the key itself (and warn in dev).
 */
export function t(key: MessageKey, params?: MessageParams): string {
  const template = lookup(key);
  if (template === undefined) {
    if (import.meta.env.DEV) console.warn(`[i18n] missing key: ${key}`);
    return key;
  }
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    if (value === undefined) return match;
    return typeof value === 'number' ? numberFormat.format(value) : value;
  });
}

/** Formats a number for display in German (e.g. 1.234,5). */
export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat('de-DE', options).format(value);
}

export { de };
