import { pcmWaveform, clock, emotionMarker, wavHeader } from './audio.js';

import { delivery, emotionTags } from './expression.js';
import { applyExpression } from './voice-effects.js';

function annotatedScript(script) {
  const styles = [];
  let start = 0, style;
  function collect(text) {
    for (const token of tokens(text)) styles.push(style);
  }
  for (const match of script.matchAll(emotionMarker)) {
    collect(script.slice(start, match.index));
    style = match.groups.emotion ? match[0].toLowerCase() : undefined;
    start = match.index + match[0].length;
  }
  collect(script.slice(start));
  return { plain: script.replace(emotionMarker, ' '), styles };
}

// Whisper sometimes gives adjacent tokens the same boundary. Keep inseparable
// words together instead of inventing timestamps for individual words.
export function timedWords(chunks, duration) {
  const words = [];
  let pending = [];
  for (const [i, chunk] of chunks.entries()) {
    const text = chunk.text.trim();
    if (!text) continue;
    pending.push(text);
    const previous = words.at(-1)?.end ?? 0;
    const start = Math.min(duration, Math.max(previous, chunk.timestamp[0] ?? previous));
    const end = Math.min(duration, chunk.timestamp[1] ?? chunks[i + 1]?.timestamp[0] ?? duration);
    if (end > start) {
      words.push({ text: pending.join(' '), start, end });
      pending = [];
    }
  }
  if (pending.length && words.length) words.at(-1).text += ' ' + pending.join(' ');
  return genericSoundItems(words);
}

// Whisper can emit a stage direction across several timestamped tokens.
export function genericSoundItems(items) {
  const result = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === 'sound') {
      result.push({ ...item, text: '[sound]' });
      continue;
    }
    const opener = item.text[0];
    if (opener === '[' || opener === '(') {
      let last = i;
      const closing = opener === '[' ? /\][.!?,]?$/ : /\)[.!?,]?$/;
      while (!closing.test(items[last].text) && last + 1 < items.length && last - i < 8 &&
          !items[last + 1].kind && Boolean(items[last + 1].cut) === Boolean(item.cut)) last++;
      const label = items.slice(i, last + 1).map(part => part.text).join(' ');
      if (closing.test(items[last].text) && (opener === '[' || /cough|sneez|clear.*throat|laugh|sigh|breath|music|noise|sound|applau/i.test(label))) {
        result.push({ ...item, text: '[sound]', kind: 'sound', end: items[last].end });
        i = last;
        continue;
      }
    }
    result.push(item);
  }
  return result;
}

