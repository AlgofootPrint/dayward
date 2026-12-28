export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export type Light = "night" | "day";

/**
 * Night means sealed, day means public. The change sweeps out from `origin`
 * where the browser supports it, and is instant otherwise.
 */
export function setLight(light: Light, origin?: Element | null) {
  const root = document.documentElement;
  if (root.dataset.light === light) return;
  const apply = () => {
    root.dataset.light = light;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", light === "day" ? "#f1f4f6" : "#0b0e17");
  };
  if (!origin || !document.startViewTransition || reducedMotion()) return apply();
  const box = origin.getBoundingClientRect();
  root.style.setProperty("--sweep-x", `${box.left + box.width / 2}px`);
  root.style.setProperty("--sweep-y", `${box.top + box.height / 2}px`);
  root.classList.add("sweeping");
  document
    .startViewTransition(apply)
    .finished.finally(() => root.classList.remove("sweeping"));
}
