---
name: video360-ffmpeg-audio
description: >-
  Especialista em pipelines FFmpeg, Sound Design, Auto-Ducking, Masterização Broadcast (-14 LUFS), Talking Head e legendas SVG do Video360 Studio.
  Use ao editar renderer.js, audioEngine.js, captionEngine.js, talkingHead.js, autoClipper.js ou tts.js para evitar bugs críticos de frames congelados,
  palavras coladas em SVG e áudio baixo/desbalanceado.
---

# Video360 Studio — Skill de FFmpeg & Áudio Broadcast (`video360-ffmpeg-audio`)

Regras críticas e padrões validados em produção para todos os pipelines FFmpeg e de áudio do Video360 Studio.

---

## 1. Regras Críticas Anti-Bug do FFmpeg (NUNCA VIOLAR)

1. **Overlays PNG estáticos de 1 frame:**
   - **NUNCA** usar `overlay=0:0:shortest=1` com PNGs de 1 frame (isso trava o vídeo inteiro em 1 único frame por cena!).
   - **SEMPRE** usar `overlay=0:0:eof_action=repeat` (ou `eof_action=pass` para cutaways de vídeo com `-itsoffset`).
2. **Framerate constante e H.264 compatível:**
   - **SEMPRE** incluir `-vsync cfr -r <fps> -pix_fmt yuv420p -movflags +faststart`.
   - **NUNCA** usar `-tune stillimage` com filtros `zoompan`/overlay de vídeo.
   - Dimensões de saída devem ser **sempre números pares** (`Math.floor(n / 2) * 2`) para o `libx264`.
3. **Nomes de transição `xfade`:**
   - Mapear `zoom` → `zoomin` antes de chamar `xfade=transition=...` no FFmpeg, e sempre envolver `xfade` em `try/catch` com fallback para `concat` seguro.
4. **Color Grading no FFmpeg (`renderer.js` e `talkingHead.js`):**
   - Preview 480p e FFmpeg Clássico devem aplicar `buildColorGradeFfmpegFilter()` (`eq` + `colorbalance`) para respeitar o LUT escolhido pelo usuário (`teal-orange`, `editorial-moody`, `clean-corporate`, `luxury-warm`, `none`).

---

## 2. Regras de SVG / librsvg (`captionEngine.js` e `thumbnailEngine.js`)

- Sempre adicionar `xml:space="preserve"` em elementos `<text>` com múltiplos `<tspan>` e usar `&#160;` para espaços explícitos entre palavras — sem isso, o `librsvg` (Sharp) cola palavras adjacentes (`SEUSAGENTES`).
- Sempre escapar caracteres especiais XML (`&`, `<`, `>`, `"`, `'`) antes de montar qualquer SVG.

---

## 3. Padrão Broadcast de Áudio (`audioEngine.js` & `tts.js`)

- **Copiar vídeo sem re-encodar:** na mixagem final (`mixBackgroundMusicAndSfx`), usar sempre `-c:v copy` para adicionar trilha/SFX/masterização em ~1–2 segundos.
- **Trilhas reais primeiro:** priorizar os arquivos MP3 comerciais embutidos em `assets/music/` (`corporate-modern.mp3`, `tech-energetic.mp3`, `cinematic-epic.mp3`, `lofi-calm.mp3`), mantendo síntese `aevalsrc` apenas como fallback offline.
- **Auto-Ducking calibrado:**
  - Volume padrão da trilha: `0.24` (faixa `0.02..0.55`).
  - Limpeza vocal: `highpass=f=75`.
  - Ducking suave e musical: `sidechaincompress=threshold=0.06:ratio=2.8:attack=35:release=240` (evitar `ratio >= 5` com volume `0.16`, que deixa a trilha inaudível).
- **Sound Design contextual:**
  - `sfx_hook_boom.wav` na abertura (`40ms`)
  - `sfx_whoosh.wav` nas transições (`transitionOffsets`)
  - `sfx_ui_pop.wav` discreto na entrada de cards gráficos (`big-stat`, `bullet-checklist`, `split-compare`, `cta-endcard`)
- **Masterização obrigatória:** finalizar com `loudnorm=I=-14:TP=-1.5:LRA=11`, AAC `192k`, `48000 Hz`, stereo — padrão oficial de Reels, TikTok e YouTube.
- **TTS Neural gratuito:** usar `msedge-tts` (`pt-BR-AntonioNeural`, `pt-BR-FranciscaNeural`, `pt-BR-ThalitaMultilingualNeural`) com `wordBoundaryEnabled: true` para capturar timestamps reais de cada palavra.
