const fs = require('fs');
const path = require('path');
const {
  VIDEO_FORMATS,
  CAPTION_STYLES,
  COLOR_GRADES,
  SCENE_LAYOUTS,
  CARD_THEMES,
  CAMERA_MOTIONS,
  TRANSITION_STYLES,
  MEDIA_STRATEGIES,
  MUSIC_MOODS,
  CAPTION_MODES,
  VOICE_CATALOG
} = require('../contracts/designTokens');
const { AppError, toErrorPayload } = require('../contracts/errors');
const { APP_VERSION } = require('../contracts/version');
const { sanitizeBlueprint } = require('../contracts/blueprint.schema');
const { validateBlueprint } = require('../director/validation');
const { directVideoBlueprint, reviseVideoBlueprint } = require('../director');
const { resolveJevConfig, evaluateBlueprintWithJev } = require('../director/jevDecider');
const { generateAbHooks } = require('../director/hookFactory');
const { runVisualQaAudit } = require('../director/visualQa');
const { loadSettings, getMaskedSettings, saveSettings } = require('../config/settingsStore');
const { getStorageSummary, runStorageCleanup } = require('../engine/cleanup');
const {
  buildHealthPayload,
  buildConfigOptions,
  AI_VISUAL_PROVIDERS,
  AI_VIDEO_PROVIDERS,
  AI_VIDEO_MAX_CLIPS_RANGE
} = require('../api/routes/settings.routes');
const AI_VISUAL_PROVIDER_IDS = AI_VISUAL_PROVIDERS.map(p => p.id);
const AI_VIDEO_PROVIDER_IDS = AI_VIDEO_PROVIDERS.map(p => p.id);
const { resolveSceneVisual, extractVisualPreviewJpeg } = require('../media/broll');
const { generateCtrThumbnailsForProject } = require('../media/thumbnailEngine');
const { listSocial360Clients, sendProjectToSocial360 } = require('../services/social360');
const {
  createProjectRecord,
  getProjectById,
  listProjects,
  updateProject,
  deleteProject,
  enqueueRenderJob,
  enqueueAutoClipJob,
  enqueueTalkingHeadJob,
  enqueueAbHooksRenderJob,
  cancelJob,
  retryJob,
  getJob,
  getJobWithProject,
  listJobs,
  getActiveJob,
  appendBlueprintHistory,
  undoProjectBlueprint,
  redoProjectBlueprint,
  restoreProjectVersion,
  OUTPUT_DIR
} = require('../engine/jobQueue');
const { editProjectBlueprint, applyRevisedBlueprint } = require('../engine/editing');
const {
  buildSubtitles,
  buildProjectExport,
  ensureProjectArtifacts,
  listProjectArtifacts,
  importProjectPayload
} = require('../engine/artifacts');
const {
  runProjectQa,
  probeMediaTool,
  generateContactSheetForProject,
  runAutoHealEdit
} = require('../engine/qa');
const { getJobMetrics, listJobMetrics, getProjectCostsSummary } = require('../db/repositories/metricsRepo');
const { normalizeCosts } = require('../engine/artifacts');
const {
  createLibraryItem,
  getLibraryItem,
  listLibraryItems,
  updateLibraryItem,
  createLibraryItemVersion,
  deleteLibraryItem,
  applyLibraryItem
} = require('../engine/library');
const { runBatchOperations, getBatchReport, listBatches } = require('../engine/batch');
const {
  registerWebhook,
  listWebhooks,
  updateWebhook,
  removeWebhook,
  listWebhookDeliveries,
  replayWebhookDelivery,
  processDueWebhookDeliveries,
  WEBHOOK_EVENTS
} = require('../engine/webhooks');
const { listAgentEvents } = require('../db/repositories/eventsRepo');

/**
 * Servidor MCP (Model Context Protocol — JSON-RPC 2.0) do Video360 Studio.
 * Paridade completa com a API REST: projetos, edição estruturada validada,
 * control plane de jobs, QA fechado, artefatos legíveis por máquina e integrações.
 */

const projectIdProp = { type: 'string', description: 'ID do projeto Video360 (ex: vid_1797357516500_abc123)' };
const jobIdProp = { type: 'string', description: 'ID do job (ex: job_1797357516500_abc123)' };
const idempotencyProp = { type: 'string', description: 'Chave de idempotência opcional para replay seguro da operação' };
const qualityProp = { type: 'string', enum: ['draft', 'hd720', 'final'], description: 'draft = Preview Rápido 540×960 @20fps; hd720 = 720p; final = 1080p Full HD' };

