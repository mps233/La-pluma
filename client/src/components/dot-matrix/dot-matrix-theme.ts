type ThemeWatch = {
  listeners: Set<() => void>;
  observer: MutationObserver | undefined;
  key: string;
  media: MediaQueryList | undefined;
  schemes: WeakMap<Document, Map<string, boolean>>;
};

const THEME_ATTRIBUTES = ["class", "style", "data-color-scheme", "data-theme"];

function themeKey(root: HTMLElement): string {
  return [
    root.className,
    root.dataset.colorScheme,
    root.dataset.theme,
    root.style.colorScheme,
    root.style.color,
  ].join("|");
}

const THEME: ThemeWatch = {
  listeners: new Set(),
  observer: undefined,
  key: "",
  media: undefined,
  schemes: new WeakMap(),
};

function forgetSchemes(): void {
  THEME.schemes = new WeakMap();
}

function notify(): void {
  forgetSchemes();
  for (const listener of THEME.listeners) {
    listener();
  }
}

export function watchTheme(doc: Document, listener: () => void): void {
  THEME.listeners.add(listener);
  if (THEME.observer !== undefined) {
    return;
  }
  const root = doc.documentElement;
  THEME.key = themeKey(root);
  THEME.observer = new MutationObserver(() => {
    const key = themeKey(root);
    if (key !== THEME.key) {
      THEME.key = key;
      notify();
    }
  });
  THEME.observer.observe(doc.documentElement, {
    attributes: true,
    attributeFilter: THEME_ATTRIBUTES,
  });
  THEME.media = doc.defaultView?.matchMedia("(prefers-color-scheme: dark)");
  THEME.media?.addEventListener("change", notify);
}

export function unwatchTheme(listener: () => void): void {
  THEME.listeners.delete(listener);
  if (THEME.listeners.size > 0) {
    return;
  }
  THEME.observer?.disconnect();
  THEME.media?.removeEventListener("change", notify);
  THEME.observer = undefined;
  THEME.media = undefined;
  forgetSchemes();
}

export function darkAt(layer: HTMLElement, scheme: string): boolean {
  const doc = layer.ownerDocument;
  const view = doc.defaultView;
  if (view === null) {
    return false;
  }
  const reads = THEME.schemes.get(doc) ?? new Map<string, boolean>();
  THEME.schemes.set(doc, reads);
  const hit = reads.get(scheme);
  if (hit !== undefined) {
    return hit;
  }
  let dark: boolean;
  if (view.CSS.supports("color", "light-dark(#000, #fff)")) {
    const probe = doc.createElement("span");
    probe.style.display = "none";
    probe.style.color = "light-dark(rgb(0, 0, 0), rgb(255, 255, 255))";
    layer.append(probe);
    dark = view.getComputedStyle(probe).color !== "rgb(0, 0, 0)";
    probe.remove();
  } else {
    dark = view.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  reads.set(scheme, dark);
  return dark;
}
