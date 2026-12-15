---
name: video360-director-retention
description: >-
  Especialista em direção criativa, retenção de vídeos curtos, curadoria visual agêntica (Vídeo -> Foto Stock -> IA 2.5D),
  Fábrica A/B de Ganchos e Self-Healing Visual QA do Video360 Studio. Use ao evoluir prompts do Agente Diretor, broll.js,
  hookFactory.js, visualQa.js ou estratégias editoriais de roteiro.
---

# Video360 Studio — Skill de Direção Criativa & Retenção (`video360-director-retention`)

Manual agêntico para garantir que cada vídeo criado pelo Video360 Studio tenha **retenção de agência sênior**, **respeito total às escolhas do usuário** e **aderência visual real**.

---

## 1. Respeito Absoluto às Escolhas do Briefing

- Toda seleção explícita feita pelo usuário no formulário **Novo Briefing** (`transition`, `colorGrade` quando ≠ `auto`, `musicMood`, `captionStyle` quando ≠ `auto`, `captionMode`, `formats`, `renderEngine`, `mediaStrategy`, `sfxEnabled`) **SEMPRE prevalece** sobre o JSON devolvido pela LLM em `directVideoBlueprint()`.
- Em `sanitizeBlueprint()`, nunca descartar uma cena editada manualmente só porque o usuário encurtou ou esvaziou a `headline` (permitir `headline === ''` para vídeos limpos sem manchete superior).
- Na UI do Estúdio, qualquer alteração em **Cenas & Acabamento** deve acionar auto-save imediato (`syncStudioEditsToServer`), e toda ação de render/A/B/Capa/Chat deve salvar antes de executar.

---

## 2. Estrutura de Retenção e Variedade Visual

1. **Cena 1 (Gancho · 3–5s):** usar `layout: "hero-broll"` com pergunta, quebra de padrão, dor urgente ou dado forte. Se `Jev System 1` pontuar gancho fraco, acionar 1 rodada de auto-polimento.
2. **Cenas Intermediárias (Ritmo Dinâmico):** NUNCA repetir `hero-broll` em todas as cenas. Alternar de acordo com o conteúdo:
   - Números / ganhos / percentuais (`+68%`, `3×`, `24/7`) → `big-stat`
   - Passos ou benefícios → `bullet-checklist` (2–4 itens curtos)
   - Dor vs. Solução → `split-compare`
   - Frase de autoridade / pausa dramática → `quote-spotlight`
3. **Última Cena (CTA):** usar `layout: "cta-endcard"` com `ctaButton` curto de ação e `ctaSub` com `@handle`.
4. **Fábrica A/B de Ganchos (`hookFactory.js`):** gerar sempre 3 ângulos distintos para a Cena 1 mantendo cenas `2..N` intactas: **A (Curiosidade/Segredo)**, **B (Alerta/Dor)** e **C (Prova/Dado)**.

---

## 3. Cascata Visual Agêntica (Fim do B-Roll Genérico)

Ordem padrão na estratégia **`smart`**:
1. **Nível 1 — Stock Vídeo HD:** Pixabay Videos → Pexels Videos. O Crítico de Visão avalia uma folha de contato `1×3` numerada (`1`, `2`, `3`). Só aprova se nota **≥ 7.5/10**.
2. **Nível 2 — Stock Foto HD + Animação 2.5D:** Unsplash Editorial → Pixabay Photos → Pexels Photos (também com Vision Gate **≥ 7.5/10** e suporte a Multi-Cut com 2ª foto).
3. **Nível 3 — IA Visual Semântica Ancorada no Texto + Animação 2.5D:** `buildArtDirectorPrompt()` recebe `scene.headline`, `scene.narration`, `scene.role` e `projectTitle` (não apenas `visualQuery`), exigindo **narrativa visual literal e humana** (sujeito + ação + ambiente real), proibindo clichês abstratos (*data grids*, feixes de luz genéricos), respeitando *safe zones* de tipografia (topo 22% / base 24%) e regra estrita **zero texto/letras/logos/watermarks**. Cascata: NVIDIA NIM (com *circuit-breaker* de conta) → OpenRouter Multimodal (`gemini-3.1-flash-lite-image` / `gemini-nano-banana-3`) → Gemini Native Image / Imagen 3 → OpenAI DALL-E 3 → Pollinations (recorte limpo).
4. **Nível 4 — Rede de Segurança Real-Media:** simplificador progressivo `buildStockQueryCandidates(query, scene)` (cruzando `visualQuery` com mapeamento PT-BR → EN da narração) + deduplicação `usedAssetIds` entre cenas, garantindo mídia real em 100% das cenas (incluindo `Preview 480p`).

---

## 4. Loop Fechado de Qualidade (*Self-Healing Visual QA*)

- Extrair 4 frames em `12%`, `38%`, `64%`, `88%` → Storyboard `2×2` → auditar contraste, *safe zones* e aderência visual.
- No **Modo Piloto Automático** (`autoHeal: true`), se a nota real de Visão ficar `< 8.0/10`, o agente aplica **no máximo 1 passagem** de `reviseVideoBlueprint` + salva snapshot no histórico Undo/Redo + re-renderiza + re-audita mostrando a evolução (`★ antes → ★ depois`).
