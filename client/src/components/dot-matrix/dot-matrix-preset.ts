import { DOT_MATRIX_DOTS, type DotMatrixDot } from "./dot-matrix-dots";
import { EASE_NAMES } from "./dot-matrix-ease";
import { jsonOf, type Json, type JsonObject } from "./dot-matrix-json";
import {
  DOT_MATRIX_LATTICES,
  type DotMatrixLatticeName,
  type DotMatrixLatticeSpec,
} from "./dot-matrix-lattice";
import { DOT_MATRIX_MORPHS, type DotMatrixMorph } from "./dot-matrix-morph";
import { DOT_MATRIX_PATTERN_NAMES, type DotMatrixPatternName } from "./dot-matrix-patterns";
import { SCENE_FAMILIES, SCENE_FONTS, SCENE_REFS, type ScenePattern } from "./dot-matrix-scene";

export type DotMatrixPreset = Readonly<{
  kind: typeof PRESET_KIND;
  version: typeof PRESET_VERSION;
  name: string;
  description?: string;
  pattern: DotMatrixPatternName | ScenePattern;
  lattice?: DotMatrixLatticeName | DotMatrixLatticeSpec;
  dot?: DotMatrixDot;
  glow?: number;
  floor?: number;
  speed?: number;
  colors?: readonly string[];
  morph?: DotMatrixMorph | "none";
  grid?: number;
}>;

export type DotMatrixLook = Partial<
  Pick<
    DotMatrixPreset,
    "pattern" | "lattice" | "dot" | "glow" | "floor" | "speed" | "colors" | "morph" | "grid"
  >
>;

export const PRESET_KIND = "dot-matrix-preset";
export const PRESET_VERSION = 1;

export type PresetResult =
  | Readonly<{ ok: true; preset: DotMatrixPreset }>
  | Readonly<{ ok: false; problems: readonly string[] }>;

const LIMITS = {
  depth: 40,
  nodes: 4000,
  copies: 64,
  samples: 16,
  inputSteps: 65,
  duration: [100, 30_000],
  sides: 32,
  text: 200,
  imageBytes: 600_000,
  colors: 8,
  lattice: 64,
} as const;

const CAPS: Readonly<Record<string, readonly [number, number]>> = {
  count: [1, LIMITS.copies],
  samples: [1, LIMITS.samples],
  sides: [3, LIMITS.sides],
  tips: [2, LIMITS.sides],
  steps: [1, 64],
};

