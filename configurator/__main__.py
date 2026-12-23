import argparse
import json
import logging
import os
import pathlib
import shutil
import threading
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote, urlsplit

from .cad import FORMATS, Busy, Designs, InputError

STATIC = pathlib.Path(__file__).parent / "static"
MAX_BODY = 64 * 1024


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}
    timeout = 30
    designs: Designs
    slots: threading.BoundedSemaphore

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def parts(self):
        return [unquote(p) for p in urlsplit(self.path).path.split("/") if p]

    def send(self, status, body, content_type, headers=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for header in headers:
            self.send_header(*header)
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, data, status=HTTPStatus.OK):
        self.send(status, json.dumps(data).encode(), "application/json")

    def guard(self, action):
        try:
            action()
        except InputError as e:
            self.send_json({"error": str(e)}, HTTPStatus.BAD_REQUEST)
        except LookupError as e:
            self.send_json({"error": str(e)}, HTTPStatus.NOT_FOUND)
        except Busy:
            self.send_json({"error": "the server is busy, try again"}, HTTPStatus.SERVICE_UNAVAILABLE)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            logging.getLogger("configurator").exception("request failed")
            self.send_json({"error": "server error"}, HTTPStatus.INTERNAL_SERVER_ERROR)

    def limited(self, work):
        """Run CLI work, at most --jobs at once."""
        if not self.slots.acquire(timeout=self.designs.timeout):
            raise Busy
        try:
            return work()
        finally:
            self.slots.release()

    def do_GET(self):
        parts = self.parts()
        if parts[:1] != ["api"]:
            return super().do_GET()

        def action():
            if parts == ["api", "designs"]:
                self.send_json([{"id": name} for name in self.designs.paths()])
            elif len(parts) == 3 and parts[1] == "designs":
                inputs = self.limited(lambda: self.designs.inputs(parts[2]))
                self.send_json({"id": parts[2], "parameters": inputs})
            else:
                raise LookupError("not found")

        self.guard(action)

    def do_POST(self):
        parts = self.parts()

        def action():
            if len(parts) != 4 or parts[:2] != ["api", "designs"] or parts[3] != "build":
                raise LookupError("not found")
            if self.headers.get_content_type() != "application/json":
                raise InputError("send application/json")
            try:
                length = int(self.headers.get("Content-Length", ""))
                if not 0 <= length <= MAX_BODY:
                    raise ValueError
                body = json.loads(self.rfile.read(length))
                values, fmt = body.get("values", {}), body.get("format", "3mf")
                if not isinstance(fmt, str):
                    raise ValueError
            except (ValueError, AttributeError, RecursionError):
                raise InputError("the body must be a JSON object, up to 64 KiB") from None
            data = self.limited(lambda: self.designs.build(parts[2], values, fmt))
            filename = quote(f"{parts[2]}.{fmt}")
            self.send(HTTPStatus.OK, data, FORMATS[fmt],
                      [("Content-Disposition", f"attachment; filename*=UTF-8''{filename}")])

        self.guard(action)

    def list_directory(self, path):
        self.send_error(HTTPStatus.NOT_FOUND)


def server(designs, host, port, jobs):
    handler = type("BoundHandler", (Handler,), {"designs": designs, "slots": threading.BoundedSemaphore(jobs)})
    return ThreadingHTTPServer((host, port), handler)


def main():
    env = os.environ.get
    ap = argparse.ArgumentParser(prog="python3 -m configurator", description=__doc__)
    ap.add_argument("--designs", default=env("CONFIGURATOR_DESIGNS"), help="folder of .sc files")
    ap.add_argument("--host", default=env("CONFIGURATOR_HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=env("CONFIGURATOR_PORT", "8000"))
    ap.add_argument("--cli", default=env("SOLIDCRAFT_CLI", "solidcraft-cli"), help="path to solidcraft-cli")
    ap.add_argument("--jobs", type=int, default=env("CONFIGURATOR_JOBS", "2"), help="rebuilds run at once")
    ap.add_argument("--timeout", type=int, default=env("CONFIGURATOR_TIMEOUT", "60"), help="seconds per rebuild")
    ap.add_argument("--all-params", action="store_true", default=env("CONFIGURATOR_ALL_PARAMS") == "1",
                    help="let users set unstarred parameters too")
    args = ap.parse_args()
    if not args.designs or not os.path.isdir(args.designs):
        ap.error("--designs must name a folder")
    cli = shutil.which(args.cli)
    if not cli:
        ap.error(f"cannot find {args.cli}: set --cli or SOLIDCRAFT_CLI")
    if args.jobs < 1:
        ap.error("--jobs must be at least 1")
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    httpd = server(Designs(args.designs, os.path.abspath(cli), args.timeout, args.all_params), args.host, args.port, args.jobs)
    print(f"http://{args.host}:{httpd.server_port}/", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
