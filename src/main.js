import { voices, voiceIds, voiceName } from './voices.js';
import { setupDialogue } from './dialogue.js';
import { icon } from './icons.js';
import { validVariation, blankScript, scriptLimit, withDefaultPauses, narrationPlan, phraseSpeed } from './script-delivery.js';
import { captionText, captionFilename } from './caption-language.js';
import { captionsFile, clock } from './audio.js';
import { delivery, validExpression } from './expression.js';
import { setupDeliveryControls, voiceSettingIds } from './delivery-controls.js';
import { setupRecorder } from './recording.js';
import { setupProject } from './project-ui.js';
import { setupSounds } from './sound-library.js';
import { soundSamples } from './sound-samples.js';
import { setupMonitor } from './monitor.js';

const $ = id => document.getElementById(id);
$('voice-count').textContent = voiceIds.length + '+';
document.querySelectorAll('[data-icon]').forEach(node => node.replaceWith(
  document.createRange().createContextualFragment(icon(node.dataset.icon))
));

const narrationControls = setupDeliveryControls($('narration-delivery'), '', count);
const matchControls = setupDeliveryControls($('match-delivery'), 'match-', markMatchEdited);
const sample = 'A familiar voice can make a new idea feel simple. In this presentation, we’ll explore how a few small changes can make a difference.';
for (const [accent, ids] of Object.entries(voices)) {
  const group = document.createElement('optgroup');
  group.label = accent;
  for (const id of ids.split(' ')) {
    const name = voiceName(id);
    group.append(new Option(name + ' · ' + accent, id));
  }
  $('voice').append(group);
  $('match-voice').append(group.cloneNode(true));
}

const dialogue = setupDialogue($('dialogue-text'), $('speakers'), readVoiceSettings, name => generate(true, name));

let cues = [];
let activeCue = -1;
let fileName = '';
let worker;
let busy = false;
let recorderBusy = false;
let captureLocked = false;
let projectUI;
let pageRevision = 0;
let previewUrl;
const previewPlayer = $('preview-audio');
previewPlayer.onplay = () => { $('player').pause(); matchedPlayer.pause(); };
$('player').addEventListener('play', () => previewPlayer.pause());
const monitor = setupMonitor(highlightCue, message => status(message, true));

const tracks = { voice: null, dialogue: null, record: null };
let source = 'voice';
let matchedTrack = null;
let matchedUrl;
const matchedPlayer = $('matched-player');
matchedPlayer.onplay = () => { $('player').pause(); previewPlayer.pause(); };
$('player').addEventListener('play', () => matchedPlayer.pause());

let soundBusy = false;
let captionEditor;
const sounds = setupSounds({
  editor() {
    if (source === 'record') return captionEditor?.isConnected ? captionEditor : $('cues').querySelector('textarea');
    return $(source === 'dialogue' ? 'dialogue-text' : 'text');
  },
  onChange: count,
  onBusy(value) {
    soundBusy = value;
    $('sound-controls').disabled = value;
    projectUI?.setBusy(busy || recorderBusy || soundBusy);
    updateModeLocks();
  }
});
const soundPlayer = $('sound-player');
soundPlayer.onplay = () => { $('player').pause(); previewPlayer.pause(); matchedPlayer.pause(); };
for (const player of [$('player'), previewPlayer, matchedPlayer]) {
  player.addEventListener('play', () => soundPlayer.pause());
}

function showMatched(track) {
  matchedTrack = track;
  matchedPlayer.pause();
  matchedPlayer.removeAttribute('src');
  matchedPlayer.load();
  if (matchedUrl) URL.revokeObjectURL(matchedUrl);
  matchedUrl = undefined;
  $('matched-result').hidden = !track;
  $('matched-download').removeAttribute('href');
  if (track) {
    matchedUrl = URL.createObjectURL(track.blob);
    matchedPlayer.src = $('matched-download').href = matchedUrl;
    $('matched-download').download = track.name + '.wav';
  }
}

function displayTrack() {
  const track = tracks[source];
  cues = track?.cues ?? [];
  fileName = track?.name ?? '';
  renderCaptions();
  if (track) monitor.load(track, fileName);
  else monitor.clear();
}

