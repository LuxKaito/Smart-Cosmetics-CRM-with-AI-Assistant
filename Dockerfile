# Một Dockerfile cho mọi ứng dụng NestJS trong monorepo. Chọn ứng dụng bằng build arg APP:
#   docker build --build-arg APP=bff -t cosmetics/bff:local .
# docker-compose.local.yaml build cả mười ứng dụng từ file này; các stage deps và build được dùng chung.
ARG NODE_VERSION=22

# ---- Thư viện chạy thật (không có devDependencies), dùng chung cho mọi ứng dụng
FROM node:${NODE_VERSION}-slim AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
# --ignore-scripts: không chạy script cài đặt của gói bên thứ ba và script "prepare" (husky) của dự án.
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts

# ---- Build mọi ứng dụng một lần
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /repo
ENV NX_DAEMON=false NX_NO_CLOUD=true CI=true
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts
COPY . .
RUN npx nx run-many -t build --projects=bff,order,catalog,user-access,authorizer,pdf-generator,media,mail,ai-bridge,booking --parallel=3

# ---- Image chạy: chỉ gồm thư viện chạy thật và mã đã build của MỘT ứng dụng
FROM node:${NODE_VERSION}-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Thư mục dữ liệu ghi được (tệp tải lên khi không dùng Cloudinary) thuộc về người dùng không phải root.
RUN mkdir -p /app/var && chown node:node /app/var
COPY --from=deps /repo/node_modules ./node_modules
ARG APP
COPY --from=build /repo/dist/apps/${APP} ./
# File proto gRPC cho BFF (webpack của BFF không chép proto); authorizer và user-access có sẵn proto cạnh main.js.
COPY --from=build /repo/libs/interfaces/src/lib/proto ./proto-src
ENV GRPC_PROTO_DIR=/app/proto-src
USER node
CMD ["node", "main.js"]

# ---- Image chạy có Chromium, dành cho pdf-generator (puppeteer-core không tự tải trình duyệt)
FROM runtime AS runtime-chromium
USER root
# fonts-noto-core: phông có đủ dấu tiếng Việt cho hoá đơn.
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-noto-core \
  && rm -rf /var/lib/apt/lists/*
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
USER node
