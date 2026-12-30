import { filterStrengths } from './audio-filters.js';
import { customSoundName, soundSamples } from './sound-samples.js';
import { displayText, protectPronunciations, spokenText } from './pronunciation.js';
import { soundOnly, captionText } from './caption-language.js';

import { emotionTags } from './expression.js';

const audioEffectMarker = /\[(?:(?<effect>echo|reverb)[ \t]+(?<toggle>on|off)|saturation[ \t]+(?<mode>tape|tube|off)|filter[ \t]+(?<filter>phone|walkie-talkie|intercom|high-pass|low-pass|off)|filter[ \t]+(?<space>echo|reverb)(?:[ \t]+(?<strength>light|medium|strong))?)\]/gi;

export const emotionMarker = new RegExp('\\[emotion[ \\t]+(?:(?<emotion>' + Object.keys(emotionTags).join('|') + ')(?:[ \\t]+(?<intensity>100|[1-9]?[0-9])%)?|(?<emotionOff>off))\\]', 'gi');

const effectMarker = new RegExp(audioEffectMarker.source + '|' + emotionMarker.source, 'gi');

const scriptMarkers = new RegExp(effectMarker.source + '|' + /\[pause\s+(?<pause>\d+(?:\.\d+)?)s\]|\[(?<sound>[a-z][a-z0-9-]*)\]|\.{3,}|…+/.source, 'gi');

// Leave editor offsets intact when searching through pauses and effects.
export function maskScriptMarkers(script) {
  return script.replace(scriptMarkers, marker => marker.startsWith('[') ? ' '.repeat(marker.length) : marker);
}

function captionWithoutEffects(text) {
  const masked = protectPronunciations(text);
  if (masked.text.search(effectMarker) === -1) return text;
  return masked.restore(masked.text.replace(effectMarker, ' ').replace(/[ \t]+/g, ' ').replace(/ +([,.!?;:])/g, '$1').trim());
}

export function scriptCaption(text) {
  return displayText(captionWithoutEffects(text));
}

// Toggles control independent effects. A marked effect starts off in this
// script; an unmarked effect continues to use the voice or clip's setting.
export function scriptParts(script, soundsOnly = false) {
  const parts = [];
  const masked = protectPronunciations(script);
  const switches = {};
  for (const { groups } of masked.text.matchAll(effectMarker)) {
    if (groups.emotion || groups.emotionOff) continue;
    if (groups.filter || groups.space) switches.filter = 'off';
    else if (groups.mode) switches.saturation = 'off';
    else switches[groups.effect.toLowerCase()] = false;
  }
  const effects = () => Object.keys(switches).length ? { effects: { ...switches } } : {};
  let emotion, intensity;
  let start = 0, afterToggle = false;
  function addText(end) {
    let text = masked.restore(masked.text.slice(start, end));
    // Punctuation after a closing marker belongs to the preceding spoken words.
    const punctuation = afterToggle && parts.at(-1)?.text && text.match(/^\s*([,.!?;:]+)/);
    if (punctuation) {
      parts.at(-1).text = parts.at(-1).text.trimEnd() + punctuation[1];
      text = text.slice(punctuation[0].length);
    }
    if (text.trim()) parts.push({ text, ...(emotion && { emotion, intensity }), ...effects() });
  }
  for (const match of masked.text.matchAll(scriptMarkers)) {
    const { effect, toggle, mode, filter, space, strength, pause } = match.groups;
    const sound = match.groups.sound?.toLowerCase();
    if (!match.groups.emotion && !match.groups.emotionOff && !effect && !mode && !filter && !space && (sound ? !Object.hasOwn(soundSamples, sound) && !customSoundName(sound) : soundsOnly)) continue;
    addText(match.index);
    afterToggle = Boolean(match.groups.emotion || match.groups.emotionOff || effect || mode || filter || space);
    if (match.groups.emotion || match.groups.emotionOff) {
      emotion = emotionTags[match.groups.emotion?.toLowerCase()];
      intensity = match.groups.intensity === undefined ? undefined : Number(match.groups.intensity);
    } else if (filter || space) {
      switches.filter = (filter || space).toLowerCase();
      if (space) switches.filterStrength = filterStrengths[strength?.toLowerCase() ?? 'medium'];
      else delete switches.filterStrength;
    } else if (mode) switches.saturation = mode.toLowerCase();
    else if (effect) switches[effect.toLowerCase()] = toggle.toLowerCase() === 'on';
    else parts.push(sound ? { sound, ...effects() } : { pause: Number(pause ?? 1) });
    start = match.index + match[0].length;
  }
  addText(masked.text.length);
  return parts;
}