function updateModeLocks() {
  for (const tab of document.querySelectorAll('[data-mode]')) {
    const mode = tab.dataset.mode;
    tab.disabled = soundBusy || (captureLocked && mode !== 'record') || (busy && mode !== 'captions' && (source === 'record' || mode !== source));
  }
}

let estimateWorker;
let matchSettingsState = 'new';
const initialMatchSettings = matchControls.settings();

function stopEstimate() {
  estimateWorker?.terminate();
  estimateWorker = undefined;
  $('match-preview').disabled = $('match-generate').disabled = recorderBusy;
}

function markMatchEdited() {
  stopEstimate();
  matchSettingsState = 'edited';
  $('match-estimate-note').textContent = 'Using your adjustments.';
}

function estimateRecording(track) {
  stopEstimate();
  if (!track?.cues.length) return;
  $('match-estimate-note').textContent = 'Estimating delivery from the recording…';
  const finish = values => {
    stopEstimate();
    matchSettingsState = 'estimated';
    matchControls.restore({ ...(values ?? initialMatchSettings), voice: $('match-voice').value });
    $('match-estimate-note').textContent = values
      ? 'Estimated from the recording. Emotion is a suggested style based on pitch, pace and loudness.'
      : 'Using default delivery settings. Adjust them here or try estimating again.';
  };
  try {
    const pending = new Worker(new URL('./recording-estimates.js', import.meta.url), { type: 'module' });
    estimateWorker = pending;
    $('match-preview').disabled = $('match-generate').disabled = true;
    pending.onmessage = ({ data }) => { if (estimateWorker === pending) finish(data); };
    pending.onerror = () => { if (estimateWorker === pending) finish(null); };
    pending.postMessage({ blob: track.blob, cues: track.cues });
  } catch { finish(null); }
}
$('match-estimate').onclick = () => estimateRecording(tracks.record);

const recorder = setupRecorder({
  onBusy(value) { recorderBusy = value; $('match-preview').disabled = $('match-generate').disabled = value || Boolean(estimateWorker); projectUI?.setBusy(busy || recorderBusy || soundBusy); },
  publish(track) {
    const sameAudio = track === tracks.record;
    if (!track.cues.length && !sameAudio) {
      if ($('match-preview-slot').contains(previewPlayer)) clearPreview();
      stopEstimate();
      matchSettingsState = 'new';
      matchControls.restore({ ...initialMatchSettings, voice: $('match-voice').value });
      showMatched(null);
      $('match-status').textContent = '';
    }
    if (track.cues.length && matchSettingsState !== 'edited' && (!sameAudio || matchSettingsState === 'new')) {
      estimateRecording(track);
    }
    tracks.record = track;
    if (source !== 'record') return;
    if (!sameAudio) displayTrack();
    else {
      cues = track.cues;
      renderCaptions();
      highlightCue($('player').currentTime);
    }
  },
  lockCapture(locked) {
    captureLocked = locked;
    updateModeLocks();
    document.querySelector('.monitor').inert = locked;
    if (locked) {
      $('player').pause();
      previewPlayer.pause();
    }
  },
  review() { document.querySelector('[data-mode="captions"]').click(); }
});

