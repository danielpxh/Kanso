# Optional. Render, Railway and Fly.io can all build from this file.
# You do not need Docker to run Kanso locally.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
USER node
EXPOSE 3000
CMD ["node", "src/index.js"]
