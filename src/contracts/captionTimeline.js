/**
 * Algoritmo Único de Timeline de Palavras e Legendas Karaokê / Blocos.
 * Usado tanto pelo Remotion Pro (React) quanto pelo Motor FFmpeg/SVG (Sharp).
 */

function buildWordTimeline(narration, durationSec, wordTimings) {
  const safeDur = Math.max(0.5, Number(durationSec) || 4);

  if (Array.isArray(wordTimings) && wordTimings.length >= 2) {
    const cleaned = wordTimings
      .map((w, idx) => {
        const next = wordTimings[idx + 1];
        const start = Math.max(0, Number(w?.start || 0));
        const fallbackEnd = Math.min(safeDur, Math.max(start + 0.14, Number(w?.end || safeDur)));
        const end = next
          ? Math.min(safeDur, Math.max(start + 0.05, Number(next.start)))
          : fallbackEnd;
        return { word: String(w?.word || '').trim(), start, end };
      })
      .filter(x => x.word);

    if (cleaned.length >= 2) return cleaned;
  }

  const words = String(narration || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];

  const weights = words.map(w => {
    const base = Math.max(2, w.replace(/[^a-zA-Z0-9À-ÿ]/g, '').length);
    if (/[.!?]$/.test(w)) return base + 3.8;
    if (/[,;:]$/.test(w)) return base + 2.1;
    return base;
  });

  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;

  return words.map((word, idx) => {
    const dur = (weights[idx] / totalWeight) * safeDur;
    const start = cursor;
    const end = idx === words.length - 1 ? safeDur : cursor + dur;
    cursor += dur;
    return { word, start, end };
  });
}

function groupIntoCaptionWindows(timedWords, windowSize = 4) {
  const windows = [];
  if (!Array.isArray(timedWords) || timedWords.length === 0) return windows;

  let i = 0;
  while (i < timedWords.length) {
    let take = windowSize;
    if (timedWords.length - i === windowSize + 1) take = windowSize + 1;
    const slice = timedWords.slice(i, i + take);
    windows.push({
      words: slice,
      start: slice[0].start,
      end: slice[slice.length - 1].end
    });
    i += take;
  }
  return windows;
}

function splitNarrationIntoKaraokeSteps(narration, durationSec, wordTimings = null) {
  const safeDur = Math.max(0.5, Number(durationSec) || 4);
  const timedWords = buildWordTimeline(narration, safeDur, wordTimings);
  if (timedWords.length === 0) return [];

  const windows = groupIntoCaptionWindows(timedWords, 4);
  const stepStride = timedWords.length > 18 ? 2 : 1;
  const steps = [];

  for (const win of windows) {
    const winWords = win.words.map(x => x.word);
    for (let wIdx = 0; wIdx < win.words.length; wIdx += stepStride) {
      const endIdx = Math.min(win.words.length - 1, wIdx + stepStride - 1);
      const start = Math.max(0, Number(win.words[wIdx].start || 0));
      const nextItem = win.words[endIdx + 1];
      const rawEnd = nextItem ? Number(nextItem.start) : Number(win.words[endIdx].end || start + 0.25);
      const end = Math.min(safeDur, Math.max(start + 0.08, rawEnd));

      steps.push({
        text: winWords.join(' '),
        words: winWords,
        activeWordIdx: wIdx,
        activeWordEndIdx: endIdx,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2))
      });
    }
  }

  if (steps.length > 0) {
    steps[steps.length - 1].end = Number(safeDur.toFixed(2));
  }
  return steps;
}

function splitNarrationIntoCaptionChunks(narration, durationSec) {
  const safeDur = Math.max(0.5, Number(durationSec) || 4);
  const words = String(narration || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];

  const targetWordsPerChunk = words.length <= 8
    ? words.length
    : Math.min(7, Math.ceil(words.length / Math.ceil(words.length / 6)));

  const rawChunks = [];
  for (let i = 0; i < words.length; i += targetWordsPerChunk) {
    rawChunks.push(words.slice(i, i + targetWordsPerChunk).join(' '));
  }

  const totalChars = rawChunks.reduce((acc, c) => acc + c.length, 0) || 1;
  let cursor = 0;
  return rawChunks.map((text, idx) => {
    const share = (text.length / totalChars) * safeDur;
    const start = Number(cursor.toFixed(2));
    const end = idx === rawChunks.length - 1
      ? Number(safeDur.toFixed(2))
      : Number((cursor + share).toFixed(2));
    cursor += share;
    return { text, start, end, words: text.split(' '), activeWordIdx: null };
  });
}

module.exports = {
  buildWordTimeline,
  groupIntoCaptionWindows,
  splitNarrationIntoKaraokeSteps,
  splitNarrationIntoCaptionChunks
};