function tokens(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[’']/gu, '').match(/\[[^\]\n]+\]|[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

// Script edits can remove speech in its recorded order. Match both ends first
// so deleting an early occurrence of a repeated word keeps the later context.
export function compareScript(words, script, prefixLimit = Infinity) {
  const wanted = tokens(script);
  const recorded = words.flatMap((word, index) => tokens(word.text).map(text => ({ text, index })));
  const kept = new Uint32Array(words.length);
  let left = 0, right = recorded.length, last = wanted.length;
  while (left < prefixLimit && left < right && left < last && recorded[left].text === wanted[left]) kept[recorded[left++].index]++;
  while (right > left && last > left && recorded[right - 1].text === wanted[last - 1]) {
    kept[recorded[--right].index]++;
    last--;
  }
  let cursor = left;
  for (let i = left; i < last; i++) {
    while (cursor < right && recorded[cursor].text !== wanted[i]) cursor++;
    if (cursor === right) return { error: '“' + wanted[i] + '” could not be matched in recording order. Keep recorded words and sound markers in order, or delete them to make a cut.' };
    kept[recorded[cursor++].index]++;
  }
  const cuts = [];
  for (const [i, word] of words.entries()) {
    const length = tokens(word.text).length;
    if (kept[i] && kept[i] < length) return { error: 'Whisper timed “' + word.text + '” together. Keep or remove this group as a whole.' };
    cuts.push(length ? !kept[i] : Boolean(word.cut));
  }
  return { cuts };
}

export async function editedRecording(track) {
  const rate = track.rate ?? 48000;
  const frames = (track.blob.size - 44) / 2;
  const cuts = [];
  const cues = [];
  // Sound events can overlap spoken words. Splice the union of marked
  // intervals once, and project every retained cue onto the shortened timeline.
  for (const item of track.wordCuts.filter(item => item.cut)) {
    const start = Math.min(frames, Math.round(item.start * rate));
    const end = Math.min(frames, Math.round(item.end * rate));
    const last = cuts.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else cuts.push({ start, end });
  }
  let removed = 0;
  for (const cut of cuts) {
    cut.offset = removed;
    removed += cut.end - cut.start;
  }
  if (removed >= frames) throw new Error('Keep some audio in the edited copy.');
  function projected(time) {
    const frame = Math.min(frames, Math.round(time * rate));
    let lo = 0, hi = cuts.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (cuts[mid].start <= frame) lo = mid + 1;
      else hi = mid;
    }
    const cut = cuts[lo - 1];
    return (cut ? frame - cut.offset - (Math.min(frame, cut.end) - cut.start) : frame) / rate;
  }
  let group;
  for (const item of track.wordCuts) {
    if (item.cut) { group = undefined; continue; }
    const start = projected(item.start), end = projected(item.end);
    if (end <= start) continue;
    const previous = cues.at(-1);
    if (previous && start < previous.end) group = previous;
    else if (!group || start - group.end > 0.7 || end - group.start > 5 || /[.!?]["’”)]?$/.test(group.text)) group = undefined;
    if (group) {
      group.end = Math.max(group.end, end);
      group.text += ' ' + item.text;
    } else {
      group = { start, end, text: item.text };
      cues.push(group);
    }
  }
  const parts = [wavHeader(rate, frames - removed)];
  // Work in original PCM frames so a tag never shifts a word or caption.
  const regions = [];
  for (const word of track.wordCuts) {
    if (word.cut || word.kind === 'sound' || !word.emotionTag) continue;
    const match = String(word.emotionTag).matchAll(emotionMarker).next().value;
    if (!match?.groups.emotion) continue;
    const start = Math.round(word.start * rate), end = Math.min(frames, Math.round(word.end * rate));
    const last = regions.at(-1);
    if (last && last.end === start && last.tag === word.emotionTag) last.end = end;
    else regions.push({ start, end, tag: word.emotionTag, profile: delivery(emotionTags[match.groups.emotion.toLowerCase()], Number(match.groups.intensity ?? 70)) });
  }
  let source = track.blob;
  if (regions.length) {
    const chunks = [source.slice(0, 44)];
    let offset = 44;
    for (const region of regions) {
      const from = 44 + region.start * 2, to = 44 + region.end * 2;
      chunks.push(source.slice(offset, from));
      const pcm = new Int16Array(await source.slice(from, to).arrayBuffer());
      const samples = Float32Array.from(pcm, n => n / 32768);
      const shaped = applyExpression(samples, rate, region.profile);
      for (let i = 0; i < pcm.length; i++) {
        const mix = Math.min(1, i / (rate * .005), (pcm.length - 1 - i) / (rate * .005));
        pcm[i] = Math.max(-32768, Math.min(32767, Math.round(pcm[i] + mix * (shaped[i] * 32768 - pcm[i]))));
      }
      chunks.push(pcm);
      offset = to;
    }
    chunks.push(source.slice(offset));
    source = new Blob(chunks);
  }
  const slice = (a, b) => source.slice(44 + a * 2, 44 + b * 2);
  // Fade only the few samples touching a cut, leaving all other PCM intact.
  async function keep(start, end) {
    if (end <= start) return;
    const fade = Math.min(Math.floor((end - start) / 2), Math.round(rate * 0.003));
    const head = start > 0 ? fade : 0, tail = end < frames ? fade : 0;
    async function ramp(a, b, rising) {
      const pcm = new Int16Array(await slice(a, b).arrayBuffer());
      for (let i = 0; i < pcm.length; i++) {
        const t = i / Math.max(1, pcm.length - 1);
        pcm[i] = Math.round(pcm[i] * (rising ? t : 1 - t));
      }
      parts.push(pcm);
    }
    if (head) await ramp(start, start + head, true);
    parts.push(slice(start + head, end - tail));
    if (tail) await ramp(end - tail, end, false);
  }
  let cursor = 0;
  for (const cut of cuts) {
    await keep(cursor, cut.start);
    cursor = cut.end;
  }
  await keep(cursor, frames);
  return { blob: new Blob(parts, { type: 'audio/wav' }), cues: !cuts.length && track.cues?.length ? track.cues : cues };
}

export function selectedRecording(track, script, start, end) {
  const plain = script.replace(emotionMarker, tag => ' '.repeat(tag.length));
  if (start === end && plain.length) {
    let position = Math.min(start, plain.length - 1);
    // At a tag, preview the sentence on the spoken side of that marker.
    for (const tag of script.matchAll(emotionMarker)) {
      if (start < tag.index || start >= tag.index + tag[0].length) continue;
      if (tag.groups.emotionOff) {
        position = Math.max(0, plain.slice(0, tag.index).trimEnd().length - 1);
      } else {
        const next = plain.slice(tag.index).search(/\S/u);
        if (next >= 0) position = tag.index + next;
      }
      break;
    }
    const sentence = new Intl.Segmenter('en', { granularity: 'sentence' }).segment(plain).containing(position);
    start = sentence.index;
    end = start + sentence.segment.length;
  }
  const spans = [];
  for (const match of plain.matchAll(/\[[^\]\n]+\]|[\p{L}\p{M}\p{N}’']+/gu)) {
    for (const token of tokens(match[0])) spans.push([match.index, match.index + match[0].length]);
  }
  let cursor = 0;
  const selected = track.wordCuts.filter(word => {
    if (word.cut) return false;
    const next = cursor + tokens(word.text).length;
    const included = start < end && spans.slice(cursor, next).some(([a, b]) => a < end && b > start);
    cursor = next;
    return included;
  });
  if (!selected.length) throw new Error('Highlight the words you want to preview in Script to keep.');
  const rate = track.rate ?? 48000;
  const first = Math.round(selected[0].start * rate);
  const last = Math.round(Math.max(...selected.map(word => word.end)) * rate);
  const items = track.wordCuts.filter(word => word.start * rate < last && word.end * rate > first);
  const blob = new Blob([wavHeader(rate, last - first), track.blob.slice(44 + first * 2, 44 + last * 2)], { type: 'audio/wav' });
  return editedRecording({ blob, rate, wordCuts: items.map(word => ({ ...word,
    start: Math.max(0, Math.round(word.start * rate) - first) / rate,
    end: (Math.min(last, Math.round(word.end * rate)) - first) / rate
  })) });
}

export function setupRecordingCuts(onPrepared) {
  const $ = id => document.getElementById(id);
  const draft = $('cut-script'), list = $('cut-words');
  const status = $('cut-status');
  const preview = $('preview-cuts');
  let track, words, revision = 0;
  const sample = $('cut-sample');
  const audio = new Audio();
  let sampleUrl, sampleId = 0;
  function stopSample() {
    sampleId++;
    audio.pause();
    audio.removeAttribute('src');
    if (sampleUrl) URL.revokeObjectURL(sampleUrl);
    sampleUrl = undefined;
    sample.textContent = 'Preview sample';
  }
  audio.onended = stopSample;
  sample.onclick = async () => {
    if (sampleUrl) return stopSample();
    if (draft.hasAttribute('aria-invalid')) return;
    const id = ++sampleId;
    try {
      const result = await selectedRecording(track, draft.value, draft.selectionStart, draft.selectionEnd);
      if (id !== sampleId) return;
      $('player').pause();
      sampleUrl = URL.createObjectURL(result.blob);
      audio.src = sampleUrl;
      sample.textContent = 'Stop preview';
      await audio.play();
    } catch (error) {
      if (id !== sampleId) return;
      stopSample();
      status.textContent = error.message;
    }
  };
  $('player').addEventListener('play', stopSample);
  function clearResult() {
    revision++;
    stopSample();

  }
  function refresh() {
    sample.disabled = false;
    const count = words.filter(word => word.cut).length;
    preview.disabled = !count && !words.some(word => !word.cut && word.emotionTag);
    status.textContent = count ? count + ' marked for removal.' : '';
    for (const [i, chip] of Array.from(list.children).entries()) {
      chip.setAttribute('aria-pressed', String(Boolean(words[i].cut)));
    }
  }
  function fillDraft() {
    const parts = [];
    let active;
    for (const word of words.filter(word => !word.cut)) {
      if (word.emotionTag !== active) {
        if (active) parts.push('[emotion off]');
        active = word.emotionTag;
        if (active) parts.push(active);
      }
      parts.push(word.text);
    }
    if (active) parts.push('[emotion off]');
    draft.value = parts.join(' ');
    draft.removeAttribute('aria-invalid');
    refresh();
  }
  draft.oninput = event => {
    clearResult();
    // Anchor a deletion at the caret so deleting the first of two identical
    // [sound] markers cuts the corresponding event in the recording.
    const deleting = event.inputType?.startsWith('delete');
    const limit = deleting ? tokens(draft.value.slice(0, draft.selectionStart).replace(emotionMarker, ' ')).length : Infinity;
    const { plain, styles } = annotatedScript(draft.value);
    const kept = words.filter(item => !item.cut);
    let match = compareScript(kept, plain, limit);
    if (match.error && kept.length !== words.length) match = compareScript(words, plain, limit);
    else if (!match.error && kept.length !== words.length) {
      let i = 0;
      match.cuts = words.map(item => Boolean(item.cut) || match.cuts[i++]);
    }
    const { cuts } = match;
    let error = match.error;
    const tags = [];
    if (!error) {
      let cursor = 0;
      for (const [i, word] of words.entries()) {
        if (cuts[i]) continue;
        const length = tokens(word.text).length;
        const style = styles[cursor];
        if (styles.slice(cursor, cursor + length).some(value => value !== style)) {
          error = 'Whisper timed “' + word.text + '” together. Place the emotion tag around the whole group.';
          break;
        }
        if (word.kind !== 'sound') tags[i] = style;
        cursor += length;
      }
    }
    if (error) {
      sample.disabled = true;
      draft.setAttribute('aria-invalid', 'true');
      preview.disabled = true;
      status.textContent = error;
      return;
    }
    draft.removeAttribute('aria-invalid');
    words.forEach((word, i) => { word.cut = cuts[i]; word.emotionTag = tags[i]; });
    refresh();
  };
  list.onclick = event => {
    const chip = event.target.closest('button');
    if (!chip) return;
    clearResult();
    const word = words[Number(chip.dataset.index)];
    word.cut = !word.cut;
    fillDraft();
  };
  function drawItems() {
    const fragment = document.createDocumentFragment();
    words.forEach((word, i) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.dataset.index = i;
      chip.textContent = word.text;
      chip.title = 'Toggle cut at ' + clock(word.start);
      fragment.append(chip);
    });
    list.replaceChildren(fragment);
  }
  preview.onclick = async () => {
    clearResult();
    const id = revision;
    preview.disabled = true;
    try {
      const edited = await editedRecording(track);
      const peaks = await pcmWaveform(edited.blob);
      if (id !== revision) return;
      const rate = track.rate ?? 48000;
      onPrepared({ ...edited, peaks, rate, duration: (edited.blob.size - 44) / (2 * rate), name: track.name + '-edited' });
      status.textContent = 'Edited recording ready.';
    } catch (error) {
      if (id === revision) status.textContent = error.message;
    } finally {
      if (id === revision) preview.disabled = false;
    }
  };
  return {
    stopSample,
    show(take, busy) {
      $('cut-controls').disabled = busy;
      if (busy) clearResult();
      if (take === track && take?.wordCuts === words) {
        if (words && !busy && !draft.hasAttribute('aria-invalid')) refresh();
        return;
      }
      clearResult();
      track = take;
      words = take?.wordCuts;
      $('cut-editor').hidden = !words?.length;
      status.textContent = '';
      list.replaceChildren();
      if (!words?.length) return;
      drawItems();
      fillDraft();
    }
  };
}
