import type { BlurSkirt } from "./motion";
export const skirtWeight = (skirt: BlurSkirt | undefined, sigma: number, leaving: boolean) => {
  if (!skirt || sigma <= 0) return 0;
  const gain = leaving ? (skirt.exitGain ?? skirt.gain) : skirt.gain, tail = skirt.tail ?? 0;
  return Math.min(skirt.max, Math.max(0, gain * sigma ** (skirt.power ?? 2) - skirt.floor)) * (tail > 0 ? Math.min(1, sigma / tail) : 1);
};
export const skirtDim = (skirt: BlurSkirt | undefined) => (skirt ? Math.min(1, Math.max(0, skirt.dim ?? 1)) : 1);
export const skirtBlur = (skirt: BlurSkirt, scale: number) => Math.min(skirt.width / Math.max(scale, 0.05), skirt.width * 20);
export interface Echo { source: HTMLElement; node: HTMLElement; parts: Map<HTMLElement, HTMLElement>; observer: MutationObserver | null; stale: boolean; used: boolean; }
const isElement = (n: Node | null): n is HTMLElement => n !== null && n.nodeType === 1;
const media = new Set(["VIDEO", "AUDIO", "IFRAME"]);
const strip = (node: HTMLElement) => {
  node.removeAttribute("data-slot"); node.removeAttribute("data-layer"); node.removeAttribute("id");
  for (const child of Array.from(node.childNodes)) {
    if (!isElement(child)) continue;
    if (media.has(child.tagName.toUpperCase())) node.removeChild(child); else strip(child);
  }
};
const pathTo = (root: Node, node: Node): number[] | null => {
  const steps: number[] = [];
  for (let at: Node | null = node; at !== root; at = at.parentNode) {
    const parent: Node | null = at?.parentNode ?? null;
    if (!at || !parent) return null;
    steps.unshift(Array.prototype.indexOf.call(parent.childNodes, at));
  }
  return steps;
};
export class Skirts {
  private echoes = new Map<HTMLElement, Echo>();
  static canCopy = (el: HTMLElement) => typeof el.cloneNode === "function";
  begin() { for (const e of this.echoes.values()) e.used = false; }
  end() { for (const [s, e] of this.echoes) if (!e.used) { this.drop(e); this.echoes.delete(s); } }
  clear() { for (const e of this.echoes.values()) this.drop(e); this.echoes.clear(); }
  echo(source: HTMLElement, parent: HTMLElement, wrap: boolean, parts: readonly HTMLElement[]): Echo | null {
    const was = this.echoes.get(source);
    if (was && !was.stale && was.node.parentNode === parent && parts.every((p) => was.parts.has(p))) { was.used = true; return was; }
    if (was) this.drop(was);
    const copy = source.cloneNode(true);
    if (!isElement(copy)) return null;
    const mapped = new Map<HTMLElement, HTMLElement>([[source, copy]]);
    for (const part of parts) {
      const steps = pathTo(source, part);
      let twin: Node | null = steps ? copy : null;
      if (steps) for (const step of steps) twin = twin?.childNodes[step] ?? null;
      if (isElement(twin)) mapped.set(part, twin);
    }
    strip(copy); copy.setAttribute("aria-hidden", "true"); copy.setAttribute("inert", ""); copy.style.pointerEvents = "none";
    let node = copy;
    if (wrap) {
      node = source.ownerDocument.createElement("div");
      node.setAttribute("aria-hidden", "true");
      Object.assign(node.style, { position: "absolute", inset: "0", pointerEvents: "none" });
      node.appendChild(copy);
    }
    node.setAttribute("data-islandcn-skirt", "");
    Object.assign(node.style, { mixBlendMode: "plus-lighter", willChange: "transform, opacity, filter" });
    parent.appendChild(node);
    const echo: Echo = { source, node, parts: mapped, observer: null, stale: false, used: true };
    if (typeof MutationObserver !== "undefined") {
      echo.observer = new MutationObserver(() => { echo.stale = true; });
      echo.observer.observe(source, { childList: true, characterData: true, subtree: true });
    }
    this.echoes.set(source, echo);
    return echo;
  }
  private drop(e: Echo) { e.observer?.disconnect(); e.node.parentNode?.removeChild(e.node); }
}
