export const FORMATS = { "3mf": "model/3mf", stl: "model/stl", step: "model/step" } as const;
export type Format = keyof typeof FORMATS;
export const MAX_TEXT = 200;

/** One input of a design, as GET /api/designs/:id returns it. */
export interface Input {
  name: string;
  unit: string;
  comment: string;
  type: "number" | "text" | "choice";
  default: number | string;
  choices?: number[];
  min?: number;
  max?: number;
  /** A limit written as a formula, such as `length_min`. */
  min_expression?: string;
  max_expression?: string;
}

export type Values = Record<string, number | string>;
