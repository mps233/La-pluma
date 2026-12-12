import type { EaseName } from "./dot-matrix-ease";
import type { Point } from "./dot-matrix-sdf";


type Kind =
  | "value"
  | "values"
  | "number"
  | "stops"
  | "ease"
  | "ref"
  | "form"
  | "forms"
  | "field"
  | "fields"
  | "points"
  | "string"
  | "boolean"
  | "font"
  | "image"
  | "images";

type Spec = Readonly<Record<string, Readonly<Record<string, Kind | `${Kind}?`>>>>;

export const SCENE_REFS = [
  "t",
  "input",
  "u",
  "v",
  "r",
  "angle",
  "width",
  "height",
  "unit",
  "index",
  "seed",
  "i",
  "count",
  "col",
  "row",
] as const;

export type SceneRef = (typeof SCENE_REFS)[number];

export const SCENE_FONTS = ["5x7", "3x5"] as const;

export type SceneFont = (typeof SCENE_FONTS)[number];

export const VALUE_SPEC = {
  keys: { stops: "stops", ease: "ease?" },
  spin: { turns: "number", offset: "value?" },
  pulse: { low: "value", high: "value", beats: "number?", phase: "value?" },
  ref: { name: "ref" },
  add: { of: "values" },
  mul: { of: "values" },
  min: { of: "values" },
  max: { of: "values" },
  sub: { a: "value", b: "value" },
  div: { a: "value", b: "value" },
  pow: { a: "value", b: "value" },
  mod: { a: "value", b: "value" },
  sin: { of: "value" },
  cos: { of: "value" },
  abs: { of: "value" },
  exp: { of: "value" },
  floor: { of: "value" },
  clamp: { of: "value" },
  hash: { of: "value" },
  mix: { from: "value", to: "value", k: "value" },
  smooth: { from: "value", to: "value", of: "value" },
  ease: { name: "ease", of: "value" },
  noise: { x: "value", y: "value", z: "value", period: "number?" },
} as const satisfies Spec;

export const FORM_SPEC = {
  circle: { radius: "value" },
  box: { w: "value", h: "value", r: "value?" },
  segment: { x1: "value", y1: "value", x2: "value", y2: "value", width: "value" },
  polyline: { points: "points", width: "value", upTo: "value?" },
  dot: { radius: "value", along: "points", at: "value", closed: "boolean?", stretch: "boolean?" },
  arc: { radius: "value", start: "value", sweep: "value", width: "value" },
  polygon: { sides: "number", radius: "value" },
  star: { tips: "number", radius: "value", depth: "value?" },
  cross: { size: "value", width: "value" },
  union: { of: "forms" },
  smoothUnion: { of: "forms", k: "value" },
  subtract: { a: "form", b: "form" },
  morph: { a: "form", b: "form", k: "value" },
  cycle: { of: "forms", hold: "number?" },
  outline: { of: "form", width: "value" },
  place: { of: "form", x: "value?", y: "value?", angle: "value?", scale: "value?" },
  repeat: { of: "form", count: "number" },
} as const satisfies Spec;

export const FIELD_SPEC = {
  paint: { form: "form", light: "value?", glow: "number?", bold: "number?" },
  light: { value: "value" },
  trail: { of: "field", length: "number?", samples: "number?" },
  brightest: { of: "fields" },
  sum: { of: "fields" },
  gain: { of: "field", by: "value" },
  fit: { of: "field" },
  time: { of: "field", speed: "value?", offset: "value?" },
  sequence: { of: "fields", blend: "number?" },
  particles: { count: "number", x: "value", y: "value", size: "value", light: "value?" },
  sparkle: { density: "number?", speed: "number?" },
  text: { text: "string", font: "font?", x: "value?", y: "value?", scroll: "number?" },
  image: { src: "image", invert: "boolean?" },
  frames: { src: "images", invert: "boolean?" },
  life: { seed: "number?", density: "number?", steps: "number?" },
  sand: { seed: "number?", rate: "number?" },
  flock: { seed: "number?", count: "number?" },
  reaction: { seed: "number?", feed: "number?", kill: "number?" },
} as const satisfies Spec;

type KindTypes = {
  value: SceneValue;
  values: readonly SceneValue[];
  number: number;
  stops: readonly (readonly [number, number])[];
  ease: EaseName;
  ref: SceneRef;
  form: SceneForm;
  forms: readonly SceneForm[];
  field: SceneField;
  fields: readonly SceneField[];
  points: readonly Point[];
  string: string;
  boolean: boolean;
  font: SceneFont;
  image: string;
  images: readonly string[];
};

type Required<Params> = {
  readonly [
    Key in keyof Params as Params[Key] extends `${string}?` ? never : Key
  ]: Params[Key] extends keyof KindTypes ? KindTypes[Params[Key]] : never;
};

type Optional<Params> = {
  readonly [
    Key in keyof Params as Params[Key] extends `${string}?` ? Key : never
  ]?: Params[Key] extends `${infer Name extends keyof KindTypes}?` ? KindTypes[Name] : never;
};

type NodeOf<Tag extends string, Table> = {
  [Name in keyof Table]: Readonly<Record<Tag, Name>> &
    Required<Table[Name]> &
    Optional<Table[Name]>;
}[keyof Table];

export type SceneValue = number | NodeOf<"fn", typeof VALUE_SPEC>;
export type SceneForm = NodeOf<"form", typeof FORM_SPEC>;
export type SceneField = NodeOf<"op", typeof FIELD_SPEC>;

export type ScenePattern = Readonly<{
  duration: number;
  once?: boolean;
  most?: number;
  outcome?: "success" | "failure";
  input?: number;
  light: SceneField;
  scale?: SceneField;
  angle?: SceneField;
  tint?: SceneField;
}>;

export const SCENE_FAMILIES = {
  value: { tag: "fn", spec: VALUE_SPEC },
  form: { tag: "form", spec: FORM_SPEC },
  field: { tag: "op", spec: FIELD_SPEC },
} as const;
