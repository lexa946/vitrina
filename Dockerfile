FROM node:22-bookworm-slim AS development
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS cabinet-api
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY package.json /app/package.json
COPY src/ /app/src/
COPY assets/templates/render-v1.json /app/assets/templates/render-v1.json
COPY assets/templates-v3/index.json /app/assets/templates-v3/index.json
COPY assets/templates-v3/red-ribbon/layout.json /app/assets/templates-v3/red-ribbon/layout.json
COPY assets/templates-v3/soft-diagonal/layout.json /app/assets/templates-v3/soft-diagonal/layout.json
COPY assets/templates-v3/geometry/layout.json /app/assets/templates-v3/geometry/layout.json
COPY assets/templates-v3/gradient-collection/layout.json /app/assets/templates-v3/gradient-collection/layout.json
COPY assets/templates-v3/acid-accent/layout.json /app/assets/templates-v3/acid-accent/layout.json
COPY assets/templates-v3/panorama/layout.json /app/assets/templates-v3/panorama/layout.json
COPY server/tsconfig.json ./
COPY server/src/ ./src/
COPY server/migrations/ ./migrations/
CMD ["npm", "run", "probe"]

FROM development AS build
ARG VITE_EDITOR_V2_WRITE=1
ARG VITE_CABINET_ENABLED=0
ARG VITE_CABINET_ORIGIN
ENV VITE_EDITOR_V2_WRITE=$VITE_EDITOR_V2_WRITE
ENV VITE_CABINET_ENABLED=$VITE_CABINET_ENABLED
ENV VITE_CABINET_ORIGIN=$VITE_CABINET_ORIGIN
COPY index.html tsconfig.json vite.config.ts ./
COPY assets/ ./assets/
COPY cabinet-handoff/ui/ ./cabinet-handoff/ui/
COPY public/ ./public/
COPY scripts/ ./scripts/
COPY src/ ./src/
RUN npm run build

FROM nginx:1.28-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/ /usr/share/nginx/html/