function status(message = '', error = false) {
  if (source === 'record' && !$('match-timing').hidden) {
    $('match-status').textContent = message;
    $('match-status').classList.toggle('error', error);
    $('feedback').textContent = '';
    return;
  }
  $('feedback').textContent = message;
  $('feedback').classList.toggle('error', error);
}
function count() {
  const text = $('text').value;
  $('counter').textContent = text.length.toLocaleString('en-AU') + ' / ' + scriptLimit.toLocaleString('en-AU');
  const { emotion, intensity, variation } = narrationControls.settings();
  const baseSpeed = Number($('speed').value) * delivery(emotion, intensity).pace;
  try {
    const plan = text.trim() && text !== blankScript ? narrationPlan(text, false, variation) : [];
    let seconds = 0;
    for (const part of plan) {
      if (part.sound) {
        seconds += (sounds.snapshot()[part.sound] ?? soundSamples[part.sound]).duration;
        continue;
      }
      seconds += part.pause ?? part.text.split(/\s+/).length / (2.5 * phraseSpeed(baseSpeed, part));
    }
    $('estimate').textContent = '~' + Math.ceil(seconds) + ' sec';
  } catch {
    $('estimate').textContent = '— sec';
  }
}
function setEditorScript(script) {
  const input = $('text');
  input.value = script;
  if (script === blankScript) {
    const middle = script.indexOf('\n') + 1;
    input.setSelectionRange(middle, middle);
  }
}
function replaceScript(text) {
  const script = withDefaultPauses(text);
  if (script.length > scriptLimit) {
    status('This script is too long. Import a shorter section.', true);
    return;
  }
  setEditorScript(script);
  count();
  status();
  $('text').focus();
}
$('text').oninput = count;
$('insert-pause').onclick = () => {
  const input = $('text');
  const cursor = input.selectionEnd;
  const marker = '[pause ' + $('pause-duration').value + 's]';
  if (input.value.length + marker.length > input.maxLength) return status('Make room in the script before inserting a pause.', true);
  input.setRangeText(marker, cursor, cursor, 'end');
  input.focus();
  count();
};
$('sample').onclick = () => replaceScript(sample);
$('import-text').onclick = () => $('text-file').click();
$('text-file').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 24000) throw new Error('Import a text file with up to 6,000 characters.');
    const revision = pageRevision;
    const text = await file.text();
    if (pageRevision === revision) replaceScript(text.trim());
  } catch (error) { status(error.message, true); }
};

function connectOffice() {
  globalThis.Office?.onReady?.(info => {
    if (info.host === Office.HostType.PowerPoint) $('selection').hidden = false;
  });
}
if (globalThis.Office) connectOffice();
else document.querySelector('script[src*="appsforoffice"]').addEventListener('load', connectOffice);
$('selection').onclick = () => {
  const revision = pageRevision;
  Office.context.document.getSelectedDataAsync(Office.CoercionType.Text, { valueFormat: Office.ValueFormat.Unformatted }, result => {
    if (revision !== pageRevision) return;
    if (result.status !== Office.AsyncResultStatus.Succeeded) return status(result.error.message, true);
    const value = String(result.value || '').trim();
    if (value) replaceScript(value);
    else status('Select some slide text in PowerPoint first.');
  });
};

for (const tab of document.querySelectorAll('[data-mode]')) {
  tab.onclick = () => {
    const mode = tab.dataset.mode;
    sounds.stop();
    if (mode === 'voice' || mode === 'dialogue' || (mode === 'captions' && source === 'record')) {
      $(mode === 'captions' ? 'record-sounds' : mode + '-sounds').append($('sound-library'));
    }
    if (mode !== 'captions') {
      matchedPlayer.pause();
      if ($('match-preview-slot').contains(previewPlayer)) previewPlayer.pause();
    }
    if (mode !== 'captions' && mode !== source) {
      previewPlayer.pause();
      source = mode;
      displayTrack();
      status();
    }
    for (const button of document.querySelectorAll('[data-mode]')) {
      const selected = button === tab;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
      $(button.dataset.mode + '-panel').hidden = !selected;
    }
  };
}

