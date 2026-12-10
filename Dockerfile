# syntax=docker/dockerfile:1

# ---- 1. build: frontend (Vite) + backend (esbuild) -> dist/ ----
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- 2. run: one Node process serves the site and the API ----
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=6754
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
EXPOSE 6754
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://localhost:'+process.env.PORT+'/api/trpc/ping').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
USER node
CMD ["node", "dist/boot.js"]
