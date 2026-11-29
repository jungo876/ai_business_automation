/**
 * Open-redirect protection shared by client and server.
 *
 * Resolve `next` against `origin` and accept it only if it stays on that origin.
 * Rejects tricks browsers normalise into another host, e.g. "//evil.com",
 * "/\evil.com" and "/%09/evil.com" (tab/newline are stripped by URL parsers).
 */
const UNSAFE_CHARS = /[\u0000-\u001f\u007f\\]/;

export function sameOriginPath(next: string | null | undefined, origin: string): string | null {
  if (!next || !next.startsWith("/") || UNSAFE_CHARS.test(next)) return null;
  try {
    const base = new URL(origin);
    const u = new URL(next, base);
    if (u.origin !== base.origin) return null;
    return (u.pathname + u.search + u.hash).slice(0, 300);
  } catch {
    return null;
  }
}
