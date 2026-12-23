/**
 * Inputs are user parameters whose expression is a plain number or text, and that are
 * marked favorite (starred) in SolidCraft. With allParams, unstarred ones are inputs too.
 */
import { MAX_TEXT, type Input } from "../shared/types";

export interface Parameter {
  name: string;
  expression: string;
  unit: string;
  source: string;
  uses?: string[];
  favorite?: boolean;
  comment?: string | null;
}

export interface Rule {
  id: string;
  name?: string;
  enabled?: boolean;
  condition: { type: string };
  effect: {
    type: string;
    parameter?: string;
    minimum?: string;
    maximum?: string;
    expressions?: string[];
  };
}

/** The request cannot be built. The message is shown to the user. */
export class InputError extends Error {}

const LITERAL = /^\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*(mm|cm|m|in|ft|deg|rad)?\s*$/;
const UNPRINTABLE = /[\p{C}\p{Zl}\p{Zp}]/u;

/** The value of a literal expression in the given unit, else null. */
export function literal(expression: string, unit: string): number | null {
  const match = LITERAL.exec(expression);
  if (!match || (match[2] ?? unit) !== unit) return null;
  return Number(match[1]);
}

/** Turn parameters.list and config.rules replies into the public input list. */
export function describe(parameters: Parameter[], rules: Rule[], allParams = false): Input[] {
  const effects = rules.filter((r) => r.enabled !== false && r.condition.type === "always").map((r) => r.effect);
  const inputs: Input[] = [];
  for (const p of parameters) {
    if (p.source !== "user" || p.uses?.length || !(allParams || p.favorite)) continue;
    const value = p.unit === "text" ? p.expression : literal(p.expression, p.unit);
    if (value === null) continue;
    const input: Input = {
      name: p.name,
      unit: p.unit,
      comment: p.comment ?? "",
      type: p.unit === "text" ? "text" : "number",
      default: value,
    };
    for (const effect of effects) {
      if (effect.parameter !== p.name) continue;
      if (effect.type === "parameter_range") {
        for (const [key, bound] of [["min", effect.minimum], ["max", effect.maximum]] as const) {
          if (bound === undefined) continue;
          const limit = literal(bound, p.unit);
          // A formula moves with other inputs: show it, don't enforce it here.
          if (limit === null) input[`${key}_expression`] = bound;
          else input[key] = limit;
        }
      } else if (effect.type === "allow_parameter_values") {
        const choices = (effect.expressions ?? []).map((e) => literal(e, p.unit));
        if (choices.every((c) => c !== null)) Object.assign(input, { type: "choice", choices });
      }
    }
    inputs.push(input);
  }
  return inputs;
}

/** Validate submitted values and write them as SolidCraft expressions. */
export function expressions(inputs: Input[], values: unknown): Record<string, string> {
  if (typeof values !== "object" || values === null || Array.isArray(values)) {
    throw new InputError("values must be an object");
  }
  const known = new Map(inputs.map((i) => [i.name, i]));
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => {
      const input = known.get(name);
      if (!input) throw new InputError(`unknown parameter: ${name}`);
      if (input.type === "text") {
        if (typeof value !== "string" || [...value].length > MAX_TEXT || UNPRINTABLE.test(value)) {
          throw new InputError(`${name} must be one line of text, up to ${MAX_TEXT} characters`);
        }
        if (!value.trim()) throw new InputError(`${name} cannot be empty`);
        return [name, value];
      }
      if (typeof value !== "number" || !(Math.abs(value) <= 1e9)) {
        throw new InputError(`${name} must be a number`);
      }
      if (input.choices && !input.choices.some((c) => Math.abs(c - value) <= 1e-9 * Math.max(Math.abs(c), Math.abs(value)))) {
        throw new InputError(`${name} must be one of ${input.choices.join(", ")}`);
      }
      const text = value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
      return [name, `${text} ${input.unit}`.trim()];
    }),
  );
}

/** Add the design's own wording to a CLI error: rule limits and parameter comments. */
export function explain(error: string, parameters: Parameter[], rules: Rule[]): string {
  const notes = new Set<string>();
  for (const [, name] of error.matchAll(/`([^`]+)`/g)) {
    for (const r of rules) {
      const e = r.effect;
      if ((name === r.id || name === r.name) && e.type === "parameter_range") {
        notes.add(`${e.parameter} must be between ${e.minimum ?? "-"} and ${e.maximum ?? "-"}`);
      }
    }
    for (const p of parameters) {
      if (p.name === name && p.comment) notes.add(`${name}: ${p.comment}`);
    }
  }
  return [...notes, error].join("\n");
}