function highlightCue(time) {
  const next = cues.findIndex(cue => time >= cue.start && time < cue.end);
  if (next === activeCue) return;
  $('cues').children[activeCue]?.classList.remove('current');
  $('cues').children[next]?.classList.add('current');
  activeCue = next;
}
function renderCaptions() {
  activeCue = -1;
  $('match-timing').hidden = source !== 'record' || !cues.length;
  if (!cues.length) {
    $('caption-results').hidden = true;
    $('cues').replaceChildren();
    $('caption-hint').textContent = source === 'record' ? 'Record or open audio in Record audio to generate captions with Whisper.' : 'Generate a voiceover to create captions timed to your narration.';
    return;
  }
  $('caption-hint').textContent = 'Select a timestamp to hear the narration. Edit the caption text before exporting.';
  $('caption-results').hidden = false;
  const language = $('caption-locale').value;
  $('cues').replaceChildren(...cues.map((cue, index) => {
    const row = document.createElement('div');
    row.className = 'cue';
    const time = document.createElement('button');
    time.textContent = clock(cue.start) + ' – ' + clock(cue.end);
    time.setAttribute('aria-label', 'Play from caption ' + (index + 1));
    time.onclick = () => monitor.audition(cue.start);
    const edit = document.createElement('textarea');
    edit.rows = 2;
    edit.onfocus = () => { captionEditor = edit; };
    edit.lang = language === 'original' ? 'en' : language;
    edit.value = captionText(cue, language);
    edit.setAttribute('aria-label', 'Caption ' + (index + 1));
    edit.oninput = () => {
      if (language === 'original') cue.text = edit.value;
      else {
        cue.edits ??= {};
        cue.edits[language] = edit.value;
      }
    };
    row.append(time, edit);
    return row;
  }));
}
$('caption-locale').onchange = () => {
  renderCaptions();
  highlightCue($('player').currentTime);
};
$('export-captions').onclick = () => {
  const language = $('caption-locale').value;
  const blank = cues.findIndex(cue => !captionText(cue, language).trim());
  if (blank >= 0) {
    $('cues').children[blank].querySelector('textarea').focus();
    return status('Enter text for caption ' + (blank + 1) + ' before exporting.', true);
  }
  const format = $('format').value;
  const blob = new Blob([captionsFile(cues, format, language)], { type: format === 'VTT' ? 'text/vtt;charset=utf-8' : 'application/x-subrip;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = captionFilename(fileName, format, language);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  status('Caption file exported.');
};

function generating(value, preview = false) {
  const inDialogue = source === 'dialogue';
  const label = preview ? 'Generating voice preview…' : inDialogue ? 'Generating dialogue…' : 'Generating voiceover…';
  monitor.setLoading(value ? label : '');
  busy = value;
  $('sound-controls').disabled = value || soundBusy;
  projectUI?.setBusy(busy || recorderBusy || soundBusy);
  updateModeLocks();
  if (source === 'record') {
    $('match-generate').textContent = value ? 'Cancel generation' : 'Generate matched voiceover';
    $('match-controls').disabled = $('caption-locale').disabled = value;
    $('cues').inert = value;
  }
  $('dialogue-editor').disabled = value;
  $('generate-dialogue').textContent = value && inDialogue ? 'Cancel generation' : 'Generate dialogue';
  $('generate').innerHTML = icon(value ? 'cancel' : 'wave') + (value ? 'Cancel generation' : 'Generate voiceover');
  for (const id of ['voice', 'speed', 'pitch', 'tts-expression', 'variation-controls', 'volume', 'fade-in', 'fade-out', 'preview', 'text', 'sample', 'selection', 'import-text', 'insert-pause', 'pause-duration']) {
    $(id).disabled = value;
  }
}
function resetWorker() {
  worker?.terminate();
  worker = undefined;
  generating(false);
}
function generate(preview, previewSpeaker) {
  if (soundBusy) return status('Wait for the audio clip to finish loading.');
  sounds.stop();
  if (busy) {
    resetWorker();
    return status('Generation cancelled.');
  }
  const inDialogue = source === 'dialogue';
  const matching = source === 'record';
  let timedCues;
  if (matching) {
    if (recorderBusy || !cues.length) return;
    timedCues = cues.map(({ start, end, ...cue }) => ({ start, end, text: captionText(cue, $('caption-locale').value).trim() }));
    const blank = (preview ? timedCues.slice(0, 1) : timedCues).findIndex(cue => !cue.text);
    if (blank >= 0) {
      $('cues').children[blank].querySelector('textarea').focus();
      return status('Enter text for caption ' + (blank + 1) + ' before generating.', true);
    }
    matchedPlayer.pause();
  }
  const draft = inDialogue ? $('dialogue-text').value : $('text').value;
  const text = (draft === blankScript ? '' : draft.trim()) || (preview ? sample : '');
  if (!matching && !text) {
    $(inDialogue ? 'dialogue-text' : 'text').focus();
    return status(inDialogue ? 'Write a dialogue or use the selected theme’s starter.' : 'Enter a script or choose Use sample to generate a voiceover.', true);
  }
  try {
    previewPlayer.pause();
    generating(true, preview);
    status('Starting the local voice engine…');
    worker ??= new Worker(new URL('./synthesis.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') return status(data.message);
      if (data.type === 'error') {
        resetWorker();
        return status('Generation failed. ' + data.message, true);
      }
      if (data.type === 'ready') {
        if (preview) {
          const previous = previewUrl;
          const url = URL.createObjectURL(data.blob);
          previewUrl = url;
          const label = matching ? 'First caption preview' : previewSpeaker ? 'First line for ' + previewSpeaker : 'Voice preview';
          const speakerPreview = $('speaker-preview');
          speakerPreview.hidden = !previewSpeaker;
          speakerPreview.querySelector('figcaption').textContent = label;
          const slot = matching ? $('match-preview-slot') : previewSpeaker ? speakerPreview : $('voice-preview-slot');
          slot.append(previewPlayer);
          previewPlayer.setAttribute('aria-label', label);
          previewPlayer.src = previewUrl;
          previewPlayer.hidden = false;
          if (previous) URL.revokeObjectURL(previous);
          generating(false);
          status(label + ' ready.');
          previewPlayer.play().catch(error => {
            if (error.name === 'NotAllowedError' && previewUrl === url && !busy) status('Press play to hear the preview.');
          });
          return;
        }
        if (matching) {
          showMatched({ ...data, name: fileName + '-' + $('match-voice').value + '-matched' });
          generating(false);
          status('Matched voiceover ready.');
          if (autoplay.checked) matchedPlayer.play().catch(() => {});
          return;
        }
        const name = inDialogue ? 'sano-local-tts-dialogue' : 'sano-local-tts-' + voiceName($('voice').value).toLowerCase().replaceAll(' ', '-') + '-narration';
        tracks[source] = { ...data, name };
        displayTrack();
        generating(false);
        status(inDialogue ? 'Dialogue and captions are ready.' : 'Voiceover and captions are ready.');
        if (autoplay.checked) monitor.autoplay();
      }
    };
    worker.onerror = event => {
      resetWorker();
      status('The voice engine could not start. ' + (event.message || 'Reload and try again.'), true);
    };
    if (matching) worker.postMessage({ sounds: sounds.snapshot(), soundMixes: sounds.mixSettings(), ...renderSettings(matchControls.settings()), duration: tracks.record.duration, cues: timedCues, preview });
    else worker.postMessage({
      sounds: sounds.snapshot(), soundMixes: sounds.mixSettings(), ...renderSettings(readVoiceSettings()), speakers: inDialogue ? dialogue.snapshot().speakers : null, text, preview, previewSpeaker
    });
  } catch (error) {
    resetWorker();
    status(error.message, true);
  }
}

const autoplay = $('autoplay');
const repeatPlayback = $('repeat-playback');
for (const option of [autoplay, repeatPlayback]) {
  const key = 'sano-local-tts.' + option.id;
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'true' || saved === 'false') option.checked = saved === 'true';
  } catch { /* Use the checkbox default when storage is unavailable. */ }
  option.addEventListener('change', () => {
    try { localStorage.setItem(key, String(option.checked)); }
    catch { /* The choice still applies for this session. */ }
  });
}
function updateRepeatPlayback() {
  $('player').loop = matchedPlayer.loop = repeatPlayback.checked;
}
repeatPlayback.addEventListener('change', updateRepeatPlayback);
updateRepeatPlayback();