const MCP_TOOLS = [
  // ── Projetos & Blueprint ────────────────────────────────────────────────
  {
    name: 'create_video_blueprint',
    description: 'Aciona o Agente Diretor de Vídeo IA para criar um Video Blueprint JSON estruturado (cenas, 12 arquétipos visuais, 15 identidades anti-repetição que alternam automaticamente COM FUNDO ↔ SEM FUNDO quando omitidas ou "auto", narração neural, B-roll/IA, formatos 9:16/16:9/4:5/1:1 e legendas). Opcionalmente já inicia o render e retorna jobId.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título ou tema principal do vídeo' },
        instruction: { type: 'string', description: 'Instrução criativa ou briefing detalhado para o Agente Diretor' },
        script: { type: 'string', description: 'Roteiro ou texto base opcional' },
        brandName: { type: 'string', description: 'Nome da marca (ex: Anauê Design)' },
        brandHandle: { type: 'string', description: '@handle da marca' },
        targetDurationSec: { type: 'integer', minimum: 10, maximum: 300, description: 'Duração alvo em segundos (10 a 300)' },
        formats: { type: 'array', items: { type: 'string', enum: Object.keys(VIDEO_FORMATS) }, description: 'Formatos de saída: 9:16, 16:9, 4:5, 1:1' },
        captionStyle: { type: 'string', enum: ['auto', ...CAPTION_STYLES.map(s => s.id)], description: 'Estilo das legendas (auto = alterna automaticamente nas 15 identidades COM FUNDO ↔ SEM FUNDO; ou escolha um dos 13 temas: 8 com caixa + 5 flutuantes sem fundo)' },
        captionMode: { type: 'string', enum: CAPTION_MODES.map(m => m.id), description: 'Modo das legendas (karaoke, block, none)' },
        colorGrade: { type: 'string', enum: COLOR_GRADES.map(g => g.id), description: 'Preset de Color Grading (auto = alterna automaticamente com a identidade visual; ou escolha 1 dos 8 LUTs)' },
        cardTheme: { type: 'string', enum: CARD_THEMES.map(c => c.id), description: 'Sistema visual dos cards centrais (auto = alterna automaticamente COM FUNDO ↔ SEM FUNDO entre criações consecutivas; ou escolha: glass-dark, neo-brutal, minimal-borderless, apple-frosted, cyber-hud, warm-editorial, ou 100% sem fundo: outline-only, type-only, accent-line, underline-clean)' },
        mediaStrategy: { type: 'string', enum: MEDIA_STRATEGIES.map(m => m.id), description: 'Estratégia de mídia: smart, photo-ai-25d, ai-only, video-first' },
        transition: { type: 'string', enum: ['auto', ...TRANSITION_STYLES.map(t => t.id)], description: 'Transição entre cenas (auto = alterna automaticamente a cada vídeo; ou escolha uma das 8 transições)' },
        voice: { type: 'string', enum: VOICE_CATALOG.map(v => v.id), description: 'Voz neural da locução' },
        sourceImageUrl: { type: 'string', description: 'URL opcional de imagem-fonte da marca' },
        webhookUrl: { type: 'string', description: 'Webhook opcional para notificação de conclusão/falha' },
        clientId: { type: 'string', description: 'ID do cliente no Social360 (opcional)' },
        autoRender: { type: 'boolean', description: 'Se true, já enfileira a renderização MP4 automaticamente' },
        useAiVisuals: { type: 'boolean', description: 'Usar IA visual / B-roll externo (padrão true)' },
        aiVideoProvider: { type: 'string', enum: AI_VIDEO_PROVIDER_IDS, description: 'Motor de vídeo IA ≤5s no fallback de stock (padrão das configurações)' },
        aiVideoMaxClips: { type: 'integer', minimum: 0, maximum: 6, description: 'Máximo de clipes de vídeo IA por render (0 desativa; padrão 1)' },
        quality: qualityProp,
        idempotencyKey: idempotencyProp
      },
      required: ['title']
    }
  },
  {
    name: 'create_project_from_blueprint',
    description: 'Cria um projeto Video360 diretamente a partir de um Video Blueprint JSON já pronto (sanitizado e validado), com opção de autoRender.',
    inputSchema: {
      type: 'object',
      properties: {
        blueprint: { type: 'object', description: 'Video Blueprint completo (scenes[], formats[], brand, audio etc.)' },
        title: { type: 'string', description: 'Título opcional para sobrescrever projectTitle' },
        sourceImageUrl: { type: 'string' },
        webhookUrl: { type: 'string' },
        clientId: { type: 'string' },
        social360PackageId: { type: 'string' },
        autoRender: { type: 'boolean' },
        useAiVisuals: { type: 'boolean', description: 'Usar IA visual / B-roll externo (padrão true)' },
        aiVideoProvider: { type: 'string', enum: AI_VIDEO_PROVIDER_IDS, description: 'Motor de vídeo IA ≤5s no fallback de stock (padrão das configurações)' },
        aiVideoMaxClips: { type: 'integer', minimum: 0, maximum: 6, description: 'Máximo de clipes de vídeo IA por render (0 desativa; padrão 1)' },
        quality: qualityProp,
        idempotencyKey: idempotencyProp
      },
      required: ['blueprint']
    }
  },
  {
    name: 'revise_video_blueprint',
    description: 'Envia uma instrução em linguagem natural ao Agente Diretor para editar um projeto existente. Retorna diff estruturado e validação pré-render; suporta dryRun e controle de concorrência expectedChecksum.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        instruction: { type: 'string', description: 'Comando de edição em português (ex: "adicione formato 16:9, mude estilo para neon-cyber e voz Francisca")' },
        dryRun: { type: 'boolean', description: 'Se true, retorna o diff e o Blueprint proposto SEM salvar' },
        expectedChecksum: { type: 'string', description: 'Otimistic lock: blueprintChecksum obtido em get_video_project' },
        expectedUpdatedAt: { type: 'string', description: 'Otimistic lock alternativo: updatedAt do projeto' }
      },
      required: ['projectId', 'instruction']
    }
  },
  {
    name: 'edit_video_blueprint',
    description: 'Edição ESTRUTURADA, validada e transacional por operações tipadas (sem regex/NL): project.update, brand.set, audio.set, music.clear, scene.add/remove/update/reorder/duplicate/split/trim/clearMedia/setMedia, blueprint.replace. Suporta dry-run com diff + validação e concorrência otimista via expectedChecksum.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        operations: {
          type: 'array',
          description: 'Lista ordenada de operações. sceneIndex é 1-based (ou use sceneId). Ex.: [{"op":"scene.update","sceneIndex":2,"patch":{"headline":"Novo título"}},{"op":"scene.add","scene":{"narration":"...","role":"insight"}}]',
          items: {
            type: 'object',
            properties: {
              op: {
                type: 'string',
                enum: [
                  'project.update', 'brand.set', 'audio.set', 'music.clear',
                  'scene.add', 'scene.remove', 'scene.update', 'scene.reorder',
                  'scene.duplicate', 'scene.split', 'scene.trim',
                  'scene.clearMedia', 'scene.setMedia', 'blueprint.replace'
                ]
              },
              sceneIndex: { type: 'integer', minimum: 1, description: 'Índice 1-based da cena' },
              sceneId: { type: ['integer', 'string'], description: 'ID da cena (alternativa ao sceneIndex)' },
              patch: { type: 'object', description: 'Campos a alterar (project.update, brand.set, audio.set, scene.update)' },
              scene: { type: 'object', description: 'Dados da nova cena (scene.add)' },
              position: { type: ['integer', 'string'], description: 'Posição de inserção (scene.add): inteiro 1-based, "start" ou "end"' },
              from: { type: 'integer', description: 'Posição origem 1-based (scene.reorder)' },
              to: { type: 'integer', description: 'Posição destino 1-based (scene.reorder)' },
              atWord: { type: 'integer', description: 'Nº de palavras na 1ª metade (scene.split)' },
              durationSec: { type: 'number', description: 'Duração absoluta 2–45s (scene.trim)' },
              deltaSec: { type: 'number', description: 'Ajuste relativo de duração (scene.trim)' },
              path: { type: 'string', description: 'Caminho local de mídia (scene.setMedia)' },
              blueprint: { type: 'object', description: 'Blueprint completo (blueprint.replace)' }
            },
            required: ['op']
          }
        },
        dryRun: { type: 'boolean', description: 'Calcula diff/validação sem salvar (retorna proposedBlueprint)' },
        expectedChecksum: { type: 'string', description: 'Otimistic lock: checksum atual do Blueprint' },
        expectedUpdatedAt: { type: 'string', description: 'Otimistic lock alternativo: updatedAt do projeto' },
        label: { type: 'string', description: 'Rótulo da versão no histórico' },
        includeBlueprint: { type: 'boolean', description: 'Incluir proposedBlueprint em dry-run/validate (padrão true)' }
      },
      required: ['projectId', 'operations']
    }
  },
  {
    name: 'validate_video_blueprint',
    description: 'Valida o Blueprint atual de um projeto (e opcionalmente uma lista de operações em dry-run) ou um Blueprint avulso: schema, enums, headlines (overflow/safe zones), janelas de legenda (sobreposição/frases/órfãs), durações e mídia. Não salva alterações.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        operations: { type: 'array', items: { type: 'object' }, description: 'Operações opcionais para validar em dry-run' },
        blueprint: { type: 'object', description: 'Blueprint avulso para validar (quando projectId não é informado)' },
        includeBlueprint: { type: 'boolean' }
      }
    }
  },
  {
    name: 'get_video_project',
    description: 'Consulta status, progresso, Blueprint completo (e blueprintChecksum), histórico de versões, outputs, QA e URLs dos vídeos renderizados de um projeto.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'list_video_projects',
    description: 'Lista os projetos de vídeo recentes do Video360 Studio.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', description: 'Quantidade máxima de projetos (padrão 20)' } } }
  },
  {
    name: 'delete_video_project',
    description: 'Exclui um projeto (e seus outputs em disco).',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'duplicate_video_project',
    description: 'Duplica um projeto completo para criar variações sem perder o original.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        overrides: { type: 'object', description: 'Campos opcionais: title, sourceImageUrl, webhookUrl, clientId' }
      },
      required: ['projectId']
    }
  },
  {
    name: 'undo_video_blueprint',
    description: 'Desfaz a última alteração do Blueprint no histórico do projeto.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'redo_video_blueprint',
    description: 'Refaz a próxima alteração do Blueprint no histórico do projeto.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'restore_video_version',
    description: 'Restaura uma versão específica do histórico do projeto (índice 0-based em blueprintHistory).',
    inputSchema: {
      type: 'object',
      properties: { projectId: projectIdProp, index: { type: 'integer', minimum: 0 } },
      required: ['projectId', 'index']
    }
  },

  // ── Render & Control Plane de Jobs ──────────────────────────────────────
  {
    name: 'render_video_project',
    description: 'Enfileira renderização assíncrona em MP4 (H.264/AAC -14 LUFS) dos formatos configurados. Retorna jobId imediatamente; acompanhe via get_job. Suporta prioridade, idempotência, autoHeal e QA pós-render.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        quality: qualityProp,
        useAiVisuals: { type: 'boolean', description: 'Usar IA visual / B-roll externo (padrão true)' },
        aiVideoProvider: { type: 'string', enum: AI_VIDEO_PROVIDER_IDS, description: 'Motor de vídeo IA ≤5s no fallback de stock (padrão das configurações)' },
        aiVideoMaxClips: { type: 'integer', minimum: 0, maximum: 6, description: 'Máximo de clipes de vídeo IA por render (0 desativa; padrão 1)' },
        autoHeal: { type: 'boolean', description: 'Piloto automático: audita QA visual e auto-corrige o Blueprint (qualidade hd720/final)' },
        runPostQa: { type: 'boolean', description: 'Executar auditoria visual pós-render' },
        minQaScore: { type: 'number', description: 'Nota mínima do QA visual para aprovação (padrão 8.0)' },
        priority: { type: 'integer', description: 'Prioridade na fila (maior executa antes; padrão 0)' },
        maxAttempts: { type: 'integer', minimum: 1, maximum: 10 },
        timeoutSec: { type: 'integer', description: 'Timeout do job em segundos (watchdog)' },
        idempotencyKey: idempotencyProp
      },
      required: ['projectId']
    }
  },
  {
    name: 'get_job',
    description: 'Consulta um job específico: status, progresso, tentativas, resultado, erro estruturado e histórico de eventos (job_events).',
    inputSchema: { type: 'object', properties: { jobId: jobIdProp }, required: ['jobId'] }
  },
  {
    name: 'list_jobs',
    description: 'Lista jobs da fila persistente com filtros por projeto, status e tipo, além de contadores por status e job ativo.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        status: { type: 'string', enum: ['queued', 'running', 'completed', 'error', 'cancelled'] },
        type: { type: 'string', enum: ['render', 'ab_hooks', 'autoclip', 'talking_head'] },
        limit: { type: 'integer' },
        offset: { type: 'integer' },
        includeEvents: { type: 'boolean' }
      }
    }
  },
  {
    name: 'cancel_job',
    description: 'Cancela um job queued (imediatamente) ou running (cancelamento cooperativo: encerra FFmpeg/Remotion em execução).',
    inputSchema: { type: 'object', properties: { jobId: jobIdProp }, required: ['jobId'] }
  },
  {
    name: 'retry_job',
    description: 'Reexecuta um job com status error/cancelled criando um novo job (retriedFrom preserva o histórico).',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: jobIdProp,
        priority: { type: 'integer' },
        timeoutSec: { type: 'integer' },
        idempotencyKey: idempotencyProp
      },
      required: ['jobId']
    }
  },
  {
    name: 'get_active_job',
    description: 'Retorna o job atualmente em execução (se houver) e os contadores da fila.',
    inputSchema: { type: 'object', properties: {} }
  },

  // ── QA fechado, mídia e auto-heal ───────────────────────────────────────
  {
    name: 'run_project_qa',
    description: 'Executa QA fechado: preflight do Blueprint (schema, headlines, legendas), FFprobe, loudness (-14 LUFS), silencedetect, blackdetect, resolução/duração e gera contact sheet + keyframes opcionais. Salva em renderQa.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        fileName: { type: 'string', description: 'Output específico (padrão: final mais recente ou primeiro output)' },
        runVisualQa: { type: 'boolean', description: 'Executar auditoria visual com Vision LLM (storyboard 2x2)' },
        keyframes: { type: 'boolean', description: 'Extrair keyframes numerados (keyframe_01.jpg...)' },
        save: { type: 'boolean', description: 'Persistir resultado em renderQa (padrão true)' },
        timeoutMs: { type: 'integer' }
      },
      required: ['projectId']
    }
  },
  {
    name: 'get_project_qa',
    description: 'Retorna o último QA técnico (renderQa) e QA visual (visualQa) salvos do projeto.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'probe_media',
    description: 'Sonda um arquivo de mídia via FFprobe (streams, resolução, fps, codecs, duração, bitrate, tamanho). Aceita filePath ou projectId + fileName.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Caminho local do arquivo de mídia' },
        projectId: projectIdProp,
        fileName: { type: 'string' }
      }
    }
  },
  {
    name: 'generate_contact_sheet',
    description: 'Gera um contact sheet (grade de frames JPEG) de um output renderizado; opcionalmente extrai keyframes individuais.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        fileName: { type: 'string' },
        timestamps: { type: 'array', items: { type: 'number' }, description: 'Instantes em segundos (opcional; padrão distribuição automática)' },
        keyframes: { type: 'boolean' },
        save: { type: 'boolean' }
      },
      required: ['projectId']
    }
  },
  {
    name: 'run_visual_qa',
    description: 'Executa o Auto-QA Visual (4 frames + crítico de visão) em um output renderizado e salva em visualQa.',
    inputSchema: {
      type: 'object',
      properties: { projectId: projectIdProp, fileName: { type: 'string' } },
      required: ['projectId']
    }
  },
  {
    name: 'auto_heal_video_project',
    description: 'Auto-heal como tool: usa QA visual/técnico para instruir o Agente Diretor a corrigir o Blueprint (diff + validação) e opcionalmente re-renderizar. Suporta dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        fixPrompt: { type: 'string', description: 'Instrução de correção específica (opcional)' },
        dryRun: { type: 'boolean' },
        autoRender: { type: 'boolean', description: 'Se false, só edita o Blueprint sem re-renderizar (padrão true)' },
        quality: qualityProp,
        aiVideoProvider: { type: 'string', enum: AI_VIDEO_PROVIDER_IDS, description: 'Motor de vídeo IA ≤5s no fallback de stock (padrão das configurações)' },
        aiVideoMaxClips: { type: 'integer', minimum: 0, maximum: 6, description: 'Máximo de clipes de vídeo IA por render (0 desativa; padrão 1)' },
        expectedChecksum: { type: 'string' },
        idempotencyKey: idempotencyProp
      },
      required: ['projectId']
    }
  },
  {
    name: 'generate_thumbnails',
    description: 'Gera capas CTR 9:16 e 16:9 do projeto com título customizado opcional.',
    inputSchema: {
      type: 'object',
      properties: { projectId: projectIdProp, customTitle: { type: 'string' } },
      required: ['projectId']
    }
  },
  {
    name: 'generate_ab_hooks',
    description: 'Gera 3 variações de gancho A/B (Cena 1) com o Multi-Hook Agent.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'apply_ab_hook',
    description: 'Aplica um dos ganchos A/B gerados (hookId A, B ou C) na Cena 1 do Blueprint.',
    inputSchema: {
      type: 'object',
      properties: { projectId: projectIdProp, hookId: { type: 'string', enum: ['A', 'B', 'C'] } },
      required: ['projectId', 'hookId']
    }
  },
  {
    name: 'render_ab_hooks',
    description: 'Enfileira a renderização em lote dos 3 ganchos A/B (job tipo ab_hooks). O orçamento de vídeo IA é compartilhado entre as 3 variações.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        quality: { type: 'string', enum: ['hd720', 'final'] },
        aiVideoProvider: { type: 'string', enum: AI_VIDEO_PROVIDER_IDS, description: 'Motor de vídeo IA ≤5s no fallback de stock (padrão das configurações)' },
        aiVideoMaxClips: { type: 'integer', minimum: 0, maximum: 6, description: 'Máximo de clipes de vídeo IA somando as 3 variações (0 desativa; padrão 1)' },
        priority: { type: 'integer' },
        idempotencyKey: idempotencyProp
      },
      required: ['projectId']
    }
  },
  {
    name: 'generate_media_previews',
    description: 'Gera previews visuais (JPG) das cenas do projeto para inspeção rápida em previews/scene_N.jpg.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'audit_blueprint_with_jev',
    description: 'Avalia o Blueprint com o Jev (OpenRouter) e opcionalmente aplica as recomendações (captionStyle/cameraMotion).',
    inputSchema: {
      type: 'object',
      properties: { projectId: projectIdProp, applyRecommended: { type: 'boolean' } },
      required: ['projectId']
    }
  },

  // ── Artefatos legíveis por máquina ──────────────────────────────────────
  {
    name: 'get_project_manifest',
    description: 'Gera/retorna o manifest.json do projeto com checksums SHA-256 de outputs/thumbs/legendas, versões de engine, custos estruturados, QA e histórico de jobs. Também grava subtitles.srt/vtt e project.json.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'get_project_artifacts',
    description: 'Lista todos os artefatos do projeto (vídeos, thumbs, capas CTR, legendas SRT/VTT, manifest.json, project.json, contact sheet) com URLs, tamanhos e checksums.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'get_subtitles',
    description: 'Retorna as legendas do projeto em SRT ou VTT (baseadas em sceneTimings/wordTimings reais do render, com fallback determinístico).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        format: { type: 'string', enum: ['srt', 'vtt'] },
        includeContent: { type: 'boolean', description: 'Incluir conteúdo textual completo (padrão true)' }
      },
      required: ['projectId']
    }
  },
  {
    name: 'export_project',
    description: 'Exporta o projeto em JSON portátil (schemaVersion, blueprint, checksums, metadados) para backup/importação.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'import_project',
    description: 'Importa um projeto exportado (ou Blueprint bruto) criando um novo projeto local. Mídias locais inexistentes são removidas com avisos.',
    inputSchema: {
      type: 'object',
      properties: {
        export: { type: 'object', description: 'Payload retornado por export_project' },
        blueprint: { type: 'object', description: 'Alternativa: Blueprint bruto' },
        title: { type: 'string' },
        sourceImageUrl: { type: 'string' },
        webhookUrl: { type: 'string' },
        clientId: { type: 'string' },
        autoRender: { type: 'boolean' },
        useAiVisuals: { type: 'boolean', description: 'Usar IA visual / B-roll externo (padrão true)' },
        aiVideoProvider: { type: 'string', enum: AI_VIDEO_PROVIDER_IDS, description: 'Motor de vídeo IA ≤5s no fallback de stock (padrão das configurações)' },
        aiVideoMaxClips: { type: 'integer', minimum: 0, maximum: 6, description: 'Máximo de clipes de vídeo IA por render (0 desativa; padrão 1)' },
        quality: qualityProp,
        idempotencyKey: idempotencyProp
      }
    }
  },

  // ── Config, sistema e integrações ───────────────────────────────────────
  {
    name: 'get_config_options',
    description: 'Retorna o catálogo canônico de opções (formatos, estilos de legenda, arquétipos, color grades, transições, vozes, moods, estratégias de mídia, motores de IA de imagem/vídeo e faixa de aiVideoMaxClips).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_health',
    description: 'Retorna saúde do serviço: FFmpeg, Remotion, LLM ativa, Jev, Whisper, provedores de mídia/TTS e capacidades (inclui aiVideoProvider, aiVideoMaxClips e aiVideoReady).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_settings',
    description: 'Retorna as configurações atuais (mascaradas, sem expor segredos).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'update_settings',
    description: 'Atualiza configurações parciais (llm, jev, media, tts, integration, brandKit, auth). Campos omitidos são preservados; segredos enviados mascarados mantêm o valor salvo. Retorna as configurações mascaradas.',
    inputSchema: {
      type: 'object',
      properties: {
        llm: {
          type: 'object',
          properties: {
            provider: { type: 'string' },
            model: { type: 'string' },
            apiKey: { type: 'string', description: 'Chave real ou valor mascarado (mantém a atual)' },
            baseUrl: { type: 'string' }
          }
        },
        jev: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            apiKey: { type: 'string', description: 'Chave real ou valor mascarado (mantém a atual)' },
            model: { type: 'string' },
            endpoint: { type: 'string' },
            autoStyleDirection: { type: 'boolean' },
            hookQualityGate: { type: 'boolean' },
            brollCurator: { type: 'boolean' }
          }
        },
        media: {
          type: 'object',
          properties: {
            pexelsApiKey: { type: 'string' },
            pixabayApiKey: { type: 'string' },
            unsplashAccessKey: { type: 'string' },
            whisperApiKey: { type: 'string' },
            aiVisualProvider: { type: 'string', enum: AI_VISUAL_PROVIDER_IDS, description: 'Motor de imagens IA (2.5D) no fallback' },
            useAiVisuals: { type: 'boolean' },
            aiVideoProvider: { type: 'string', enum: AI_VIDEO_PROVIDER_IDS, description: 'Motor de vídeo IA ≤5s no fallback de stock fraco' },
            aiVideoMaxClips: { type: 'integer', minimum: 0, maximum: 6, description: 'Máximo de clipes de vídeo IA por render (0 desativa; padrão 1)' }
          }
        },
        tts: {
          type: 'object',
          properties: {
            provider: { type: 'string' },
            edgeVoice: { type: 'string' },
            openaiApiKey: { type: 'string' },
            openaiVoice: { type: 'string' },
            elevenLabsApiKey: { type: 'string' },
            elevenLabsVoiceId: { type: 'string' }
          }
        },
        integration: {
          type: 'object',
          properties: {
            social360Url: { type: 'string' },
            apiKey: { type: 'string' }
          }
        },
        brandKit: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            handle: { type: 'string' },
            primaryColor: { type: 'string' },
            accentColor: { type: 'string' },
            logoPath: { type: 'string' },
            logoPosition: { type: 'string' }
          }
        },
        auth: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            username: { type: 'string' },
            passwordHash: { type: 'string' },
            sessionSecret: { type: 'string' }
          }
        }
      }
    }
  },
  {
    name: 'get_storage',
    description: 'Resumo de uso de armazenamento (projetos, uploads, outputs, temporários).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'cleanup_storage',
    description: 'Executa limpeza de armazenamento (pastas work* órfãs e retenção de projetos antigos se solicitado).',
    inputSchema: {
      type: 'object',
      properties: {
        retentionDays: { type: 'integer', minimum: 1, maximum: 365 },
        cleanOrphanWorkOnly: { type: 'boolean' },
        dryRun: { type: 'boolean' }
      }
    }
  },
  {
    name: 'list_social360_clients',
    description: 'Lista clientes/marcas disponíveis no Social360 para vincular ao projeto.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'send_project_to_social360',
    description: 'Envia os vídeos renderizados do projeto para o webhook do Social360.',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },
  {
    name: 'run_autoclip',
    description: 'Cria projeto e enfileira Auto-Clipping (cortes virais) a partir de um vídeo longo local (sourceVideoPath). Retorna jobId.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceVideoPath: { type: 'string', description: 'Caminho local do vídeo longo (MP4/MOV/WebM/MKV)' },
        title: { type: 'string' },
        format: { type: 'string', enum: Object.keys(VIDEO_FORMATS) },
        captionStyle: { type: 'string' },
        maxClips: { type: 'integer', minimum: 1, maximum: 5 },
        targetDurationSec: { type: 'integer', minimum: 15, maximum: 60 },
        removeSilences: { type: 'boolean' },
        idempotencyKey: idempotencyProp
      },
      required: ['sourceVideoPath']
    }
  },
  {
    name: 'run_talking_head',
    description: 'Cria projeto e enfileira pós-produção Talking Head (Jump Cuts + B-Roll IA + karaokê) a partir de um vídeo gravado local. Retorna jobId.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceVideoPath: { type: 'string', description: 'Caminho local do vídeo gravado (MP4/MOV/WebM/MKV)' },
        title: { type: 'string' },
        format: { type: 'string', enum: Object.keys(VIDEO_FORMATS) },
        captionStyle: { type: 'string' },
        captionMode: { type: 'string', enum: CAPTION_MODES.map(m => m.id) },
        colorGrade: { type: 'string', enum: COLOR_GRADES.map(g => g.id) },
        musicMood: { type: 'string', enum: MUSIC_MOODS.map(m => m.id) },
        removeSilences: { type: 'boolean' },
        injectBroll: { type: 'boolean' },
        idempotencyKey: idempotencyProp
      },
      required: ['sourceVideoPath']
    }
  },

  // ── Observabilidade, custos reais e telemetria ───────────────────────────
  {
    name: 'get_job_metrics',
    description: 'Retorna métricas reais e custos estimados de um job (tokens LLM por modelo, caracteres/requisições TTS, tempo por etapa e render engines).',
    inputSchema: { type: 'object', properties: { jobId: jobIdProp }, required: ['jobId'] }
  },
  {
    name: 'list_job_metrics',
    description: 'Lista métricas/custos persistidos (job_metrics) por projeto e tipo de job.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        type: { type: 'string', enum: ['render', 'ab_hooks', 'autoclip', 'talking_head'] },
        limit: { type: 'integer', minimum: 1, maximum: 200 }
      }
    }
  },
  {
    name: 'get_project_costs',
    description: 'Retorna o resumo consolidado de custos reais do projeto (agregado por categoria/provedor/modelo e por job).',
    inputSchema: { type: 'object', properties: { projectId: projectIdProp }, required: ['projectId'] }
  },

  // ── Biblioteca de ativos e receitas versionadas ──────────────────────────
  {
    name: 'list_library_items',
    description: 'Lista itens da biblioteca versionada (templates de Blueprint, brand kits, receitas de operações e mídias reutilizáveis) com filtros por tipo, tag ou busca textual.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['template', 'brand_kit', 'recipe', 'media'] },
        tag: { type: 'string' },
        q: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer' },
        includeData: { type: 'boolean' }
      }
    }
  },
  {
    name: 'get_library_item',
    description: 'Retorna um item da biblioteca (versão atual ou específica) incluindo dados, checksum e histórico resumido de versões.',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        version: { type: 'integer', minimum: 1 },
        includeVersions: { type: 'boolean' }
      },
      required: ['itemId']
    }
  },
  {
    name: 'create_library_item',
    description: 'Cria item versionado na biblioteca (v1): kind=template (parcial de Blueprint), brand_kit (marca), recipe (operations tipadas; suporta variáveis {{nome}}) ou media (arquivo local reutilizável).',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['template', 'brand_kit', 'recipe', 'media'] },
        name: { type: 'string' },
        description: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        data: { type: 'object' },
        metadata: { type: 'object' },
        changelog: { type: 'string' }
      },
      required: ['kind', 'name', 'data']
    }
  },
  {
    name: 'update_library_item',
    description: 'Atualiza metadados (nome, descrição, tags) de um item da biblioteca sem criar nova versão de conteúdo.',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } }
      },
      required: ['itemId']
    }
  },
  {
    name: 'create_library_item_version',
    description: 'Cria uma nova versão imutável de conteúdo para um item da biblioteca existente (incrementa currentVersion e recalcula checksum).',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        data: { type: 'object' },
        metadata: { type: 'object' },
        changelog: { type: 'string' }
      },
      required: ['itemId', 'data']
    }
  },
  {
    name: 'apply_library_item',
    description: 'Aplica um item da biblioteca a um projeto com edição transacional (dryRun suportado): template/brand_kit/recipe via operações estruturadas e media em uma cena (sceneIndex/sceneId).',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        projectId: projectIdProp,
        version: { type: 'integer', minimum: 1 },
        dryRun: { type: 'boolean' },
        expectedChecksum: { type: 'string' },
        expectedUpdatedAt: { type: 'string' },
        sceneIndex: { type: 'integer', minimum: 1 },
        sceneId: { type: 'string' },
        mediaName: { type: 'string' },
        variables: { type: 'object' },
        includeBlueprint: { type: 'boolean' }
      },
      required: ['itemId', 'projectId']
    }
  },
  {
    name: 'delete_library_item',
    description: 'Remove um item da biblioteca e todas as suas versões.',
    inputSchema: { type: 'object', properties: { itemId: { type: 'string' } }, required: ['itemId'] }
  },

  // ── Operações em lote ────────────────────────────────────────────────────
  {
    name: 'run_batch_operation',
    description: 'Executa operação em lote em múltiplos projetos com isolamento de falhas e relatório consolidado persistido (batchId): render (enfileira), edit (edição estruturada), qa (QA fechado) ou apply_library.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['render', 'edit', 'qa', 'apply_library'] },
        items: {
          type: 'array',
          items: { type: 'object' },
          description: 'Itens por projeto: { projectId, ...opções específicas da operação }'
        },
        projectIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Atalho: lista de projectIds usando "options" compartilhadas'
        },
        options: { type: 'object', description: 'Opções compartilhadas (ex: quality, useAiVisuals, aiVideoProvider, aiVideoMaxClips, operations, itemId, dryRun)' },
        stopOnError: { type: 'boolean' },
        batchId: { type: 'string' }
      },
      required: ['operation']
    }
  },
  {
    name: 'get_batch_report',
    description: 'Retorna o relatório consolidado persistido de um lote (batchId): status por item, erros, jobIds e resumo.',
    inputSchema: { type: 'object', properties: { batchId: { type: 'string' } }, required: ['batchId'] }
  },
  {
    name: 'list_batches',
    description: 'Lista os lotes concluídos mais recentes com resumo.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } } }
  },

  // ── Webhooks assinados, entregas persistentes e eventos/SSE ──────────────
  {
    name: 'register_webhook',
    description: 'Registra webhook assinado (HMAC-SHA256 em X-Video360-Signature sobre "<timestamp>.<body>") para eventos video.rendered, video.preview_ready, video.render_failed, video.cancelled, batch.completed ou webhook.test. Retorna o secret apenas na criação.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        events: { type: 'array', items: { type: 'string', enum: WEBHOOK_EVENTS } },
        secret: { type: 'string', description: 'Opcional (mín. 8 chars). Se omitido, um secret forte é gerado.' },
        projectId: projectIdProp,
        description: { type: 'string' },
        active: { type: 'boolean' }
      },
      required: ['url']
    }
  },
  {
    name: 'list_webhooks',
    description: 'Lista webhooks registrados (segredos mascarados) com filtros por projeto, status e evento.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        active: { type: 'boolean' },
        event: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 }
      }
    }
  },
  {
    name: 'update_webhook',
    description: 'Atualiza URL/eventos/descrição/status de um webhook; rotateSecret=true gera novo segredo e o retorna uma única vez.',
    inputSchema: {
      type: 'object',
      properties: {
        webhookId: { type: 'string' },
        url: { type: 'string' },
        events: { type: 'array', items: { type: 'string' } },
        description: { type: 'string' },
        active: { type: 'boolean' },
        rotateSecret: { type: 'boolean' }
      },
      required: ['webhookId']
    }
  },
  {
    name: 'delete_webhook',
    description: 'Remove um webhook registrado (entregas já criadas permanecem no histórico).',
    inputSchema: { type: 'object', properties: { webhookId: { type: 'string' } }, required: ['webhookId'] }
  },
  {
    name: 'list_webhook_deliveries',
    description: 'Lista entregas de webhooks persistidas (pending/delivered/failed) com tentativas, status HTTP, erros e próximo agendamento.',
    inputSchema: {
      type: 'object',
      properties: {
        webhookId: { type: 'string' },
        projectId: projectIdProp,
        jobId: jobIdProp,
        status: { type: 'string', enum: ['pending', 'delivered', 'failed'] },
        event: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        offset: { type: 'integer' }
      }
    }
  },
  {
    name: 'replay_webhook_delivery',
    description: 'Reexecuta imediatamente uma entrega de webhook (reinicia tentativas e tenta POST assinado agora).',
    inputSchema: { type: 'object', properties: { deliveryId: { type: 'string' } }, required: ['deliveryId'] }
  },
  {
    name: 'process_due_webhooks',
    description: 'Processa manualmente a fila de entregas de webhook vencidas (retentativas com backoff).',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } } }
  },
  {
    name: 'list_events',
    description: 'Lista eventos persistidos de agentes (agent_events) com cursor afterId para polling incremental; use /api/events/stream (SSE) para streaming com replay por Last-Event-ID.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: projectIdProp,
        jobId: jobIdProp,
        batchId: { type: 'string' },
        eventType: { type: 'string' },
        afterId: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
        order: { type: 'string', enum: ['asc', 'desc'] }
      }
    }
  }
];

