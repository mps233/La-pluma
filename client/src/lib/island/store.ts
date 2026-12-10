import type { IslandClock } from "./clock";
import type { IslandMotion } from "./motion";
import type { Activity, ActivityContent, ActivityHandle, ActivityUpdate, ExpandReason, IslandApi, IslandPresentation, PresentationKind } from "./types";
export type PressTarget = "pill" | "bubble";
export interface IslandSnapshot {
  activities: readonly Activity[]; expanded: { id: string; reason: ExpandReason } | null;
  changeId: number; changedAt: number; instant: boolean; pressed: PressTarget | null; joining: number | null;
  front: Readonly<Record<string, string>>; handoff: string | null;
}
export interface IslandScene { presentation: IslandPresentation; contentKey: string; label: string; primary: Activity | null; detached: Activity | null; }
const byPriority = (a: Activity, b: Activity) => b.priority - a.priority || a.order - b.order;
const keyOf = (a: Activity) => (a.revision > 0 ? `${a.id}#${a.revision}` : a.id);
const isShown = (s: Pick<IslandSnapshot, "activities" | "front" | "handoff">, a: Activity) => {
  if (a.group === null) return true;
  if (s.handoff === a.group) return false;
  const members = s.activities.filter((m) => m.group === a.group), fwd = s.front[a.group];
  const shown = fwd !== undefined && members.some((m) => m.id === fwd) ? fwd : members.reduce<Activity | null>((f, m) => (f === null || m.order < f.order ? m : f), null)?.id ?? null;
  return shown === a.id;
};
export const deriveScene = (s: IslandSnapshot): IslandScene => {
  const [first, second] = s.activities.filter((a) => isShown(s, a));
  const expanded = s.expanded ? s.activities.find((a) => a.id === s.expanded?.id) : undefined;
  if (expanded) return { presentation: { kind: "expanded", ...expanded.content.expanded }, contentKey: `expanded:${keyOf(expanded)}`, label: expanded.label, primary: expanded, detached: null };
  if (!first) return { presentation: { kind: "idle" }, contentKey: "idle", label: "", primary: null, detached: null };
  if (!second) return { presentation: { kind: "compact", ...first.content.compact }, contentKey: `compact:${keyOf(first)}`, label: first.label, primary: first, detached: null };
  const min = (c: ActivityContent) => c.minimal ?? c.compact?.leading ?? null;
  return {
    presentation: { kind: "minimal", attached: min(first.content), detached: min(second.content), split: { attached: first.content.compact ?? {}, detached: second.content.compact ?? {} } },
    contentKey: `minimal:${keyOf(first)}:${keyOf(second)}`, label: `${first.label}, ${second.label}`, primary: first, detached: second,
  };
};
const mergeContent = (c: ActivityContent, u: ActivityUpdate): ActivityContent => ({
  compact: u.compact ? { ...c.compact, ...u.compact } : c.compact,
  minimal: "minimal" in u ? u.minimal : c.minimal,
  expanded: u.expanded ? { ...c.expanded, ...u.expanded } : c.expanded,
});
export interface IslandStore {
  getSnapshot(): IslandSnapshot; subscribe(listener: () => void): () => void; api: IslandApi;
  instantly(change: () => void): void; reset(): void; press(target: PressTarget): void; release(options?: { cancel?: boolean }): void;
}
export const createIslandStore = (options: { clock: IslandClock; motion: () => IslandMotion }): IslandStore => {
  const { clock } = options;
  let snapshot: IslandSnapshot = { activities: [], expanded: null, changeId: 0, changedAt: clock.now(), instant: false, pressed: null, joining: null, front: {}, handoff: null };
  let pressTimers: (() => void)[] = [], nextOrder = 0, instant = false;
  const alertTimers: (() => void)[] = [];
  let holding: { target: PressTarget; at: number; long: boolean; activityId: string | null } | null = null;
  const pendingContent = new Map<string, () => void>(), listeners = new Set<() => void>();
  const clear = (list: (() => void)[]) => { for (const fn of list) fn(); list.length = 0; };
  const commit = (next: Omit<IslandSnapshot, "changeId" | "changedAt" | "instant">, at = clock.now()) => {
    const before = deriveScene(snapshot);
    const draft: IslandSnapshot = { ...next, changeId: snapshot.changeId, changedAt: snapshot.changedAt, instant: snapshot.instant };
    snapshot = before.contentKey !== deriveScene(draft).contentKey || instant ? { ...draft, changeId: snapshot.changeId + 1, changedAt: at, instant } : draft;
    for (const fn of [...listeners]) fn();
  };
  const returnAt = (id: string, at: number) => {
    alertTimers.push(clock.at(at, (due) => { if (snapshot.expanded?.id === id && snapshot.expanded.reason === "alert") commit({ ...snapshot, expanded: null }, due); }));
  };
  const alert = (id: string, fromIdle = false): number => {
    clear(alertTimers);
    const m = options.motion(), now = clock.now(), act = snapshot.activities.find((a) => a.id === id), group = act?.group ?? null;
    if (!act || group === null || isShown(snapshot, act)) {
      commit({ ...snapshot, expanded: { id, reason: "alert" }, handoff: null });
      returnAt(id, now + (fromIdle ? (m.alertHoldIdle ?? m.alertHold) : m.alertHold) * 1000);
      return now;
    }
    commit({ ...snapshot, expanded: null, handoff: group, front: { ...snapshot.front, [group]: id } });
    const expandAt = now + m.group.handoff * 1000;
    alertTimers.push(clock.at(expandAt, (due) => {
      if (snapshot.handoff === group && snapshot.activities.some((a) => a.id === id)) commit({ ...snapshot, handoff: null, expanded: { id, reason: "alert" } }, due);
    }));
    returnAt(id, now + m.group.window * 1000);
    return expandAt;
  };
  const handle = (id: string): ActivityHandle => ({ id, update: (u) => api.update(id, u), end: () => api.end(id) });
  const api: IslandApi = {
    start(start) {
      if (snapshot.activities.some((a) => a.id === start.id)) { api.update(start.id, start); return handle(start.id); }
      const act: Activity = {
        id: start.id, label: start.label ?? start.id, priority: start.priority ?? 0, order: nextOrder++,
        content: { compact: start.compact, minimal: start.minimal, expanded: start.expanded },
        onPress: start.onPress ?? null, revision: 0, group: start.group ?? null,
      };
      const idle = snapshot.activities.length === 0;
      commit({ ...snapshot, activities: [...snapshot.activities, act].sort(byPriority) });
      if (start.alert) alert(start.id, idle);
      return handle(start.id);
    },
    update(id, u) {
      pendingContent.get(id)?.();
      const found = snapshot.activities.find((a) => a.id === id);
      if (!found) return;
      const next: Activity = {
        ...found, label: u.label ?? found.label, priority: u.priority ?? found.priority,
        onPress: "onPress" in u ? (u.onPress ?? null) : found.onPress, content: mergeContent(found.content, u),
        revision: u.transition === "crossfade" ? found.revision + 1 : found.revision,
      };
      const replace = (act: Activity) => commit({ ...snapshot, activities: snapshot.activities.map((a) => (a.id === id ? act : a)).sort(byPriority) });
      const delay = options.motion().alertContentDelay;
      if (u.alert && (u.compact !== undefined || u.expanded !== undefined || "minimal" in u) && delay > 0 && snapshot.expanded?.id !== id && isShown(snapshot, found)) {
        replace({ ...next, content: found.content, revision: found.revision });
        const expandAt = alert(id);
        const applyUpdate = (due?: number) => {
          pendingContent.delete(id);
          const cur = snapshot.activities.find((a) => a.id === id);
          if (cur) commit({ ...snapshot, activities: snapshot.activities.map((a) => (a.id === id ? { ...cur, content: mergeContent(cur.content, u), revision: next.revision } : a)) }, due);
        };
        const cancel = clock.at(expandAt + delay * 1000, applyUpdate);
        pendingContent.set(id, () => { cancel(); applyUpdate(); });
        return;
      }
      replace(next);
      if (u.alert) alert(id);
    },
    end(id) {
      pendingContent.get(id)?.();
      const ending = snapshot.activities.find((a) => a.id === id);
      if (!ending) return;
      const wasExpanded = snapshot.expanded?.id === id;
      const handingTo = ending.group !== null && snapshot.handoff === ending.group && snapshot.front[ending.group] === id;
      if (wasExpanded || handingTo) clear(alertTimers);
      const front = Object.fromEntries(Object.entries(snapshot.front).filter(([, fwd]) => fwd !== id));
      commit({ ...snapshot, activities: snapshot.activities.filter((a) => a.id !== id), expanded: wasExpanded ? null : snapshot.expanded, front, handoff: handingTo ? null : snapshot.handoff });
    },
    expand(id) {
      const target = id ?? snapshot.activities.find((a) => isShown(snapshot, a))?.id;
      const act = snapshot.activities.find((a) => a.id === target);
      if (!target || !act) return;
      clear(alertTimers);
      commit({ ...snapshot, expanded: { id: target, reason: "user" }, front: act.group === null ? snapshot.front : { ...snapshot.front, [act.group]: act.id }, handoff: null });
    },
    collapse() { if (snapshot.expanded) { clear(alertTimers); commit({ ...snapshot, expanded: null }); } },
    get activities() { return snapshot.activities; },
    get presentation(): PresentationKind { return deriveScene(snapshot).presentation.kind; },
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    api,
    instantly(change) { instant = true; try { change(); } finally { instant = false; } },
    press(target) {
      const scene = deriveScene(snapshot), act = target === "bubble" ? scene.detached : scene.primary;
      if (target === "bubble" && !act) return;
      clear(pressTimers);
      const m = options.motion(), at = clock.now();
      holding = { target, at, long: false, activityId: act?.id ?? null };
      if (scene.presentation.kind === "expanded") return;
      commit({ ...snapshot, pressed: target, joining: null });
      if (!act) {
        pressTimers.push(clock.at(at + m.press.holdReturn * 1000, (due) => { if (snapshot.pressed) commit({ ...snapshot, pressed: null }, due); }));
        return;
      }
      const longPress = target === "bubble" ? (m.longPressBubble ?? m.longPress) : m.longPress;
      pressTimers.push(
        clock.at(at + m.press.decide * 1000, () => {
          if (holding?.target !== target || holding.at !== at) return;
          holding.long = true;
          if (target === "bubble") commit({ ...snapshot, joining: at + longPress * 1000 });
        }),
        clock.at(at + longPress * 1000, (due) => {
          if (!holding || holding.at !== at || !holding.long) return;
          holding = null; pressTimers = []; clear(alertTimers);
          commit({ ...snapshot, pressed: null, joining: null, expanded: { id: act.id, reason: "user" } }, due);
        }),
      );
    },
    release(rel) {
      const press = holding;
      if (!press) return;
      const m = options.motion(), now = clock.now();
      if (press.long && !rel?.cancel) return;
      holding = null; clear(pressTimers);
      if (snapshot.joining !== null) commit({ ...snapshot, joining: null });
      if (snapshot.pressed) {
        const back = press.activityId ? Math.max(press.at + m.press.tapReturn * 1000, now + (m.press.releaseReturn ?? 0) * 1000) : press.at + (m.press.idleTapReturn ?? m.press.tapReturn) * 1000;
        if (back > now) pressTimers.push(clock.at(back, (due) => { if (snapshot.pressed && !holding) commit({ ...snapshot, pressed: null }, due); }));
        else commit({ ...snapshot, pressed: null });
      }
      if (!rel?.cancel && press.activityId) snapshot.activities.find((a) => a.id === press.activityId)?.onPress?.();
    },
    reset() {
      clear(alertTimers); instant = true;
      try {
        clear(pressTimers); holding = null;
        for (const apply of [...pendingContent.values()]) apply();
        pendingContent.clear();
        commit({ activities: [], expanded: null, pressed: null, joining: null, front: {}, handoff: null });
      } finally { instant = false; }
    },
  };
};
