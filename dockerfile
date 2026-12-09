FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

# Frontend (dist/public) és backend (dist/boot.js) lefordítása
RUN npm run build

# ------------------------------------------------------------------
FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=6753

COPY package*.json ./
RUN npm ci --omit=dev

# Lefordított backend, frontend és szükség esetén drizzle/db fájlok másolása
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder /app/db ./db

EXPOSE 6753

CMD ["node", "dist/boot.js"]