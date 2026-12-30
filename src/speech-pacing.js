import { phraseSpeed } from './script-delivery.js';
import { soundSamples } from './sound-samples.js';
import { delivery } from './expression.js';

// Speed is requested from the voice model. These offsets are relative to the
// speaker's own speed and expression, never a replacement for the script.
const styles = {
  measured: { speed: -0.075, space: 1.35, energy: 0.65 },
  natural:  { speed: 0,      space: 1,    energy: 1 },
  lively:   { speed: 0.045,  space: 0.78, energy: 1.3 }
};

export function validPacing(value) {
  return value === undefined || Boolean(value && (value.style === 'original' || Object.hasOwn(styles, value.style)) &&
    Number.isInteger(value.strength) && value.strength >= 0 && value.strength <= 100 &&
    ['auto', 'quick', 'relaxed'].includes(value.turns ?? 'auto'));
}

function phraseKind(text) {
  const line = text.trim().replace(/[”’"')\]]+$/u, '');
  const words = line.split(/\s+/).length;
  if (line.endsWith('?')) return 'question';
  if (words <= 5 && /^(yes|no|right|sure|yeah|exactly|absolutely|okay|got it|of course|i see|true)\b/i.test(line)) return 'reply';
  if (/\d|\b(means|defined as|in other words|remember|the key|the point|in short|the takeaway|most importantly)\b/i.test(line)) return 'focus';
  if (line.endsWith('!') || (words <= 6 && /^(wow|really|oh|wait|amazing)\b/i.test(line))) return 'reaction';
  if (words >= 18 || /^(because|for example|that’s why|that's why)\b/i.test(line)) return 'explanation';
  return 'statement';
}

export function performanceFor(part, speaker, pacing) {
  const emotion = part.emotion ?? speaker.emotion;
  const profile = delivery(emotion, part.intensity ?? speaker.intensity);
  if (!pacing?.strength || !Object.hasOwn(styles, pacing.style)) return { profile };
  const style = styles[pacing.style];
  const weight = pacing.strength / 100;
  const kind = phraseKind(part.caption ?? part.text);
  // A marked phrase keeps the exact expression chosen by the author.
  if (part.emotion) return { profile, kind, weight };
  const speed = { question: -0.015, reply: 0.08, focus: -0.085, reaction: 0.055, explanation: -0.035, statement: 0 };
  profile.pace *= 1 + (style.speed + speed[kind]) * weight;
  if (emotion && emotion !== 'Neutral') return { profile, kind, weight };
  const energy = style.energy * weight;
  profile.emphasis = energy * ({ reply: 0.035, reaction: 0.16, focus: 0.11, question: 0.09 }[kind] ?? 0.055);
  profile.brightness = energy * ({ question: 0.65, reaction: 1, explanation: -0.3 }[kind] ?? 0);
  // A small rise for yes/no questions, a gentler one for open questions.
  const lift = kind === 'question' ? (/^(what|how|when|where|why|who)\b/i.test(part.text) ? 0.016 : 0.035)
    : kind === 'focus' ? -0.016 : kind === 'reaction' ? 0.018 : 0;
  return { profile, kind, weight, inflection: lift * energy };
}

// Scan only the outside of the take. Stop at the first non-quiet 5 ms block,
// including soft consonants. Never cut an internal hesitation or breath.
function quietFrames(samples, rate, fromEnd) {
  const step = Math.round(rate * 0.005);
  const limit = Math.min(rate * 0.6, samples.length / 2);
  let frames = 0;
  while (frames + step <= limit) {
    let energy = 0;
    const start = fromEnd ? samples.length - frames - step : frames;
    for (let i = start; i < start + step; i++) energy += samples[i] ** 2;
    if (energy > step * 0.0008 ** 2) break;
    frames += step;
  }
  return frames;
}

// A single smooth time map on the last syllables. It starts at unit speed,
// never reverses, and lands on the same final sample. No blocks are mixed.
function shapeEnding(samples, start, end, amount) {
  const output = samples.slice();
  const length = end - start;
  for (let i = start; i < end; i++) {
    const t = (i - start) / length;
    const position = i + amount * length * t * t * (t - 1);
    const j = Math.floor(position);
    output[i] = samples[j] + (samples[j + 1] - samples[j]) * (position - j);
  }
  return output;
}

export function paceSpeech(samples, rate, performance, keepTail = false) {
  const { weight, inflection } = performance;
  if (!weight) return { samples };
  const head = quietFrames(samples, rate, false);
  const tail = quietFrames(samples, rate, true);
  const active = samples.length - head - tail;
  if (active < rate * 0.08) return { samples, head, tail };
  if (inflection && active > rate * 0.2) {
    const end = samples.length - tail - 1;
    samples = shapeEnding(samples, Math.max(head, end - Math.round(rate * 0.38)), end, inflection);
  }
  // Leave a safety margin on both sides. Spatial effects need the tail for decay.
  const trim = Math.min(1, weight * 1.5);
  const left = Math.round(Math.max(0, head - rate * 0.04) * trim);
  const right = keepTail ? 0 : Math.round(Math.max(0, tail - rate * 0.075) * trim);
  return { samples: samples.subarray(left, samples.length - right), head: head - left, tail: tail - right };
}

// A gap belongs to the following phrase. Subtract silence already in both takes.
// Explicit pauses and clips break the chain before this function is called.
export function spacingFrames(previous, next, pacing, rate) {
  if (!previous || !next || !pacing?.strength || !Object.hasOwn(styles, pacing.style)) return 0;
  const turn = previous.speaker !== next.speaker;
  let seconds;
  if (turn && pacing.turns === 'quick') seconds = 0.15;
  else if (turn && pacing.turns === 'relaxed') seconds = 0.5;
  else {
    const base = next.kind === 'reply' ? 0.14 : next.kind === 'reaction' ? 0.16
      : previous.kind === 'question' ? (next.kind === 'explanation' ? 0.38 : 0.29)
      : next.kind === 'focus' || previous.kind === 'focus' ? 0.32
      : turn ? 0.24 : previous.kind === 'reply' ? 0.14 : 0.21;
    seconds = base * styles[pacing.style].space;
  }
  return Math.round(Math.max(0, seconds * rate - previous.quiet - next.quiet) * pacing.strength / 100);
}

export function estimateSeconds(plan, defaults, uploads = {}) {
  let seconds = 0, previous;
  for (const part of plan) {
    if (part.sound) {
      previous = undefined;
      seconds += (uploads[part.sound] ?? soundSamples[part.sound]).duration;
    } else if (part.pause !== undefined) {
      previous = undefined;
      seconds += part.pause;
    } else {
      const speaker = part.speakerSettings ?? defaults;
      const { profile, kind } = performanceFor(part, speaker, defaults.pacing);
      const pace = Number(speaker.speed) * profile.pace;
      const boundary = { speaker: part.speaker, kind, quiet: 0 };
      seconds += spacingFrames(previous, boundary, defaults.pacing, 1000) / 1000;
      previous = part.breathEnd ? boundary : undefined;
      seconds += part.text.split(/\s+/).length / (2.5 * phraseSpeed(pace, part));
    }
  }
  return seconds;
}
