import { chapterLinks } from './chapter-links.js';
import { scriptStart } from './title-timing.js';
import { captionsFile, pcm16, wavHeader } from './audio.js';
import { soundOnly, captionText } from './caption-language.js';
import { resample } from './resample.js';

export const chapterTracks = { voice: 'Narration', dialogue: 'Dialogue', record: 'Recording', matched: 'Matched voiceover' };

export function selectNewChapterAudio(page, source) {
  // Skipping is an explicit choice to leave the whole chapter out of a book.
  if (page.chapterTrack !== 'skip') page.chapterTrack = source;
}

export function replaceChapterNarration(page, track, voice) {
  page.voice = track;
  page.settings.voice = voice;
  page.dialogue = null;
  page.record = null;
  page.matched = null;
  page.recorder = { ...page.recorder, original: null, editSource: null, appliedStyle: 'Neutral', appliedEffects: undefined };
  page.source = page.mode = 'voice';
  selectNewChapterAudio(page, 'voice');
}

export function orderedChapters(project) {
  if (!project.pages.some(page => Number.isInteger(page.chapterOrder))) return project.pages;
  return [...project.pages].sort((a, b) => (a.chapterOrder ?? Infinity) - (b.chapterOrder ?? Infinity));
}

export function chapterSource(page, skipEmpty = true) {
  if (page.chapterTrack === 'skip' || page[page.chapterTrack]?.blob) return page.chapterTrack;
  if (page.source === 'record' && page.matched) return 'matched';
  if (page[page.source]) return page.source;
  return Object.keys(chapterTracks).find(key => page[key]) ?? (skipEmpty ? 'skip' : '');
}

async function chapterPcm({ blob, rate, frames }, outputRate) {
  if (rate === outputRate) return blob.slice(44);
  const parts = [];
  // Whole-second blocks share the resampler's phase. Include filter overlap so
  // their joins match a single pass, even for 22.05 kHz source audio.
  const overlap = rate / 50;
  for (let start = 0; start < frames; start += rate * 4) {
    const end = Math.min(frames, start + rate * 4);
    const left = Math.max(0, start - overlap);
    const right = Math.min(frames, end + overlap);
    const bytes = await blob.slice(44 + left * 2, 44 + right * 2).arrayBuffer();
    const samples = Float32Array.from(new Int16Array(bytes), sample => sample / (sample < 0 ? 32768 : 32767));
    const converted = resample(samples, rate, outputRate);
    const first = Math.round((start - left) * outputRate / rate);
    const count = Math.round((end - start) * outputRate / rate);
    parts.push(new Blob([pcm16(converted.subarray(first, first + count))]));
  }
  return new Blob(parts);
}

export async function joinChapters(project) {
  const gap = project.chapterGap ?? 0;
  const format = project.chapterFormat ?? 'SRT';
  if (!Number.isFinite(gap) || gap < 0 || !['SRT', 'VTT'].includes(format)) throw new Error('Check the chapter gap and caption format.');
  const chapters = [];
  let outputRate = 0;
  for (const page of orderedChapters(project)) {
    const source = chapterSource(page, project.skipEmptyChapters);
    if (source === 'skip') continue;
    const track = page[source];
    if (!track) throw new Error('Generate audio for “' + page.title + '” or choose Skip page.');
    const { blob, cues } = track;
    const header = new DataView(await blob.slice(0, 44).arrayBuffer());
    const rate = header.getUint32(24, true);
    const frames = (blob.size - 44) / 2;
    const language = page.settings.captionLocale ?? 'original';
    if (cues.some(cue => !soundOnly(cue, language) && !captionText(cue, language).trim())) throw new Error('Complete the empty caption on “' + page.title + '”.');
    chapters.push({ page, source, blob, rate, frames, cues, language });
    outputRate = Math.max(outputRate, rate);
  }
  if (!chapters.length) throw new Error('Choose at least one chapter with audio.');
  if (!chapters.some(chapter => chapter.cues.length)) throw new Error('Generate captions for at least one chapter before exporting.');
  const gapFrames = chapters.length > 1 ? Math.round(gap * outputRate) : 0;
  const total = chapters.reduce((sum, chapter) => sum + Math.round(chapter.frames * outputRate / chapter.rate), gapFrames * (chapters.length - 1));
  if (total * 2 + 36 > 0xffffffff) throw new Error('The continuous WAV exceeds 4 GB. Shorten the gap or skip some pages.');
  const parts = [wavHeader(outputRate, total)];
  const silence = [];
  const block = new Blob([new Uint8Array(Math.min(gapFrames, outputRate) * 2)]);
  for (let left = gapFrames; left > 0; left -= outputRate) silence.push(block.slice(0, Math.min(left, outputRate) * 2));
  const pause = new Blob(silence);
  const cues = [];
  const timeline = [];
  let offset = 0;
  for (const [index, chapter] of chapters.entries()) {
    if (index) {
      parts.push(pause);
      offset += gapFrames;
    }
    const pcm = await chapterPcm(chapter, outputRate);
    const length = pcm.size / 2;
    const time = seconds => (offset + Math.min(length, Math.round(seconds * outputRate))) / outputRate;
    const text = chapter.source === 'dialogue' ? chapter.page.conversation.script :
      chapter.source === 'record' || chapter.source === 'matched' ? chapter.cues.map(cue => captionText(cue, chapter.language)).join('\n') : chapter.page.script;
    const bodyStart = scriptStart(chapter.page[chapter.source], chapter.page.settings.speakPageTitle ? chapter.page.title : '');
    timeline.push({ links: chapterLinks(chapter.page.links), quiz: chapter.page.quiz?.length ? chapter.page.quiz : undefined, scriptStart: bodyStart ? time(bodyStart) : undefined, title: chapter.page.title, image: chapter.page.chapterImage, imageAlt: chapter.page.chapterImageAlt, start: offset / outputRate, end: (offset + length) / outputRate, text });
    for (const cue of chapter.cues) {
      if (soundOnly(cue, chapter.language)) continue;
      cues.push({ start: time(cue.start), end: time(cue.end), text: captionText(cue, chapter.language) });
    }
    parts.push(pcm);
    offset += length;
  }
  return { timeline, cues, wav: new Blob(parts, { type: 'audio/wav' }), captions: new Blob([captionsFile(cues, format)]) };
}
