# Sử dụng Node.js 22 LTS (node:sqlite / DatabaseSync yêu cầu Node >= 22.5;
# không cần cờ experimental từ Node >= 22.13 hoặc khuyến nghị Node 24 LTS).
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# ------------------------------------------------------------------
# Runtime image
# ------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

# Cài chứng chỉ CA và bộ phông hỗ trợ tiếng Việt đầy đủ (phụ đề / banner)
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      fonts-dejavu-core \
      fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

COPY package.json package-lock.json ./
# Cài production dependencies (bao gồm tsx đã chuyển sang dependencies)
RUN npm ci --omit=dev \
    && npm cache clean --force

COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/server ./server
COPY --from=builder --chown=node:node /app/shared ./shared
COPY --from=builder --chown=node:node /app/tsconfig.json ./tsconfig.json

RUN mkdir -p /app/storage/db /app/storage/backups \
    && chown -R node:node /app/storage

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Chạy trực tiếp bằng tsx (tránh phụ thuộc cross-env trong npm start)
CMD ["./node_modules/.bin/tsx", "server/index.ts"]
