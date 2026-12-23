/** Reads a design's inputs and rebuilds it with solidcraft-cli. Design files are never written. */
import { readdirSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { FORMATS, type Format, type Input } from "../shared/types";
import { describe, explain, expressions, InputError, type Parameter, type Rule } from "./inputs";

export class NotFound extends Error {}

export interface Options {
  folder: string;
  cli: string;
  /** Seconds per rebuild. */
  timeout?: number;
  allParams?: boolean;
}

interface Inspection {
  stamp: number;
  parameters: Parameter[];
  rules: Rule[];
}

export class Designs {
  readonly folder: string;
  readonly cli: string;
  readonly timeout: number;
  readonly allParams: boolean;
  #cache = new Map<string, Inspection>();

  constructor({ folder, cli, timeout = 60, allParams = false }: Options) {
    this.folder = path.resolve(folder);
    this.cli = cli;
    this.timeout = timeout;
    this.allParams = allParams;
  }

  /** The .sc files in the folder. Nothing outside it can be named. */
  paths(): Map<string, string> {
    const found = new Map<string, string>();
    for (const file of readdirSync(this.folder).sort()) {
      const full = path.join(this.folder, file);
      if (file.endsWith(".sc") && statSync(full, { throwIfNoEntry: false })?.isFile()) {
        found.set(file.slice(0, -3), full);
      }
    }
    return found;
  }

  #path(design: string): string {
    const found = this.paths().get(design);
    if (!found) throw new NotFound(`no such design: ${design}`);
    return found;
  }

  async #run(dir: string, design: string, steps: object[], args: string[]) {
    const script = path.join(dir, "steps.json");
    await Bun.write(script, JSON.stringify(steps));
    const child = Bun.spawn([this.cli, "run", script, "--in", design, ...args], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
      timeout: this.timeout * 1000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (child.signalCode === "SIGKILL") throw new InputError(`the rebuild took longer than ${this.timeout} seconds`);
    const lines = stderr.split("\n");
    const warnings = lines.filter((line) => line.includes("warning:"));
    if (warnings.length) console.warn(warnings.join("\n"));
    const errors = lines.filter((line) => !line.includes("warning:")).join("\n").trim();
    return { code, stdout, errors };
  }

  async #inTemp<T>(work: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(path.join(tmpdir(), "configurator-"));
    try {
      return await work(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async #inspect(design: string): Promise<Inspection> {
    const file = this.#path(design);
    const stamp = statSync(file).mtimeMs;
    const cached = this.#cache.get(design);
    if (cached?.stamp === stamp) return cached;
    const steps = [{ command: "parameters.list", params: {} }, { command: "config.rules", params: {} }];
    const done = await this.#inTemp((dir) => this.#run(dir, file, steps, ["--results"]));
    if (done.code !== 0) throw new Error(`cannot read ${path.basename(file)}: ${done.errors}`);
    const [listed, ruled] = JSON.parse(done.stdout) as [{ parameters: Parameter[] }, { rules: Rule[] }];
    const inspection = { stamp, parameters: listed.parameters, rules: ruled.rules };
    this.#cache.set(design, inspection);
    return inspection;
  }

  async inputs(design: string): Promise<Input[]> {
    const { parameters, rules } = await this.#inspect(design);
    return describe(parameters, rules, this.allParams);
  }

  /** The rebuilt design as bytes. */
  async build(design: string, values: unknown, format: unknown): Promise<Uint8Array<ArrayBuffer>> {
    if (typeof format !== "string" || !Object.hasOwn(FORMATS, format)) {
      throw new InputError(`format must be one of ${Object.keys(FORMATS).join(", ")}`);
    }
    const { parameters, rules } = await this.#inspect(design);
    const changes = expressions(describe(parameters, rules, this.allParams), values);
    const steps = Object.keys(changes).length ? [{ command: "parameters.change", params: { changes } }] : [];
    const file = this.#path(design);
    return this.#inTemp(async (dir) => {
      const out = path.join(dir, `model.${format as Format}`);
      const done = await this.#run(dir, file, steps, ["--out", out, "--quiet"]);
      if (done.code !== 0 || !(await Bun.file(out).exists())) {
        throw new InputError(explain(done.errors || "the rebuild failed", parameters, rules));
      }
      return Bun.file(out).bytes();
    });
  }
}