export function spokenWordCount(script) {
  let count = 0;
  for (const { text } of scriptParts(script)) {
    if (text) count += spokenText(text).match(/[\p{L}\p{N}]+(?:['’‐‑-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  }
  return count;
}

// Each phrase is synthesised separately so its cue uses actual sample boundaries.
export function splitScript(text, options) {
  return Array.from(sentencePhrases(text, options)).flat();
}

export function* sentencePhrases(text, { validateWords = true } = {}) {
  const masked = protectPronunciations(text);
  const sentences = new Intl.Segmenter('en', { granularity: 'sentence' }).segment(masked.text);
  for (const { segment } of sentences) {
    const words = segment.trim().split(/\s+/u);
    if (!words[0]) continue;
    const lengths = words.map(word => spokenText(masked.restore(word)).length);
    if (validateWords && lengths.some(length => length > 180)) {
      throw new Error('Split the long word or pronunciation into shorter parts before generating narration.');
    }
    const phrases = [];
    // Keep ordinary sentences in one inference call. For longer sentences,
    // prefer the last clause boundary in the window over an arbitrary word.
    for (let start = 0; start < words.length;) {
      let end = start + 1, length = lengths[start], clauseEnd = start;
      while (end < words.length && length + 1 + lengths[end] <= 144) {
        length += 1 + lengths[end];
        end++;
        if (length >= 48 && /[,;:—–][”’"')]*$/u.test(words[end - 1])) clauseEnd = end;
      }
      if (end < words.length && clauseEnd > start) end = clauseEnd;
      phrases.push(masked.restore(words.slice(start, end).join(' ')));
      start = end;
    }
    yield phrases;
  }
}

export async function decodeMono(file, rate) {
  const context = new OfflineAudioContext(1, 1, rate);
  const decoded = await context.decodeAudioData(await file.arrayBuffer());
  if (!decoded.length) throw new Error('No audio frames were captured.');
  const mono = new Float32Array(decoded.length);
  for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
    const input = decoded.getChannelData(channel);
    for (let i = 0; i < mono.length; i++) mono[i] += input[i] / decoded.numberOfChannels;
  }
  return mono;
}

export function wavHeader(rate, length) {
  if (length * 2 + 36 > 0xffffffff) throw new Error('This track exceeds the 4 GB WAV limit. Split it across audiobook pages.');
  const header = new DataView(new ArrayBuffer(44));
  function tag(offset, text) {
    for (let i = 0; i < text.length; i++) header.setUint8(offset + i, text.charCodeAt(i));
  }
  tag(0, 'RIFF');
  header.setUint32(4, 36 + length * 2, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  tag(36, 'data');
  header.setUint32(40, length * 2, true);
  return header;
}

export function pcm16(samples) {
  const pcm = new DataView(new ArrayBuffer(samples.length * 2));
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    pcm.setInt16(i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return pcm;
}

export function wavBlob(chunks, rate, length) {
  return new Blob([wavHeader(rate, length), ...chunks.map(pcm16)], { type: 'audio/wav' });
}

export function addPeaks(peaks, samples, length, offset) {
  for (let i = 0; i < samples.length; i++) {
    const bin = Math.floor((offset + i) * peaks.length / length);
    peaks[bin] = Math.max(peaks[bin], Math.abs(samples[i]));
  }
}

export function waveform(chunks, length) {
  const peaks = new Float32Array(600);
  let offset = 0;
  for (const samples of chunks) {
    addPeaks(peaks, samples, length, offset);
    offset += samples.length;
  }
  return peaks;
}

// Read the canonical studio WAV in bounded chunks, including long dialogue edits.
export async function pcmWaveform(blob) {
  const peaks = new Float32Array(600);
  const total = (blob.size - 44) / 2;
  for (let offset = 0; offset < total; offset += 262144) {
    const pcm = new Int16Array(await blob.slice(44 + offset * 2, 44 + (offset + 262144) * 2).arrayBuffer());
    for (let i = 0; i < pcm.length; i++) {
      const bin = Math.floor((offset + i) * peaks.length / total);
      peaks[bin] = Math.max(peaks[bin], Math.abs(pcm[i]) / 32768);
    }
  }
  return peaks;
}

export function clock(seconds) {
  const n = Math.floor(seconds || 0);
  return [Math.floor(n / 60), n % 60].map(v => String(v).padStart(2, '0')).join(':');
}

function stamp(seconds, separator) {
  const ms = Math.round(seconds * 1000);
  const time = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60];
  return time.map(v => String(v).padStart(2, '0')).join(':') + separator + String(ms % 1000).padStart(3, '0');
}

export function captionsFile(cues, format, language = 'original') {
  const vtt = format === 'VTT';
  const blocks = cues.filter(cue => !soundOnly(cue, language)).map((cue, i) => {
    const { start, end } = cue;
    const separator = vtt ? '.' : ',';
    const content = scriptCaption(captionText(cue, language)).trim().replace(/\s*\n\s*/g, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return (vtt ? '' : (i + 1) + '\n') + stamp(start, separator) + ' --> ' + stamp(end, separator) + '\n' + content;
  });
  return (vtt ? 'WEBVTT\n\n' : '') + blocks.join('\n\n') + '\n';
}
