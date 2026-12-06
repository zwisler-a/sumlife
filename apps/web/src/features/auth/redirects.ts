/** Login path with the current location as `next`, so users return after signing in. */
export function loginRedirect(pathname: string, search: string): string {
  const next = pathname + search;
  return next && next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login';
}

/** Only same-origin app paths are accepted as redirect targets (no open redirects). */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  return next;
}
