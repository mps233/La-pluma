export type Json = null | boolean | number | string | readonly Json[] | JsonObject;
export type JsonObject = { readonly [key: string]: Json };

export function jsonOf(value: unknown): Json | undefined {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (Array.isArray(value)) {
    const items: Json[] = [];
    for (const each of value) {
      const item = jsonOf(each);
      if (item === undefined) {
        return undefined;
      }
      items.push(item);
    }
    return items;
  }
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const object: Record<string, Json> = {};
    for (const [key, each] of Object.entries(value)) {
      const item = jsonOf(each);
      if (item === undefined) {
        return undefined;
      }
      object[key] = item;
    }
    return object;
  }
  return undefined;
}
