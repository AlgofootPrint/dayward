import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
addEventListener("popstate", notify);

export function navigate(to: string) {
  if (to === location.pathname) return;
  history.pushState(null, "", to);
  scrollTo(0, 0);
  notify();
}

export const usePath = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => location.pathname,
  );

/** Client-side navigation for plain left clicks on internal links. */
export function onLinkClick(e: React.MouseEvent<HTMLElement>) {
  const a = (e.target as Element).closest("a");
  if (!a || a.target || a.origin !== location.origin || e.defaultPrevented) return;
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (a.hash && a.pathname === location.pathname) return;
  e.preventDefault();
  navigate(a.pathname);
}
