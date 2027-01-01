FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY index.mjs core.mjs cars.json ./
USER node
# The address and the publishable key are the same two public values that are inside the game. No secret belongs here.
ENV PORT=10000 REGION=Singapore SUPABASE_URL=https://fkoebfyehwjmehnynduo.supabase.co SUPABASE_KEY=sb_publishable_hAyZ5RkAvUrPdoolWMEOZg_L7dZykYS
EXPOSE 10000
CMD ["node","index.mjs"]
