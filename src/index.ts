import { statSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Designs } from "./server/designs";
import { serve } from "./server/serve";

const HELP = `solidcraft-configurator --designs <folder> [options]

  --designs <folder>  folder of .sc files          CONFIGURATOR_DESIGNS
  --cli <path>        solidcraft-cli               SOLIDCRAFT_CLI
  --host <address>    default 127.0.0.1            CONFIGURATOR_HOST
  --port <number>     default 8000                 CONFIGURATOR_PORT
  --jobs <number>     rebuilds at once, default 2  CONFIGURATOR_JOBS
  --timeout <seconds> per rebuild, default 60      CONFIGURATOR_TIMEOUT
  --all-params        also allow unstarred ones    CONFIGURATOR_ALL_PARAMS=1`;

function stop(message: string): never {
  console.error(`${message}\n\n${HELP}`);
  process.exit(2);
}

function options() {
  try {
    return parseArgs({
      args: Bun.argv.slice(2),
      options: {
        designs: { type: "string" },
        cli: { type: "string" },
        host: { type: "string" },
        port: { type: "string" },
        jobs: { type: "string" },
        timeout: { type: "string" },
        "all-params": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }).values;
  } catch (error) {
    stop((error as Error).message);
  }
}

const args = options();
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

const env = process.env;

function whole(name: string, text: string, min: number, max: number): number {
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < min || value > max) stop(`--${name} must be ${min} to ${max}`);
  return value;
}

const folder = args.designs ?? env.CONFIGURATOR_DESIGNS;
if (!folder || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) stop("--designs must name a folder");
const cliName = args.cli ?? env.SOLIDCRAFT_CLI ?? "solidcraft-cli";
const cli = Bun.which(cliName);
if (!cli) stop(`cannot find ${cliName}: set --cli or SOLIDCRAFT_CLI`);

const server = serve({
  designs: new Designs({
    folder,
    cli: path.resolve(cli),
    timeout: whole("timeout", args.timeout ?? env.CONFIGURATOR_TIMEOUT ?? "60", 1, 3600),
    allParams: args["all-params"] ?? env.CONFIGURATOR_ALL_PARAMS === "1",
  }),
  hostname: args.host ?? env.CONFIGURATOR_HOST ?? "127.0.0.1",
  port: whole("port", args.port ?? env.CONFIGURATOR_PORT ?? "8000", 0, 65535),
  jobs: whole("jobs", args.jobs ?? env.CONFIGURATOR_JOBS ?? "2", 1, 64),
  // `bun --hot` reloads the page while developing. The compiled binary never does.
  development: process.execArgv.includes("--hot"),
});
console.log(server.url.href);
