import './studio-theme.js';
import { estimateSeconds } from './speech-pacing.js';
import { setupAssistant } from './studio-assistant.js';
import './pwa.js';
import { voices, voiceIds, voiceName } from './voices.js';
import { labelDialogueSentences, dialogueSpeaker, dialoguePlan, dialogueWordCount, firstExchange, matchSpeakerLine, setupDialogue } from './dialogue.js';
import { lineRange } from './dialogue-takes.js';
import { icon } from './icons.js';
import { validVariation, blankScript, scriptLimit, withDefaultPauses, narrationPlan, narrationText } from './script-delivery.js';
import { soundOnly, captionText, captionFilename } from './caption-language.js';
import { captionsFile, clock, spokenWordCount } from './audio.js';
import { validExpression } from './expression.js';
import { validPacing } from './speech-pacing.js';
import { setupDeliveryControls, voiceSettingIds } from './delivery-controls.js';
import { setupRecorder } from './recording.js';
import { setupProject } from './project-ui.js';
import { setupScriptAutocomplete } from './script-autocomplete.js';
import { validSpaceEffects } from './space-effects.js';
import { setupSounds } from './sound-library.js';
import { soundSamples } from './sound-samples.js';
import { protectPronunciations } from './pronunciation.js';
import { setupMonitor } from './monitor.js';

const $ = id => document.getElementById(id);
$('voice-count').textContent = voiceIds.length + '+';
document.querySelectorAll('[data-icon]').forEach(node => node.replaceWith(
  document.createRange().createContextualFragment(icon(node.dataset.icon))
));

const narrationControls = setupDeliveryControls($('narration-delivery'), '', updateEstimates);
const matchControls = setupDeliveryControls($('match-delivery'), 'match-', markMatchEdited);
const narrationBreath = $('narration-breath');
const matchBreath = $('match-breath');
const sample = 'A familiar voice can make a new idea feel simple. In this presentation, we’ll explore how a few small changes can make a difference.';
for (const [accent, ids] of Object.entries(voices)) {
  const group = document.createElement('optgroup');
  group.label = accent;
  for (const id of ids.split(' ')) {
    const name = voiceName(id);
    group.append(new Option(id.startsWith('xs_') ? name : name + ' · ' + accent, id));
  }
  $('voice').append(group);
  $('match-voice').append(group.cloneNode(true));
}

const heartPreset = {
  voice: 'ax_heart', volume: '200', 'fade-in': '0', 'fade-out': '0',
  saturation: 'off', pauseNoise: 'gate', filter: 'phone', breathDb: 18, echo: 0, reverb: 0
};

const dialogue = setupDialogue($('dialogue-text'), $('speakers'), readVoiceSettings, name => generate(true, name), countDialogue);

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
let previewTake;
let adjustingBreaths = false;
const previewPlayer = $('preview-audio');
const previewSeek = $('preview-seek');
const previewPlay = $('preview');
let narrationPreview;
let loadingNarrationPreview = false;

function narrationPreviewIsCurrent(saved) {
  return saved && saved.script === $('text').value && saved.settings === JSON.stringify(readVoiceSettings()) &&
    saved.uploads === sounds.snapshot() && saved.mixes === sounds.mixSettings();
}
function discardStalePreview() {
  if (narrationPreview && !narrationPreviewIsCurrent(narrationPreview)) clearPreview();
}
previewPlay.onclick = () => {
  discardStalePreview();
  if (!narrationPreview) return generate(true);
  if (previewPlayer.paused) previewPlayer.play().catch(() => {
    clearPreview();
    status('Could not play the sample. Press Preview to generate it again.', true);
  });
  else previewPlayer.pause();
};
previewSeek.oninput = () => { previewPlayer.currentTime = Number(previewSeek.value); };
function updatePreviewPlayback() {
  const playing = narrationPreview && !previewPlayer.paused && !previewPlayer.ended;
  const label = loadingNarrationPreview ? 'Generating voice preview' : playing ? 'Pause voice preview' :
    narrationPreview ? 'Play voice preview' : 'Generate voice preview';
  $('preview-icon').innerHTML = loadingNarrationPreview ? '<span class="loading-ring" aria-hidden="true"></span>' : icon(playing ? 'pause' : 'play');
  previewPlay.setAttribute('aria-label', label);
  previewPlay.title = label;
}
function updatePreviewPosition() {
  const duration = narrationPreview && Number.isFinite(previewPlayer.duration) ? previewPlayer.duration : 0;
  const position = duration ? previewPlayer.currentTime : 0;
  previewSeek.disabled = duration === 0 || busy;
  previewSeek.max = duration;
  previewSeek.value = position;
  previewSeek.setAttribute('aria-valuetext', clock(position) + ' of ' + clock(duration));
  $('preview-time').textContent = clock(position);
}
for (const event of ['play', 'pause', 'ended', 'emptied']) previewPlayer.addEventListener(event, updatePreviewPlayback);
for (const event of ['durationchange', 'timeupdate', 'emptied']) previewPlayer.addEventListener(event, updatePreviewPosition);
previewPlayer.onplay = () => { $('player').pause(); matchedPlayer.pause(); };
$('player').addEventListener('play', () => previewPlayer.pause());
const monitor = setupMonitor(highlightCue, message => status(message, true), () => $('speak-page-title').checked ? $('page-name').value : '');

const tracks = { voice: null, dialogue: null, record: null };
let source = 'voice';
let matchedTrack = null;
let matchedUrl;
const matchedPlayer = $('matched-player');
matchedPlayer.onplay = () => { $('player').pause(); previewPlayer.pause(); };
$('player').addEventListener('play', () => matchedPlayer.pause());

