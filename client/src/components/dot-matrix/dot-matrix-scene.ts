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
  | "points";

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
  "seed",
  "i",
] as const;

export type SceneRef = (typeof SCENE_REFS)[number];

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
  floor: { of: "value" },
  clamp: { of: "value" },
  ease: { name: "ease", of: "value" },
} as const satisfies Spec;

export const FORM_SPEC = {
  circle: { radius: "value" },
  polyline: { points: "points", width: "value", upTo: "value?" },
  arc: { radius: "value", start: "value", sweep: "value", width: "value" },
  union: { of: "forms" },
  place: { of: "form", x: "value?", y: "value?", angle: "value?", scale: "value?" },
  repeat: { of: "form", count: "number" },
} as const satisfies Spec;

export const FIELD_SPEC = {
  paint: { form: "form", light: "value?", glow: "number?", bold: "number?" },
  light: { value: "value" },
  trail: { of: "field", length: "number?", samples: "number?" },
  brightest: { of: "fields" },
  gain: { of: "field", by: "value" },
  fit: { of: "field" },
  particles: { count: "number", x: "value", y: "value", size: "value", light: "value?" },
  sparkle: { density: "number?", speed: "number?" },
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
