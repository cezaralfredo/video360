# 🎬 Video360 Studio v2.8 — Editor de Vídeo Gerenciado por IA

Plataforma modular de produção e edição de vídeo comandada por um **Agente Diretor de IA**, construída com **Node.js (Express) + SQLite WAL + Remotion Pro 2.5D + FFmpeg** para operar de forma independente ou integrada ao **Social360** via **API REST + Webhook** e **Servidor MCP (Model Context Protocol)**.

## ✨ Recursos Principais (v2.8)
- **Arquitetura Modular com Fonte Única de Verdade (`src/contracts/`):** Tokens visuais, timeline de Karaokê e schemas compartilhados entre API, IA Diretora, MCP, FFmpeg/SVG e Remotion Pro.
- **Persistência Transacional & Fila Resiliente (`src/db/` · SQLite WAL):** Zero bloqueio de I/O durante o progresso de renderização, histórico de versões Undo/Redo deduplicado e migração automática de projetos legados.
- **Agente Diretor de Vídeo (LLM Multi-Provider + Diretor Nativo Inteligente):** Lê fielmente briefings, roteiros e URLs, escalando cenas para durações de `10s` a `300s`.
- **Chat Copiloto Híbrido em Português (`src/director/commandParser.js`):** Executa comandos multi-cena de formato, estilo, LUT, transição, voz, velocidade, volume, arquétipos visuais, adição/remoção/ordenação de cenas e CTA — funcionando com ou sem chave LLM externa e preservando uploads do usuário.
- **18 Arquétipos Visuais Dinâmicos no Remotion Pro (`src/remotion/archetypes/`):**
  1. `hero-broll` — B-Roll / Foto 2.5D full-bleed com Pattern Interrupt
  2. `big-stat` — KPI / Número gigante com contador animado
  3. `stat-duo` — Duplo KPI comparativo com divisor VS animado
  4. `metric-bars` — Gráfico de barras horizontais animado
  5. `myth-vs-fact` — Mito riscado × Verdade em contraste
  6. `numbered-pillars` — Grade modular de 3 pilares numerados
  7. `bullet-checklist` — Checklist animado com checkmarks spring
  8. `timeline-steps` — Linha do Tempo / Roadmap numerado (`01 → 02 → 03`)
  9. `split-compare` — Comparação `✕ ANTES` × `✓ DEPOIS`
  10. `feature-spotlight` — Card vitrine de produto, diferencial ou oferta
  11. `quote-spotlight` — Citação editorial de autoridade
  12. `cta-endcard` — Tela final comercial com Logo PNG, botão pulsante e `@handle`
  13. `side-panel` — Painel lateral assimétrico (esquerda/direita alternando) com metade do B-roll aberta
  14. `bottom-sheet` — Painel editorial que sobe da base com o topo da cena limpo
  15. `corner-card` — Cartão compacto fixado no canto superior (offset) com cantoneira de acento
  16. `giant-number` — Número monumental em outline no fundo + manchete no rodapé esquerdo
  17. `poster-collage` — Pôster editorial full-bleed com colagem de itens numerados
  18. `ticker-band` — Faixa ticker inclinada em movimento cruzando a cena
- **8 Estilos Visuais & 9 LUTs de Color Grading:** *Hormozi Impact*, *Neon Tech / SaaS*, *Minimal Keynote*, *Editorial Dark*, *Editorial Luxo*, *Cinema Editorial*, *Breaking News* e *Gancho Viral* + LUTs (*Teal & Orange*, *Cyber Neon*, *Kodak 35mm Warm Film*, *Mono Noir P&B*, *Editorial Moody*, *Clean Corporate*, *Luxury Warm*).
- **Estúdio Web Completo (`public/js/` modular):** Templates 1-clique no briefing, **Storyboard Ao Vivo** instantâneo em `9:16`, `16:9`, `4:5` e `1:1`, preview de voz neural no navegador (`🔊 Ouvir`), controle de velocidade/volume, gestão completa de cenas (adicionar, duplicar, mover, excluir, câmera 2.5D), Fábrica A/B de Ganchos, Auto-Clipping, Talking Head e Self-Healing Visual QA.

## 🚀 Execução Local
```bash
cp .env.example .env
npm install
npm start
# Acesse: http://localhost:3002
```