let soundBusy = false;
let captionEditor;

function removePageCueMarkers(name) {
  // Custom cue names are validated slugs. Match whole markers just as the script parser does.
  const marker = '\\[' + name + '\\]';
  const occurrences = new RegExp(marker + '(?:[ \\t]*' + marker + ')*', 'gi');
  function clean(text, dialogue = false) {
    const lines = [];
    for (const line of text.split('\n')) {
      const masked = protectPronunciations(line);
      const parts = masked.text.split(occurrences);
      if (parts.length === 1) {
        lines.push(line);
        continue;
      }
      let joined = parts[0];
      for (const part of parts.slice(1)) {
        const left = joined.trimEnd(), right = part.trimStart();
        const space = left && right && !/^[.,!?;:)}\]]/.test(right) && !/[({\[]$/.test(left);
        joined = left + (space ? ' ' : '') + right;
      }
      const result = masked.restore(joined);
      if (result && !(dialogue && matchSpeakerLine(result.trim())?.[2] === '')) lines.push(result);
    }
    return lines.join('\n');
  }

  for (const input of [$('text'), $('dialogue-text')]) {
    const next = clean(input.value, input.id === 'dialogue-text');
    if (input.value === next) continue;
    input.value = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // Recording captions also serve as the editable replacement-voice script.
  for (const cue of tracks.record?.cues ?? []) {
    cue.text = clean(cue.text);
    for (const language of Object.keys(cue.edits ?? {})) cue.edits[language] = clean(cue.edits[language]);
  }
  if (source === 'record') {
    renderCaptions();
    highlightCue($('player').currentTime);
  }
}

const sounds = setupSounds({
  editor() {
    if (source === 'record') return captionEditor?.isConnected ? captionEditor : $('cues').querySelector('textarea');
    return $(source === 'dialogue' ? 'dialogue-text' : 'text');
  },
  onChange: updateEstimates,
  removeMarkers: removePageCueMarkers,
  onBusy(value) {
    soundBusy = value;
    $('match-breath').disabled = $('dialogue-breath').disabled = $('narration-breath').disabled = value;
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
  updateLineActions();
  cues = track?.cues ?? [];
  fileName = track?.name ?? '';
  renderCaptions();
  if (track) monitor.load(track, fileName);
  else monitor.clear();
}

function updateModeLocks() {
  for (const button of document.querySelectorAll('[data-reset]')) button.disabled = busy || recorderBusy || soundBusy || captureLocked;
  $('caption-edit-audio').disabled = busy || recorderBusy || soundBusy;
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
    projectUI?.scheduleSave();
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
  onNewTake() { projectUI.onNewChapterAudio('record'); },
  onBusy(value) { recorderBusy = value; $('match-preview').disabled = $('match-generate').disabled = value || Boolean(estimateWorker); projectUI?.setBusy(busy || recorderBusy || soundBusy); },
  publish(track) {
    if (track !== tracks.record && matchedTrack) showMatched(null);
    const sameAudio = track === tracks.record;
    if (!track.cues.length && !sameAudio) {
      if ($('match-preview-slot').contains(previewPlayer)) clearPreview();
      stopEstimate();
      matchSettingsState = 'new';
      matchBreath.value = String(0);
      matchControls.restore({ ...initialMatchSettings, voice: $('match-voice').value });
      showMatched(null);
      $('match-status').textContent = '';
    }
    if (track.cues.length && matchSettingsState !== 'edited' && (!sameAudio || matchSettingsState === 'new')) {
      estimateRecording(track);
    }
    tracks.record = track;
    projectUI?.scheduleSave();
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
function estimatedTime(plan, defaults) {
  return '~' + Math.ceil(estimateSeconds(plan, defaults, sounds.snapshot())) + ' sec';
}
function wordCountLabel(words) {
  return words.toLocaleString('en-AU') + (words === 1 ? ' word' : ' words');
}
function characterCount(text) {
  return text.length.toLocaleString('en-AU') + ' / ' + scriptLimit.toLocaleString('en-AU');
}
function count() {
  discardStalePreview();
  const text = $('text').value;
  $('word-count').textContent = wordCountLabel(spokenWordCount(narrationText(text)));
  $('counter').textContent = characterCount(text);
  const settings = narrationControls.settings();
  try {
    const plan = text.trim() && text !== blankScript ? narrationPlan(narrationText(text), false, settings.variation) : [];
    $('estimate').textContent = estimatedTime(plan, settings);
  } catch {
    $('estimate').textContent = '— sec';
  }
}
function countDialogue() {
  updateLineActions();
  const { script, speakers, pacing } = dialogue.snapshot();
  $('dialogue-counter').textContent = characterCount(script);
  $('dialogue-word-count').textContent = wordCountLabel(dialogueWordCount(script));
  const settings = narrationControls.settings();
  try {
    const plan = script.trim() && script !== blankScript ? dialoguePlan(script, speakers, settings.variation) : [];
    $('dialogue-estimate').textContent = estimatedTime(plan, { ...settings, pacing });
  } catch {
    $('dialogue-estimate').textContent = '— sec';
  }
}
const dialogueText = $('dialogue-text');
function selectedDialogueLine() {
  const script = dialogueText.value;
  const rows = script.split('\n');
  const row = script.slice(0, dialogueText.selectionStart).split('\n').length - 1;
  const text = rows[row].trim();
  const speaker = dialogueSpeaker(text)?.[1].trim();
  const index = rows.slice(0, row).filter(line => line.trim()).length;
  const draft = rows.map(line => line.trim()).filter(Boolean);
  const saved = tracks.dialogue?.lines;
  const aligned = saved && saved.length === draft.length && saved.every((line, i) => {
    if (line.text === draft[i]) return true;
    const originalSpeaker = dialogueSpeaker(line.text)?.[1].trim();
    const currentSpeaker = dialogueSpeaker(draft[i])?.[1].trim();
    return originalSpeaker && currentSpeaker && (i === index || originalSpeaker === currentSpeaker);
  });
  const synced = saved && saved.length === draft.length && saved.every((line, i) => line.text === draft[i]);
  const insertion = saved && text && saved.length + 1 === draft.length &&
    saved.every((line, i) => line.text === draft[i < index ? i : i + 1]);
  // A manually deleted row is safe to apply only when its position is unique.
  // Adjacent identical lines can have different performances or caption edits.
  let deleted = -1;
  if (saved && saved.length === draft.length + 1) {
    let prefix = 0, suffix = draft.length;
    while (prefix < draft.length && saved[prefix].text === draft[prefix]) prefix++;
    while (suffix > 0 && saved[suffix].text === draft[suffix - 1]) suffix--;
    if (prefix === suffix) deleted = prefix;
  }
  return { index, text, speaker, row: row + 1, aligned, synced, insertion, deleted };
}

function updateLineActions() {
  const line = selectedDialogueLine();
  const saved = tracks.dialogue?.lines;
  $('line-preview').disabled = !line.speaker;
  $('line-replace').disabled = !line.speaker || !line.aligned;
  $('line-add').disabled = !line.synced && !line.insertion;
  $('line-add').textContent = line.insertion ? 'Insert into audio' : 'Add line';
  $('line-remove').disabled = !(line.text && line.aligned) && line.deleted < 0;
  $('line-remove').textContent = line.deleted >= 0 ? 'Apply removal' : 'Remove line';
  const hint = line.speaker ? 'Line ' + line.row + ' · ' + line.speaker + '. ' : '';
  if (line.insertion) $('line-hint').textContent = hint + 'Finish the new line, then insert it into the audio.';
  else if (line.deleted >= 0) $('line-hint').textContent = 'Apply removal to cut “' + saved[line.deleted].text + '” from the audio.';
  else if (line.aligned) $('line-hint').textContent = hint + (line.synced ? 'Place the cursor on the line you want to change.' : 'Regenerate your edited line to update the audio.');
  else $('line-hint').textContent = saved ? 'Apply one addition or removal at a time. For identical turns, use Remove line before deleting the text.'
    : tracks.dialogue ? 'Generate dialogue to match the current script layout.' : 'Generate the dialogue once to enable line editing.';
}

function addDialogueLine() {
  const line = selectedDialogueLine();
  if (line.insertion) return generate(false, null, { ...line, operation: 'insert' });
  if (!line.synced) return;
  const script = dialogueText.value;
  const nextBreak = script.indexOf('\n', dialogueText.selectionStart);
  const end = nextBreak < 0 ? script.length : nextBreak;
  const speaker = line.speaker ?? Object.keys(dialogue.snapshot().speakers)[0] ?? 'Alex';
  const starter = (line.text ? '\n' : '') + '[' + speaker + ':] ';
  if (script.length + starter.length > scriptLimit) return status('Make room in the script before adding a line.', true);
  dialogueText.setRangeText(starter, end, end, 'end');
  dialogueText.focus();
  dialogueText.dispatchEvent(new Event('input', { bubbles: true }));
}

function removeDialogueLine() {
  const line = selectedDialogueLine();
  if (line.deleted >= 0) {
    const text = tracks.dialogue.lines[line.deleted].text;
    return generate(false, null, { ...line, text, index: line.deleted, operation: 'remove' });
  }
  if (!line.text || !line.aligned) return;
  const rows = dialogueText.value.split('\n');
  rows.splice(line.row - 1, 1);
  const caret = rows.slice(0, line.row - 1).join('\n').length + (line.row > 1 ? 1 : 0);
  generate(false, null, { ...line, operation: 'remove', scriptAfter: rows.join('\n'), caret });
}
for (const event of ['input', 'click', 'keyup', 'select', 'selectionchange']) dialogueText.addEventListener(event, updateLineActions);

function updateEstimates() {
  count();
  countDialogue();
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
    status('The script exceeds ' + scriptLimit.toLocaleString('en-AU') + ' characters including pause markers.', true);
    return;
  }
  setEditorScript(script);
  count();
  status();
  $('text').focus();
}
$('text').oninput = count;
const autocompleteOptions = document.querySelectorAll('[data-script-autocomplete]');
const autocompleteKey = 'sano-local-tts.script-autocomplete';
let autocompleteEnabled = true;
try { autocompleteEnabled = localStorage.getItem(autocompleteKey) !== 'false'; }
catch { /* Use the default when browser storage is unavailable. */ }
for (const option of autocompleteOptions) {
  option.checked = autocompleteEnabled;
  option.onchange = () => {
    autocompleteEnabled = option.checked;
    for (const checkbox of autocompleteOptions) checkbox.checked = autocompleteEnabled;
    try { localStorage.setItem(autocompleteKey, String(autocompleteEnabled)); }
    catch { /* The preference still applies to both editors for this session. */ }
  };
}
setupScriptAutocomplete($('cut-script'), () => [], () => autocompleteEnabled, { emotionOnly: true });
for (const editor of [$('text'), $('dialogue-text')]) {
  setupScriptAutocomplete(editor, () => [...new Set([...Object.keys(soundSamples), ...Object.keys(sounds.snapshot())])], () => autocompleteEnabled);
  editor.addEventListener('paste', event => {
    const pasted = event.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n');
    const retained = editor.value.length - (editor.selectionEnd - editor.selectionStart);
    if (pasted && retained + pasted.length > scriptLimit) {
      event.preventDefault();
      status('Pasting this text would exceed ' + scriptLimit.toLocaleString('en-AU') + ' characters. Shorten the selection or use another audiobook page.', true);
    }
  });
}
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
    if (file.size > 4 * scriptLimit) throw new Error('Import up to ' + scriptLimit.toLocaleString('en-AU') + ' characters including pause markers.');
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

const scriptEditors = { voice: $('text'), dialogue: dialogueText, record: $('prompt-script') };
const previousScripts = {};
function rememberScripts() {
  for (const [mode, editor] of Object.entries(scriptEditors)) previousScripts[mode] = editor.value;
}
function shareScript() {
  const mode = document.querySelector('[data-mode][aria-pressed=true]').dataset.mode;
  const editor = scriptEditors[mode];
  if (!editor || previousScripts[mode] === editor.value) return;
  for (const other of Object.values(scriptEditors)) {
    if (other.value === editor.value) continue;
    other.value = editor.value;
    other.dispatchEvent(new Event('input'));
  }
  rememberScripts();
}
function labelProjectDialogue() {
  if ($('project-tools').hidden) return;
  const original = dialogueText.value;
  const formatted = labelDialogueSentences(original);
  if (original === formatted) return;
  if (formatted.length > scriptLimit) {
    status('The sentence labels exceed the dialogue script limit. Split this page to add them.', true);
    return;
  }
  const caret = dialogueText.selectionStart;
  dialogueText.value = formatted;
  const position = Math.min(formatted.length, labelDialogueSentences(original.slice(0, caret)).length);
  dialogueText.setSelectionRange(position, position);
  dialogueText.dispatchEvent(new Event('input', { bubbles: true }));
}
dialogueText.addEventListener('change', labelProjectDialogue);
$('prompt-script').maxLength = scriptLimit;

for (const tab of document.querySelectorAll('[data-mode]')) {
  tab.onclick = () => {
    const mode = tab.dataset.mode;
    shareScript();
    if (mode === 'dialogue') labelProjectDialogue();
    if (mode === 'record') $('teleprompter').hidden = false;
    if (mode !== 'record') recorder.stopSample();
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

const captionToggle = $('monitor-cc');
const monitorCaptionKey = 'sano-local-tts.monitor-captions';
try {
  captionToggle.setAttribute('aria-pressed', String(localStorage.getItem(monitorCaptionKey) === 'true'));
} catch { /* Keep the default when browser storage is unavailable. */ }
function showMonitorCaption(index) {
  const enabled = captionToggle.getAttribute('aria-pressed') === 'true' && cues.length > 0;
  const display = $('monitor-caption');
  display.hidden = !enabled;
  display.textContent = enabled && index >= 0 ? captionText(cues[index], $('caption-locale').value) : '';
}
captionToggle.onclick = () => {
  const enabled = captionToggle.getAttribute('aria-pressed') !== 'true';
  captionToggle.setAttribute('aria-pressed', String(enabled));
  try { localStorage.setItem(monitorCaptionKey, String(enabled)); }
  catch { /* The toggle still works for this session. */ }
  showMonitorCaption(activeCue);
};

function highlightCue(time) {
  const next = cues.findIndex(cue => time >= cue.start && time < cue.end);
  if (next === activeCue) return;
  $('cues').children[activeCue]?.classList.remove('current');
  $('cues').children[next]?.classList.add('current');
  activeCue = next;
  showMonitorCaption(next);
}
$('caption-edit-audio').onclick = () => {
  document.querySelector('[data-mode="record"]').click();
  recorder.openTranscriptEditor();
};

function renderCaptions() {
  $('caption-edit-audio').hidden = source !== 'record';
  activeCue = -1;
  captionToggle.disabled = !cues.length;
  showMonitorCaption(-1);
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
      if (activeCue === index) showMonitorCaption(index);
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
  const blank = cues.findIndex(cue => !soundOnly(cue, language) && !captionText(cue, language).trim());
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

function generating(value, preview = false, line = false) {
  const inDialogue = source === 'dialogue';
  const label = preview ? 'Generating voice preview…' : line ? 'Updating audio…' : inDialogue ? 'Generating dialogue…' : 'Generating voiceover…';
  monitor.setLoading(value ? label : '');
  busy = value;
  loadingNarrationPreview = value && preview && source === 'voice';
  updatePreviewPlayback();
  updatePreviewPosition();
  if (!busy && adjustingBreaths) {
    const control = source === 'record' ? 'match-breath' : inDialogue ? 'dialogue-breath' : 'narration-breath';
    const track = source === 'record' ? matchedTrack : tracks[source];
    $(control).value = String(track?.breathDb ?? 0);
    if (source === 'voice') narrationControls.refresh();
    if (source === 'record') matchControls.refresh();
    if (source === 'voice') rememberVoiceSettings();
    adjustingBreaths = false;
  }
  $('sound-controls').disabled = value || soundBusy;
  projectUI?.setBusy(busy || recorderBusy || soundBusy);
  updateModeLocks();
  if (source === 'record') {
    $('match-generate').textContent = value ? 'Cancel generation' : 'Generate matched voiceover';
    $('match-controls').disabled = $('caption-locale').disabled = value;
    $('cues').inert = value;
  }
  if (source !== 'record') $('cues').inert = value;
  $('dialogue-editor').disabled = value;
  $('exchange-preview').disabled = value || Object.keys(dialogue.snapshot().speakers).length < 2;
  $('narration-delivery').inert = value;
  $('voice-panel').querySelector('.voice-search').inert = value;
  $('generate-dialogue').textContent = value && inDialogue ? 'Cancel generation' : 'Generate dialogue';
  $('generate').innerHTML = icon(value ? 'cancel' : 'wave') + (value ? 'Cancel generation' : 'Generate voiceover');
  for (const id of ['voice', 'speed', 'pitch', 'tts-expression', 'variation-controls', 'volume', 'fade-in', 'fade-out', 'narration-breath', 'preview', 'text', 'sample', 'selection', 'import-text', 'insert-pause', 'pause-duration']) {
    $(id).disabled = value;
  }
}
function resetWorker() {
  worker?.terminate();
  worker = undefined;
  generating(false);
}
function generate(preview, previewSpeaker, line, adjustBreaths = false) {
  if (soundBusy) return status('Wait for the audio clip to finish loading.');
  sounds.stop();
  if (busy) {
    resetWorker();
    return status('Generation cancelled.');
  }
  const inDialogue = source === 'dialogue';
  const matching = source === 'record';
  let timedCues;
  if (matching && !adjustBreaths) {
    if (recorderBusy || !cues.length) return;
    timedCues = cues.filter(cue => !soundOnly(cue, $('caption-locale').value)).map(({ start, end, ...cue }) => ({ start, end, text: captionText(cue, $('caption-locale').value).trim() }));
    const blank = (preview ? timedCues.slice(0, 1) : timedCues).findIndex(cue => !cue.text);
    if (blank >= 0) {
      $('cues').children[blank].querySelector('textarea').focus();
      return status('Enter text for caption ' + (blank + 1) + ' before generating.', true);
    }
    matchedPlayer.pause();
  }
  const draft = inDialogue ? $('dialogue-text').value : narrationText($('text').value);
  const exchange = inDialogue && preview && !previewSpeaker && !line;
  const text = exchange ? firstExchange(draft) : line ? line.text : (draft === blankScript ? '' : draft.trim()) || (preview ? sample : '');
  if (exchange && !text) return status('Add two different speakers to preview their exchange.', true);
  if (!matching && !text && !adjustBreaths) {
    $(inDialogue ? 'dialogue-text' : 'text').focus();
    return status(inDialogue ? 'Write a dialogue or use the selected theme’s starter.' : 'Enter a script or choose Use sample to generate a voiceover.', true);
  }
  try {
    previewPlayer.pause();
    const voiceSettings = readVoiceSettings();
    const settings = renderSettings(voiceSettings);
    const conversation = inDialogue ? dialogue.snapshot() : null;
    if (conversation) settings.pacing = conversation.pacing;
    const speakers = conversation?.speakers;
    const breathDb = matching ? Number(matchBreath.value) : conversation?.breathDb ?? settings.breathDb;
    const uploads = sounds.snapshot();
    const soundMixes = sounds.mixSettings();
    const narrationSample = preview && source === 'voice' ? {
      script: $('text').value, settings: JSON.stringify(voiceSettings), uploads, mixes: soundMixes
    } : null;
    const track = matching ? matchedTrack : tracks[source];
    const playhead = adjustBreaths ? (matching ? matchedPlayer : $('player')).currentTime : 0;
    if (matching && adjustBreaths) matchedPlayer.pause();
    let lineFade, takeKey, cachedTake;
    if (line) {
      const inserting = line.insertion || line.operation === 'insert';
      if (!line.operation && (!line.speaker || (!preview && !line.aligned))) return;
      if (line.operation !== 'remove' && (line.aligned || inserting) && track.cues.length) {
        const { start, end } = lineRange(track, line.index, inserting ? 'insert' : 'replace');
        const first = Math.round(track.cues[0].start * 24000);
        const last = Math.round(track.cues.at(-1).end * 24000);
        lineFade = { first: first < start ? first - start : null, tail: last > end ? last - end : null };
      }
      takeKey = JSON.stringify([line.index, text, speakers[line.speaker], settings, lineFade, breathDb]);
      if (previewTake?.key === takeKey && previewTake.track === track && previewTake.uploads === uploads && previewTake.soundMixes === soundMixes) {
        cachedTake = previewTake.data;
      }
    }
    adjustingBreaths = adjustBreaths;
    generating(true, preview, Boolean(line) || adjustBreaths);
    status(adjustBreaths ? 'Updating breath softening…' : line?.operation === 'remove' ? 'Removing line from the audio…' : line && !preview && cachedTake ? 'Applying the previewed line…' : 'Starting the local voice engine…');
    worker ??= new Worker(new URL('./synthesis.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        $('loading-label').textContent = data.message;
        if (data.total > 0) {
          const remaining = Math.ceil(100 * (data.total - data.completed) / data.total);
          $('generation-count').textContent = data.completed + ' of ' + data.total + ' ' + data.unit + ' complete · ' + remaining + '% remaining';
        }
        return status([data.message, $('generation-count').textContent].filter(Boolean).join(' '));
      }
      if (data.type === 'error') {
        resetWorker();
        return status('Generation failed. ' + data.message, true);
      }
      if (data.type === 'ready') {
        if (preview) {
          if (line) previewTake = { key: takeKey, track, uploads, soundMixes, data };
          if (narrationSample && !narrationPreviewIsCurrent(narrationSample)) {
            generating(false);
            return status('Voice settings changed. Press Preview to hear the updated sample.');
          }
          narrationPreview = narrationSample;
          const previous = previewUrl;
          const url = URL.createObjectURL(data.blob);
          previewUrl = url;
          const label = line ? 'Preview of line ' + line.row + ' for ' + line.speaker : matching ? 'First caption preview' : exchange ? 'First exchange' : previewSpeaker ? 'First line for ' + previewSpeaker : 'Voice preview';
          const speakerPreview = $('speaker-preview');
          speakerPreview.hidden = !previewSpeaker && !exchange;
          speakerPreview.querySelector('figcaption').textContent = label;
          const slot = line ? $('line-preview-slot') : matching ? $('match-preview-slot') : inDialogue ? speakerPreview : $('voice-preview-slot');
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
          showMatched({ ...data, name: adjustBreaths ? track.name : fileName + '-' + $('match-voice').value + '-matched' });
          if (!adjustBreaths) projectUI.onNewChapterAudio('matched');
          if (playhead) matchedPlayer.currentTime = playhead;
          generating(false);
          status(adjustBreaths ? 'Replacement voice breath setting applied.' : 'Matched voiceover ready.');
          if (!adjustBreaths && autoplay.checked) matchedPlayer.play().catch(() => {});
          return;
        }
        const name = inDialogue ? 'sano-local-tts-dialogue' : 'sano-local-tts-' + voiceName($('voice').value).toLowerCase().replaceAll(' ', '-') + '-narration';
        if (inDialogue) {
          previewTake = undefined;
          if ($('line-preview-slot').contains(previewPlayer)) clearPreview();
        }
        tracks[source] = data.duration ? { ...data, name: line || adjustBreaths ? track.name : name } : null;
        if (tracks[source] && !adjustBreaths && line?.operation !== 'remove') projectUI.onNewChapterAudio(source);
        if (line?.scriptAfter !== undefined) {
          dialogueText.value = line.scriptAfter;
          dialogueText.setSelectionRange(line.caret, line.caret);
          dialogueText.dispatchEvent(new Event('input', { bubbles: true }));
        }
        displayTrack();
        if (playhead) $('player').currentTime = playhead;
        generating(false);
        status(adjustBreaths ? 'Breath setting applied.' : line?.operation === 'remove' ? 'Line removed. Caption timings updated.'
          : line?.operation === 'insert' ? 'Line inserted. Caption timings updated.'
          : line ? 'Line ' + line.row + ' replaced. Caption timings updated.' : inDialogue ? 'Dialogue and captions are ready.' : 'Voiceover and captions are ready.');
        if (!adjustBreaths && tracks[source] && autoplay.checked) monitor.autoplay();
      }
    };
    worker.onerror = event => {
      resetWorker();
      status('The voice engine could not start. ' + (event.message || 'Reload and try again.'), true);
    };
    if (adjustBreaths) worker.postMessage({ adjustTrack: track, breathDb });
    else if (matching) worker.postMessage({ sounds: sounds.snapshot(), soundMixes: sounds.mixSettings(), ...renderSettings(matchControls.settings()), duration: tracks.record.duration, cues: timedCues, preview, breathDb });
    else worker.postMessage({
      sounds: uploads, soundMixes, ...settings, speakers, breathDb, text, preview, previewSpeaker, lineFade,
      pageTitle: !preview && !line && $('project-mode').getAttribute('aria-checked') === 'true' && $('speak-page-title').checked ? $('page-name').value.trim() : '',
      replacement: line && !preview ? { track, index: line.index, operation: line.operation, take: line.operation === 'remove' ? null : cachedTake } : null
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

$('dialogue-breath').onchange = () => {
  previewTake = undefined;
  clearPreview();
  if (tracks.dialogue?.lines) generate(false, null, null, true);
  else if (tracks.dialogue) status('Generate dialogue to apply this setting to the current script.');
};
$('narration-breath').onchange = () => {
  clearPreview();
  const track = tracks.voice;
  if (track?.cues.some(cue => cue.breathEnd !== undefined)) generate(false, null, null, true);
  else if (track) status('Generate the voiceover once to identify sentence endings for this saved track.');
};
$('line-add').onclick = addDialogueLine;
$('line-remove').onclick = removeDialogueLine;
$('line-preview').onclick = () => generate(true, null, selectedDialogueLine());
$('line-replace').onclick = () => generate(false, null, selectedDialogueLine());
$('generate-dialogue').onclick = () => generate(false);
$('exchange-preview').onclick = () => generate(true);
$('dialogue-editor').addEventListener('input', () => {
  if ($('speaker-preview').contains(previewPlayer) || $('line-preview-slot').contains(previewPlayer)) {
    clearPreview();
    status();
  }
});
$('match-breath').onchange = () => {
  markMatchEdited();
  if ($('match-preview-slot').contains(previewPlayer)) clearPreview();
  if (matchedTrack?.breathRanges) generate(false, null, null, true);
  else if (matchedTrack) status('Generate the replacement voice once to locate sentence endings in this saved track.');
};
$('match-generate').onclick = () => generate(false);
$('match-preview').onclick = () => generate(true);
$('generate').onclick = () => generate(false);
$('voice-panel').addEventListener('change', discardStalePreview);
$('sound-mix').addEventListener('input', discardStalePreview);

const voiceStorageKey = 'open-local-tts.voice-settings.v1';

function readVoiceSettings() {
  return { ...narrationControls.settings(), breathDb: Number(narrationBreath.value) };
}

function renderSettings(settings) {
  return { ...settings, speed: Number(settings.speed), pitch: Number(settings.pitch), volume: Number(settings.volume),
    fadeIn: Number(settings['fade-in']), fadeOut: Number(settings['fade-out']) };
}

function rememberVoiceSettings() {
  voiceDefaults = readVoiceSettings();
  try {
    localStorage.setItem(voiceStorageKey, JSON.stringify({ ...voiceDefaults, heartPresetVersion: 1 }));
  } catch {
    // The in-memory defaults still apply when the host blocks browser storage.
  }
}

function snapshotPage(syncScript = true) {
  if (syncScript) shareScript();
  return {
    sounds: sounds.snapshot(), soundMixes: sounds.mixSettings(), script: $('text').value, settings: { ...readVoiceSettings(), speakPageTitle: $('speak-page-title').checked, 'pause-duration': $('pause-duration').value, format: $('format').value, captionLocale: $('caption-locale').value },
    source, mode: document.querySelector('[data-mode][aria-pressed=true]').dataset.mode,
    conversation: dialogue.snapshot(), dialogue: tracks.dialogue, voice: tracks.voice, record: tracks.record, recorder: recorder.snapshot(),
    matched: matchedTrack, matchVoice: $('match-voice').value, matchSettings: matchSettingsState === 'new' ? null : { ...matchControls.settings(), breathDb: Number(matchBreath.value) }
  };
}

function applyVoiceSettings(settings) {
  narrationBreath.value = String(settings.breathDb ?? 0);
  narrationControls.restore(settings);
  count();
}

function clearPreview() {
  narrationPreview = undefined;
  updatePreviewPlayback();
  updatePreviewPosition();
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
  previewTake = undefined;
  clearPreview();
  sounds.restore(page.sounds, page.soundMixes);
  const narration = page.script;
  const conversation = page.conversation?.script ?? blankScript;
  const shared = narration === blankScript || !narration.trim() ? conversation : narration;
  const sameImportedText = conversation.replace(/^\[Narrator:\] /gm, '') === narration;
  setEditorScript(shared);
  $('speak-page-title').checked = page.settings.speakPageTitle === true;
  $('pause-duration').value = page.settings['pause-duration'];
  $('format').value = page.settings.format;
  $('caption-locale').value = page.settings.captionLocale ?? 'original';
  applyVoiceSettings(page.settings);
  previousVoice = page.settings.voice;
  dialogue.restore({ ...page.conversation, script: sameImportedText || !conversation.trim() || conversation === blankScript ? shared : conversation });
  $('prompt-script').value = shared;
  $('prompt-script').scrollTop = 0;
  rememberScripts();
  tracks.dialogue = page.dialogue;
  tracks.voice = page.voice;
  tracks.record = page.record;
  showMatched(page.matched);
  matchBreath.value = String(page.matchSettings?.breathDb ?? page.matched?.breathDb ?? 0);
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
  return validExpression(settings) && validPacing(settings.pacing) && validSpaceEffects(settings) && [0, 6, 12, 18].includes(settings.breathDb ?? 0) && (settings.variation === undefined || validVariation(settings.variation)) &&
    voiceSettingIds.every(id => validControl(id, settings[id]));
}

function validPageSettings(settings, savedRecorder, matchSettings) {
  if (matchSettings != null && !validVoiceSettings(matchSettings)) return false;
  if (!validVoiceSettings(settings) || !validExpression(savedRecorder.expression) || !validSpaceEffects(savedRecorder.expression) || !validSpaceEffects(savedRecorder.appliedEffects ?? {})) return false;
  const [name, amount] = String(savedRecorder.appliedStyle).split('-');
  if (savedRecorder.appliedStyle !== 'Neutral' && !(emotionNames.includes(name) && Number(amount) > 0 && Number(amount) <= 100 && savedRecorder.appliedStyle === name + '-' + Number(amount))) return false;
  return (settings.captionLocale === undefined || validControl('caption-locale', settings.captionLocale)) && validControl('pause-duration', settings['pause-duration']) && validControl('format', settings.format);
}

const factoryVoice = readVoiceSettings();
const emptyRecorder = recorder.snapshot();
const resetDialog = $('reset-dialog');
const sharedResetTitle = 'Reset shared script and audio?';
const sharedResetDescription = 'Clear shared script across Speech, Dialogue, Recorder and their audio including any captions, chapter image and its alt text.';
const resets = {
  script: ['Script', sharedResetDescription, resetPageContent],
  dialogue: ['Dialogue', sharedResetDescription, resetPageContent],
  record: ['Audio recorder', sharedResetDescription, resetPageContent],
  voice: ['Voice settings', 'Restore the default narration voice, delivery and effects for this page and for new pages.', () => {
    applyVoiceSettings(factoryVoice);
    rememberVoiceSettings();
    clearPreview();
  }],
  captions: ['Captions', 'Clear the timed captions for the audio currently shown in the monitor. The audio stays available.', () => {
    const track = tracks[source];
    if (track) {
      track.cues = [];
      if (source === 'record') {
        track.captionsChecked = false;
        const saved = recorder.snapshot();
        recorder.restore(track, saved);
      }
    }
    displayTrack();
  }],
  match: ['Match recording timing', 'Remove the replacement voiceover and restore the replacement voice settings for this page.', resetMatch],
  sounds: ['Music and sound effects', 'Remove uploaded clips and their custom cue markers, and restore the default clip settings on this page.', () => {
    sounds.stop();
    for (const name of Object.keys(sounds.snapshot())) {
      if (!Object.hasOwn(soundSamples, name)) removePageCueMarkers(name);
    }
    sounds.restore({}, {});
    updateEstimates();
    clearPreview();
  }]
};
function resetPageContent() {
  pageRevision++;
  recorder.stopSample();
  tracks.voice = null;
  tracks.dialogue = null;
  tracks.record = null;
  recorder.restore(null, emptyRecorder);
  stopEstimate();
  showMatched(null);
  $('match-estimate-note').textContent = '';
  $('match-status').textContent = '';
  projectUI.clearChapterImage();
  setEditorScript(blankScript);
  dialogue.restore({ ...dialogue.snapshot(), script: blankScript, speakers: {} });
  $('prompt-script').value = blankScript;
  rememberScripts();
  updateEstimates();
  previewTake = undefined;
  clearPreview();
  displayTrack();
}
function resetMatch() {
  stopEstimate();
  showMatched(null);
  matchSettingsState = 'new';
  matchBreath.value = '0';
  matchControls.restore({ ...initialMatchSettings, voice: $('voice').value });
  $('match-estimate-note').textContent = '';
  $('match-status').textContent = '';
  clearPreview();
}
for (const button of document.querySelectorAll('[data-reset]')) {
  const [name, description, reset] = resets[button.dataset.reset];
  button.setAttribute('aria-label', 'Reset ' + name);
  button.onclick = () => {
    $('reset-title').textContent = reset === resetPageContent
      ? sharedResetTitle
      : 'Reset ' + name + '?';
    $('reset-description').textContent = description;
    resetDialog.returnValue = 'cancel';
    resetDialog.onclose = () => {
      if (resetDialog.returnValue !== 'reset') return;
      reset();
      projectUI?.scheduleSave();
      status(reset === resetPageContent ? 'Page content reset.' : name + ' reset.');
    };
    resetDialog.showModal();
  };
}

const ordinaryDefaults = readVoiceSettings();
applyVoiceSettings(ordinaryDefaults);
try {
  const saved = JSON.parse(localStorage.getItem(voiceStorageKey));
  if (validVoiceSettings(saved)) {
    const firstHeartPreset = saved.voice === heartPreset.voice && !saved.heartPresetVersion;
    applyVoiceSettings(firstHeartPreset ? { ...saved, ...heartPreset } : saved);
  }
} catch {
  // Start with XSano Female when browser preferences are unavailable.
}
let previousVoice = $('voice').value;
$('voice').addEventListener('input', () => {
  const voice = $('voice').value;
  if (voice === heartPreset.voice || previousVoice === heartPreset.voice) {
    const settings = readVoiceSettings();
    const defaults = voice === heartPreset.voice ? heartPreset : ordinaryDefaults;
    for (const key of Object.keys(heartPreset)) settings[key] = defaults[key];
    applyVoiceSettings({ ...settings, voice });
  }
  previousVoice = voice;
});
let voiceDefaults = readVoiceSettings();
matchControls.restore({ ...initialMatchSettings, voice: voiceDefaults.voice });
document.querySelector('#voice-panel .settings').addEventListener('input', rememberVoiceSettings);

$('text').maxLength = scriptLimit;
setEditorScript(blankScript);
$('prompt-script').value = blankScript;
rememberScripts();
updateEstimates();

projectUI = setupProject({
  onProjectOpened() { if (!$('dialogue-panel').hidden) labelProjectDialogue(); },
  renderChapter(engine, page, voice, signal) {
    return new Promise((resolve, reject) => {
      signal.onabort = () => reject(signal.reason);
      engine.onerror = event => reject(new Error(event.message || 'Voice engine failed.'));
      engine.onmessage = ({ data }) => {
        if (data.type === 'error') reject(new Error(data.message));
        if (data.type === 'ready') resolve({ ...data, name: 'sano-local-tts-' + voiceName(voice) + '-narration' });
      };
      engine.postMessage({ ...renderSettings(page.settings), voice, sounds: page.sounds, soundMixes: page.soundMixes,
        text: narrationText(page.script), pageTitle: page.settings.speakPageTitle ? page.title.trim() : '' });
    });
  },
  snapshot: snapshotPage, restore: restorePage, validateSettings: validPageSettings,
  draftScripts() {
    const mode = document.querySelector('[data-mode][aria-pressed=true]').dataset.mode;
    const editor = scriptEditors[mode];
    if (editor && editor.value !== previousScripts[mode]) return { script: editor.value, dialogue: editor.value, mode, source };
    return { script: $('text').value, dialogue: dialogueText.value, mode, source };
  },
  getVoiceDefaults: () => voiceDefaults,
  stopPlayback() { recorder.stopSample(); sounds.stop(); $('player').pause(); previewPlayer.pause(); matchedPlayer.pause(); }
});

// The modal owns the worker while a sample is playing. Use the same phrase
// and neutral settings for comparisons without changing the current take.
function auditionVoice(voice, signal, report) {
  return new Promise((resolve, reject) => {
    $('player').pause();
    previewPlayer.pause();
    matchedPlayer.pause();
    sounds.stop();
    recorder.stopSample();
    worker ??= new Worker(new URL('./synthesis.js', import.meta.url), { type: 'module' });
    const engine = worker;
    const clear = () => {
      signal.removeEventListener('abort', cancel);
      engine.onmessage = engine.onerror = null;
    };
    const fail = error => {
      clear();
      engine.terminate();
      worker = undefined;
      reject(error);
    };
    const cancel = () => fail(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    engine.onerror = event => fail(new Error(event.message || 'Could not start this voice.'));
    engine.onmessage = ({ data }) => {
      if (data.type === 'progress') report(data.message);
      if (data.type === 'error') fail(new Error(data.message));
      if (data.type === 'ready') {
        clear();
        resolve(data.blob);
      }
    };
    engine.postMessage({ text: sample, voice, speed: 1, preview: true });
  });
}
setupAssistant({ project: projectUI, audition: auditionVoice, monitor });
