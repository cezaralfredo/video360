# 🎬 Video360 Studio — Editor de Vídeo Gerenciado por IA

Plataforma paralela de produção e edição de vídeo comandada por um **Agente Diretor de IA**, construída para operar de forma independente ou integrada ao **Social360** via **API REST + Webhook** e **Servidor MCP (Model Context Protocol)**.

## ✨ Recursos Principais
- **Agente Diretor de Vídeo (LLM Multi-Provider + Fallback Nativo):** Transforma briefings ou artigos do Social360 em um `Video Blueprint JSON` estruturado (gancho, cenas, locução, consultas de B-roll, movimento de câmera e estilo de legenda).
- **Chat Copiloto de Direção:** Edite cenas, formatos, ritmo e estilo de legenda conversando em português.
- **Exportação Multi-Formato Simultânea (MP4 H.264 + AAC 48kHz):**
  - `9:16` (`1080×1920`) — Reels, TikTok, Shorts, Stories
  - `16:9` (`1920×1080`) — YouTube, LinkedIn, Blog
  - `4:5` (`1080×1350`) — Feed Instagram / LinkedIn
  - `1:1` (`1080×1080`) — Threads, X (Twitter), Feed
- **5 Estilos Editoriais com Google Fonts Reais:** Hormozi Impact, Editorial Dark, Breaking News, Editorial Luxo e Gancho Viral — respeitando *Safe Zones* por formato.
- **TTS Neural Multi-Provedor:** ElevenLabs, OpenAI TTS e motor neural PT-BR gratuito nativo.
- **B-Roll HD + IA Visual:** Pexels HD Video API, IA Visual (Flux) e backdrop procedural da marca.
- **API REST + Webhook + MCP Server (`POST /mcp` e `npm run mcp`).**

## 🚀 Execução Local
```bash
cp .env.example .env
npm install
npm start
# Acesse: http://localhost:3002
```

## 🔌 Integração com Social360
No `.env` do Social360, configure:
```env
VIDEO360_URL=https://video360.anauedesign.com.br
VIDEO360_API_KEY=sua-chave-compartilhada
```
O Social360 envia o pacote via `POST /api/packages/:packageId/send-to-video360` e recebe o `.mp4` finalizado automaticamente em `POST /api/packages/:packageId/video360-webhook`.

## 🤖 Uso via MCP (Model Context Protocol)
- **HTTP JSON-RPC:** `POST https://video360.anauedesign.com.br/mcp` (header `X-API-Key`)
- **STDIO Local:** `node src/mcp/stdio.js`
- **Ferramentas expostas:** `create_video_blueprint`, `revise_video_blueprint`, `render_video_project`, `get_video_project`, `list_video_projects`.
