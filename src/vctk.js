import { env, InferenceSession, Tensor } from 'onnxruntime-web/webgpu';
import { phonemize } from 'phonemizer';
import { fitDuration } from './voice-effects.js';
import { fetchVoiceAsset } from './voice-asset.js';
import { vctkDirectory, modelCaches } from './voice-models.js';
import { vctkVoices } from './vctk-voices.js';

// eSpeak supplies pronunciations for numbers and words missing from CMUdict.
// VCTK expects CMU phones with a stress digit on each vowel, without word separators.
const vowels = {
  'aɪ': 'AY', 'aʊ': 'AW', 'ɔɪ': 'OY', 'eɪ': 'EY', 'oʊ': 'OW', 'əʊ': 'OW',
  'ɑ': 'AA', 'ɒ': 'AA', 'a': 'AE', 'æ': 'AE', 'ɛ': 'EH', 'e': 'EH', 'ɪ': 'IH',
  'ᵻ': 'IH', 'i': 'IY', 'ɚ': 'ER', 'ɝ': 'ER', 'ɜ': 'ER', 'ɔ': 'AO', 'o': 'OW',
  'ʌ': 'AH', 'ɐ': 'AH', 'ə': 'AH', 'u': 'UW', 'ʊ': 'UH'
};
const consonants = {
  'tʃ': 'CH', 'dʒ': 'JH', 'θ': 'TH', 'ð': 'DH', 'ʒ': 'ZH', 'ʃ': 'SH', 'ŋ': 'NG',
  'ɹ': 'R', 'ɾ': 'D', 'ɫ': 'L', 'ɡ': 'G', 'h': 'HH', 'j': 'Y', 'ʔ': 'T',
  b: 'B', d: 'D', f: 'F', g: 'G', k: 'K', l: 'L', m: 'M', n: 'N', p: 'P',
  r: 'R', s: 'S', t: 'T', v: 'V', w: 'W', z: 'Z'
};
const phonePattern = /ˈ|ˌ|aɪ|aʊ|ɔɪ|eɪ|oʊ|əʊ|tʃ|dʒ|./gu;

async function fallbackPhones(word) {
  const phrases = await phonemize(word, 'en-us');
  const phones = [];
  let stress = 0;
  for (const [phone] of phrases.join(' ').matchAll(phonePattern)) {
    if (phone === 'ˈ' || phone === 'ˌ') stress = phone === 'ˈ' ? 1 : 2;
    else if (vowels[phone]) {
      phones.push(vowels[phone] + stress);
      stress = 0;
    } else if (consonants[phone]) phones.push(consonants[phone]);
  }
  return phones;
}

async function tokenize(text, vocabulary, dictionary) {
  const phones = [];
  // Preserve grouping and decimals for number expansion, and clause endings for prosody.
  const words = text.replaceAll('’', "'").split(/\s+|([!?;:]|[.,](?!\d))/u);
  for (const word of words) {
    if (!word) continue;
    if (/^[.,!?;:]$/.test(word)) {
      phones.push(word === ':' || word === ';' ? ',' : word);
      continue;
    }
    const key = word.toLowerCase();
    const reading = Object.hasOwn(dictionary, key) ? dictionary[key].split(' ') : await fallbackPhones(word);
    phones.push(...reading);
  }
  if (!phones.length) throw new Error('Add English words to synthesise with this voice.');
  return BigInt64Array.from(phones, phone => BigInt(vocabulary.get(phone) ?? vocabulary.get('<unk>')));
}

export async function loadVctkEngine(wasmPaths) {
  env.wasm.numThreads = 1;
  env.wasm.wasmPaths = wasmPaths;
  const base = new URL(import.meta.env.BASE_URL + 'models/' + vctkDirectory + '/', self.location.origin);
  const cache = await globalThis.caches?.open(modelCaches.vctk).catch(() => undefined);
  const [tokens, dictionary, model] = await Promise.all([
    fetchVoiceAsset(new URL('tokens.json', base), cache).then(r => r.json()),
    fetchVoiceAsset(new URL('cmudict-3.0.0.json', base), cache).then(r => r.json()),
    fetchVoiceAsset(new URL('model.onnx', base), cache).then(r => r.arrayBuffer())
  ]);
  const session = await InferenceSession.create(model, { executionProviders: ['wasm'] });
  const vocabulary = new Map(tokens.map((phone, index) => [phone, index]));
  return {
    async generate(text, { voice, speed }) {
      if (!Object.hasOwn(vctkVoices, voice)) throw new Error('Unknown international English voice.');
      const ids = await tokenize(text, vocabulary, dictionary);
      const outputs = await session.run({
        text: new Tensor('int64', ids, [ids.length]),
        sids: new Tensor('int64', BigInt64Array.of(BigInt(voice.slice(3))), [1])
      });
      const samples = outputs[session.outputNames[0]].data;
      // The exported graph has no speed input. Change tempo while preserving pitch.
      const audio = speed === 1 || !samples.length ? samples : fitDuration(samples, 22050, Math.max(1, Math.round(samples.length / speed)));
      return { audio, sampling_rate: 22050 };
    }
  };
}
