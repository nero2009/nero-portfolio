FROM node:22-alpine AS deps
WORKDIR /app/chat-service
COPY chat-service/package.json chat-service/package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-alpine
RUN addgroup -S chat && adduser -S chat -G chat
WORKDIR /app
COPY --from=deps /app/chat-service/node_modules ./chat-service/node_modules
COPY chat-service/package.json ./chat-service/package.json
COPY chat-service/migrations ./chat-service/migrations
COPY chat-service/src ./chat-service/src
COPY chat-service/content ./chat-service/content
COPY chat-service/evals ./chat-service/evals
COPY src/articles ./src/articles
COPY netlify/functions/chat-context.md ./netlify/functions/chat-context.md
RUN chown -R chat:chat /app
USER chat
WORKDIR /app/chat-service
ENV NODE_ENV=production
ENV PORT=8787
EXPOSE 8787
CMD ["node", "src/server.js"]
