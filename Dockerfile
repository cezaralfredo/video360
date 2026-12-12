FROM node:20-slim

# Instalar FFmpeg nativo, Chromium Headless (para Remotion Motion Graphics), fontconfig e utilitários
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl ffmpeg chromium fontconfig fonts-dejavu-core fonts-liberation \
    libnss3 libgbm1 libasound2 libatk-bridge2.0-0 libxcomposite1 libxdamage1 libxrandr2 \
    && rm -rf /var/lib/apt/lists/*

ENV REMOTION_CHROME_EXECUTABLE=/usr/bin/chromium

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

# Registrar as 15 fontes Google Fonts estáticas (Playfair Display, Montserrat, Dancing Script, Caveat, Great Vibes)
RUN mkdir -p /usr/share/fonts/truetype/video360 \
    && cp /app/assets/fonts/*.ttf /usr/share/fonts/truetype/video360/ \
    && fc-cache -fv

RUN mkdir -p /app/data /app/output

EXPOSE 3002

ENV PORT=3002
ENV NODE_ENV=production

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3002/api/health || exit 1

CMD ["node", "src/server.js"]
