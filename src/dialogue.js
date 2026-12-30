import { xsanoControls } from './xsano-controls.js';
import { validSpaceEffects } from './space-effects.js';
import { spaceControls } from './space-controls.js';
import { blankScript, narrationPlan, scriptLimit, withDefaultPauses } from './script-delivery.js';
import { scriptParts, spokenWordCount } from './audio.js';
import { protectPronunciations } from './pronunciation.js';
import { expressionControls, validExpression } from './expression.js';
import { voiceIds } from './voices.js';

import { defaultDialogueTheme, dialogueThemes } from './dialogue-themes.js';


export function matchSpeakerLine(line) {
  // An opening bracket starts an explicit label or a pause marker.
  // Older scripts use a plain name followed by a colon.
  const match = line.startsWith('[')
    ? line.match(/^\[([^\[\]:\n]{1,60}):\]\s*(.*)$/u)
    : line.match(/^([^:\n]{1,60}):\s*(.*)$/u);
  return match?.[1].trim() ? match : null;
}

export function dialogueSpeaker(line) {
  const explicit = matchSpeakerLine(line);
  if (explicit) return explicit;
  return line.trim() && scriptParts(line).some(part => part.text?.trim()) ? [line, 'Narrator', line] : null;
}

const sentenceSegments = new Intl.Segmenter('en', { granularity: 'sentence' });

export function labelDialogueSentences(script) {
  return script.split('\n').flatMap(line => {
    const speaker = dialogueSpeaker(line.trim());
    if (!speaker || !speaker[2].trim()) return line;
    const masked = protectPronunciations(speaker[2]);
    const active = new Map();
    const lines = [];
    const boundaries = masked.text.replace(/\[[^\]\n]+\]/g, tag => '\u2060'.repeat(tag.length));
    for (const { segment: span, index } of sentenceSegments.segment(boundaries)) {
      const segment = masked.text.slice(index, index + span.length);
      const sentence = masked.restore(segment.trim());
      if (!sentence) continue;
      const prefix = [...active.values()].join(' ');
      if (!scriptParts(sentence).some(part => part.text) && lines.length) {
        lines[lines.length - 1] += ' ' + sentence;
      } else {
        lines.push('[' + speaker[1].trim() + ':] ' + (prefix ? prefix + ' ' : '') + sentence);
      }
      for (const tag of segment.matchAll(/\[(emotion|filter|saturation|echo|reverb)\s+([^\]]+)\]/gi)) {
        const key = tag[1].toLowerCase();
        if (tag[2].trim().toLowerCase() === 'off') active.delete(key);
        else active.set(key, tag[0]);
      }
    }
    return lines;
  }).join('\n');
}

export function dialogueWordCount(script) {
  let count = 0;
  for (const line of script.split('\n')) {
    const spoken = matchSpeakerLine(line.trim())?.[2] ?? line;
    count += spokenWordCount(spoken);
  }
  return count;
}

export function speakerSettings(voice, defaults) {
  return { voice, xsano: defaults.xsano, filterStrength: defaults.filterStrength ?? 0.5, filter: defaults.filter ?? 'off', highPassHz: defaults.highPassHz ?? 150, lowPassHz: defaults.lowPassHz ?? 4500,
    pauseNoise: defaults.pauseNoise ?? 'off', saturation: defaults.saturation ?? 'off', echo: defaults.echo ?? 0, reverb: defaults.reverb ?? 0, emotion: defaults.emotion, intensity: defaults.intensity, pitch: Number(defaults.pitch), speed: Number(defaults.speed) };
}

export function validSpeaker(settings) {
  return validExpression(settings) && validSpaceEffects(settings) && voiceIds.includes(settings.voice) &&
    [-4, -2, 0, 2, 4].includes(settings.pitch) && Number.isFinite(settings.speed) && settings.speed >= 0.5 && settings.speed <= 2;
}

export function dialoguePlan(script, speakers, variation, previewSpeaker, allowPauseOnly = false) {
  const plan = [];
  for (const [index, raw] of script.split('\n').entries()) {
    const line = raw.trim();
    if (!line) continue;
    const match = dialogueSpeaker(line);
    if (previewSpeaker && match?.[1].trim() !== previewSpeaker) continue;
    if (!match) {
      const markers = scriptParts(line).filter(part => !part.text || part.text.trim());
      if (!markers.length) throw new Error('Place audio effect markers inside a speaker’s line.');
      if (!markers.every(part => part.sound || ('pause' in part && part.pause >= 0.1 && part.pause <= 5))) {
        throw new Error('Line ' + (index + 1) + ' needs a speaker label such as [Alex:] or a sound cue or a pause between 0.1 and 5 seconds.');
      }
      plan.push(...markers.map(part => ({ ...part, line: index })));
      continue;
    }
    const name = match[1].trim();
    if (!Object.hasOwn(speakers, name) || !validSpeaker(speakers[name])) throw new Error('Check the voice settings for ' + name + '.');
    if (!match[2].trim()) throw new Error('Add speech for ' + name + ' on line ' + (index + 1) + '.');
    for (const part of narrationPlan(match[2], false, variation)) {
      plan.push(part.text ? { ...part, line: index, speaker: name, speakerSettings: speakers[name] } : { ...part, line: index });
    }
    if (previewSpeaker) break;
  }
  if (!(allowPauseOnly && plan.length) && !plan.some(part => part.text || part.sound)) throw new Error('Add a speaker and a line of dialogue.');
  return plan;
}