// Aliases auxiliares para descrições de schema (evita unused warnings em bundlers)
void SCENE_LAYOUTS; void CAMERA_MOTIONS; void MEDIA_STRATEGIES;

function requireProjectOrThrow(projectId) {
  const project = getProjectById(projectId);
  if (!project) {
    throw new AppError('PROJECT_NOT_FOUND', `Projeto "${projectId}" não encontrado.`, {
      status: 404,
      details: { projectId }
    });
  }
  return project;
}

function requireLocalFile(filePath, label = 'arquivo') {
  const p = String(filePath || '').trim();
  if (!p) throw new AppError('INVALID_ARGUMENTS', `Informe o caminho do ${label}.`, { status: 400 });
  if (!fs.existsSync(p)) {
    throw new AppError('FILE_NOT_FOUND', `${label} não encontrado: ${p}`, { status: 404, details: { path: p } });
  }
  return p;
}

async function executeMcpTool(toolName, args = {}) {
  const a = args && typeof args === 'object' ? args : {};
  switch (toolName) {
    // ── Projetos & Blueprint ──────────────────────────────────────────────
    case 'create_video_blueprint': {
      const blueprint = await directVideoBlueprint(a);
      const project = createProjectRecord({
        blueprint,
        sourceImageUrl: a.sourceImageUrl || null,
        webhookUrl: a.webhookUrl || null,
        social360PackageId: a.social360PackageId || null,
        clientId: a.clientId || null
      });
      let queued = null;
      if (a.autoRender) {
        const quality = ['draft', 'hd720', 'final'].includes(a.quality) ? a.quality : 'hd720';
        queued = enqueueRenderJob(project.id, {
          quality,
          useAiVisuals: a.useAiVisuals !== false,
          aiVideoProvider: a.aiVideoProvider,
          aiVideoMaxClips: a.aiVideoMaxClips,
          idempotencyKey: a.idempotencyKey || null
        });
      }
      const fresh = getProjectById(project.id);
      return { ...fresh, jobId: queued?.jobId || null, deduplicated: Boolean(queued?.deduplicated) };
    }

    case 'create_project_from_blueprint': {
      const imported = importProjectPayload(
        { blueprint: a.blueprint, title: a.title },
        {
          title: a.title || undefined,
          sourceImageUrl: a.sourceImageUrl,
          webhookUrl: a.webhookUrl,
          social360PackageId: a.social360PackageId,
          clientId: a.clientId
        }
      );
      let queued = null;
      if (a.autoRender) {
        const quality = ['draft', 'hd720', 'final'].includes(a.quality) ? a.quality : 'hd720';
        queued = enqueueRenderJob(imported.project.id, {
          quality,
          useAiVisuals: a.useAiVisuals !== false,
          aiVideoProvider: a.aiVideoProvider,
          aiVideoMaxClips: a.aiVideoMaxClips,
          idempotencyKey: a.idempotencyKey || null
        });
      }
      return {
        ok: true,
        project: getProjectById(imported.project.id),
        jobId: queued?.jobId || null,
        deduplicated: Boolean(queued?.deduplicated),
        warnings: imported.warnings,
        droppedMedia: imported.droppedMedia
      };
    }

    case 'revise_video_blueprint': {
      const project = requireProjectOrThrow(a.projectId);
      const instruction = String(a.instruction || '').trim();
      if (!instruction) throw new AppError('INVALID_ARGUMENTS', 'Informe "instruction" para revisar o Blueprint.', { status: 400 });
      const rev = await reviseVideoBlueprint(project.blueprint, instruction);
      const applied = applyRevisedBlueprint({
        project,
        blueprint: rev.blueprint,
        instruction,
        reply: rev.reply,
        engine: rev.engine,
        dryRun: Boolean(a.dryRun),
        expectedChecksum: a.expectedChecksum || null,
        expectedUpdatedAt: a.expectedUpdatedAt || null,
        includeBlueprint: Boolean(a.dryRun)
      });
      const base = {
        ok: true,
        reply: rev.reply,
        engine: rev.engine,
        dryRun: Boolean(a.dryRun),
        valid: applied.valid,
        changed: applied.changed,
        checksumBefore: applied.checksumBefore,
        checksumAfter: applied.checksumAfter,
        changes: applied.changes,
        changesCount: applied.changesCount,
        validation: applied.validation
      };
      if (applied.dryRun) return { ...base, proposedBlueprint: applied.proposedBlueprint };
      return { ...base, project: applied.project };
    }

    case 'edit_video_blueprint': {
      const result = editProjectBlueprint({
        projectId: a.projectId,
        operations: a.operations,
        dryRun: Boolean(a.dryRun),
        validateOnly: Boolean(a.validateOnly),
        expectedChecksum: a.expectedChecksum || null,
        expectedUpdatedAt: a.expectedUpdatedAt || null,
        label: a.label || null,
        includeBlueprint: a.includeBlueprint !== false
      });
      return {
        ...result,
        ok: true,
        message: result.applied
          ? `Edição aplicada (${result.changesCount} alteração(ões)).`
          : (result.dryRun ? 'Dry-run concluído (nenhuma alteração salva).' : 'Validação concluída.')
      };
    }

    case 'validate_video_blueprint': {
      if (a.projectId) {
        const result = editProjectBlueprint({
          projectId: a.projectId,
          operations: Array.isArray(a.operations) ? a.operations : [],
          validateOnly: true,
          includeBlueprint: a.includeBlueprint !== false
        });
        return { ...result, ok: true };
      }
      if (a.blueprint && typeof a.blueprint === 'object') {
        const rawValidation = validateBlueprint(a.blueprint);
        const sanitized = sanitizeBlueprint(a.blueprint, {}, loadSettings());
        const finalValidation = validateBlueprint(sanitized);
        const errorKeys = new Set((rawValidation.errors || []).map(e => `${e.code}|${e.path}`));
        const errors = [
          ...(rawValidation.errors || []),
          ...(finalValidation.errors || []).filter(e => !errorKeys.has(`${e.code}|${e.path}`))
        ];
        return {
          ok: true,
          valid: errors.length === 0,
          validation: {
            ok: errors.length === 0,
            errors,
            warnings: finalValidation.warnings,
            checks: finalValidation.checks,
            stats: finalValidation.stats,
            sceneDiagnostics: finalValidation.sceneDiagnostics
          },
          proposedBlueprint: sanitized
        };
      }
      throw new AppError('INVALID_ARGUMENTS', 'Informe projectId (+operations opcional) ou blueprint.', { status: 400 });
    }

    case 'get_video_project': {
      const project = requireProjectOrThrow(a.projectId);
      const active = getActiveJob();
      return {
        ...project,
        activeJob: active && active.projectId === project.id ? active : null
      };
    }

    case 'list_video_projects': {
      return { ok: true, projects: listProjects(Number(a.limit) || 20) };
    }

    case 'delete_video_project': {
      const project = requireProjectOrThrow(a.projectId);
      const deleted = deleteProject(project.id);
      return { ok: true, deleted, projectId: project.id };
    }

    case 'duplicate_video_project': {
      const source = requireProjectOrThrow(a.projectId);
      const overrides = a.overrides && typeof a.overrides === 'object' ? a.overrides : {};
      const clonedBp = JSON.parse(JSON.stringify(source.blueprint || {}));
      clonedBp.projectTitle = `${overrides.title || source.title || clonedBp.projectTitle || 'Projeto'} (Cópia)`.slice(0, 88);
      if (Array.isArray(clonedBp.scenes)) {
        clonedBp.scenes = clonedBp.scenes.map(sc => ({
          ...sc,
          customMediaPath: null,
          customMediaType: null,
          customMediaName: null,
          visualMode: sc.visualMode === 'user_upload' ? 'auto' : (sc.visualMode || 'auto')
        }));
      }
      if (clonedBp.audio) {
        clonedBp.audio.customMusicPath = null;
        clonedBp.audio.customMusicName = null;
      }
      const duplicated = createProjectRecord({
        blueprint: clonedBp,
        sourceImageUrl: overrides.sourceImageUrl !== undefined ? overrides.sourceImageUrl : source.sourceImageUrl,
        webhookUrl: overrides.webhookUrl !== undefined ? overrides.webhookUrl : null,
        clientId: overrides.clientId !== undefined ? overrides.clientId : source.clientId
      });
      return { ok: true, project: duplicated };
    }

    case 'undo_video_blueprint': {
      const project = undoProjectBlueprint(a.projectId);
      return { ok: true, project };
    }

    case 'redo_video_blueprint': {
      const project = redoProjectBlueprint(a.projectId);
      return { ok: true, project };
    }

    case 'restore_video_version': {
      const project = restoreProjectVersion(a.projectId, a.index);
      return { ok: true, project };
    }

    // ── Render & Control Plane ────────────────────────────────────────────
    case 'render_video_project': {
      requireProjectOrThrow(a.projectId);
      const quality = ['draft', 'hd720', 'final'].includes(a.quality) ? a.quality : 'final';
      const queued = enqueueRenderJob(a.projectId, {
        quality,
        useAiVisuals: a.useAiVisuals !== false,
        aiVideoProvider: a.aiVideoProvider,
        aiVideoMaxClips: a.aiVideoMaxClips,
        autoHeal: Boolean(a.autoHeal),
        runPostQa: Boolean(a.runPostQa),
        minQaScore: a.minQaScore !== undefined ? Number(a.minQaScore) : undefined,
        priority: a.priority !== undefined ? Number(a.priority) : 0,
        maxAttempts: a.maxAttempts,
        timeoutSec: a.timeoutSec,
        idempotencyKey: a.idempotencyKey || null
      });
      return {
        ok: true,
        projectId: a.projectId,
        quality,
        jobId: queued.jobId,
        job: queued.job,
        deduplicated: queued.deduplicated,
        dedupeReason: queued.dedupeReason,
        project: queued.project
      };
    }

    case 'get_job': {
      const found = getJobWithProject(a.jobId);
      if (!found) {
        throw new AppError('JOB_NOT_FOUND', `Job "${a.jobId}" não encontrado.`, { status: 404, details: { jobId: a.jobId } });
      }
      return { ok: true, ...found };
    }

    case 'list_jobs': {
      const result = listJobs({
        projectId: a.projectId,
        status: a.status,
        type: a.type,
        limit: a.limit,
        offset: a.offset,
        includeEvents: Boolean(a.includeEvents)
      });
      return { ok: true, ...result, activeJob: getActiveJob() };
    }

    case 'cancel_job': {
      const result = cancelJob(a.jobId, { reason: a.reason || null });
      if (!result.cancelled) {
        throw new AppError('JOB_NOT_CANCELLABLE', result.reason || 'Job não pode ser cancelado no estado atual.', {
          status: 409,
          details: { jobId: a.jobId, status: result.job?.status || null }
        });
      }
      return { ok: true, ...result };
    }

    case 'retry_job': {
      const result = retryJob(a.jobId, {
        idempotencyKey: a.idempotencyKey || null,
        priority: a.priority,
        timeoutSec: a.timeoutSec
      });
      return {
        ok: true,
        jobId: result.jobId,
        job: result.job,
        project: result.project,
        retriedFrom: result.retriedFrom,
        deduplicated: result.deduplicated
      };
    }

    case 'get_active_job': {
      return { ok: true, job: getActiveJob() };
    }

    // ── QA & Auto-heal ────────────────────────────────────────────────────
    case 'run_project_qa': {
      const qa = await runProjectQa({
        projectId: a.projectId,
        fileName: a.fileName || null,
        runVisualQa: Boolean(a.runVisualQa),
        keyframes: Boolean(a.keyframes),
        save: a.save !== false,
        timeoutMs: Number(a.timeoutMs) || 180000
      });
      return { ok: true, qa, project: getProjectById(a.projectId) };
    }

    case 'get_project_qa': {
      const project = requireProjectOrThrow(a.projectId);
      return {
        ok: true,
        projectId: project.id,
        renderQa: project.renderQa || null,
        visualQa: project.visualQa || null,
        blueprintChecksum: project.blueprintChecksum
      };
    }

    case 'probe_media': {
      const probe = await probeMediaTool({ filePath: a.filePath, projectId: a.projectId, fileName: a.fileName });
      return { ok: true, ...probe };
    }

    case 'generate_contact_sheet': {
      const result = await generateContactSheetForProject({
        projectId: a.projectId,
        fileName: a.fileName || null,
        timestamps: Array.isArray(a.timestamps) ? a.timestamps : null,
        keyframes: Boolean(a.keyframes),
        save: a.save !== false
      });
      return { ok: true, ...result };
    }

    case 'run_visual_qa': {
      const project = requireProjectOrThrow(a.projectId);
      const outputs = project.outputs || [];
      if (outputs.length === 0) {
        throw new AppError('PROJECT_NOT_READY', 'Renderize o vídeo antes de rodar o Auto-QA Visual.', { status: 400 });
      }
      const chosen = (a.fileName && outputs.find(o => o.fileName === a.fileName))
        || outputs.find(o => !o.isDraft)
        || outputs[0];
      const videoPath = path.join(OUTPUT_DIR, project.id, path.basename(chosen.fileName));
      if (!fs.existsSync(videoPath)) {
        throw new AppError('FILE_NOT_FOUND', 'Arquivo MP4 não encontrado em disco.', { status: 404 });
      }
      const sbFile = `storyboard_${path.basename(chosen.fileName).replace(/\.mp4$/i, '')}.jpg`;
      const sbPath = path.join(OUTPUT_DIR, project.id, sbFile);
      const qa = await runVisualQaAudit({ videoPath, storyboardOutPath: sbPath, projectTitle: project.title });
      const qaRecord = {
        ...qa,
        fileName: chosen.fileName,
        storyboardUrl: `/api/projects/${project.id}/files/${encodeURIComponent(sbFile)}?t=${Date.now()}`
      };
      const updated = updateProject(project.id, p => ({ ...p, visualQa: qaRecord }));
      return { ok: true, visualQa: qaRecord, project: updated };
    }

    case 'auto_heal_video_project': {
      const project = requireProjectOrThrow(a.projectId);
      const heal = await runAutoHealEdit(project.id, {
        fixPrompt: a.fixPrompt,
        dryRun: Boolean(a.dryRun),
        expectedChecksum: a.expectedChecksum || null
      });
      if (heal.dryRun) {
        return {
          ok: true,
          dryRun: true,
          reply: heal.reply,
          engine: heal.engine,
          valid: heal.valid,
          changes: heal.changes,
          validation: heal.validation,
          proposedBlueprint: heal.proposedBlueprint
        };
      }
      if (a.autoRender === false) {
        return {
          ok: true,
          reply: heal.reply,
          engine: heal.engine,
          changes: heal.changes,
          applied: heal.applied,
          project: heal.project
        };
      }
      const lastOut = (project.outputs || [])[0];
      const quality = ['hd720', 'final'].includes(a.quality)
        ? a.quality
        : (lastOut?.quality === 'final' ? 'final' : 'hd720');
      const queued = enqueueRenderJob(project.id, {
        useAiVisuals: true,
        aiVideoProvider: a.aiVideoProvider,
        aiVideoMaxClips: a.aiVideoMaxClips,
        quality,
        runPostQa: true,
        initialQaScore: project.visualQa?.overallScore || null,
        idempotencyKey: a.idempotencyKey || null
      });
      return {
        ok: true,
        reply: heal.reply,
        engine: heal.engine,
        changes: heal.changes,
        applied: heal.applied,
        quality,
        jobId: queued.jobId,
        deduplicated: queued.deduplicated,
        project: queued.project
      };
    }

    case 'generate_thumbnails': {
      const project = requireProjectOrThrow(a.projectId);
      const projDir = path.join(OUTPUT_DIR, project.id);
      fs.mkdirSync(projDir, { recursive: true });
      const ctrThumbnails = await generateCtrThumbnailsForProject(project, projDir, String(a.customTitle || '').trim());
      const updated = updateProject(project.id, p => ({ ...p, ctrThumbnails }));
      return { ok: true, ctrThumbnails, project: updated };
    }

    case 'generate_ab_hooks': {
      const project = requireProjectOrThrow(a.projectId);
      const { hooks, engine } = await generateAbHooks(project.blueprint);
      const updated = updateProject(project.id, p => ({ ...p, abHooks: hooks, abHooksEngine: engine }));
      return { ok: true, abHooks: hooks, engine, project: updated };
    }

    case 'apply_ab_hook': {
      const project = requireProjectOrThrow(a.projectId);
      const hookId = String(a.hookId || '').toUpperCase();
      const hk = (project.abHooks || []).find(h => h.id === hookId);
      if (!hk) {
        throw new AppError('NOT_FOUND', `Variação de gancho "${hookId}" não encontrada. Gere os ganchos A/B primeiro.`, {
          status: 404,
          details: { hookId, available: (project.abHooks || []).map(h => h.id) }
        });
      }
      const nextBp = JSON.parse(JSON.stringify(project.blueprint));
      if (nextBp.scenes?.[0]) {
        nextBp.scenes[0] = {
          ...nextBp.scenes[0],
          badge: hk.badge || `GANCHO ${hk.id}`,
          headline: hk.headline,
          narration: hk.narration,
          visualQuery: hk.visualQuery || nextBp.scenes[0].visualQuery,
          cameraMotion: hk.cameraMotion || 'zoom-in'
        };
      }
      const updated = updateProject(project.id, p => {
        const hist = appendBlueprintHistory(p, nextBp, `🎯 Gancho ${hk.id} (${hk.angle})`);
        return { ...p, blueprint: nextBp, ...hist };
      });
      return { ok: true, hookId, project: updated };
    }

    case 'render_ab_hooks': {
      const project = requireProjectOrThrow(a.projectId);
      if (!Array.isArray(project.abHooks) || project.abHooks.length === 0) {
        throw new AppError('PROJECT_NOT_READY', 'Gere os 3 Ganchos A/B primeiro (generate_ab_hooks).', { status: 400 });
      }
      const quality = a.quality === 'final' ? 'final' : 'hd720';
      const queued = enqueueAbHooksRenderJob(project.id, {
        quality,
        aiVideoProvider: a.aiVideoProvider,
        aiVideoMaxClips: a.aiVideoMaxClips,
        priority: Number(a.priority) || 0,
        idempotencyKey: a.idempotencyKey || null
      });
      return {
        ok: true,
        quality,
        jobId: queued.jobId,
        deduplicated: queued.deduplicated,
        project: queued.project
      };
    }

    case 'generate_media_previews': {
      const project = requireProjectOrThrow(a.projectId);
      const bp = project.blueprint || {};
      const scenes = Array.isArray(bp.scenes) ? bp.scenes : [];
      if (scenes.length === 0) throw new AppError('PROJECT_NOT_READY', 'Nenhuma cena encontrada no projeto.', { status: 400 });
      const projDir = path.join(OUTPUT_DIR, project.id);
      const workPreviewDir = path.join(projDir, 'work_previews');
      fs.mkdirSync(workPreviewDir, { recursive: true });
      const primaryFormat = (bp.formats || ['9:16'])[0] || '9:16';
      const projectSeed = String(project.id || 'v360').split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 90000, 1000);
      const sceneMediaMeta = new Array(scenes.length);
      const usedAssetIds = new Set();
      try {
        for (let i = 0; i < scenes.length; i++) {
          const scene = scenes[i];
          try {
            const visualRes = await resolveSceneVisual(scene, workPreviewDir, {
              brandColors: bp.brand?.colors,
              useAiVisuals: true,
              mediaStrategy: bp.mediaStrategy || 'smart',
              primaryFormat,
              colorGrade: bp.colorGrade || 'auto',
              captionStyle: bp.captionStyle || 'hormozi-bold',
              projectSeed,
              preferFastTiny: true,
              isDraft: true,
              enableVisionCuration: false,
              wantSecondaryClip: false,
              aiVideoMaxClips: 0,
              usedAssetIds,
              projectTitle: bp.projectTitle || project.title || ''
            });
            const previewPath = path.join(projDir, 'previews', `scene_${i + 1}.jpg`);
            const ok = await extractVisualPreviewJpeg(visualRes, previewPath);
            sceneMediaMeta[i] = { sceneIndex: i, source: visualRes?.source || 'media', type: visualRes?.type || 'image', hasPreview: ok };
          } catch (sceneErr) {
            sceneMediaMeta[i] = { sceneIndex: i, source: 'error', error: sceneErr.message, hasPreview: false };
          }
        }
      } finally {
        try { fs.rmSync(workPreviewDir, { recursive: true, force: true }); } catch {}
      }
      const updated = updateProject(project.id, p => ({ ...p, sceneMediaMeta }));
      return { ok: true, sceneMediaMeta, project: updated };
    }

    case 'audit_blueprint_with_jev': {
      const project = requireProjectOrThrow(a.projectId);
      const jevCfg = resolveJevConfig();
      if (!jevCfg.apiKey) {
        throw new AppError('PROVIDER_UNAVAILABLE', 'Configure a OpenRouter API Key (Jev ou LLM OpenRouter) para auditar com o Jev.', { status: 400 });
      }
      const audit = await evaluateBlueprintWithJev(project.blueprint, { title: project.title }, { enabled: true });
      if (!audit) {
        throw new AppError('UPSTREAM_ERROR', 'Jev não retornou avaliação. Verifique a chave OpenRouter e créditos.', { status: 502, retryable: true });
      }
      const applyRecommended = Boolean(a.applyRecommended);
      const updated = updateProject(project.id, p => {
        const nextBp = { ...(p.blueprint || {}), jevAudit: audit };
        if (applyRecommended && audit.recommendedCaptionStyle) nextBp.captionStyle = audit.recommendedCaptionStyle;
        if (applyRecommended && nextBp.scenes?.[0] && audit.openingCameraMotion) nextBp.scenes[0].cameraMotion = audit.openingCameraMotion;
        return { ...p, blueprint: nextBp };
      });
      return { ok: true, audit, project: updated };
    }

    // ── Artefatos ─────────────────────────────────────────────────────────
    case 'get_project_manifest': {
      const project = requireProjectOrThrow(a.projectId);
      const ensured = ensureProjectArtifacts(project, { write: true });
      return {
        ok: true,
        projectId: project.id,
        manifest: ensured.manifest,
        manifestSha256: ensured.manifestSha256,
        manifestUrl: ensured.manifestUrl,
        subtitles: ensured.subtitles
      };
    }

    case 'get_project_artifacts': {
      requireProjectOrThrow(a.projectId);
      const listing = listProjectArtifacts(a.projectId, { write: true });
      return { ok: true, ...listing };
    }

    case 'get_subtitles': {
      const project = requireProjectOrThrow(a.projectId);
      const format = String(a.format || 'srt').toLowerCase() === 'vtt' ? 'vtt' : 'srt';
      const content = buildSubtitles(project, format);
      const out = {
        ok: true,
        projectId: project.id,
        format,
        cuesCount: (content.match(/-->/g) || []).length,
        url: `/api/projects/${project.id}/subtitles.${format}`,
        sha256: require('../contracts/checksum').sha256Hex(content),
        length: content.length
      };
      if (a.includeContent !== false) out.content = content;
      return out;
    }

    case 'export_project': {
      const project = requireProjectOrThrow(a.projectId);
      return { ok: true, ...buildProjectExport(project) };
    }

    case 'import_project': {
      const payload = a.export && typeof a.export === 'object'
        ? a.export
        : (a.blueprint && typeof a.blueprint === 'object' ? { blueprint: a.blueprint } : a);
      const imported = importProjectPayload(payload, {
        title: a.title || undefined,
        sourceImageUrl: a.sourceImageUrl,
        webhookUrl: a.webhookUrl,
        clientId: a.clientId
      });
      let queued = null;
      if (a.autoRender) {
        const quality = ['draft', 'hd720', 'final'].includes(a.quality) ? a.quality : 'hd720';
        queued = enqueueRenderJob(imported.project.id, {
          quality,
          aiVideoProvider: a.aiVideoProvider,
          aiVideoMaxClips: a.aiVideoMaxClips,
          idempotencyKey: a.idempotencyKey || null
        });
      }
      return {
        ok: true,
        project: getProjectById(imported.project.id),
        jobId: queued?.jobId || null,
        warnings: imported.warnings,
        droppedMedia: imported.droppedMedia,
        sourceSchemaVersion: imported.sourceSchemaVersion
      };
    }

    // ── Config, sistema e integrações ─────────────────────────────────────
    case 'get_config_options':
      return buildConfigOptions();

    case 'get_health':
      return buildHealthPayload();

    case 'get_settings':
      return { ok: true, settings: getMaskedSettings() };

    case 'update_settings': {
      const source = (a.settings && typeof a.settings === 'object' && !Array.isArray(a.settings))
        ? a.settings
        : a;
      const patch = {};
      for (const section of ['llm', 'jev', 'media', 'tts', 'integration', 'brandKit', 'auth']) {
        if (source[section] && typeof source[section] === 'object' && !Array.isArray(source[section])) {
          patch[section] = source[section];
        }
      }
      if (Object.keys(patch).length === 0) {
        throw new AppError(
          'INVALID_ARGUMENTS',
          'Informe ao menos uma seção válida: llm, jev, media, tts, integration, brandKit ou auth.',
          { status: 400 }
        );
      }
      saveSettings(patch);
      return {
        ok: true,
        settings: getMaskedSettings(),
        message: 'Configurações atualizadas com sucesso.'
      };
    }

    case 'get_storage':
      return { ok: true, storage: getStorageSummary() };

    case 'cleanup_storage': {
      const retentionDays = Math.max(1, Math.min(365, Number(a.retentionDays) || 15));
      const cleanOrphanWorkOnly = Boolean(a.cleanOrphanWorkOnly);
      if (a.dryRun) {
        return {
          ok: true,
          dryRun: true,
          storage: getStorageSummary(),
          message: 'Dry-run: nenhuma pasta foi removida.'
        };
      }
      const result = runStorageCleanup({ retentionDays, cleanOrphanWorkOnly });
      return { ok: true, ...result };
    }

    case 'list_social360_clients':
      return listSocial360Clients();

    case 'send_project_to_social360': {
      const project = requireProjectOrThrow(a.projectId);
      const result = await sendProjectToSocial360(project);
      return { ok: true, ...result };
    }

    case 'run_autoclip': {
      const sourceVideoPath = requireLocalFile(a.sourceVideoPath, 'vídeo longo');
      const saved = loadSettings();
      const bk = saved.brandKit || {};
      const title = String(a.title || path.parse(path.basename(sourceVideoPath)).name).trim();
      const formatId = Object.keys(VIDEO_FORMATS).includes(a.format) ? a.format : '9:16';
      const captionStyle = a.captionStyle || 'hormozi-bold';
      const maxClips = Math.max(1, Math.min(5, Number(a.maxClips) || 3));
      const targetDurationSec = Math.max(15, Math.min(60, Number(a.targetDurationSec) || 35));
      const removeSilences = a.removeSilences !== false;
      const blueprint = sanitizeBlueprint({
        projectTitle: `✂️ ${title}`,
        formats: [formatId],
        captionStyle,
        brand: {
          name: a.brandName || bk.name || 'Anauê Design',
          handle: a.brandHandle || bk.handle || '@anauedesign',
          colors: [bk.primaryColor || '#0052FF', '#0A0E17', bk.accentColor || '#00D2FF']
        },
        scenes: [{
          role: 'hook',
          badge: 'AUTO-CLIPPING',
          headline: title.slice(0, 72),
          narration: `Cortes automáticos gerados a partir de ${path.basename(sourceVideoPath)}.`,
          visualQuery: 'podcast studio video'
        }],
        directorNotes: `Modo Auto-Clipping (OpusClip): extraindo até ${maxClips} cortes de ~${targetDurationSec}s em ${formatId}.`
      }, {}, saved);
      const project = createProjectRecord({ blueprint });
      const queued = enqueueAutoClipJob(project.id, {
        sourceVideoPath,
        maxClips,
        targetDurationSec,
        formatId,
        captionStyle,
        removeSilences,
        brandName: blueprint.brand.name,
        brandHandle: blueprint.brand.handle,
        brandColors: blueprint.brand.colors,
        idempotencyKey: a.idempotencyKey || null
      });
      return { ok: true, jobId: queued.jobId, deduplicated: queued.deduplicated, project: queued.project };
    }

    case 'run_talking_head': {
      const sourceVideoPath = requireLocalFile(a.sourceVideoPath, 'vídeo gravado');
      const saved = loadSettings();
      const bk = saved.brandKit || {};
      const title = String(a.title || path.parse(path.basename(sourceVideoPath)).name).trim();
      const formatId = Object.keys(VIDEO_FORMATS).includes(a.format) ? a.format : '9:16';
      const captionStyle = a.captionStyle || 'hormozi-bold';
      const captionMode = CAPTION_MODES.some(m => m.id === a.captionMode) ? a.captionMode : 'karaoke';
      const colorGrade = COLOR_GRADES.some(g => g.id === a.colorGrade) ? a.colorGrade : 'clean-corporate';
      const musicMood = MUSIC_MOODS.some(m => m.id === a.musicMood) ? a.musicMood : 'corporate-modern';
      const removeSilences = a.removeSilences !== false;
      const injectBroll = a.injectBroll !== false;
      const blueprint = sanitizeBlueprint({
        projectTitle: `🎙️ ${title}`,
        formats: [formatId],
        captionStyle,
        captionMode,
        colorGrade,
        audio: { musicMood },
        brand: {
          name: a.brandName || bk.name || 'Anauê Design',
          handle: a.brandHandle || bk.handle || '@anauedesign',
          colors: [bk.primaryColor || '#0052FF', '#0A0E17', bk.accentColor || '#00D2FF']
        },
        scenes: [{
          role: 'hook',
          badge: 'TALKING HEAD',
          headline: title.slice(0, 72),
          narration: `Edição Talking Head + B-Roll IA a partir de ${path.basename(sourceVideoPath)}.`,
          visualQuery: 'modern studio presenter'
        }],
        directorNotes: `Modo Talking Head IA: Jump Cuts (${removeSilences ? 'ON' : 'OFF'}), B-Roll Cutaways (${injectBroll ? 'ON' : 'OFF'}), Legenda ${captionMode} e -14 LUFS.`
      }, {}, saved);
      const project = createProjectRecord({ blueprint });
      const queued = enqueueTalkingHeadJob(project.id, {
        sourceVideoPath,
        title,
        formatId,
        captionStyle,
        captionMode,
        colorGrade,
        musicMood,
        removeSilences,
        injectBroll,
        brandName: blueprint.brand.name,
        brandHandle: blueprint.brand.handle,
        brandColors: blueprint.brand.colors,
        idempotencyKey: a.idempotencyKey || null
      });
      return { ok: true, jobId: queued.jobId, deduplicated: queued.deduplicated, project: queued.project };
    }

    // ── Observabilidade, custos reais e telemetria ────────────────────────
    case 'get_job_metrics': {
      const job = getJob(a.jobId);
      if (!job) {
        throw new AppError('JOB_NOT_FOUND', `Job "${a.jobId}" não encontrado.`, { status: 404, details: { jobId: a.jobId } });
      }
      const row = getJobMetrics(job.id);
      return {
        ok: true,
        jobId: job.id,
        projectId: job.projectId,
        type: job.type,
        status: job.status,
        tracked: Boolean(row),
        metrics: row?.metrics || null,
        costs: row?.costs || null
      };
    }

    case 'list_job_metrics': {
      const items = listJobMetrics({
        projectId: a.projectId,
        jobType: a.type || a.jobType,
        limit: a.limit
      });
      return { ok: true, count: items.length, items };
    }

    case 'get_project_costs': {
      const project = requireProjectOrThrow(a.projectId);
      const summary = getProjectCostsSummary(project.id);
      const costs = normalizeCosts(project.costs || {
        ...summary.totals,
        source: summary.totals.jobsTracked > 0 ? 'telemetry' : undefined,
        tracked: summary.totals.jobsTracked > 0
      });
      return {
        ok: true,
        projectId: project.id,
        currency: costs.currency,
        estimatedTotal: costs.estimatedTotal,
        costs,
        totals: summary.totals,
        jobs: summary.jobs.map(j => ({
          jobId: j.jobId,
          jobType: j.jobType,
          createdAt: j.createdAt,
          summary: j.metrics?.summary || null,
          costs: j.costs
        }))
      };
    }

    // ── Biblioteca versionada ─────────────────────────────────────────────
    case 'list_library_items': {
      const res = listLibraryItems({
        kind: a.kind,
        tag: a.tag,
        q: a.q,
        limit: a.limit,
        offset: a.offset,
        includeData: a.includeData !== false
      });
      return { ok: true, ...res };
    }

    case 'get_library_item': {
      const item = getLibraryItem(a.itemId, {
        version: a.version,
        includeVersions: a.includeVersions !== false
      });
      return { ok: true, item };
    }

    case 'create_library_item': {
      const item = createLibraryItem({
        kind: a.kind,
        name: a.name,
        description: a.description,
        tags: a.tags,
        data: a.data,
        metadata: a.metadata,
        changelog: a.changelog
      });
      return { ok: true, item };
    }

    case 'update_library_item': {
      const item = updateLibraryItem(a.itemId, {
        name: a.name,
        description: a.description,
        tags: a.tags
      });
      return { ok: true, item };
    }

    case 'create_library_item_version': {
      const item = createLibraryItemVersion(a.itemId, {
        data: a.data,
        metadata: a.metadata,
        changelog: a.changelog
      });
      return { ok: true, item };
    }

    case 'apply_library_item': {
      return applyLibraryItem({
        itemId: a.itemId,
        projectId: a.projectId,
        version: a.version,
        dryRun: Boolean(a.dryRun),
        expectedChecksum: a.expectedChecksum || null,
        expectedUpdatedAt: a.expectedUpdatedAt || null,
        sceneIndex: a.sceneIndex,
        sceneId: a.sceneId,
        mediaName: a.mediaName || null,
        variables: a.variables || null,
        includeBlueprint: a.includeBlueprint !== false
      });
    }

    case 'delete_library_item':
      return deleteLibraryItem(a.itemId);

    // ── Operações em lote ─────────────────────────────────────────────────
    case 'run_batch_operation': {
      return runBatchOperations({
        operation: a.operation,
        items: a.items,
        projectIds: a.projectIds,
        options: a.options,
        stopOnError: Boolean(a.stopOnError),
        batchId: a.batchId || null
      });
    }

    case 'get_batch_report': {
      return { ok: true, report: getBatchReport(a.batchId) };
    }

    case 'list_batches': {
      return { ok: true, ...listBatches({ limit: a.limit }) };
    }

    // ── Webhooks assinados e eventos ──────────────────────────────────────
    case 'register_webhook': {
      const webhook = registerWebhook({
        url: a.url,
        events: a.events,
        secret: a.secret,
        projectId: a.projectId,
        description: a.description,
        active: a.active
      });
      return { ok: true, webhook };
    }

    case 'list_webhooks': {
      return { ok: true, ...listWebhooks({
        projectId: a.projectId,
        active: a.active,
        event: a.event,
        limit: a.limit
      }) };
    }

    case 'update_webhook': {
      const webhook = updateWebhook(a.webhookId, {
        url: a.url,
        events: a.events,
        description: a.description,
        active: a.active,
        rotateSecret: a.rotateSecret
      });
      return { ok: true, webhook };
    }

    case 'delete_webhook':
      return { ok: true, ...removeWebhook(a.webhookId) };

    case 'list_webhook_deliveries': {
      const res = listWebhookDeliveries({
        webhookId: a.webhookId,
        projectId: a.projectId,
        jobId: a.jobId,
        status: a.status,
        event: a.event,
        limit: a.limit,
        offset: a.offset
      });
      return { ok: true, ...res };
    }

    case 'replay_webhook_delivery': {
      const delivery = await replayWebhookDelivery(a.deliveryId);
      return { ok: true, delivery, replayed: true };
    }

    case 'process_due_webhooks': {
      const result = await processDueWebhookDeliveries({ limit: a.limit });
      return { ok: true, ...result };
    }

    case 'list_events': {
      const res = listAgentEvents({
        projectId: a.projectId,
        jobId: a.jobId,
        batchId: a.batchId,
        eventType: a.eventType,
        afterId: a.afterId,
        limit: a.limit,
        order: a.order === 'desc' ? 'desc' : 'asc'
      });
      return { ok: true, ...res };
    }

    default:
      throw new AppError('INVALID_OPERATION', `Ferramenta MCP desconhecida: "${toolName}".`, {
        status: 400,
        details: { availableTools: MCP_TOOLS.map(t => t.name) }
      });
  }
}

