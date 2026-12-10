let cached: boolean | null = null;
export const isAppleWebKit = (): boolean => {
  if (cached !== null) return cached;
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  cached = /AppleWebKit\//.test(ua) && !/(Chrome|Chromium|Edg|OPR|SamsungBrowser)\/|Android/.test(ua);
  return cached;
};
export const writeBlur = (element: HTMLElement, px: number, holdLayer = false) => {
  const on = px > 0.01;
  element.style.filter = on ? `blur(${px.toFixed(2)}px)` : "none";
  if (isAppleWebKit()) element.style.willChange = on || holdLayer ? "filter" : "auto";
};
