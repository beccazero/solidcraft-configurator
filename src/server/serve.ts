import page from "../web/index.html";
import { FORMATS, type Format } from "../shared/types";
import { NotFound, type Designs } from "./designs";
import { InputError } from "./inputs";

const MAX_BODY = 64 * 1024;

class Busy extends Error {}

/** At most `jobs` CLI runs at once. Others wait up to `seconds`. */
function limiter(jobs: number, seconds: number) {
  let free = jobs;
  const queue: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (free > 0) free--;
    else {
      await new Promise<void>((resolve, reject) => {
        const take = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          queue.splice(queue.indexOf(take), 1);
          reject(new Busy());
        }, seconds * 1000);
        queue.push(take);
      });
    }
    try {
      return await work();
    } finally {
      const next = queue.shift();
      if (next) next();
      else free++;
    }
  };
}

const fail = (error: string, status: number) => Response.json({ error }, { status });

function failure(error: unknown): Response {
  if (error instanceof InputError) return fail(error.message, 400);
  if (error instanceof NotFound) return fail(error.message, 404);
  if (error instanceof Busy) return fail("the server is busy, try again", 503);
  console.error(error);
  return fail("server error", 500);
}

export interface ServeOptions {
  designs: Designs;
  hostname: string;
  port: number;
  jobs: number;
  development?: boolean;
}

export function serve({ designs, hostname, port, jobs, development = false }: ServeOptions) {
  const limited = limiter(jobs, designs.timeout);
  return Bun.serve({
    hostname,
    port,
    maxRequestBodySize: MAX_BODY,
    development: development && { hmr: true },
    routes: {
      "/": page,
      "/api/designs": {
        GET: () => {
          try {
            return Response.json([...designs.paths().keys()].map((id) => ({ id })));
          } catch (error) {
            return failure(error);
          }
        },
      },
      "/api/designs/:id": {
        GET: async (request, server) => {
          server.timeout(request, 0); // a rebuild may outlast the idle timeout
          try {
            const { id } = request.params;
            return Response.json({ id, parameters: await limited(() => designs.inputs(id)) });
          } catch (error) {
            return failure(error);
          }
        },
      },
      "/api/designs/:id/build": {
        POST: async (request, server) => {
          try {
            // Requiring this type also stops other sites posting forms here.
            if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
              throw new InputError("send application/json");
            }
            const body: unknown = await request.json().catch(() => null);
            if (typeof body !== "object" || body === null || Array.isArray(body)) {
              throw new InputError("the body must be a JSON object");
            }
            const { values = {}, format = "3mf" } = body as { values?: unknown; format?: unknown };
            server.timeout(request, 0);
            const { id } = request.params;
            const data = await limited(() => designs.build(id, values, format));
            return new Response(data, {
              headers: {
                "Content-Type": FORMATS[format as Format],
                "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${id}.${format}`)}`,
                "Cache-Control": "no-store",
              },
            });
          } catch (error) {
            return failure(error);
          }
        },
      },
    },
    fetch: () => fail("not found", 404),
  });
}
