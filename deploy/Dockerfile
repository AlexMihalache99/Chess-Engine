# syntax=docker/dockerfile:1
#
# Two images from one file:
#   --target native   the native TypeScript client (Node only, smallest)
#   --target bridge   lichess-bot (Python) running this engine through Node
# Build from the repository root:  docker build -f deploy/Dockerfile --target bridge -t chess-engine-bot .

ARG NODE_VERSION=22
ARG PYTHON_VERSION=3.12
# Branch, tag or commit of lichess-bot to install. Pin a tag or commit for reproducible builds.
ARG LICHESS_BOT_REF=master

# ---- compile the engine ---------------------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ---- native client image (Option B) ---------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS native
ENV NODE_ENV=production
WORKDIR /app
# The engine has no runtime dependencies: package.json ("type": "module") and dist/ are enough.
COPY --from=build /src/package.json ./package.json
COPY --from=build /src/dist ./dist
USER node
STOPSIGNAL SIGINT
ENTRYPOINT ["node", "dist/lichess/main.js"]
CMD ["run", "--config", "/config/config.json"]

# ---- helpers for the bridge image ------------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS node-runtime

FROM debian:bookworm-slim AS fetch
ARG LICHESS_BOT_REF
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN mkdir /lichess-bot \
 && curl -fsSL "https://github.com/lichess-bot-devs/lichess-bot/archive/${LICHESS_BOT_REF}.tar.gz" \
    | tar -xz --strip-components=1 -C /lichess-bot

# ---- bridge image (Option A) ----------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim AS bridge
ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends libstdc++6 libatomic1 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=fetch /lichess-bot /opt/lichess-bot
RUN pip install -r /opt/lichess-bot/requirements.txt
COPY --from=build /src/package.json /opt/engine/package.json
COPY --from=build /src/dist /opt/engine/dist
RUN chmod +x /opt/engine/dist/uci/main.js
RUN useradd --create-home --uid 10001 bot \
 && mkdir -p /data \
 && chown bot:bot /data
USER bot
# lichess-bot writes its logs into the working directory, which must be writable.
WORKDIR /data
STOPSIGNAL SIGINT
ENTRYPOINT ["python3", "/opt/lichess-bot/lichess-bot.py"]
CMD ["--config", "/config/config.yml"]