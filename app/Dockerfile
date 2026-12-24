FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json server.mjs schema.sql ./
COPY public ./public
RUN mkdir /app/data && chown -R node:node /app
USER node
ENV HOST=0.0.0.0 PORT=3000
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node","server.mjs"]
