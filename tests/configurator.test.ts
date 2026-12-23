import { afterAll, beforeAll, describe as group, expect, test } from "bun:test";
import path from "node:path";
import { Designs } from "../src/server/designs";
import { describe, expressions, InputError, literal, type Parameter, type Rule } from "../src/server/inputs";
import { serve } from "../src/server/serve";

const examples = path.join(import.meta.dir, "..", "examples");
const cli = Bun.which(process.env.SOLIDCRAFT_CLI ?? "solidcraft-cli");

const param = (name: string, expression: string, unit = "mm", extra: Partial<Parameter> = {}): Parameter => ({
  name,
  expression,
  unit,
  source: "user",
  uses: [],
  favorite: false,
  comment: "",
  ...extra,
});

group("inputs", () => {
  test("only literal values are inputs", () => {
    const found = describe(
      [param("a", "5 mm"), param("b", "a*2", "mm", { uses: ["a"] }), param("c", "sqrt(4 mm)"), param("t", "HI", "text")],
      [],
      true,
    );
    expect(found.map((i) => i.name)).toEqual(["a", "t"]);
  });

  test("only starred unless all params", () => {
    const parameters = [param("a", "5 mm"), param("b", "1 mm", "mm", { favorite: true })];
    expect(describe(parameters, []).map((i) => i.name)).toEqual(["b"]);
    expect(describe(parameters, [], true).map((i) => i.name)).toEqual(["a", "b"]);
  });

  test("formula bound is reported, not applied", () => {
    const rule: Rule = {
      id: "r",
      condition: { type: "always" },
      effect: { type: "parameter_range", parameter: "a", minimum: "low", maximum: "9 mm" },
    };
    const [input] = describe([param("a", "5 mm")], [rule], true);
    expect([input?.min_expression, input?.min, input?.max]).toEqual(["low", undefined, 9]);
  });

  test("literal rejects other units and formulas", () => {
    expect(literal("-.5 mm", "mm")).toBe(-0.5);
    expect(literal("1 in", "mm")).toBeNull();
    expect(literal("2*3", "")).toBeNull();
  });

  test("values cannot carry formulas", () => {
    const inputs = describe([param("a", "5 mm"), param("t", "HI", "text")], [], true);
    expect(expressions(inputs, { a: 0.0000001, t: "a*2" })).toEqual({ a: "0 mm", t: "a*2" });
    expect(expressions(inputs, { a: 100 })).toEqual({ a: "100 mm" });
    const bad = [{ a: "a*2" }, { a: true }, { a: NaN }, { a: Infinity }, { zz: 1 }, { constructor: 1 }, { t: "x\ny" }, { t: " " }, []];
    for (const values of bad) expect(() => expressions(inputs, values)).toThrow(InputError);
  });
});

group.skipIf(!cli)("server (set SOLIDCRAFT_CLI)", () => {
  let server: ReturnType<typeof serve>;
  beforeAll(() => {
    server = serve({ designs: new Designs({ folder: examples, cli: cli! }), hostname: "127.0.0.1", port: 0, jobs: 2 });
  });
  afterAll(() => server.stop(true));

  const get = (url: string) => fetch(new URL(url, server.url));
  const post = (values: unknown, format = "stl", type = "application/json") =>
    fetch(new URL("/api/designs/name-plate/build", server.url), {
      method: "POST",
      headers: { "Content-Type": type },
      body: JSON.stringify({ values, format }),
    });

  test("lists starred inputs with their rules", async () => {
    const { parameters } = (await (await get("/api/designs/name-plate")).json()) as { parameters: any[] };
    expect(parameters.map((p) => p.name).sort()).toEqual(["hole_d", "width"]);
    expect(parameters.find((p) => p.name === "width")).toMatchObject({ min: 20, max: 80 });
    expect(parameters.find((p) => p.name === "hole_d").choices).toEqual([3, 4, 5]);
  });

  test("values change the model and leave the file alone", async () => {
    const file = Bun.file(path.join(examples, "name-plate.sc"));
    const saved = await file.bytes();
    const [plain, wide] = await Promise.all([post({}), post({ width: 60 })]);
    expect([plain.status, wide.status]).toEqual([200, 200]);
    expect(await plain.bytes()).not.toEqual(await wide.bytes());
    expect(await file.bytes()).toEqual(saved);
  });

  test("builds every format", async () => {
    for (const [format, magic] of [["3mf", "PK"], ["step", "ISO-10303-21"]] as const) {
      const response = await post({}, format);
      expect(response.status).toBe(200);
      expect((await response.text()).startsWith(magic)).toBeTrue();
    }
  });

  test("design rules are enforced", async () => {
    const response = await post({ width: 200 });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toContain("width must be between 20 mm and 80 mm");
  });

  test("unstarred needs all params", async () => {
    expect((await post({ depth: 20 })).status).toBe(400);
    const opened = new Designs({ folder: examples, cli: cli!, allParams: true });
    expect((await opened.inputs("name-plate")).map((p) => p.name)).toContain("depth");
    expect((await opened.build("name-plate", { depth: 20 }, "stl")).length).toBeGreaterThan(0);
  });

  test("refusals", async () => {
    expect((await post({}, "exe")).status).toBe(400);
    expect((await post({}, "stl", "text/plain")).status).toBe(400);
    expect((await post({ width: "9".repeat(70_000) })).status).toBe(413);
    expect((await get("/api/designs/..%2Fname-plate")).status).toBe(404);
    expect((await get("/api/designs/constructor")).status).toBe(404);
    expect((await get("/%2e%2e/package.json")).status).toBe(404);
  });
});
