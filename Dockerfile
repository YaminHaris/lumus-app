FROM node:24.2-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    poppler-utils \
    tesseract-ocr \
    ca-certificates \
    curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY web ./web

# Keep application code root-owned (read-only for runtime user); only /app/data is writable
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

ENV NODE_ENV=production
ENV PORT=4173
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:4173/api/health || exit 1

CMD ["node", "server/index.js"]