$('generate-dialogue').onclick = () => generate(false);
$('match-generate').onclick = () => generate(false);
$('match-preview').onclick = () => generate(true);
$('generate').onclick = () => generate(false);
$('preview').onclick = () => generate(true);

const voiceStorageKey = 'open-local-tts.voice-settings.v1';

function readVoiceSettings() {
  return narrationControls.settings();
}

function renderSettings(settings) {
  return { ...settings, speed: Number(settings.speed), pitch: Number(settings.pitch), volume: Number(settings.volume),
    fadeIn: Number(settings['fade-in']), fadeOut: Number(settings['fade-out']) };
}

function rememberVoiceSettings() {
  voiceDefaults = readVoiceSettings();
  try {
    localStorage.setItem(voiceStorageKey, JSON.stringify(voiceDefaults));
  } catch {
    // The in-memory defaults still apply when the host blocks browser storage.
  }
}

function snapshotPage() {
  return {
    sounds: sounds.snapshot(), soundMixes: sounds.mixSettings(), script: $('text').value, settings: { ...readVoiceSettings(), 'pause-duration': $('pause-duration').value, format: $('format').value, captionLocale: $('caption-locale').value },
    source, mode: document.querySelector('[data-mode][aria-pressed=true]').dataset.mode,
    conversation: dialogue.snapshot(), dialogue: tracks.dialogue, voice: tracks.voice, record: tracks.record, recorder: recorder.snapshot(),
    matched: matchedTrack, matchVoice: $('match-voice').value, matchSettings: matchSettingsState === 'new' ? null : matchControls.settings()
  };
}

