# 🎬 Video360 Studio v2.6 — Editor de Vídeo Gerenciado por IA

Plataforma modular de produção e edição de vídeo comandada por um **Agente Diretor de IA**, construída com **Node.js (Express) + SQLite WAL + Remotion Pro 2.5D + FFmpeg** para operar de forma independente ou integrada ao **Social360** via **API REST + Webhook** e **Servidor MCP (Model Context Protocol)**.

## ✨ Recursos Principais (v2.6)
- **Arquitetura Modular com Fonte Única de Verdade (`src/contracts/`):** Tokens visuais, timeline de Karaokê e schemas compartilhados entre API, IA Diretora, MCP, FFmpeg/SVG e Remotion Pro.
- **Persistência Transacional & Fila Resiliente (`src/db/` · SQLite WAL):** Zero bloqueio de I/O durante o progresso de renderização, histórico de versões Undo/Redo deduplicado e migração automática de projetos legados.
- **Agente Diretor de Vídeo (LLM Multi-Provider + Diretor Nativo Inteligente):** Lê fielmente briefings, roteiros e URLs, escalando cenas para durações de `10s` a `300s`.
- **Chat Copiloto Híbrido em Português (`src/director/commandParser.js`):** Executa comandos multi-cena de formato, estilo, LUT, transição, voz, velocidade, volume, arquétipos visuais, adição/remoção/ordenação de cenas e CTA — funcionando com ou sem chave LLM externa e preservando uploads do usuário.
- **8 Arquétipos Visuais Dinâmicos no Remotion Pro (`src/remotion/archetypes/`):**
  1. `hero-broll` — B-Roll / Foto 2.5D full-bleed com Pattern Interrupt
  2. `big-stat` — KPI / Número gigante com contador animado
  3. `bullet-checklist` — Checklist animado com checkmarks spring
  4. `timeline-steps` — Linha do Tempo / Roadmap numerado (`01 → 02 → 03`)
  5. `feature-spotlight` — Card vitrine de produto, diferencial ou oferta
  6. `split-compare` — Comparação `✕ ANTES` × `✓ DEPOIS`
  7. `quote-spotlight` — Citação editorial de autoridade
  8. `cta-endcard` — Tela final comercial com Logo PNG, botão pulsante e `@handle`
- **8 Estilos Visuais & 9 LUTs de Color Grading:** *Hormozi Impact*, *Neon Tech / SaaS*, *Minimal Keynote*, *Editorial Dark*, *Editorial Luxo*, *Cinema Editorial*, *Breaking News* e *Gancho Viral* + LUTs (*Teal & Orange*, *Cyber Neon*, *Kodak 35mm Warm Film*, *Mono Noir P&B*, *Editorial Moody*, *Clean Corporate*, *Luxury Warm*).
- **Estúdio Web Completo (`public/js/` modular):** Templates 1-clique no briefing, **Storyboard Ao Vivo** instantâneo em `9:16`, `16:9`, `4:5` e `1:1`, preview de voz neural no navegador (`🔊 Ouvir`), controle de velocidade/volume, gestão completa de cenas (adicionar, duplicar, mover, excluir, câmera 2.5D), Fábrica A/B de Ganchos, Auto-Clipping, Talking Head e Self-Healing Visual QA.

## 🚀 Execução Local
```bash
cp .env.example .env
npm install
npm start
# Acesse: http://localhost:3002
```

## 🔌 Integração com Social360 & MCP
- **HTTP JSON-RPC MCP:** `POST /mcp` (header `X-API-Key` opcional)
- **STDIO Local MCP:** `npm run mcp` (`node src/mcp/stdio.js`)
- **Ferramentas MCP:** `create_video_blueprint`, `revise_video_blueprint`, `render_video_project`, `get_video_project`, `list_video_projects`.
