import { pcmWaveform, scriptParts, sentencePhrases } from './audio.js';
import { matchSpeakerLine } from './dialogue.js';

// A quiet pitched ending (for example, a final vowel or nasal) can return
// after a brief stop. Check for a repeating voiced waveform before reducing it.
function hasVoicedTail(pcm, start, rate) {
  const stride = Math.round(rate / 8000);
  const analysisRate = rate / stride;
  const length = Math.round(analysisRate * 0.030);
  const minLag = Math.round(analysisRate / 500);
  const maxLag = Math.round(analysisRate / 80);
  const block = new Float64Array(length);
  let voiced = 0;
  for (let from = start; from + length * stride <= pcm.length; from += length * stride) {
    let mean = 0;
    for (let i = 0; i < length; i++) mean += pcm[from + i * stride];
    for (let i = 0; i < length; i++) block[i] = pcm[from + i * stride] - mean / length;
    let periodic = false;
    for (let lag = minLag; lag <= maxLag && !periodic; lag++) {
      let cross = 0, left = 0, right = 0;
      for (let i = lag; i < length; i++) {
        cross += block[i] * block[i - lag];
        left += block[i] ** 2;
        right += block[i - lag] ** 2;
      }
      periodic = cross > 0 && cross * cross > 0.93 ** 2 * left * right;
    }
    voiced = periodic ? voiced + 1 : 0;
    if (voiced >= 2) return true;
  }
  return false;
}

// Look for a quiet, detached tail. Protect bright closing consonants even
// below the normal speech threshold, and leave ambiguous endings alone.
function breathStart(pcm, rate) {
  const windowFrames = Math.round(rate * 0.010);
  const lag = Math.max(1, Math.round(rate / 24000));
  const powers = [], brightness = [];
  let peak = 0;
  for (let i = 0; i + windowFrames <= pcm.length; i += windowFrames) {
    let energy = 0, high = 0;
    for (let j = i; j < i + windowFrames; j++) {
      energy += pcm[j] ** 2;
      high += (pcm[j] - pcm[Math.max(0, j - lag)]) ** 2;
    }
    powers.push(energy);
    brightness.push(high / (energy || 1));
    peak = Math.max(peak, energy);
  }
  if (!peak) return -1;
  let lastSpeech = -1;
  for (let i = 0; i < powers.length; i++) {
    if (powers[i] > peak * 0.025 || (brightness[i] > 0.5 && powers[i] > peak * 0.002)) lastSpeech = i;
  }
  let quiet = 0;
  for (let i = lastSpeech + 1; i < powers.length; i++) {
    quiet = powers[i] < peak * 0.0008 ? quiet + 1 : 0;
    if (quiet < 3) continue;
    const start = i + 5; // preserve the gap and release of the last word
    if (powers.length - start < 10) return -1;
    let audible = 0;
    for (let j = start; j < powers.length; j++) {
      if (powers[j] > peak * 0.0002) audible++;
    }
    const offset = start * windowFrames;
    return audible >= 6 && !hasVoicedTail(pcm, offset, rate) ? offset : -1;
  }
  return -1;
}

// Use the script that produced the WAV. Caption text can be edited independently.
function* breathCues(track, rate) {
  if (track.breathRanges) {
    yield* track.breathRanges;
    return;
  }
  if (!track.lines) {
    for (const cue of track.cues) if (cue.breathEnd) yield cue;
    return;
  }
  let lineEnd = track.prefixFrames ?? 0;
  let cueIndex = track.cues.length && Math.round(track.cues[0].start * rate) < lineEnd ? 1 : 0;
  for (const line of track.lines) {
    lineEnd += line.frames;
    const first = cueIndex;
    while (cueIndex < track.cues.length && Math.round(track.cues[cueIndex].end * rate) <= lineEnd) cueIndex++;
    const speech = matchSpeakerLine(line.text)?.[2];
    if (!speech || cueIndex === first) continue;

    const endings = new Set();
    let next = first, lastSpeech = -1, trailingSounds = 0;
    for (const part of scriptParts(speech)) {
      if (part.sound) {
        next++;
        trailingSounds++;
      } else if (part.text?.trim()) {
        trailingSounds = 0;
        for (const phrases of sentencePhrases(part.text.trim(), { validateWords: false })) {
          next += phrases.length;
          lastSpeech = next - 1;
          if (/[.!?][\p{Pe}\p{Pf}"']*$/u.test(phrases.at(-1))) endings.add(lastSpeech);
        }
      }
    }
    if (lastSpeech < first) continue;
    if (next !== cueIndex) {
      // Older renders can use a different phrase length. Only the final
      // spoken cue is reliably identifiable in that case.
      const last = cueIndex - trailingSounds - 1;
      if (last >= first) yield track.cues[last];
      continue;
    }
    endings.add(lastSpeech);
    for (const index of endings) yield track.cues[index];
  }
}

export async function setSpeechBreaths(track, strength) {
  if ((track.breathDb ?? 0) === strength) return track;
  const rate = track.rate ?? 24000; // Dialogue splices always use 24 kHz.
  const original = track.dryBlob ?? track.blob;
  const parts = [];
  let cursor = 0;
  for (const cue of strength ? breathCues(track, rate) : []) {
    const end = Math.round(cue.end * rate);
    const from = Math.max(Math.round(cue.start * rate), end - 3 * rate);
    const offset = 44 + from * 2;
    const pcm = new Int16Array(await original.slice(offset, 44 + end * 2).arrayBuffer());
    const start = breathStart(pcm, rate);
    if (start < 0) continue;
    const gain = 10 ** (-strength / 20);
    const ramp = Math.round(0.045 * rate);
    for (let i = start; i < pcm.length; i++) {
      const depth = i - start < ramp ? (1 - Math.cos(Math.PI * (i - start) / ramp)) / 2 : 1;
      pcm[i] = Math.round(pcm[i] * (1 - depth * (1 - gain)));
    }
    parts.push(original.slice(cursor, offset + start * 2), pcm.subarray(start));
    cursor = 44 + end * 2;
  }
  parts.push(original.slice(cursor));
  const blob = cursor ? new Blob(parts, { type: 'audio/wav' }) : original;
  if (blob === track.blob) return { ...track, breathDb: strength };
  const peaks = await pcmWaveform(blob);
  return { ...track, blob, peaks, breathDb: strength, dryBlob: cursor ? original : undefined };
}
