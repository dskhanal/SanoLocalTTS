import { env, InferenceSession, Tensor } from 'onnxruntime-web/webgpu';
import { fetchVoiceAsset } from './voice-asset.js';
import { modelCaches, soundDirectory } from './voice-models.js';

const rate = 16000;
const hop = 7680;
const patch = 15600;
let model;

async function load(wasmPaths) {
  env.wasm.numThreads = 1;
  env.wasm.wasmPaths = wasmPaths;
  const base = new URL(import.meta.env.BASE_URL + 'models/' + soundDirectory + '/', self.location.origin);
  const cache = await globalThis.caches?.open(modelCaches.whisper).catch(() => undefined);
  const [bytes, csv] = await Promise.all([
    fetchVoiceAsset(new URL('yamnet.onnx', base), cache).then(r => r.arrayBuffer()),
    fetchVoiceAsset(new URL('yamnet_class_map.csv', base), cache).then(r => r.text())
  ]);
  const names = csv.trim().split(/\r?\n/).slice(1).map(line =>
    line.replace(/^\d+,[^,]+,/, '').replace(/^"|"$/g, '').split(',')[0].toLowerCase());
  const session = await InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  return { session, names };
}

function labelFor(scores, names) {
  let winner = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[winner]) winner = i;
  // Room descriptors and speech are context, not independently timed events.
  if (winner <= 5 || winner === 494 || (winner >= 500 && winner <= 505) || winner === 520 || scores[winner] < 0.19) return '';
  return names[winner];
}

export async function classifySounds(samples, wasmPaths) {
  model ??= load(wasmPaths).catch(error => { model = undefined; throw error; });
  const { session, names } = await model;
  const count = Math.max(1, Math.ceil((samples.length - patch) / hop) + 1);
  const labels = [];
  for (let i = 0; i < count; i += 24) {
    const n = Math.min(24, count - i);
    const input = new Float32Array((n - 1) * hop + patch);
    input.set(samples.subarray(i * hop, i * hop + input.length));
    const tensor = new Tensor('float32', input, [input.length]);
    const key = session.outputNames[0];
    const output = await session.run({ [session.inputNames[0]]: tensor }, [key]);
    const scores = output[key].data;
    for (let j = 0; j < n; j++) labels.push(labelFor(scores.subarray(j * names.length, (j + 1) * names.length), names));
    output[key].dispose();
    tensor.dispose();
  }
  return labels;
}

export function activityLevels(samples) {
  const step = 160, count = Math.ceil(samples.length / step);
  const rms = new Float32Array(count);
  let peak = 0;
  for (let i = 0; i < count; i++) {
    const end = Math.min(samples.length, (i + 1) * step);
    let power = 0;
    for (let j = i * step; j < end; j++) power += samples[j] ** 2;
    rms[i] = Math.sqrt(power / (end - i * step));
    peak = Math.max(peak, rms[i]);
  }
  return { rms, peak };
}

// Whisper can assign a filler and a later word to one timestamp. Separate
// bursts only across a sustained quiet gap, and confirm ambiguous words with
// the same recognizer before shortening them.
export async function refineWordTimings(samples, words, { rms, peak }, recognize) {
  const duration = samples.length / rate;
  const threshold = Math.max(0.0005, peak * 0.018);
  const bursts = [];
  let burst;
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] < threshold) continue;
    const start = i / 100;
    if (!burst || start - burst.end >= 0.20) {
      burst = { start, end: start };
      bursts.push(burst);
    }
    burst.end = Math.min(duration, (i + 1) / 100);
  }
  const normalize = text => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  let first = 0;
  for (const [i, word] of words.entries()) {
    while (first < bursts.length && bursts[first].end <= word.start) first++;
    const candidates = [];
    for (let n = first; n < bursts.length && bursts[n].start < word.end; n++) {
      const overlap = Math.min(word.end, bursts[n].end) - Math.max(word.start, bursts[n].start);
      if (overlap >= Math.min(0.075, (word.end - word.start) / 2)) candidates.push(bursts[n]);
    }
    let region = candidates[0];
    if (!region) continue;
    if (candidates.length > 1) {
      region = undefined;
      for (const candidate of candidates.reverse()) {
        if (candidate.end - candidate.start > 3 || candidate.start < word.start - 0.18 || candidate.end > word.end + 0.18) continue;
        const from = Math.max(0, Math.round((candidate.start - 0.05) * rate));
        const to = Math.min(samples.length, Math.round((candidate.end + 0.08) * rate));
        const clip = new Float32Array(to - from + 9600);
        clip.set(samples.subarray(from, to), 3200);
        if (normalize(await recognize(clip)) === normalize(word.text)) {
          region = candidate;
          break;
        }
      }
      if (!region) continue;
    }
    const before = words[i - 1]?.end ?? 0, after = words[i + 1]?.start ?? duration;
    if (region.start >= word.start - 0.18) word.start = Math.max(before, region.start - 0.035);
    if (region.end <= word.end + 0.18) word.end = Math.min(after, region.end + 0.055);
  }
}

// Refine the classifier's broad windows against the waveform, and use a
// generic marker for audible gaps without a classification.
export function soundMarkers(samples, words, labels, { rms, peak }) {
  const step = 160, count = rms.length;
  const threshold = Math.max(0.00015, peak * 0.008);
  const events = [];
  let wi = 0, current;
  for (let i = 0; i < count; i++) {
    if (rms[i] < threshold) continue;
    const start = i / 100, end = Math.min(samples.length / rate, start + 0.01);
    while (wi < words.length && words[wi].end <= start) wi++;
    const speech = words[wi] && words[wi].start < end;
    const frame = Math.max(0, Math.min(labels.length - 1, Math.round((i * step + step / 2 - patch / 2) / hop)));
    const classified = Boolean(labels[frame]);
    if (speech && !classified) { current = undefined; continue; }
    // A single audible burst may receive several different classifier labels.
    // Keep it as one removable sound until there is a gap or speech resumes.
    if (!current || start - current.end > 0.09) {
      current = { start, end, active: 0, classified: false };
      events.push(current);
    }
    current.end = end;
    current.active++;
    if (classified) current.classified = true;
  }
  let next = 0;
  return events.filter(e => e.active >= (e.classified ? 4 : 7)).map(e => {
    while (next < words.length && words[next].end <= e.start) next++;
    const previousEnd = words[next - 1]?.end ?? 0;
    const nextStart = words[next]?.start ?? samples.length / rate;
    // Include the quiet attack and decay around a detached sound.
    const start = Math.max(previousEnd, e.start - 0.025);
    const end = Math.max(e.end, Math.min(nextStart, e.end + 0.055));
    return { start, end, kind: 'sound', text: '[sound]' };
  });
}
