import { decodeMono } from './audio.js';

const cache = new WeakMap();

export async function measureWords(blob) {
  if (cache.has(blob)) return cache.get(blob);
  const samples = await decodeMono(blob, 16000);
  const worker = new Worker(new URL('./whisper.js', import.meta.url), { type: 'module' });
  try {
    const words = await new Promise((resolve, reject) => {
      worker.onerror = event => reject(new Error(event.message));
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') resolve(data.cues);
        if (data.type === 'error') reject(new Error(data.message));
      };
      worker.postMessage({ samples, wordTiming: true, alignmentOnly: true }, [samples.buffer]);
    });
    cache.set(blob, words);
    return words;
  } finally {
    worker.terminate();
  }
}

const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
function normalize(text) {
  const token = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return /^\d$/.test(token) ? digits[Number(token)] : token;
}

// Compare in reading order within the authored cue. Leave unmatched words unmarked.
export function alignCue(cue, words, offset) {
  const tokens = cue.text.trim().split(/\s+/).map(normalize);
  const timings = [];
  let cursor = 0;
  for (const word of words) {
    if (word.end + offset <= cue.start || word.start + offset >= cue.end) continue;
    const index = tokens.indexOf(normalize(word.text), cursor);
    if (index < 0) continue;
    timings.push({ index, start: Math.max(cue.start, word.start + offset), end: Math.min(cue.end, word.end + offset) });
    cursor = index + 1;
  }
  return timings;
}
