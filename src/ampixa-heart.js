import { ampixaDirectory, modelCaches } from './voice-models.js';
import { fetchVoiceAsset } from './voice-asset.js';
import { fitDuration } from './voice-effects.js';

export async function loadAmpixaHeart() {
  const base = new URL(import.meta.env.BASE_URL + 'models/' + ampixaDirectory + '/', self.location.origin);
  const cache = await globalThis.caches?.open(modelCaches.ampixa).catch(() => undefined);
  const bytes = async name => (await fetchVoiceAsset(new URL(name, base), cache)).arrayBuffer();
  const moduleAt = async name => (await import(/* @vite-ignore */ new URL(name, base).href)).default;
  const [makeG2P, makeHeart, frontend, data, g2pWasm, heartWasm, front, decoder] = await Promise.all([
    moduleAt('snt_g2p.js'), moduleAt('snt_nano_heart.js'), moduleAt('trellis_frontend.js'),
    bytes('snt_g2p.data'), bytes('snt_g2p.wasm'), bytes('snt_nano_heart.wasm'), bytes('front_f32.bin'), bytes('model_f32.bin')
  ]);
  async function wasmOptions(binary) {
    const compiled = await WebAssembly.compile(binary);
    return { instantiateWasm(imports, ready) { ready(new WebAssembly.Instance(compiled, imports)); } };
  }
  const g2p = await makeG2P({ ...await wasmOptions(g2pWasm), getPreloadedPackage: () => data });
  if (g2p._snt_g2p_init() !== 0) throw new Error('Ampixa phonemizer could not start.');
  const encoder = frontend.createFrontend({ module: g2p });
  const heart = await makeHeart(await wasmOptions(heartWasm));
  const rate = heart._snt_nano_wasm_sample_rate();
  const arenaBytes = 16 * 1024 * 1024;
  const capacity = rate * 30;
  const allocate = size => {
    const address = heart._malloc(size);
    if (!address) throw new Error('Insufficient memory for Ampixia Heart.');
    return address;
  };
  function copy(buffer) {
    const address = allocate(buffer.byteLength);
    heart.HEAPU8.set(new Uint8Array(buffer), address);
    return address;
  }
  const weights = copy(front), model = copy(decoder);
  const arena = allocate(arenaBytes), output = allocate(capacity * 4), seed = allocate(8);
  function synthesize(text) {
    let ids;
    try {
      ids = Int32Array.from(encoder.textToIds(text).ids);
    } catch (error) {
      if (!String(error.message).includes('maximum is') || text.length < 2) throw error;
      const middle = Math.floor(text.length / 2);
      const space = text.lastIndexOf(' ', middle);
      const split = space > 0 ? space : middle;
      const first = synthesize(text.slice(0, split).trim());
      const second = synthesize(text.slice(split).trim());
      const joined = new Float32Array(first.length + second.length);
      joined.set(first);
      joined.set(second, first.length);
      return joined;
    }
    const tokens = copy(ids.buffer);
    const size = heart.lengthBytesUTF8(text) + 1;
    const phrase = allocate(size);
    try {
      heart.stringToUTF8(text, phrase, size);
      if (heart._snt_nano_wasm_seed_from_text(phrase, seed)) throw new Error('Ampixia Heart could not prepare the phrase.');
      const frames = heart._snt_nano_wasm_synthesize(weights, model, tokens, ids.length, 0,
        heart.HEAPU32[seed / 4], heart.HEAPU32[seed / 4 + 1], arena, arenaBytes, output, capacity);
      if (frames <= 0) throw new Error('Ampixia Heart could not render the phrase.');
      return heart.HEAPF32.slice(output / 4, output / 4 + frames);
    } finally {
      heart._free(phrase);
      heart._free(tokens);
    }
  }
  return {
    generate(text, { speed = 1 }) {
      const audio = synthesize(text);
      return { audio: fitDuration(audio, rate, Math.round(audio.length / speed)), sampling_rate: rate };
    }
  };
}
