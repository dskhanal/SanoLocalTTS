import { modelRoot } from './model-url.js';
import { AutoTokenizer, StyleTextToSpeech2Model, env } from '@huggingface/transformers';
import { LocalKokoro } from './local-kokoro.js';
import { kokoroDirectory } from './voice-models.js';
import { configureWasm } from './wasm.js';
import { renderNarration, renderMatched } from './render.js';
import { setSpeechBreaths } from './speech-breaths.js';
import { dialogueLines, spliceDialogueLine } from './dialogue-takes.js';
import { dialoguePlan } from './dialogue.js';
import { narrationPlan } from './script-delivery.js';

env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = modelRoot.href;
configureWasm(env);
let kokoroEngine;
let ampixaEngine;
let xsanoEngine;
let australianEngine;
let vctkEngine;
let lastProgress = '';
function progress(message, completed, total, unit) {
  if (message !== lastProgress || total) self.postMessage({ type: 'progress', message, completed, total, unit });
  lastProgress = message;
}

async function loadEngine(voice) {
  if (voice.startsWith('xs_')) {
    if (voice !== 'xs_a' && voice !== 'xs_b') throw new Error('Unknown XSano voice: ' + voice);
    if (!xsanoEngine) {
      progress('Loading XSano voices…');
      const { loadXsano } = await import('./xsano-engine.js');
      xsanoEngine = await loadXsano(env.backends.onnx.wasm.wasmPaths);
    }
    return xsanoEngine;
  }
  if (voice === 'ax_heart') {
    if (!ampixaEngine) {
      progress('Loading Ampixia Heart…');
      const { loadAmpixaHeart } = await import('./ampixa-heart.js');
      ampixaEngine = await loadAmpixaHeart();
    }
    return ampixaEngine;
  }
  if (voice.startsWith('vk_')) {
    if (!vctkEngine) {
      progress('Loading international English voices. The first use downloads a shared 145 MB model.');
      const { loadVctkEngine } = await import('./vctk.js');
      vctkEngine = await loadVctkEngine(env.backends.onnx.wasm.wasmPaths);
    }
    return vctkEngine;
  }
  if (voice.startsWith('au_')) {
    if (!australianEngine) {
      progress('Loading Australian voices. The first use downloads a shared 77 MB model.');
      const { loadAustralianEngine } = await import('./piper.js');
      australianEngine = await loadAustralianEngine(env.backends.onnx.wasm.wasmPaths);
    }
    return australianEngine;
  }
  if (!kokoroEngine) {
    progress('Loading the local voice engine. The first use downloads the speech model.');
    const model = StyleTextToSpeech2Model.from_pretrained(kokoroDirectory, {
      dtype: 'q8', device: 'wasm',
      progress_callback(event) {
        if (event.status === 'progress' && event.file.endsWith('.onnx') && event.total > 0) {
          progress('Loading speech model · ' + Math.min(100, Math.round(event.progress)) + '%');
        }
      }
    });
    const tokenizer = AutoTokenizer.from_pretrained(kokoroDirectory);
    kokoroEngine = new LocalKokoro(...await Promise.all([model, tokenizer]));
  }
  return kokoroEngine;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.adjustTrack) {
      const result = await setSpeechBreaths(data.adjustTrack, data.breathDb);
      self.postMessage({ ...result, type: 'ready' });
      return;
    }
    if (data.cues) {
      const result = await renderMatched(loadEngine, data, progress);
      self.postMessage({ type: 'ready', ...await setSpeechBreaths(result, data.breathDb ?? 0) });
      return;
    }
    if (data.replacement?.operation === 'remove' || data.replacement?.take) {
      const { track, index, take, operation } = data.replacement;
      const result = await spliceDialogueLine(track, index, data.text, take, operation, data.pacing);
      self.postMessage({ type: 'ready', ...await setSpeechBreaths(result, data.breathDb ?? 0) });
      return;
    }
    const plan = data.speakers ? dialoguePlan(data.text, data.speakers, data.variation, data.previewSpeaker, data.replacement?.operation === 'insert') : narrationPlan(data.text, data.preview, data.variation);
    // Keep an existing opening pause as the gap after the title.
    const titleGap = data.pageTitle && !('pause' in plan[0]) ? 1 : 0;
    const fullPlan = data.pageTitle
      ? [{ text: data.pageTitle, title: true, breathEnd: true }, ...(titleGap ? [{ pause: titleGap }] : []), ...plan]
      : plan;
    let result = await renderNarration(loadEngine, fullPlan, data, progress);
    if (data.pageTitle && result.cues[1]) result.scriptStart = result.cues[1].start;
    if (data.speakers) {
      const prefixFrames = data.pageTitle ? Math.round((result.cues[0].end + titleGap) * result.rate) : 0;
      if (prefixFrames) result.prefixFrames = prefixFrames;
      result.lines = dialogueLines(data.text, plan, result.cues, result.duration, false, prefixFrames);
    }
    if (data.replacement) {
      const { track, index, operation } = data.replacement;
      result = await spliceDialogueLine(track, index, data.text, result, operation, data.pacing);
    }
    result = await setSpeechBreaths(result, data.breathDb ?? 0);
    self.postMessage({ type: 'ready', ...result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || String(error) });
  }
};
