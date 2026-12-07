# Stage 1: Base dependencies
FROM node:22-alpine AS base
WORKDIR /app
COPY package*.json ./

# Stage 2: Development
FROM base AS development
RUN npm ci || npm install
COPY . .
EXPOSE 3000
CMD ["npm", "run", "start:dev"]

# Stage 3: Build production
FROM base AS build
RUN npm ci || npm install
COPY . .
RUN npm run build
RUN npm prune --omit=dev

# Stage 4: Production runtime
FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package*.json ./
EXPOSE 3000
CMD ["node", "dist/main"]
