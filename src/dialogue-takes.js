import { pcmWaveform, wavHeader } from './audio.js';

// Dialogue WAVs are always mono 24 kHz PCM. Keep boundaries in frames so
// repeated replacements never accumulate rounding errors in later captions.
const rate = 24000;
const frame = seconds => Math.round(seconds * rate);

export function dialogueLines(script, plan, cues, duration, verifyText = false, prefixFrames = 0) {
  const lines = [];
  const source = script.split('\n');
  let position = prefixFrames, cueIndex = prefixFrames ? 1 : 0, pendingPause = 0, lastLine;
  for (const part of plan) {
    if (part.line !== lastLine) {
      lines.push({ text: source[part.line].trim(), frames: 0 });
      lastLine = part.line;
    }
    let end;
    if ('pause' in part) {
      end = position - frame(pendingPause);
      pendingPause += part.pause;
      end += frame(pendingPause);
    } else {
      pendingPause = 0;
      const cue = cues[cueIndex++];
      const text = part.sound ? '[' + part.sound + ']' : '[' + part.speaker + ':] ' + (part.caption ?? part.text);
      if (!cue || frame(cue.start) !== position || (verifyText && cue.text !== text)) return null;
      end = frame(cue.end);
    }
    lines.at(-1).frames += end - position;
    position = end;
  }
  return position === frame(duration) && cueIndex === cues.length ? lines : null;
}

export function lineRange(track, index, operation = 'replace') {
  const start = track.lines.slice(0, index).reduce((sum, line) => sum + line.frames, track.prefixFrames ?? 0);
  return { start, end: operation === 'insert' ? start : start + track.lines[index].frames };
}

export async function spliceDialogueLine(track, index, text, take, operation = 'replace') {
  const { start, end } = lineRange(track, index, operation);
  const frames = take ? (take.blob.size - 44) / 2 : 0;
  const delta = frames - (end - start);
  const total = frame(track.duration) + delta;
  const original = track.dryBlob ?? track.blob;
  const insert = take?.dryBlob ?? take?.blob;
  const blob = new Blob([wavHeader(rate, total), original.slice(44, 44 + start * 2),
    insert?.slice(44) ?? new Blob(), original.slice(44 + end * 2)], { type: 'audio/wav' });
  const shift = (cue, offset) => ({ ...cue, start: (frame(cue.start) + offset) / rate, end: (frame(cue.end) + offset) / rate });
  const cues = [
    ...track.cues.filter(cue => frame(cue.end) <= start),
    ...(take?.cues ?? []).map(cue => shift(cue, start)),
    ...track.cues.filter(cue => frame(cue.start) >= end).map(cue => shift(cue, delta))
  ];
  const lines = track.lines.slice();
  const inserted = take ? [{ text, frames }] : [];
  lines.splice(index, operation === 'insert' ? 0 : 1, ...inserted);
  const peaks = await pcmWaveform(blob);
  return { blob, rate, duration: total / rate, peaks, cues, lines, scriptStart: track.prefixFrames ? cues[1]?.start : undefined, prefixFrames: track.prefixFrames };
}
