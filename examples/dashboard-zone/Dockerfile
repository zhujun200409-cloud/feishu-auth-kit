# syntax=docker/dockerfile:1
# 业务 zone 示例镜像。若使用内网 npm 私服，在构建时通过 BuildKit secret 挂载 .npmrc。
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json ./
RUN npm install

FROM node:22-alpine AS builder
WORKDIR /app
ARG ZONE_BASE_PATH=/dashboard
ENV ZONE_BASE_PATH=${ZONE_BASE_PATH}
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3001
ENV HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S app -G app
COPY --from=builder --chown=app:app /app/package.json ./
COPY --from=builder --chown=app:app /app/node_modules ./node_modules
COPY --from=builder --chown=app:app /app/.next ./.next
USER app
EXPOSE 3001
CMD ["npm", "run", "start"]