function speakerCard(name, settings, onPreview) {
  const card = document.createElement('fieldset');
  card.className = 'speaker-card';
  card.innerHTML = `
    <legend></legend>
    <label>Voice</label>
    <div class="expression"></div>
    <label>Vocal pitch</label>
    <label>Speed <output></output></label>
    <details class="audio-settings"><summary>Audio effects</summary><div class="space-controls"></div></details>
    <button type="button" class="preview-link">Preview sample</button>`;
  card.querySelector('legend').textContent = name;
  const [voiceLabel, pitchLabel, speedLabel] = card.querySelectorAll('label');
  function addControl(key, label) {
    const input = document.getElementById(key).cloneNode(true);
    input.removeAttribute('id');
    input.disabled = false;
    input.setAttribute('aria-label', label.textContent.trim() + ' for ' + name);
    input.value = settings[key];
    label.append(input);
    return input;
  }
  const voice = addControl('voice', voiceLabel);
  const xsano = xsanoControls(voice, card.querySelector('.audio-settings'));
  xsano.restore(settings.xsano);
  xsano.panel.oninput = () => { settings.xsano = xsano.settings(); };
  voice.onchange = () => { settings.voice = voice.value; };
  const emotion = expressionControls(card.querySelector('.expression'), () => Object.assign(settings, emotion.settings()));
  card.querySelector('.emotion').setAttribute('aria-label', 'Emotion for ' + name);
  card.querySelector('.intensity input').setAttribute('aria-label', 'Emotion intensity for ' + name);
  emotion.restore(settings);
  const pitch = addControl('pitch', pitchLabel);
  pitch.onchange = () => { settings.pitch = Number(pitch.value); };
  const speed = addControl('speed', speedLabel);
  speed.oninput = () => {
    settings.speed = Number(speed.value);
    const text = settings.speed.toFixed(2) + '×';
    speedLabel.querySelector('output').value = text;
    speed.setAttribute('aria-valuetext', text);
  };
  speed.oninput();
  const effectRow = card.querySelector('.space-controls');
  const effects = spaceControls(effectRow, ' for ' + name);
  effects.restore(settings);
  effectRow.onchange = () => Object.assign(settings, effects.settings());
  const preview = card.querySelector('button');
  preview.setAttribute('aria-label', 'Preview sample for ' + name);
  preview.onclick = () => onPreview(name);
  return card;
}

export function setupDialogue(editor, list, getDefaults, onPreview, onEdit) {
  let assignments = new Map();
  let activeNames = [];
  editor.maxLength = scriptLimit;
  const panel = document.getElementById('dialogue-panel');
  const theme = document.getElementById('dialogue-theme');
  const breath = document.getElementById('dialogue-breath');
  const starter = document.getElementById('dialogue-sample');
  for (const [id, entry] of Object.entries(dialogueThemes)) theme.add(new Option(entry.label, id));
  function applyTheme(id) {
    theme.value = id;
    panel.dataset.theme = id;
    starter.textContent = 'Use ' + dialogueThemes[id].label + ' starter';
  }
  theme.onchange = () => applyTheme(theme.value);
  applyTheme(defaultDialogueTheme);
  function renderSpeakers() {
    const names = new Set();
    for (const line of editor.value.split('\n')) {
      const match = dialogueSpeaker(line.trim());
      if (match) names.add(match[1].trim());
    }
    const next = [...names];
    if (next.length === activeNames.length && next.every((name, i) => name === activeNames[i])) return;
    activeNames = next;
    const available = new Set(voiceIds);
    for (const name of names) available.delete(assignments.get(name)?.voice);
    const defaults = getDefaults();
    list.replaceChildren(...Array.from(names, name => {
      if (!assignments.has(name)) {
        const voice = available.has(defaults.voice) ? defaults.voice : available.values().next().value ?? defaults.voice;
        assignments.set(name, speakerSettings(voice, defaults));
        available.delete(voice);
      }
      return speakerCard(name, assignments.get(name), onPreview);
    }));
  }
  function scriptChanged() {
    renderSpeakers();
    onEdit();
  }
  editor.oninput = scriptChanged;
  list.addEventListener('input', event => { if (event.target.type === 'range') onEdit(); });
  list.addEventListener('change', event => { if (event.target.tagName === 'SELECT') onEdit(); });
  starter.onclick = () => {
    const draft = editor.value.trim();
    const isStarter = Object.values(dialogueThemes).some(entry => draft === withDefaultPauses(entry.script));
    if (draft && draft !== blankScript && !isStarter && !window.confirm('Replace this dialogue script with the ' + dialogueThemes[theme.value].label + ' starter?')) return;
    editor.value = withDefaultPauses(dialogueThemes[theme.value].script);
    scriptChanged();
    editor.focus();
  };
  function setScript(script) {
    editor.value = script;
    if (script === blankScript) {
      const middle = script.indexOf('\n') + 1;
      editor.setSelectionRange(middle, middle);
    }
  }
  setScript(blankScript);
  return {
    snapshot() {
      const speakers = activeNames.map(name => [name, { ...assignments.get(name) }]);
      return { theme: theme.value, breathDb: Number(breath.value), script: editor.value, speakers: Object.fromEntries(speakers) };
    },
    restore(value) {
      breath.value = String(value?.breathDb ?? 0);
      applyTheme(value?.theme ?? defaultDialogueTheme);
      setScript(value?.script ?? blankScript);
      list.replaceChildren();
      activeNames = [];
      assignments = new Map(Object.entries(structuredClone(value?.speakers ?? {})));
      scriptChanged();
    }
  };
}
