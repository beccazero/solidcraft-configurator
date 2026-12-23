# syntax=docker/dockerfile:1
ARG BUN_VERSION=1.5.0
ARG SOLIDCRAFT_VERSION=0.69.2

FROM oven/bun:${BUN_VERSION} AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM debian:bookworm-slim AS solidcraft
ARG SOLIDCRAFT_VERSION
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) arch=x86_64; sum=d3d640fd060ccf2c0803c793eb3547e078b353fc29c44f9bf93c085001c4fb9e ;; \
      arm64) arch=aarch64; sum=cc3aa6d2980d6510786c26537afbc5b326e3218dc3869271c49e2580081fad44 ;; \
      *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    name="solidcraft-cli-${SOLIDCRAFT_VERSION}-linux-${arch}"; \
    curl -fsSL -o /tmp/cli.tar.gz "https://github.com/tangency-labs/solidcraft/releases/download/v${SOLIDCRAFT_VERSION}/${name}.tar.gz"; \
    echo "$sum  /tmp/cli.tar.gz" | sha256sum -c -; \
    mkdir /opt/solidcraft; \
    tar -xzf /tmp/cli.tar.gz -C /opt/solidcraft --strip-components=1

FROM debian:bookworm-slim
COPY --from=solidcraft /opt/solidcraft /opt/solidcraft
COPY --from=build /app/dist/solidcraft-configurator /usr/local/bin/
COPY examples /designs
ENV CONFIGURATOR_DESIGNS=/designs \
    CONFIGURATOR_HOST=0.0.0.0 \
    SOLIDCRAFT_CLI=/opt/solidcraft/solidcraft-cli
USER nobody
EXPOSE 8000
ENTRYPOINT ["solidcraft-configurator"]
