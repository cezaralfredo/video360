---
name: video360-qa-deploy
description: >-
  Runbook oficial de validação automatizada, controle de integridade DOM/API/Remotion e deploy contínuo do Video360 Studio e Social360 no Portainer.
  Use antes de qualquer commit, push ou atualização em produção para garantir zero regressões.
---

# Video360 Studio — Skill de QA, Integridade & Deploy (`video360-qa-deploy`)

Checklist obrigatório antes e depois de qualquer entrega no **Video360 Studio** (`d:\Projetos\video360`) e na ponte com o **Social360** (`d:\Projetos\social360`).

---

## 1. Mapa de Infraestrutura & Ambientes

- **Video360 Studio:**
  - Diretório local: `d:\Projetos\video360`
  - Repositório Git: `https://github.com/cezaralfredo/video360.git` (`main`)
  - URL Produção: `https://video360.anauedesign.com.br`
  - Portainer Stack: `video360` — **Stack ID `83`**, **Endpoint `3`**
- **Social360 (`pub_rs`):**
  - Diretório local: `d:\Projetos\social360`
  - Repositório Git: `https://github.com/cezaralfredo/pub_rs` (`main`)
  - URL Produção: `https://social360.anauedesign.com.br`
  - Portainer Stack: `pub_rs` — **Stack ID `76`**, **Endpoint `3`**
- **Shell Windows PowerShell 5.1:** nunca usar `&&` ou `||` (usar `;` e verificar `$LASTEXITCODE`); nunca usar `sleep` no terminal (usar a ferramenta `schedule`).

---

## 2. Checklist Obrigatório Pré-Deploy (Local)

1. **Sintaxe JS:** rodar `node -c` em **todos** os arquivos `.js` modificados (backend e `public/js/app.js`).
2. **Integridade HTML/CSS/DOM:**
   - Verificar balanceamento de chaves `{` / `}` em `public/css/style.css`.
   - Verificar balanceamento de `<div` / `</div>` em `public/index.html`.
   - Garantir **0 IDs duplicados** em `public/index.html` e **0 listeners quebrados** (`$('id').addEventListener` apontando para ID inexistente).
   - Sempre incrementar o *cache-buster* `?v=X.Y.Z` em `public/index.html` (CSS e JS) junto com `version` em `src/server.js`.
   - Nunca enviar arquivos locais de `data/` no `git add` (adicionar apenas arquivos rastreados/novos do código-fonte).
3. **Compilação Remotion JSX (quando tocar em `src/remotion/`):**
   - Rodar `@remotion/bundler` (`bundle({ entryPoint: path.resolve('src/remotion/index.js') })`) localmente e confirmar saída limpa (`exit 0`) antes do push.
4. **Teste Funcional Rápido:**
   - Ao alterar `director`, `renderer`, `audioEngine` ou `broll`, executar teste Node validando sanitização/render/busca de mídia antes de subir.

---

## 3. Deploy & Verificação Ao Vivo (Pós-Push)

1. Commit descritivo + `git push origin main`.
2. Disparar redeploy via API Portainer (`PUT /api/stacks/83/git/redeploy?endpointId=3` com `pullImage: true, prune: false`).
3. Aguardar ~65s com `schedule` e validar **obrigatoriamente** em produção:
   - Stack no Portainer com `Status = 1` (Active).
   - `GET https://video360.anauedesign.com.br/api/health` retornando a nova `version`, `remotion.available === true` e `ffmpeg.available === true`.
   - `GET https://video360.anauedesign.com.br/` contendo os novos elementos da UI e `app.js?v=<nova_versao>`.
   - Garantir cabeçalho `Cache-Control: no-store` em `/api/projects/:id/files/:filename` para MP4s re-renderizados nunca exibirem cache antigo.
