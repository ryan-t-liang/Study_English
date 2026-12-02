FROM node:22.21.1-alpine3.22
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts && npm cache clean --force
COPY server ./server
COPY migrations ./migrations
USER node
EXPOSE 4318
CMD ["node", "--import", "tsx", "server/index.ts"]
