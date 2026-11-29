"use client";

/**
 * Full-page navigation. Used deliberately after the session or active business
 * changes (sign-in, sign-out, onboarding, switching business, accepting an invite):
 * a hard load guarantees every server component and cached RSC payload is rebuilt
 * with the new auth cookies, which client-side router navigation does not.
 */
export function hardNavigate(path: string): void {
  window.location.assign(path);
}
