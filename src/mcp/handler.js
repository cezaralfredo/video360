const { directVideoBlueprint, reviseVideoBlueprint, VIDEO_FORMATS, CAPTION_STYLES } = require('../director');
const {
  createProjectRecord,
  getProjectById,
  listProjects,
  updateProject,
  enqueueRenderJob
} = require('../engine/jobQueue');

/**
 * Servidor MCP (Model Context Protocol — JSON-RPC 2.0) do Video360 Studio
 * Permite que agentes de IA (Antigravity, Claude, agentes autônomos ou Social360)
 * criem roteiros com o Agente Diretor, revisem por linguagem natural e renderizem MP4 multi-formato.
 */

const MCP_TOOLS = [
  {
    name: 'create_video_blueprint',
    description: 'Aciona o Agente Diretor de Vídeo IA para criar um Video Blueprint JSON estruturado (cenas, narração, B-roll/IA, formatos 9:16/16:9/4:5/1:1 e legendas). Opcionalmente já inicia o render.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título ou tema principal do vídeo' },
        instruction: { type: 'string', description: 'Instrução criativa ou briefing detalhado para o Agente Diretor' },
        script: { type: 'string', description: 'Roteiro ou texto base opcional' },
        brandName: { type: 'string', description: 'Nome da marca (ex: Anauê Design)' },
        brandHandle: { type: 'string', description: '@handle da marca' },
        formats: {
          type: 'array',
          items: { type: 'string', enum: Object.keys(VIDEO_FORMATS) },
          description: 'Formatos de saída desejados: 9:16, 16:9, 4:5, 1:1'
        },
        captionStyle: {
          type: 'string',
          enum: CAPTION_STYLES.map(s => s.id),
          description: 'Estilo visual das legendas e overlays'
        },
        autoRender: { type: 'boolean', description: 'Se true, já enfileira a renderização MP4 automaticamente' }
      },
      required: ['title']
    }
  },
  {
    name: 'revise_video_blueprint',
    description: 'Envia uma instrução em linguagem natural ao Agente Diretor para editar um projeto existente (alterar cenas, formatos, estilo de legenda, ritmo ou falas).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'ID do projeto Video360 (ex: vid_...)' },
        instruction: { type: 'string', description: 'Comando de edição em português (ex: "adicione formato 16:9 e mude legenda para luxury-gold")' }
      },
      required: ['projectId', 'instruction']
    }
  },
  {
    name: 'render_video_project',
    description: 'Inicia a renderização assíncrona em MP4 (H.264/AAC) de todos os formatos configurados no Blueprint do projeto.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'ID do projeto Video360' },
        useAiVisuals: { type: 'boolean', description: 'Usar IA visual / B-roll externo (padrão true)' }
      },
      required: ['projectId']
    }
  },
  {
    name: 'get_video_project',
    description: 'Consulta o status, progresso, Blueprint e URLs dos vídeos MP4 renderizados de um projeto.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'ID do projeto Video360' }
      },
      required: ['projectId']
    }
  },
  {
    name: 'list_video_projects',
    description: 'Lista os projetos de vídeo recentes do Video360 Studio.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Quantidade máxima de projetos (padrão 20)' }
      }
    }
  }
];

async function executeMcpTool(toolName, args = {}) {
  switch (toolName) {
    case 'create_video_blueprint': {
      const blueprint = await directVideoBlueprint(args);
      const project = createProjectRecord({ blueprint });
      if (args.autoRender) {
        enqueueRenderJob(project.id);
      }
      return getProjectById(project.id);
    }

    case 'revise_video_blueprint': {
      const project = getProjectById(args.projectId);
      if (!project) throw new Error(`Projeto "${args.projectId}" não encontrado.`);
      const rev = await reviseVideoBlueprint(project.blueprint, args.instruction);
      const updated = updateProject(project.id, p => ({
        ...p,
        title: rev.blueprint.projectTitle || p.title,
        blueprint: rev.blueprint,
        chatHistory: [
          ...(p.chatHistory || []),
          { role: 'user', text: args.instruction, at: new Date().toISOString() },
          { role: 'director', text: rev.reply, at: new Date().toISOString() }
        ]
      }));
      return { reply: rev.reply, project: updated };
    }

    case 'render_video_project': {
      return enqueueRenderJob(args.projectId, { useAiVisuals: args.useAiVisuals !== false });
    }

    case 'get_video_project': {
      const project = getProjectById(args.projectId);
      if (!project) throw new Error(`Projeto "${args.projectId}" não encontrado.`);
      return project;
    }

    case 'list_video_projects': {
      return { projects: listProjects(Number(args.limit) || 20) };
    }

    default:
      throw new Error(`Ferramenta MCP desconhecida: ${toolName}`);
  }
}

async function handleMcpJsonRpc(body = {}) {
  const { jsonrpc = '2.0', id = null, method, params = {} } = body;

  try {
    if (method === 'initialize') {
      return {
        jsonrpc,
        id,
        result: {
          protocolVersion: '2024-11-05',
          serverInfo: { name: 'video360-studio-mcp', version: '1.0.0' },
          capabilities: { tools: {} }
        }
      };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc,
        id,
        result: { tools: MCP_TOOLS }
      };
    }

    if (method === 'tools/call') {
      const result = await executeMcpTool(params.name, params.arguments || {});
      return {
        jsonrpc,
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
        }
      };
    }

    if (method === 'notifications/initialized' || method === 'ping') {
      return { jsonrpc, id, result: {} };
    }

    return {
      jsonrpc,
      id,
      error: { code: -32601, message: `Método MCP não suportado: ${method}` }
    };
  } catch (err) {
    return {
      jsonrpc,
      id,
      error: { code: -32000, message: err.message }
    };
  }
}

module.exports = {
  MCP_TOOLS,
  handleMcpJsonRpc
};
