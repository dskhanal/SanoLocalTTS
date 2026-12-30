import { chapterLinks } from './chapter-links.js';
import { validQuiz } from './chapter-quiz.js';
import { genericSoundItems } from './recording-cuts.js';
import { chapterTracks, joinChapters } from './project-chapters.js';
import { Zip, ZipPassThrough } from 'fflate';
import { soundOnly, captionText, captionFilename } from './caption-language.js';
import { captionsFile } from './audio.js';

import { blankScript, narrationPlan, scriptLimit, withDefaultPauses } from './script-delivery.js';

import { setSpeechBreaths } from './speech-breaths.js';
import { dialogueLines } from './dialogue-takes.js';
import { validPacing } from './speech-pacing.js';
import { dialoguePlan, speakerSettings, validSpeaker } from './dialogue.js';
import { customSoundName, retiredSample, soundSamples, validSoundMix } from './sound-samples.js';
import { voiceIds } from './voices.js';

import { defaultDialogueTheme, knownDialogueTheme } from './dialogue-themes.js';

const format = 'open-local-tts-project';
const version = 7;

export function safeName(name) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/^\.+|[. ]+$/g, '').trim().slice(0, 95) || 'Untitled';
}

function base64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function projectFile(project) {
  const blobs = new Map();
  function trackRef(track) {
    if (!track) return null;
    const original = track.dryBlob ?? track.blob;
    if (!blobs.has(original)) blobs.set(original, blobs.size);
    return { asset: blobs.get(original), breathDb: track.breathDb || undefined, breathRanges: track.breathRanges, name: track.name, cues: track.cues ?? [], scriptStart: track.scriptStart, prefixFrames: track.prefixFrames, lines: track.lines ?? undefined };
  }
  function recordRef(track) {
    return track ? { ...trackRef(track), wordCuts: track.wordCuts, captionsChecked: track.captionsChecked, soundScan: track.soundScan } : null;
  }
  const pages = project.pages.map(page => ({
    ...page, voice: trackRef(page.voice), dialogue: trackRef(page.dialogue), record: recordRef(page.record), matched: trackRef(page.matched),
    sounds: Object.fromEntries(Object.entries(page.sounds ?? {}).map(([name, clip]) => [name, trackRef(clip)])),
    recorder: { ...page.recorder, editSource: recordRef(page.recorder.editSource), original: trackRef(page.recorder.original) }
  }));
  const header = JSON.stringify({ format, version, coverImage: project.coverImage, coverDescription: project.coverDescription, playerTiming: project.playerTiming, startWithCaptionedImage: project.startWithCaptionedImage, name: project.name, activePage: project.activePage, skipEmptyChapters: project.skipEmptyChapters, chapterGap: project.chapterGap, chapterFormat: project.chapterFormat, pages });
  const parts = [header.slice(0, -1), ',"audio":['];
  let separator = '';
  for (const blob of blobs.keys()) {
    parts.push(separator, '"');
    // Multiples of three bytes concatenate as a single valid base64 string.
    const chunkSize = 3 * 1024 * 1024;
    for (let i = 0; i < blob.size; i += chunkSize) {
      parts.push(new Blob([await base64(blob.slice(i, i + chunkSize))]));
    }
    parts.push('"');
    separator = ',';
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

function loadAudio(encoded) {
  check(typeof encoded === 'string', 'Invalid embedded audio.');
  let data;
  if (typeof Uint8Array.fromBase64 === 'function') {
    data = Uint8Array.fromBase64(encoded);
  } else {
    const binary = atob(encoded);
    data = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
  }
  const view = new DataView(data.buffer);
  const tag = offset => String.fromCharCode(...data.subarray(offset, offset + 4));
  check(data.length > 44 && data.length % 2 === 0 && tag(0) === 'RIFF' && tag(8) === 'WAVE' &&
    tag(12) === 'fmt ' && tag(36) === 'data' && view.getUint32(16, true) === 16 &&
    view.getUint16(20, true) === 1 && view.getUint16(22, true) === 1 && view.getUint16(34, true) === 16 &&
    view.getUint32(40, true) === data.length - 44, 'An audiobook audio asset is not a valid mono PCM WAV.');
  const rate = view.getUint32(24, true);
  check([22050, 24000, 48000].includes(rate), 'Unrecognised audiobook WAV sample rate.');
  const frames = (data.length - 44) / 2;
  const peaks = new Float32Array(600);
  for (let i = 0; i < frames; i++) {
    const bin = Math.floor(i * peaks.length / frames);
    peaks[bin] = Math.max(peaks[bin], Math.abs(view.getInt16(44 + 2 * i, true)) / 32768);
  }
  return { blob: new Blob([data], { type: 'audio/wav' }), duration: frames / rate, peaks, rate };
}

export async function openProject(file, validateSettings) {
  const data = JSON.parse(await file.text());
  check(data?.format === format && [1, 2, 3, 4, 5, 6, version].includes(data.version), 'Choose a supported Sano Local.TTS audiobook JSON file.');
  const title = value => typeof value === 'string' && value.trim() && value.length <= 100;
  check(title(data.name) && Array.isArray(data.pages) && data.pages.length > 0 &&
    Number.isInteger(data.activePage) && data.activePage >= 0 && data.activePage < data.pages.length &&
    Array.isArray(data.audio), 'Invalid audiobook name, active page, or contents.');
  check(Number.isFinite(data.chapterGap ?? 0) && (data.chapterGap ?? 0) >= 0 &&
    ['SRT', 'VTT'].includes(data.chapterFormat ?? 'SRT'), 'Invalid chapter export settings.');
  const assets = data.audio.map(loadAudio);
  function restoreTrack(ref) {
    if (ref === null) return null;
    check(ref && Number.isInteger(ref.asset) && assets[ref.asset] && typeof ref.name === 'string' && Array.isArray(ref.cues), 'Invalid audio reference.');
    const audio = assets[ref.asset];
    let previous = 0;
    const cues = ref.cues.map(cue => {
      check(cue && typeof cue.text === 'string' && Number.isFinite(cue.start) && Number.isFinite(cue.end) &&
        cue.start >= previous && cue.end > cue.start && cue.end <= audio.duration + 0.0001, 'Invalid caption timing.');
      if (cue.edits !== undefined) {
        check(cue.edits && typeof cue.edits === 'object' && !Array.isArray(cue.edits) &&
          Object.entries(cue.edits).every(([lang, text]) => ['en-US', 'en-GB'].includes(lang) && typeof text === 'string'), 'Invalid regional caption edits.');
      }
      previous = cue.end;
      check(cue.breathEnd === undefined || typeof cue.breathEnd === 'boolean', 'Invalid narration sentence boundary.');
      return { start: cue.start, end: cue.end, text: cue.text, edits: cue.edits, breathEnd: cue.breathEnd };
    });
    return { ...audio, name: ref.name, cues, scriptStart: Number.isFinite(ref.scriptStart) && ref.scriptStart > 0 && ref.scriptStart < audio.duration ? ref.scriptStart : undefined };
  }
  function restoreRecord(ref) {
    const record = restoreTrack(ref);
    if (record) record.captionsChecked = ref.captionsChecked === true || Array.isArray(ref.wordCuts);
    if (record && ref.wordCuts !== undefined) {
      let previousStart = 0, speechEnd = 0;
      check(Array.isArray(ref.wordCuts) && ref.wordCuts.every(word => {
        if (!word || typeof word.text !== 'string' || !word.text.trim() || !Number.isFinite(word.start) ||
            !Number.isFinite(word.end) || word.start < previousStart || word.end <= word.start ||
            word.end > record.duration + 0.0001 || (word.cut !== undefined && typeof word.cut !== 'boolean')) return false;
        if (word.kind !== 'sound') {
          if (word.kind !== undefined || word.start < speechEnd) return false;
          speechEnd = word.end;
        }
        previousStart = word.start;
        return true;
      }), 'Invalid recording word or sound timings.');
      record.soundScan = ref.soundScan === 2 ? 2 : false;
      // Older projects saved named sound events. Their cut flags and times still apply.
      record.wordCuts = genericSoundItems(ref.wordCuts);
    }
    return record;
  }
  const pages = data.pages.map((p, index) => {
    try {
      check(p && title(p.title) && typeof p.script === 'string' && p.script.length <= (data.version === 1 ? 6000 : scriptLimit) &&
        ['voice','dialogue','record'].includes(p.source) && [p.source,'captions'].includes(p.mode), 'Invalid page contents.');
      check(p.recorder && validateSettings(p.settings, p.recorder, p.matchSettings), 'Invalid voice or recording settings.');
      const conversation = data.version >= 3 ? p.conversation : null;
      if (data.version >= 3) {
        check(conversation && typeof conversation.script === 'string' && conversation.script.length <= scriptLimit &&
          conversation.speakers && typeof conversation.speakers === 'object' && !Array.isArray(conversation.speakers), 'Invalid dialogue script or speaker settings.');
        check([0, 6, 12, 18].includes(conversation.breathDb ?? 0), 'Invalid dialogue breath strength.');
        check(validPacing(conversation.pacing), 'Invalid dialogue pacing.');
        if (conversation.theme === undefined) conversation.theme = defaultDialogueTheme;
        check(knownDialogueTheme(conversation.theme), 'Unknown dialogue theme.');
        // Version 3 used the page's delivery controls for every speaker.
        if (data.version === 3) {
          conversation.speakers = Object.fromEntries(Object.entries(conversation.speakers).map(
            ([name, voice]) => [name, speakerSettings(voice, p.settings)]
          ));
        }
        check(Object.entries(conversation.speakers).every(([name, settings]) => name.trim() && name.length <= 60 && validSpeaker(settings)),
          'Invalid dialogue speaker settings.');
      }
      const sounds = {};
      if (data.version >= 6) {
        check(p.sounds && typeof p.sounds === 'object' && !Array.isArray(p.sounds), 'Invalid sound library.');
        for (const [name, ref] of Object.entries(p.sounds)) {
          check(Object.hasOwn(soundSamples, name) || (name.length <= 75 && customSoundName(name)), 'Unknown sound cue.');
          const clip = restoreTrack(ref);
          check(clip?.rate === 24000, 'Invalid sound clip.');
          sounds[name] = clip;
        }
      }
      let soundMixes = {};
      if (data.version === 6) {
        // Projects made before clip fades used unity gain with dry edges.
        for (const name of [...Object.keys(soundSamples), ...Object.keys(sounds)]) {
          soundMixes[name] = { volume: 100, fadeIn: false, fadeOut: false };
        }
      } else if (data.version >= 7) {
        soundMixes = p.soundMixes ?? {};
        // A former built-in can have saved mix settings without an uploaded clip.
        for (const name of Object.keys(soundMixes)) {
          if (retiredSample(name) && !Object.hasOwn(sounds, name)) delete soundMixes[name];
        }
        check(soundMixes && typeof soundMixes === 'object' && !Array.isArray(soundMixes) &&
          Object.entries(soundMixes).every(([name, mix]) =>
            (Object.hasOwn(soundSamples, name) || Object.hasOwn(sounds, name)) && validSoundMix(mix)), 'Invalid sound cue settings.');
      }
      const dialogue = data.version >= 3 ? restoreTrack(p.dialogue) : null;
      if (dialogue && p.dialogue.lines !== undefined) {
        const lines = p.dialogue.lines;
        check(dialogue.rate === 24000 && Array.isArray(lines) && (lines.length > 0 || p.dialogue.prefixFrames > 0) && lines.length <= scriptLimit &&
          lines.every(line => line && typeof line.text === 'string' && line.text.trim() && line.text.length <= scriptLimit && !line.text.includes('\n') &&
            Number.isSafeInteger(line.frames) && line.frames > 0), 'Invalid dialogue line map.');
        const prefix = p.dialogue.prefixFrames ?? 0;
        check(Number.isSafeInteger(prefix) && prefix >= 0, 'Invalid dialogue title duration.');
        if (prefix) dialogue.prefixFrames = prefix;
        // The user can clear all captions and regenerate just one line later.
        const titleCue = prefix > 0 && dialogue.cues.length && Math.round(dialogue.cues[0].start * 24000) < prefix;
        if (titleCue) check(Math.round(dialogue.cues[0].end * 24000) <= prefix, 'Invalid dialogue title duration.');
        let end = prefix, cueIndex = titleCue ? 1 : 0;
        for (const line of lines) {
          for (const edge of [line.entry, line.exit]) {
            if (edge === undefined) continue;
            check(typeof edge?.speaker === 'string' && typeof edge.kind === 'string' &&
              Number.isInteger(edge.quiet) && edge.quiet >= 0 && edge.quiet <= 14400, 'Invalid dialogue speech boundary.');
          }
          const gap = line.gap ?? 0;
          const cueStart = dialogue.cues[cueIndex] && Math.round(dialogue.cues[cueIndex].start * 24000);
          check(Number.isInteger(gap) && gap >= 0 && gap < line.frames && gap <= 12000 &&
            (!gap || (line.entry && (cueStart == null || cueStart >= end + line.frames || cueStart === end + gap))),
            'Invalid dialogue speaker gap.');
          end += line.frames;
          while (cueIndex < dialogue.cues.length && Math.round(dialogue.cues[cueIndex].start * 24000) < end) {
            check(Math.round(dialogue.cues[cueIndex++].end * 24000) <= end, 'A caption crosses a dialogue line boundary.');
          }
        }
        check(end === Math.round(dialogue.duration * 24000), 'Invalid dialogue line duration.');
        dialogue.lines = lines;
      } else if (dialogue?.rate === 24000) {
        // Older projects only stored captions. Reuse them when they still match
        // the saved script exactly, including pauses and repeated speaker turns.
        try {
          const plan = dialoguePlan(conversation.script, conversation.speakers, p.settings.variation);
          dialogue.lines = dialogueLines(conversation.script, plan, dialogue.cues, dialogue.duration, true);
        } catch { /* The draft can differ from the last generated track. */ }
      }
      const voice = restoreTrack(p.voice);
      if (voice && voice.cues.every(cue => cue.breathEnd === undefined)) {
        // Older projects may contain a draft that differs from the generated narration.
        // Recover sentence boundaries only when the saved cues match the synthesis plan.
        try {
          const plan = narrationPlan(p.script.trim(), false, p.settings.variation).filter(part => part.sound || part.text);
          if (plan.length === voice.cues.length && plan.every((part, i) =>
            (part.caption ?? part.text ?? '[' + part.sound + ']') === voice.cues[i].text)) {
            plan.forEach((part, i) => { voice.cues[i].breathEnd = Boolean(part.breathEnd); });
          }
        } catch { /* A saved draft can be incomplete. */ }
      }
      const record = restoreRecord(p.record);
      const editSource = restoreRecord(p.recorder.editSource ?? null);
      const matched = data.version >= 5 ? restoreTrack(p.matched) : null;
      if (matched && p.matched.breathRanges !== undefined) {
        const ranges = p.matched.breathRanges;
        let previous = 0, cueIndex = 0;
        check(Array.isArray(ranges) && ranges.every(range => {
          if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end) ||
            range.start < previous || range.end <= range.start || range.end > matched.duration) return false;
          while (cueIndex < matched.cues.length && Math.round(matched.cues[cueIndex].end * matched.rate) <= Math.round(range.start * matched.rate)) cueIndex++;
          const cue = matched.cues[cueIndex];
          previous = range.end;
          return cue && Math.round(range.start * matched.rate) >= Math.round(cue.start * matched.rate) &&
            Math.round(range.end * matched.rate) <= Math.round(cue.end * matched.rate);
        }), 'Invalid replacement voice breath timing.');
        matched.breathRanges = ranges;
      }
      const matchVoice = p.matchVoice ?? p.settings.voice;
      check(voiceIds.includes(matchVoice) && (!matched || (record && matched.duration === record.duration)), 'Invalid matched voiceover.');
      const original = restoreTrack(p.recorder.original);
      check(record ? original && record.rate === 48000 && original.rate === 48000 && (editSource ?? record).duration === original.duration : !original, 'Invalid original recording.');
      const script = data.version === 1 ? withDefaultPauses(p.script) : p.script;
      check(p.chapterTrack === undefined || p.chapterTrack === 'skip' || Object.hasOwn(chapterTracks, p.chapterTrack), 'Invalid chapter audio selection.');
      check(p.chapterImage == null || p.chapterImage === '' || (typeof p.chapterImage === 'string' && /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/i.test(p.chapterImage)), 'Invalid chapter image.');
      check(p.quiz === undefined || validQuiz(p.quiz), 'Invalid chapter quiz.');
      return { links: chapterLinks(p.links), quiz: p.quiz, title: p.title, chapterImage: p.chapterImage || undefined, chapterImageAlt: typeof p.chapterImageAlt === 'string' ? p.chapterImageAlt : '', chapterOrder: Number.isSafeInteger(p.chapterOrder) ? p.chapterOrder : undefined, chapterTrack: p.chapterTrack, script, sounds, soundMixes, settings: p.settings, mode: p.mode, source: p.source, voice, record, matched, matchVoice, matchSettings: p.matchSettings ?? null, dialogue, conversation: conversation ?? { theme: defaultDialogueTheme, script: blankScript, speakers: {} },
        recorder: { editSource, expression: p.recorder.expression, appliedStyle: p.recorder.appliedStyle, appliedEffects: p.recorder.appliedEffects, original } };
    } catch (error) { throw new Error('Page ' + (index + 1) + ' — ' + error.message); }
  });
  for (const [i, page] of pages.entries()) {
    for (const source of ['dialogue', 'voice', 'matched']) {
      const strength = data.pages[i][source]?.breathDb ?? 0;
      check([0, 6, 12, 18].includes(strength), 'Invalid saved breath strength.');
      if (strength && page[source]) page[source] = await setSpeechBreaths(page[source], strength);
    }
  }
  return { coverImage: data.coverImage, coverDescription: data.coverDescription, playerTiming: data.playerTiming, startWithCaptionedImage: data.startWithCaptionedImage === true || undefined, name: data.name, activePage: data.activePage, skipEmptyChapters: data.skipEmptyChapters !== false, chapterGap: data.chapterGap, chapterFormat: data.chapterFormat, pages };
}