## 🤖 Operação 100% Agent-First (API REST + MCP)
- **Contrato único de erros:** toda falha HTTP/MCP retorna `{ ok:false, error, message, code, retryable, hint, details?, requestId? }` e o header `X-Request-Id` (propagável via `X-Request-Id`).
- **Idempotência:** header `Idempotency-Key` em rotas mutantes (replay com `Idempotency-Replayed: true` e conflito `409 IDEMPOTENCY_KEY_REUSED`).
- **Edição estruturada transacional:** `POST /api/projects/:id/edit` (14 operações tipadas, `dryRun`, `expectedChecksum`/`expectedUpdatedAt`, diff estruturado, `409 VERSION_CONFLICT`) e `POST /api/projects/:id/validate`; equivalente MCP `edit_video_blueprint` / `validate_video_blueprint`.
- **Control plane de jobs:** `GET /api/jobs`, `/api/jobs/active`, `/api/jobs/:id`, `/api/jobs/:id/events`, `POST /api/jobs/:id/cancel`, `POST /api/jobs/:id/retry`, `GET /api/projects/:id/jobs`; prioridade, timeout, retry com histórico, cancelamento cooperativo de FFmpeg/Remotion, watchdog e recuperação no startup.
- **Closed-loop QA:** `POST /api/projects/:id/qa`, `GET /api/projects/:id/qa`, `POST /api/projects/:id/contact-sheet`, `POST /api/projects/:id/auto-heal` (dry-run/apply), `POST /api/projects/:id/visual-qa`.
- **Artefatos legíveis por máquina:** `manifest.json` com SHA-256 de MP4/thumbnails/legendas, versões (app/Node/FFmpeg/Remotion), QA e custos; `project.json`, `subtitles.srt/.vtt`, exportação/importação (`GET /api/projects/:id/export`, `GET /api/projects/:id/artifacts`, `POST /api/projects/import`).
- **Observabilidade e custos reais (v2.8):** telemetria por job em `job_metrics` (tokens LLM por modelo, caracteres/requisições TTS, tempo por etapa, render engine) com custo estimado em USD (`pricingVersion`, breakdown por categoria) agregado em `project.costs` e no `manifest.json`; `GET /api/jobs/metrics`, `GET /api/jobs/:id/metrics`, `GET /api/projects/:id/costs`; overrides via `VIDEO360_PRICING_JSON` / `VIDEO360_RENDER_USD_PER_MINUTE`.
- **Biblioteca versionada (`/api/library`):** templates parciais de Blueprint, brand kits, receitas de operações tipadas (com variáveis `{{var}}`) e mídias reutilizáveis, com versões imutáveis, checksum SHA-256, aplicação transacional (`dryRun`, `expectedChecksum`) e evento `library.applied`.
- **Operações em lote (`/api/batch`, `/api/batches`):** `render`, `edit`, `qa` e `apply_library` em múltiplos projetos com isolamento de falhas, `stopOnError` e relatório consolidado persistido em `agent_events` (`batch.started`, `batch.item.completed/failed`, `batch.completed`).
- **Webhooks assinados + eventos/SSE (v2.8):** CRUD em `/api/webhooks`, assinatura `HMAC-SHA256` em `X-Video360-Signature: sha256=<hmac(timestamp.body)>` com `X-Video360-Timestamp`/`X-Video360-Event`/`X-Video360-Delivery`, fila persistida de entregas (`pending|delivered|failed`) com retry exponencial, replay manual e rota `/api/webhook-deliveries/:id/replay`; eventos `video.rendered`, `video.preview_ready`, `video.render_failed`, `video.cancelled`, `batch.completed`, `webhook.test` e webhooks legados por projeto; diário `agent_events` com polling (`GET /api/events?afterId=`) e SSE (`GET /api/events/stream`) com replay por `afterId`/`Last-Event-ID` e filtros `projectId`/`jobId`/`batchId`/`eventType`.
- **MCP com 66 ferramentas** (`structuredContent` + `content` + `isError`), cobrindo projetos, edição, jobs, métricas/custos, biblioteca versionada, lotes, webhooks/eventos, QA, mídia, artefatos, A/B hooks, Auto-Clip, Talking Head, configurações (`get_settings`, `update_settings`, `get_config_options`, `get_health`) e Social360.
- **Curadoria determinística de B-Roll Stock (v2.8.1):** queries progressivas sem verbos/adjetivos de preenchimento, ranking por aderência real de tags/descrição/slug (com bônus de orientação `9:16`/`16:9`) e fallback automático entre queries/provedores (Pixabay, Pexels, Unsplash, Wikimedia) — evita B-Roll desalinhado mesmo em renders `draft` sem Vision LLM.

## 🔌 Integração com Social360 & MCP
- **HTTP JSON-RPC MCP:** `POST /mcp` (header `X-API-Key` opcional)
- **STDIO Local MCP:** `npm run mcp` (`node src/mcp/stdio.js`)
- **Ferramentas MCP:** `tools/list` lista as 66 ferramentas disponíveis com schemas e descrições; inclui `create_video_blueprint`, `edit_video_blueprint`, `validate_video_blueprint`, `render_video_project`, `get_job`, `get_job_metrics`, `get_project_costs`, `list_jobs`, `cancel_job`, `retry_job`, `run_project_qa`, `get_settings`, `update_settings`, `get_config_options`, `get_health`, `create_library_item`, `apply_library_item`, `run_batch_operation`, `get_batch_report`, `register_webhook`, `list_webhook_deliveries`, `replay_webhook_delivery`, `list_events`, `get_project_manifest`, `export_project`, `import_project`, `list_social360_clients` e `send_project_to_social360`.