async function handleMcpJsonRpc(body = {}, ctx = {}) {
  const { jsonrpc = '2.0', id = null, method, params = {} } = body || {};
  const requestId = ctx.requestId || null;

  try {
    if (method === 'initialize') {
      return {
        jsonrpc,
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'video360-studio-mcp', version: APP_VERSION },
          capabilities: { tools: {} },
          instructions: 'Video360 Studio Agent-First: crie/edite Blueprints com operações estruturadas (edit_video_blueprint com dryRun), enfileire renders (render_video_project), rode lotes (run_batch_operation) e acompanhe por jobId (get_job/get_job_metrics/get_project_costs). Reutilize templates/brand kits/receitas/mídias versionadas (list_library_items/apply_library_item), valide com validate_video_blueprint, rode QA fechado (run_project_qa), consuma artefatos legíveis por máquina (get_project_manifest, get_subtitles, get_project_artifacts), registre webhooks assinados (register_webhook/list_webhook_deliveries) e consuma eventos via list_events ou SSE em GET /api/events/stream (cursor afterId/Last-Event-ID). Use idempotencyKey em operações mutantes.'
        }
      };
    }

    if (method === 'tools/list') {
      return { jsonrpc, id, result: { tools: MCP_TOOLS } };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const args = params?.arguments || {};
      try {
        const result = await executeMcpTool(toolName, args);
        const structured = result && typeof result === 'object' && !Array.isArray(result)
          ? result
          : { result };
        return {
          jsonrpc,
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }],
            structuredContent: structured,
            isError: false
          }
        };
      } catch (err) {
        const { payload } = toErrorPayload(err, { requestId: requestId || undefined });
        return {
          jsonrpc,
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
            structuredContent: payload,
            isError: true
          }
        };
      }
    }

    if (method === 'notifications/initialized' || method === 'ping') {
      return { jsonrpc, id, result: {} };
    }

    return {
      jsonrpc,
      id,
      error: {
        code: -32601,
        message: `Método MCP não suportado: ${method}`,
        data: { requestId }
      }
    };
  } catch (err) {
    const { payload } = toErrorPayload(err, { requestId: requestId || undefined });
    return {
      jsonrpc,
      id,
      error: {
        code: -32000,
        message: payload.message,
        data: payload
      }
    };
  }
}

module.exports = {
  MCP_TOOLS,
  executeMcpTool,
  handleMcpJsonRpc
};