function applyVoiceSettings(settings) {
  narrationControls.restore(settings);
  count();
}

function clearPreview() {
  previewPlayer.pause();
  previewPlayer.removeAttribute('src');
  previewPlayer.load();
  previewPlayer.hidden = true;
  $('speaker-preview').hidden = true;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
}

function restorePage(page) {
  pageRevision++;
  clearPreview();
  sounds.restore(page.sounds, page.soundMixes);
  setEditorScript(page.script);
  $('pause-duration').value = page.settings['pause-duration'];
  $('format').value = page.settings.format;
  $('caption-locale').value = page.settings.captionLocale ?? 'original';
  applyVoiceSettings(page.settings);
  dialogue.restore(page.conversation);
  tracks.dialogue = page.dialogue;
  tracks.voice = page.voice;
  tracks.record = page.record;
  showMatched(page.matched);
  stopEstimate();
  matchSettingsState = page.matchSettings ? 'edited' : 'new';
  matchControls.restore({ ...(page.matchSettings ?? initialMatchSettings), voice: page.matchVoice ?? page.settings.voice });
  $('match-estimate-note').textContent = page.matchSettings ? 'Using the settings saved with this page.' : '';
  $('match-status').textContent = '';
  source = page.source;
  recorder.restore(page.record, page.recorder);
  if (!page.matchSettings) estimateRecording(page.record);
  displayTrack();
  document.querySelector('[data-mode="' + page.mode + '"]').click();
  status();
}

const emotionNames = [...$('tts-expression').querySelector('select').options].map(option => option.value);

function validControl(id, value) {
  const control = $(id);
  if (typeof value !== 'string' || !value.trim()) return false;
  if (control.options) return [...control.options].some(option => option.value === value);
  const n = Number(value);
  return Number.isFinite(n) && n >= Number(control.min) && n <= Number(control.max);
}

function validVoiceSettings(settings) {
  return validExpression(settings) && (settings.variation === undefined || validVariation(settings.variation)) &&
    voiceSettingIds.every(id => validControl(id, settings[id]));
}

function validPageSettings(settings, savedRecorder, matchSettings) {
  if (matchSettings != null && !validVoiceSettings(matchSettings)) return false;
  if (!validVoiceSettings(settings) || !validExpression(savedRecorder.expression)) return false;
  const [name, amount] = String(savedRecorder.appliedStyle).split('-');
  if (savedRecorder.appliedStyle !== 'Neutral' && !(emotionNames.includes(name) && Number(amount) > 0 && Number(amount) <= 100 && savedRecorder.appliedStyle === name + '-' + Number(amount))) return false;
  return (settings.captionLocale === undefined || validControl('caption-locale', settings.captionLocale)) && validControl('pause-duration', settings['pause-duration']) && validControl('format', settings.format);
}

try {
  const saved = JSON.parse(localStorage.getItem(voiceStorageKey));
  if (validVoiceSettings(saved)) applyVoiceSettings(saved);
} catch {
  // Missing or unreadable preferences leave the editor's initial values in place.
}
let voiceDefaults = readVoiceSettings();
$('match-voice').value = voiceDefaults.voice;
document.querySelector('#voice-panel .settings').addEventListener('input', rememberVoiceSettings);

$('text').maxLength = scriptLimit;
setEditorScript(blankScript);
count();

projectUI = setupProject({
  snapshot: snapshotPage, restore: restorePage, validateSettings: validPageSettings,
  getVoiceDefaults: () => voiceDefaults,
  stopPlayback() { sounds.stop(); $('player').pause(); previewPlayer.pause(); matchedPlayer.pause(); }
});