export function createArchive() {
  const parts = [];
  let zipError;
  const zip = new Zip((error, chunk) => { if (error) zipError = error; else parts.push(chunk); });
  async function add(name, blob) {
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    const reader = blob.stream().getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        entry.push(value);
        if (zipError) throw zipError;
      }
      entry.push(new Uint8Array(), true);
    } finally { reader.releaseLock(); }
  }
  function finish() {
    zip.end();
    if (zipError) throw zipError;
    return new Blob(parts, { type: 'application/zip' });
  }
  return { add, finish };
}

export async function chapterZip(project) {
  const { wav, captions } = await joinChapters(project);
  const name = safeName(project.name);
  const { add, finish } = createArchive();
  await add(name + '.wav', wav);
  await add(name + '.' + (project.chapterFormat ?? 'SRT').toLowerCase(), captions);
  return finish();
}

export async function projectZip(project, selectedPages) {
  const { add, finish } = createArchive();
  if (!selectedPages) await add('project.json', await projectFile(project));
  for (const [i, page] of project.pages.entries()) {
    if (selectedPages && !selectedPages.has(i)) continue;
    const language = page.settings.captionLocale ?? 'original';
    const dir = String(i + 1).padStart(3, '0') + '-' + safeName(page.title) + '/';
    if (!selectedPages) {
      for (const [name, clip] of Object.entries(page.sounds ?? {})) {
        await add(dir + 'sounds/' + name + '.wav', clip.blob);
      }
      await add(dir + 'script.txt', new Blob([page.script]));
      if (page.conversation.script && page.conversation.script !== blankScript) {
        await add(dir + 'dialogue.txt', new Blob([page.conversation.script]));
      }
    }
    for (const [type, track] of [['narration', page.voice], ['dialogue', page.dialogue], ['recording', page.record], ['matched-voiceover', page.matched]]) {
      if (!track) continue;
      await add(dir + type + '.wav', track.blob);
      if (track.cues.some(cue => !soundOnly(cue, language) && !captionText(cue, language).trim())) throw new Error('Complete the empty ' + type + ' caption on page ' + (i + 1) + ', or save the draft with Save JSON.');
      if (!track.cues.length) continue;
      for (const format of ['SRT', 'VTT']) {
        await add(dir + captionFilename(type, format, language), new Blob([captionsFile(track.cues, format, language)]));
      }
    }
  }
  return finish();
}
