FROM node:22-slim
# zstd unpacks the optional Lichess puzzle set.
RUN apt-get update && apt-get install -y --no-install-recommends zstd && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
ENV HOST=0.0.0.0 PORT=5177 GM_DB=/data/gm.sqlite
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 5177
USER node
CMD ["npm", "start"]
