# syntax=docker/dockerfile:1
# 飞书长连接同步 worker：生产环境只部署 1 个副本！
# 每日对账 CronJob 复用同一镜像，覆盖 CMD 为：
#   ["node", "--experimental-strip-types", "src/reconcile.ts"]
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
RUN addgroup -S app && adduser -S app -G app
USER app
CMD ["node", "--experimental-strip-types", "src/index.ts"]
