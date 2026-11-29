FROM node:22-bookworm-slim

ARG OPENCODE_VERSION=latest

# Render runtime: ffmpeg/ffprobe, ZIP, fontlar, Python (bazı B stilleri) ve git.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git ffmpeg zip python3 python3-venv python3-pip \
      python3-numpy python3-pil python3-opencv \
      fontconfig fonts-dejavu-core libfontconfig1 \
    && rm -rf /var/lib/apt/lists/*

# OpenCode CLI (v2). --standalone her iş için özel sunucu açar;
# OPENCODE_API_KEY bu sürece ortam değişkeni olarak geçer.
RUN npm install -g "@opencode/cli@${OPENCODE_VERSION}" \
    && opencode --version

WORKDIR /app

# Skill ve tüm stillerin asset'leri — pipeline burada, değiştirilmez.
COPY skills/directing-stickman-videos ./skills/directing-stickman-videos
RUN cd skills/directing-stickman-videos && npm ci --omit=dev

# Director Console
COPY director-console ./director-console

ENV DIRECTOR_HOST=0.0.0.0 \
    DIRECTOR_PORT=4310 \
    NODE_ENV=production

EXPOSE 4310

VOLUME ["/app/director-console/jobs", "/app/director-console/compose-jobs", "/app/director-console/auto-jobs", "/root/.local/share/opencode"]

CMD ["node", "director-console/server.mjs"]