const COLOR =
  /^(?:#[\da-f]{3,8}|[a-z]{3,20}|(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\([\d\s.,%/+-]{1,80}\))$/iu;

const IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[\d+/=a-z]+$/iu;

type Walk = { problems: string[]; nodes: number };

function isRecord(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumber(value: Json | undefined): value is number {
  return typeof value === "number";
}

function isText(value: Json | undefined): value is string {
  return typeof value === "string";
}

function isList(value: Json | undefined): value is readonly Json[] {
  return Array.isArray(value);
}

function isPairs(value: Json | undefined): boolean {
  return (
    isList(value) &&
    value.length <= 256 &&
    value.every((pair) => {
      return isList(pair) && pair.length === 2 && pair.every(isNumber);
    })
  );
}

function checkKind(
  kind: string,
  value: Json | undefined,
  path: string,
  name: string,
  walk: Walk,
  depth: number,
): void {
  const fail = (what: string) => {
    walk.problems.push(`${path}: ${what}`);
  };
  switch (kind) {
    case "value":
    case "form":
    case "field": {
      checkNode(kind, value, path, walk, depth + 1);
      return;
    }
    case "values":
    case "forms":
    case "fields": {
      if (!isList(value) || value.length === 0 || value.length > LIMITS.copies) {
        fail(`must be a list of 1 to ${LIMITS.copies} nodes`);
        return;
      }
      for (const [index, each] of value.entries()) {
        checkNode(kind.slice(0, -1), each, `${path}[${index}]`, walk, depth + 1);
      }
      return;
    }
    case "number": {
      const [low, high] = Object.hasOwn(CAPS, name) ? (CAPS[name] ?? [-1e6, 1e6]) : [-1e6, 1e6];
      if (!isNumber(value) || value < low || value > high) {
        fail(`must be a number from ${low} to ${high}`);
      }
      return;
    }
    case "stops":
    case "points": {
      if (!isPairs(value)) {
        fail("must be a list of [x, y] number pairs");
      }
      return;
    }
    case "boolean": {
      if (typeof value !== "boolean") {
        fail("must be true or false");
      }
      return;
    }
    case "string": {
      if (typeof value !== "string" || value.length > LIMITS.text) {
        fail(`must be text of at most ${LIMITS.text} characters`);
      }
      return;
    }
    case "ease":
    case "ref":
    case "font": {
      const list: readonly string[] =
        kind === "ease" ? EASE_NAMES : kind === "ref" ? SCENE_REFS : SCENE_FONTS;
      if (typeof value !== "string" || !list.includes(value)) {
        fail(`must be one of ${list.join(", ")}`);
      }
      return;
    }
    case "image":
    case "images": {
      const list: Json | undefined = kind === "image" && value !== undefined ? [value] : value;
      if (
        !isList(list) ||
        list.length === 0 ||
        list.length > 64 ||
        !list.every((each) => {
          return isText(each) && each.length <= LIMITS.imageBytes && IMAGE.test(each);
        })
      ) {
        fail(`must be PNG, JPEG, GIF or WebP data URLs of at most ${LIMITS.imageBytes} characters`);
      }
      return;
    }
    default: {
      fail(`has an unknown parameter kind "${kind}"`);
    }
  }
}

function checkNode(
  family: string,
  node: Json | undefined,
  path: string,
  walk: Walk,
  depth: number,
): void {
  walk.nodes += 1;
  if (depth > LIMITS.depth || walk.nodes > LIMITS.nodes) {
    walk.problems.push(`${path}: the scene is too deep or too large`);
    return;
  }
  if (family === "value" && isNumber(node)) {
    return;
  }
  const entry =
    family === "value"
      ? SCENE_FAMILIES.value
      : family === "form"
        ? SCENE_FAMILIES.form
        : SCENE_FAMILIES.field;
  const params: Readonly<Record<string, Readonly<Record<string, string>>>> = entry.spec;
  const raw = isRecord(node) ? node[entry.tag] : undefined;
  const tag = isText(raw) ? raw : "";
  const spec = Object.hasOwn(params, tag) ? params[tag] : undefined;
  if (!isRecord(node) || spec === undefined) {
    walk.problems.push(
      `${path}: must be a ${family} node with "${entry.tag}" one of ${Object.keys(params).join(", ")}`,
    );
    return;
  }
  for (const key of Object.keys(node)) {
    if (key !== entry.tag && !(key in spec)) {
      walk.problems.push(`${path}.${key}: is not a parameter of "${tag}"`);
    }
  }
  for (const [name, kind] of Object.entries(spec)) {
    const optional = kind.endsWith("?");
    if (node[name] === undefined) {
      if (!optional) {
        walk.problems.push(`${path}.${name}: is missing`);
      }
    } else {
      checkKind(
        optional ? kind.slice(0, -1) : kind,
        node[name],
        `${path}.${name}`,
        name,
        walk,
        depth,
      );
    }
  }
}

function checkScene(scene: Json | undefined, path: string, walk: Walk): void {
  if (!isRecord(scene)) {
    walk.problems.push(`${path}: must be a built-in name or a scene object`);
    return;
  }
  const [low, high] = LIMITS.duration;
  if (!isNumber(scene.duration) || scene.duration < low || scene.duration > high) {
    walk.problems.push(`${path}.duration: must be ${low} to ${high} ms`);
  }
  if (
    scene.input !== undefined &&
    (!isNumber(scene.input) || scene.input < 2 || scene.input > LIMITS.inputSteps)
  ) {
    walk.problems.push(`${path}.input: must be 2 to ${LIMITS.inputSteps} steps`);
  }
  if (
    scene.most !== undefined &&
    (!isNumber(scene.most) || scene.most < 3 || scene.most > LIMITS.lattice)
  ) {
    walk.problems.push(`${path}.most: must be 3 to ${LIMITS.lattice}`);
  }
  if (scene.once !== undefined && typeof scene.once !== "boolean") {
    walk.problems.push(`${path}.once: must be true or false`);
  }
  if (scene.outcome !== undefined && scene.outcome !== "success" && scene.outcome !== "failure") {
    walk.problems.push(`${path}.outcome: must be "success" or "failure"`);
  }
  const known = new Set([
    "duration",
    "once",
    "most",
    "outcome",
    "input",
    "light",
    "scale",
    "angle",
    "tint",
  ]);
  for (const key of Object.keys(scene)) {
    if (!known.has(key)) {
      walk.problems.push(`${path}.${key}: is not a part of a scene`);
    }
  }
  checkNode("field", scene.light, `${path}.light`, walk, 0);
  for (const channel of ["scale", "angle", "tint"] as const) {
    if (scene[channel] !== undefined) {
      checkNode("field", scene[channel], `${path}.${channel}`, walk, 0);
    }
  }
}

function checkLook(input: JsonObject, walk: Walk): void {
  const oneOf = (key: string, list: readonly string[]) => {
    const value = input[key];
    if (value !== undefined && (typeof value !== "string" || !list.includes(value))) {
      walk.problems.push(`$.${key}: must be one of ${list.join(", ")}`);
    }
  };
  oneOf("dot", DOT_MATRIX_DOTS);
  oneOf("morph", [...DOT_MATRIX_MORPHS, "none"]);
  const { lattice, glow, floor, speed, grid, colors } = input;
  if (typeof lattice === "string") {
    oneOf("lattice", DOT_MATRIX_LATTICES);
  } else if (lattice !== undefined) {
    const spec = isRecord(lattice) ? lattice : {};
    const size = (value: Json | undefined) =>
      isNumber(value) && value >= 1 && value <= LIMITS.lattice;
    if (!size(spec.cols) || !size(spec.rows)) {
      walk.problems.push(
        `$.lattice: must be a layout name or { cols, rows } from 1 to ${LIMITS.lattice}`,
      );
    }
  }
  if (glow !== undefined && (!isNumber(glow) || glow < 0 || glow > 1)) {
    walk.problems.push("$.glow: must be 0 to 1");
  }
  if (floor !== undefined && (!isNumber(floor) || floor < 0 || floor > 1)) {
    walk.problems.push("$.floor: must be 0 to 1");
  }
  if (speed !== undefined && (!isNumber(speed) || speed < 0.05 || speed > 10)) {
    walk.problems.push("$.speed: must be 0.05 to 10");
  }
  if (grid !== undefined && (!isNumber(grid) || grid < 1 || grid > LIMITS.lattice)) {
    walk.problems.push(`$.grid: must be 1 to ${LIMITS.lattice}`);
  }
  if (
    colors !== undefined &&
    (!isList(colors) ||
      colors.length === 0 ||
      colors.length > LIMITS.colors ||
      !colors.every((color) => isText(color) && COLOR.test(color)))
  ) {
    walk.problems.push(
      `$.colors: must be 1 to ${LIMITS.colors} plain CSS colors (hex, a name, or rgb()/oklch()…)`,
    );
  }
}

function isPreset(input: Json, walk: Walk): input is JsonObject & DotMatrixPreset {
  if (!isRecord(input) || input.kind !== PRESET_KIND) {
    walk.problems.push(`$.kind: must be "${PRESET_KIND}"`);
    return false;
  }
  if (input.version !== PRESET_VERSION) {
    walk.problems.push(`$.version: must be ${PRESET_VERSION}; this preset is from another version`);
    return false;
  }
  const { name, description, pattern } = input;
  if (typeof name !== "string" || name.length === 0 || name.length > 80) {
    walk.problems.push("$.name: must be text of 1 to 80 characters");
  }
  if (description !== undefined && (typeof description !== "string" || description.length > 400)) {
    walk.problems.push("$.description: must be text of at most 400 characters");
  }
  if (typeof pattern === "string") {
    if (!DOT_MATRIX_PATTERN_NAMES.some((each) => each === pattern)) {
      walk.problems.push(`$.pattern: "${pattern}" is not a built-in pattern`);
    }
  } else {
    checkScene(pattern, "$.pattern", walk);
  }
  checkLook(input, walk);
  for (const key of Object.keys(input)) {
    if (!PRESET_KEYS.has(key)) {
      walk.problems.push(`$.${key}: is not a part of a preset`);
    }
  }
  return walk.problems.length === 0;
}

const PRESET_KEYS = new Set([
  "kind",
  "version",
  "name",
  "description",
  "pattern",
  "lattice",
  "dot",
  "glow",
  "floor",
  "speed",
  "colors",
  "morph",
  "grid",
]);

export function decodePreset(input: unknown): PresetResult {
  let json: Json | undefined;
  try {
    json = jsonOf(input);
  } catch (cause) {
    return {
      ok: false,
      problems: [`$: must be plain JSON (${cause instanceof Error ? cause.message : "a cycle"})`],
    };
  }
  if (json === undefined) {
    return { ok: false, problems: ["$: must be plain JSON"] };
  }
  const walk: Walk = { problems: [], nodes: 0 };
  return isPreset(json, walk) ? { ok: true, preset: json } : { ok: false, problems: walk.problems };
}

export function parsePreset(text: string): PresetResult {
  if (text.length > 2_000_000) {
    return { ok: false, problems: ["$: the preset is larger than 2 MB"] };
  }
  try {
    const json: unknown = JSON.parse(text);
    return decodePreset(json);
  } catch (cause) {
    return {
      ok: false,
      problems: [
        `$: the text is not JSON (${cause instanceof Error ? cause.message : String(cause)})`,
      ],
    };
  }
}

export function encodePreset(preset: DotMatrixPreset): string {
  return `${JSON.stringify(preset, undefined, 2)}\n`;
}
