# solidcraft-configurator

A web page and HTTP API for [SolidCraft](https://github.com/tangency-labs/solidcraft) designs. People set a
design's parameters, preview the result and download 3MF, STL or STEP. They do not get the SolidCraft editor
or the `.sc` file.

## Build and run

Building needs [Bun](https://bun.com) 1.5+. It produces one executable with the server and web page inside.

```bash
bun install
bun run build
./dist/solidcraft-configurator --designs examples --cli /path/to/solidcraft-cli
```

The executable does not need Bun. It does need `solidcraft-cli`, at least as new as the SolidCraft that
saved your designs.

| Option | Environment variable | Default |
|---|---|---|
| `--designs` | `CONFIGURATOR_DESIGNS` | required |
| `--cli` | `SOLIDCRAFT_CLI` | `solidcraft-cli` |
| `--host` | `CONFIGURATOR_HOST` | `127.0.0.1` |
| `--port` | `CONFIGURATOR_PORT` | `8000` |
| `--jobs` | `CONFIGURATOR_JOBS` | `2` rebuilds at once |
| `--timeout` | `CONFIGURATOR_TIMEOUT` | `60` seconds per rebuild |
| `--all-params` | `CONFIGURATOR_ALL_PARAMS=1` | off: only starred parameters |

There is no login, TLS or rate limit. Add them in front of the server if your network needs them.
Only put designs you trust in the folder.

## Docker

The image includes the server and `solidcraft-cli`. You don't need Bun or SolidCraft on the host.

```bash
DESIGNS=/path/to/designs docker compose up -d --build
```

| Variable | Default |
|---|---|
| `DESIGNS` | `./examples`, mounted read-only |
| `PORT` | `8000`, published on all host interfaces |
| `CONFIGURATOR_ALL_PARAMS` | `0` |

The container runs as `nobody`, so the design folder and files must be world-readable. To use newer designs,
change `SOLIDCRAFT_VERSION` and both checksums in the `Dockerfile`.

## Preparing a design

- Every `.sc` file in the folder is listed by its file name.
- Star (favorite) the parameters users may set. Unstarred ones are hidden and the API rejects them.
- `--all-params` also allows unstarred parameters.
- Either way, only plain numbers and text can be set. Calculated parameters stay hidden.
- The parameter comment is the help text.
- The design's configuration rules apply: ranges and allowed values.

`examples/name-plate.sc` is built from `examples/name-plate.json`. Its `width` and `hole_d` are starred.

## API

```bash
curl localhost:8000/api/designs
curl localhost:8000/api/designs/name-plate
curl localhost:8000/api/designs/name-plate/build -H 'Content-Type: application/json' \
  -d '{"values": {"width": 60}, "format": "stl"}' -o plate.stl
```

`values` holds only what differs from the design. Numbers are in the parameter's own unit. `format` is
`3mf` (default), `stl` or `step`. Errors are JSON: `{"error": "..."}`.

## Develop

```bash
bun run dev --designs examples --cli /path/to/solidcraft-cli   # reloads on change
SOLIDCRAFT_CLI=/path/to/solidcraft-cli bun test
bun run typecheck
```

The server is in `src/server`, the React and shadcn/ui page in `src/web`.

## License

MIT OR Apache-2.0, at your option ([LICENSE-MIT](LICENSE-MIT), [LICENSE-APACHE](LICENSE-APACHE)).
