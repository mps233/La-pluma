type CoverWatch = {
  listeners: Map<Element, (covered: boolean) => void>;
  observer: MutationObserver | undefined;
  inert: boolean;
};

const COVER: CoverWatch = { listeners: new Map(), observer: undefined, inert: false };

function coveredNow(el: Element, modals: readonly Element[]): boolean {
  return (
    modals.length > 0 &&
    modals.every((modal) => {
      return !modal.contains(el);
    })
  );
}

function openModals(doc: Document): Element[] {
  if (!COVER.inert) {
    return [];
  }
  return [...doc.querySelectorAll('[aria-modal="true"]')].filter((modal) => {
    return modal.getClientRects().length > 0;
  });
}

function check(doc: Document): void {
  COVER.inert = doc.querySelector("[inert]") !== null;
  const modals = openModals(doc);
  for (const [el, listener] of COVER.listeners) {
    listener(coveredNow(el, modals));
  }
}

export function watchCover(el: Element, listener: (covered: boolean) => void): void {
  const doc = el.ownerDocument;
  COVER.listeners.set(el, listener);
  if (COVER.observer === undefined) {
    COVER.observer = new MutationObserver(() => {
      check(doc);
    });
    COVER.observer.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ["inert", "hidden", "aria-modal"],
      subtree: true,
    });
    COVER.inert = doc.querySelector("[inert]") !== null;
  }
  listener(coveredNow(el, openModals(doc)));
}

export function unwatchCover(el: Element): void {
  COVER.listeners.delete(el);
  if (COVER.listeners.size > 0) {
    return;
  }
  COVER.observer?.disconnect();
  COVER.observer = undefined;
  COVER.inert = false;
}
