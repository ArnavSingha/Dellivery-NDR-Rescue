# Production multi-stage Dockerfile for Dellivery NDR Rescue.
# Supports BOTH:
#   - Next.js Web Server (default CMD: `npm run start`)
#   - Persistent Background Worker (override CMD: `npm run worker:start`)
#     Note: when running as a separate worker service (no HTTP server on :3000),
#     override or disable the HEALTHCHECK below (e.g. `HEALTHCHECK NONE` or
#     `docker run --no-healthcheck` / platform healthcheck disabled).

FROM node:22-alpine AS base
WORKDIR /app
RUN apk add --no-cache openssl

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV TZ=Asia/Kolkata
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/src ./src
COPY --from=builder /app/next.config.ts ./
COPY --from=builder /app/tsconfig.json ./

USER nextjs
EXPOSE 3000

# Applies to the web server container. Disable or override for the worker container.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["npm", "run", "start"]
