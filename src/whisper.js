import { timedWords } from './recording-cuts.js';
import { env, pipeline } from '@huggingface/transformers';
import { modelCaches } from './voice-models.js';
import { configureWasm } from './wasm.js';

configureWasm(env);
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = new URL(import.meta.env.BASE_URL + 'models/', self.location.origin).href;
env.useBrowserCache = false;
let recognizer;

async function loadRecognizer() {
  if (!recognizer) {
    self.postMessage({ type: 'status', message: 'Loading Whisper from local model files…' });
    const cache = await globalThis.caches?.open(modelCaches.whisper).catch(() => undefined);
    if (cache) {
      env.customCache = cache;
      env.useCustomCache = true;
    }
    recognizer = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny.en', {
      device: 'wasm', dtype: 'q8', local_files_only: true
    });
  }
  return recognizer;
}

self.onmessage = async ({ data }) => {
  const { samples, wordTiming } = data;
  try {
    // Whisper can produce plausible words for an entirely silent input.
    if (!samples.some(sample => Math.abs(sample) > 0.0001)) {
      self.postMessage({ type: 'ready', cues: [] });
      return;
    }
    const duration = samples.length / 16000;
    let chunks, words = data.previous?.filter(item => item.kind !== 'sound'), warning = '';
    if (!wordTiming || !words?.length) {
      await loadRecognizer();
      self.postMessage({ type: 'status', message: 'Transcribing English speech on this device…' });
      const result = await recognizer(samples, {
        return_timestamps: wordTiming ? 'word' : true, chunk_length_s: 30, stride_length_s: 5, do_sample: false
      });
      chunks = result.chunks;
      if (wordTiming) words = timedWords(chunks, duration);
    }
    if (data.alignmentOnly) {
      self.postMessage({ type: 'ready', cues: words });
      return;
    }
    if (wordTiming) {
      self.postMessage({ type: 'status', message: 'Listening for non-speech sounds on this device…' });
      const { activityLevels, refineWordTimings, classifySounds, soundMarkers } = await import('./sound-detection.js');
      let labels = [];
      try {
        labels = await classifySounds(samples, env.backends.onnx.wasm.wasmPaths);
      } catch (error) {
        console.warn('Sound classification unavailable', error);
        warning = 'Audible gaps are marked [sound]. Detection of sounds overlapping speech was unavailable.';
      }
      const annotated = words.filter(item => item.kind === 'sound');
      words = words.filter(item => item.kind !== 'sound');
      const existing = data.previous?.filter(item => item.kind === 'sound') ?? [];
      const levels = activityLevels(samples);
      await refineWordTimings(samples, words, levels, async clip => {
        const asr = await loadRecognizer();
        return (await asr(clip, { do_sample: false })).text;
      });
      const detected = soundMarkers(samples, words, labels, levels);
      // Retain reviewed cuts and user-supplied markers when retrying a scan.
      const retained = [...annotated, ...existing.filter(item => item.cut || item.manual)];
      const added = detected.filter(item => !retained.some(old => old.start < item.end && old.end > item.start));
      const cues = [...words, ...retained, ...added].sort((a, b) => a.start - b.start);
      self.postMessage({ type: 'ready', cues, soundScan: !warning, warning });
      return;
    }
    const cues = [];
    for (const [i, chunk] of chunks.entries()) {
      const [from, to] = chunk.timestamp;
      const previous = cues.at(-1)?.end ?? 0;
      const start = Math.max(previous, from ?? previous);
      const end = Math.min(duration, to ?? chunks[i + 1]?.timestamp[0] ?? duration);
      const text = chunk.text.trim();
      if (text && end > start) cues.push({ start, end, text });
    }
    self.postMessage({ type: 'ready', cues });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || String(error) });
  }
};
