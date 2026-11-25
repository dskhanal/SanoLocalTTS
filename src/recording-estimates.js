// The recorder and project loader both provide mono PCM16 WAV at 48 kHz.
import { defaultVariation } from './script-delivery.js';

const rate = 48000;
const neutral = {
  emotion: 'Neutral', intensity: 50, pitch: '0', speed: '1', volume: '100',
  'fade-in': '0', 'fade-out': '0', variation: defaultVariation
};

function quantile(values, fraction) {
  return values[Math.round((values.length - 1) * fraction)];
}

async function readWindow(blob, start, seconds) {
  const offset = 44 + 2 * Math.round(start * rate);
  return new Int16Array(await blob.slice(offset, offset + 2 * Math.round(seconds * rate)).arrayBuffer());
}

function rms(samples) {
  let energy = 0;
  for (const sample of samples) energy += (sample / 32768) ** 2;
  return Math.sqrt(energy / Math.max(1, samples.length));
}

// Look for the first strong periodic peak. Unvoiced windows contribute no pitch.
function pitchHz(pcm) {
  const samples = new Float32Array(Math.floor(pcm.length / 8));
  for (let i = 0; i < samples.length; i++) {
    for (let j = 0; j < 8; j++) samples[i] += pcm[8 * i + j] / 8;
  }
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  for (let i = 0; i < samples.length; i++) samples[i] -= mean;
  let previous = 0, rising = false;
  for (let lag = 14; lag <= 80 && lag < samples.length / 2; lag++) {
    let product = 0, left = 0, right = 0;
    for (let i = lag; i < samples.length; i++) {
      const a = samples[i], b = samples[i - lag];
      product += a * b;
      left += a * a;
      right += b * b;
    }
    const correlation = product / (Math.sqrt(left * right) || 1);
    if (rising && correlation < previous && previous > 0.78) return (rate / 8) / (lag - 1);
    rising = correlation > previous;
    previous = correlation;
  }
  return 0;
}

function edgeFade(samples, reverse, level) {
  const step = rate / 40;
  const levels = [];
  for (let i = 0; i + step <= samples.length; i += step) levels.push(rms(samples.subarray(i, i + step)));
  if (reverse) levels.reverse();
  const onset = levels.findIndex(value => value > level * 0.07);
  if (onset < 0) return '0';
  const edge = levels.slice(onset);
  const full = edge.findIndex(value => value >= level * 0.8);
  // Require sustained growth through the middle of the ramp.
  if (full < 7 || !edge.slice(Math.floor(full / 2), full).every(value => value > level * 0.15)) return '0';
  return String([0.25, 0.5, 1, 2].reduce((best, n) => Math.abs(n - full / 40) < Math.abs(best - full / 40) ? n : best));
}

async function estimate(blob, cues) {
  const seconds = cues.reduce((sum, cue) => sum + cue.end - cue.start, 0);
  if (!seconds) return null;
  const levels = [], pitches = [], rates = [];
  let cueIndex = 0, elapsed = 0, words = 0;
  for (const cue of cues) {
    const count = cue.text.trim().split(/\s+/u).filter(Boolean).length;
    words += count;
    if (count >= 3) rates.push(count / (cue.end - cue.start));
  }
  // Bound analysis cost independently of the length of the recording.
  const windows = Math.min(80, Math.max(1, Math.ceil(seconds / 0.05)));
  for (let i = 0; i < windows; i++) {
    const time = (i + 0.5) * seconds / windows;
    while (cueIndex < cues.length - 1 && time >= elapsed + cues[cueIndex].end - cues[cueIndex].start) {
      elapsed += cues[cueIndex].end - cues[cueIndex].start;
      cueIndex++;
    }
    const cue = cues[cueIndex];
    const width = Math.min(0.05, cue.end - cue.start);
    const start = Math.max(cue.start, Math.min(cue.end - width, cue.start + time - elapsed - width / 2));
    const window = await readWindow(blob, start, width);
    const level = rms(window);
    if (level < 0.003) continue;
    levels.push(level);
    const hz = pitchHz(window);
    if (hz) pitches.push(hz);
  }
  if (levels.length < 3) return null;
  for (const list of [levels, pitches, rates]) list.sort((a,b) => a - b);
  const level = quantile(levels, 0.65);
  const spread = quantile(levels, 0.8) / quantile(levels, 0.2);
  const hz = pitches.length >= 3 ? quantile(pitches, 0.5) : 0;
  const speed = words >= 3 ? Math.max(0.5, Math.min(2, Math.round(words / seconds / 2.5 * 20) / 20)) : 1;
  let emotion = 'Neutral';
  if (pitches.length >= 3) {
    if (speed >= 1.25 && spread > 2) emotion = 'Excited';
    else if (speed <= 0.9 && level < 0.09) emotion = 'Calm';
    else if (quantile(pitches, 0.8) / quantile(pitches, 0.2) > 1.45 && speed >= 1) emotion = 'Cheerful';
    else if (hz < 135 && speed <= 1) emotion = 'Serious';
  }
  const first = cues[0], last = cues.at(-1);
  const head = await readWindow(blob, first.start, Math.min(2.2, first.end - first.start));
  const tail = await readWindow(blob, Math.max(last.start, last.end - 2.2), Math.min(2.2, last.end - last.start));
  return { ...neutral, emotion, speed: String(speed),
    pitch: String(hz ? Math.max(-4, Math.min(4, 2 * Math.round(6 * Math.log2(hz / 170)))) : 0),
    volume: String(Math.max(20, Math.min(200, 5 * Math.round(level / 0.1 * 20)))),
    'fade-in': edgeFade(head, false, level), 'fade-out': edgeFade(tail, true, level),
    variation: { ...defaultVariation, volume: spread > 3 ? 'mixed' : 'off',
      slow: rates.length >= 3 && quantile(rates, 0.8) > 1.5 * quantile(rates, 0.2) }
  };
}

self.onmessage = async ({ data }) => {
  try { self.postMessage(await estimate(data.blob, data.cues)); }
  catch { self.postMessage(null); }
};
