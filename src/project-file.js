import { Zip, ZipPassThrough } from 'fflate';
import { captionText, captionFilename } from './caption-language.js';
import { captionsFile } from './audio.js';

import { blankScript, scriptLimit, withDefaultPauses } from './script-delivery.js';

import { speakerSettings, validSpeaker } from './dialogue.js';
import { customSoundName, soundSamples, validSoundMix } from './sound-samples.js';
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
    if (!blobs.has(track.blob)) blobs.set(track.blob, blobs.size);
    return { asset: blobs.get(track.blob), name: track.name, cues: track.cues ?? [] };
  }
  const pages = project.pages.map(page => ({
    ...page, voice: trackRef(page.voice), dialogue: trackRef(page.dialogue), record: trackRef(page.record), matched: trackRef(page.matched),
    sounds: Object.fromEntries(Object.entries(page.sounds ?? {}).map(([name, clip]) => [name, trackRef(clip)])),
    recorder: { ...page.recorder, original: trackRef(page.recorder.original) }
  }));
  const header = JSON.stringify({ format, version, name: project.name, activePage: project.activePage, pages });
  const parts = [header.slice(0, -1), ',"audio":['];
  let separator = '';
  for (const blob of blobs.keys()) {
    parts.push(separator, '"', await base64(blob), '"');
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
    view.getUint32(40, true) === data.length - 44, 'A project audio asset is not a valid mono PCM WAV.');
  const rate = view.getUint32(24, true);
  check([22050, 24000, 48000].includes(rate), 'Unrecognised project WAV sample rate.');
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
  check(data?.format === format && [1, 2, 3, 4, 5, 6, version].includes(data.version), 'Choose a supported Sano Local.TTS project JSON file.');
  const title = value => typeof value === 'string' && value.trim() && value.length <= 100;
  check(title(data.name) && Array.isArray(data.pages) && data.pages.length > 0 &&
    Number.isInteger(data.activePage) && data.activePage >= 0 && data.activePage < data.pages.length &&
    Array.isArray(data.audio), 'Invalid project name, active page, or contents.');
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
      return { start: cue.start, end: cue.end, text: cue.text, edits: cue.edits };
    });
    return { ...audio, name: ref.name, cues };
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
        check(soundMixes && typeof soundMixes === 'object' && !Array.isArray(soundMixes) &&
          Object.entries(soundMixes).every(([name, mix]) =>
            (Object.hasOwn(soundSamples, name) || Object.hasOwn(sounds, name)) && validSoundMix(mix)), 'Invalid sound cue settings.');
      }
      const dialogue = data.version >= 3 ? restoreTrack(p.dialogue) : null;
      const voice = restoreTrack(p.voice);
      const record = restoreTrack(p.record);
      const matched = data.version >= 5 ? restoreTrack(p.matched) : null;
      const matchVoice = p.matchVoice ?? p.settings.voice;
      check(voiceIds.includes(matchVoice) && (!matched || (record && matched.duration === record.duration)), 'Invalid matched voiceover.');
      const original = restoreTrack(p.recorder.original);
      check(record ? original && record.rate === 48000 && original.rate === 48000 && record.duration === original.duration : !original, 'Invalid original recording.');
      const script = data.version === 1 ? withDefaultPauses(p.script) : p.script;
      return { title: p.title, script, sounds, soundMixes, settings: p.settings, mode: p.mode, source: p.source, voice, record, matched, matchVoice, matchSettings: p.matchSettings ?? null, dialogue, conversation: conversation ?? { theme: defaultDialogueTheme, script: blankScript, speakers: {} },
        recorder: { expression: p.recorder.expression, appliedStyle: p.recorder.appliedStyle, original } };
    } catch (error) { throw new Error('Page ' + (index + 1) + ' — ' + error.message); }
  });
  return { name: data.name, activePage: data.activePage, pages };
}

export async function projectZip(project) {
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
  await add('project.json', await projectFile(project));
  for (const [i, page] of project.pages.entries()) {
    const language = page.settings.captionLocale ?? 'original';
    const dir = String(i + 1).padStart(3, '0') + '-' + safeName(page.title) + '/';
    for (const [name, clip] of Object.entries(page.sounds ?? {})) {
      await add(dir + 'sounds/' + name + '.wav', clip.blob);
    }
    await add(dir + 'script.txt', new Blob([page.script]));
    if (page.conversation.script && page.conversation.script !== blankScript) {
      await add(dir + 'dialogue.txt', new Blob([page.conversation.script]));
    }
    for (const [type, track] of [['narration', page.voice], ['dialogue', page.dialogue], ['recording', page.record], ['matched-voiceover', page.matched]]) {
      if (!track) continue;
      await add(dir + type + '.wav', track.blob);
      if (track.cues.some(cue => !captionText(cue, language).trim())) throw new Error('Complete the empty ' + type + ' caption on page ' + (i + 1) + ', or save the draft with Save JSON.');
      if (!track.cues.length) continue;
      for (const format of ['SRT', 'VTT']) {
        await add(dir + captionFilename(type, format, language), new Blob([captionsFile(track.cues, format, language)]));
      }
    }
  }
  zip.end();
  if (zipError) throw zipError;
  return new Blob(parts, { type: 'application/zip' });
}
