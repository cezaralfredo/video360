---
name: video360-remotion-motion
description: >-
  Especialista em Motion Graphics 2.5D, performance de renderização e arquitetura visual no Remotion Pro do Video360 Studio.
  Use ao editar VideoComposition.jsx, Root.jsx ou remotionRenderer.js para adicionar arquétipos visuais, transições sem flash preto,
  animações 2.5D de fotos, Color Grading LUT, legendas Karaokê ou otimizar velocidade de render em Docker/Chromium.
---

# Video360 Studio — Skill de Motion Graphics & Remotion Pro (`video360-remotion-motion`)

Diretrizes técnicas oficiais para manter o motor **Remotion Pro** do Video360 Studio rápido em Docker (CPU/Chromium Headless) e com estética nível produtora sênior.

---

## 1. Arquitetura de Renderização & Performance no Docker

- **FPS padrão:** `24 fps` (cadência cinematográfica com 20% menos frames que 30fps).
- **Formato de frame:** sempre `imageFormat: 'jpeg'` (`jpegQuality: 84` em `720p`, `88` em `1080p`) — **NUNCA** voltar para PNG sem compressão, que multiplica o tempo de render em ~3×.
- **Concorrência adaptativa:** `Math.max(2, Math.min(4, os.cpus().length - 1))` para não saturar RAM do container Chromium (`gl: 'swangle'` no Linux).
- **Cache de bundle Webpack:** limpar `data/remotion-bundle` antes de compilar (`fs.rmSync`) para impedir chunks antigos no volume persistente Docker após deploys.
- **Escala proporcional 720p (Modo CapCut):** sempre renderizar internamente no canvas lógico 1080p (`baseWidth` × `baseHeight`) dentro de um wrapper com `transform: scale(width / logicalW)` e `transformOrigin: '0 0'`. Isso garante que `720×1280`, `1280×720`, `720×900` e `720×720` tenham layout 100% idêntico ao 1080p com **55% menos pixels**.

---

## 2. Regras de Ouro do Remotion (Zero Bugs Visuais)

1. **Toda animação deve ser guiada por `useCurrentFrame()`** (`interpolate`, `spring`, `Easing`) — **NUNCA** usar `CSS transition` ou `@keyframes`, pois quebram no render quadro-a-quadro.
2. **Transições reais sem flash preto:**
   - Manter o `<Audio>` 100% sequencial (`from = cursor`, `audioDurFrames`).
   - Estender a duração visual da cena anterior em `+transFrames` (`visualDurFrames = isLast ? audioDurFrames : audioDurFrames + transFrames`) e animar a entrada da cena seguinte por cima (`zIndex: sc.sceneIndex`).
   - Suportar todos os modos: `smoothleft`, `smoothright`, `wipeleft` (com feixe neon), `circleopen`, `zoom` (com micro-flash), `dissolve` (14–16 frames + scale settle), `fade` e `cut`.
3. **6 Arquétipos Visuais por Cena (`scene.layout`):**
   - `hero-broll`: fundo full-bleed + Pattern Interrupt na Cena 1 (zoom punch + barra cinética).
   - `big-stat`: cartão *glassmorphism* com contador numérico animado (`formatAnimatedStat`) + barra de progresso.
   - `bullet-checklist`: 2–4 itens entrando escalonados ao longo da duração da cena com checkmarks `spring()`.
   - `split-compare`: painéis **✕ ANTES × ✓ DEPOIS** empilhados no vertical e lado a lado no `16:9`.
   - `quote-spotlight`: citação editorial centralizada com aspas decorativas e assinatura.
   - `cta-endcard`: tela final de marca com Logo PNG em destaque, botão CTA pulsante e `@handle` (ocultar `@handle` do rodapé global nesta cena para não duplicar).
4. **Animação 2.5D de Imagens (`CinematicPhotoLayer`):**
   - Toda foto Stock (Unsplash / Pixabay Photos / Pexels Photos / Wikimedia) ou imagem IA deve usar `CinematicPhotoLayer` com 5 coreografias alternadas (`dolly-push-tilt`, `dramatic-pullback`, `parallax-drift`, `handheld-float`, `cinema-pan`), *rack focus* inicial (`blur 3.2px → 0px`) e camada parallax atmosférica.
5. **Multi-Cut (~3s):**
   - Em cenas com `secondaryVisualUrl` e `audioDurFrames >= fps * 4.8`, usar dois `<Sequence>` sequenciais (`0..splitFrame` e `splitFrame..fim`) ancorados na `WordBoundary` mais próxima do meio da fala para o 2º `<OffthreadVideo>` ou `CinematicPhotoLayer` começar sempre no frame 0.

---

## 3. Safe Zones & Fontes

| Formato | Dimensão 1080p | Dimensão 720p | `safeTop` | `safeBottom` |
| :--- | :---: | :---: | :---: | :---: |
| `9:16` (Reels/TikTok/Shorts) | `1080×1920` | `720×1280` | `210` | `340` |
| `16:9` (YouTube/LinkedIn) | `1920×1080` | `1280×720` | `76` | `110` |
| `4:5` (Feed Instagram) | `1080×1350` | `720×900` | `110` | `165` |
| `1:1` (Quadrado) | `1080×1080` | `720×720` | `88` | `130` |

- Usar sempre fontes locais já instaladas no container (`Montserrat`, `Playfair Display`, `Liberation Sans`) — **NUNCA** depender de Google Fonts remoto dentro do Remotion (atrasa o render e trava sem rede).
- Sempre testar compilação Webpack (`@remotion/bundler`) após qualquer alteração em `src/remotion/`.
