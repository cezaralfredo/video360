FROM node:20-slim

# Instalar FFmpeg nativo, fontconfig e utilitários de mídia
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl ffmpeg fontconfig fonts-dejavu-core fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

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

CMD ["node", "src/server.js"]
