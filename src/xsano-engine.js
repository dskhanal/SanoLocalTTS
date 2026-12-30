import * as ort from 'onnxruntime-web/webgpu';
import { Bench, SR } from './xsano/core.mjs';
import { modelRoot } from './model-url.js';
import { modelCaches } from './voice-models.js';
import { fetchVoiceAsset } from './voice-asset.js';

export async function loadXsano(wasmPaths) {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = wasmPaths;
  const cache = await globalThis.caches?.open(modelCaches.xsano).catch(() => undefined);
  const bench = await Bench.load(ort, {
    baseUrl: new URL('xsano/model/', modelRoot),
    fetcher: url => fetchVoiceAsset(url, cache)
  });
  return { async generate(text, { voice, speed, xsano }) {
    if (voice !== 'xs_a' && voice !== 'xs_b') throw new Error('Unknown XSano voice: ' + voice);
    const options = {};
    for (const key of ['age', 'ageIntensity', 'shake', 'delivery', 'deliveryStrength', 'clear']) {
      if (xsano?.[key] !== undefined) options[key] = xsano[key];
    }
    const { audio } = await bench.render(text, { ...options, voice: voice === 'xs_a' ? 'A' : 'B', speed: Math.min(2, Math.max(.5, speed)) });
    return { audio, sampling_rate: SR };
  }};
}
