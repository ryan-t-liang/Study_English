FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY migrations ./migrations
EXPOSE 4320
CMD ["node", "--import", "tsx", "server/index.ts"]
