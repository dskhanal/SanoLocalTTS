import { icon } from './icons.js';
import { matchingVoices, near, normalise, voiceCatalogue, voiceRequest } from './studio-search.js';

// Search the controls that exist in this editor, including their actual option
// labels. The last two columns point to the prerequisite for a hidden control.
const fields = {
  emotion: ['Emotion', 'mood feeling happy sad tone expression'],
  intensity: ['Emotion intensity', 'emotion strength amount', 'emotion', 'Choose an emotion other than Neutral'],
  pitch: ['Vocal pitch', 'tone higher lower deeper high low register up down'],
  speed: ['Speed', 'speaking rate faster slower fast slow pace tempo duration speed up slow down'],
  style: ['Speaking style', 'pacing cadence rhythm natural lively measured conversation delivery'],
  styleStrength: ['Speaking style strength', 'pacing intensity', 'style', 'Choose a speaking style first'],
  turns: ['Speaker gap', 'pause between speakers delay spacing turns replies', 'style', 'Choose a speaking style first'],
  'volume-variation': ['Volume variation', 'random dips accents emphasis dynamics'],
  'repeat-words': ['Occasionally repeat a word', 'repeat words stutter repetition'],
  'slow-phrases': ['Slow down selected phrases', 'slower emphasis'],
  'shuffle-delivery': ['Shuffle variation', 'randomise randomize', 'volume-variation', 'Enable a variation first'],
  age: ['Voice age', 'young child older elderly character'],
  ageIntensity: ['Age intensity', 'age strength', 'age', 'Choose a different age first'],
  shake: ['Voice tremor', 'shake shaky vibrato', 'age', 'Choose Older adult first'],
  clear: ['Read numbers and codes clearly', 'pronunciation digits clarity acronyms'],
  volume: ['Output volume', 'loud louder quieter quiet softer gain level amplify boost raise lower increase decrease up down'],
  'fade-in': ['Fade in', 'start beginning soften intro'],
  'fade-out': ['Fade out', 'end ending soften outro'],
  pauseNoise: ['Noise gate / expander', 'hiss hum background room sound reduce remove suppress noisy silence cleanup clean clear removal'],
  breath: ['Soften breaths filter', 'breath breathing inhale exhale reduce remove hide'],
  delivery: ['Trim quiet edges', 'silence pauses gaps tidy trim start end'],
  deliveryStrength: ['Trim strength', 'edge intensity', 'delivery', 'Choose Tidy first'],
  saturation: ['Subtle saturation', 'tape tube warmth warmer distortion'],
  filter: ['Filter', 'echo reverb reverberation telephone radio walkie talkie pass frequency equalizer'],
  filterStrength: ['Filter strength', 'effect intensity amount echo reverb', 'filter', 'Choose Echo or Reverb first'],
  highPassHz: ['High-pass cutoff', 'bass low frequencies rumble hz', 'filter', 'Choose High-pass first'],
  lowPassHz: ['Low-pass cutoff', 'treble high frequencies hz', 'filter', 'Choose Low-pass first']
};

const ignore = new Set('a an the is it my i how to can make me this more less set find adjust turn on off change where do please get of and speak talk talking sound play'.split(' '));
const terms = value => normalise(value).split(' ').filter(word => word && !ignore.has(word));
const tokens = value => normalise(value).split(' ');

function wordScore(term, words) {
  if (words.includes(term)) return 5;
  if (words.some(w => w.startsWith(term))) return 3;
  if (term.length >= 4 && words.some(w => near(term, w))) return 1;
  return 0;
}

export function findVoiceSettings(query, entries) {
  const q = normalise(query);
  if (!q) return [];
  const words = terms(q).filter(w => w !== 'voice' && w !== 'settings');
  const intent = words.join(' ');
  const results = [];
  if (words.length) for (const entry of entries) {
    const [title, aliases] = fields[entry.key];
    const label = tokens(title), tags = tokens(aliases), group = tokens(entry.group);
    let option, best = 0;
    for (const text of entry.options ?? []) {
      const optionWords = tokens(text.split(' · ')[0]);
      const points = words.reduce((sum, w) => sum + wordScore(w, optionWords), 0);
      if (points > best) { option = text; best = points; }
    }
    const optionWords = tokens(option);
    const scores = words.map(w => Math.max(wordScore(w, label) * 4, wordScore(w, optionWords) * 3,
      wordScore(w, tags) * 2, wordScore(w, group)));
    if (scores.filter(Boolean).length < Math.ceil(words.length * .6)) continue;
    let score = scores.reduce((sum, n) => sum + n, 0);
    if (normalise(title) === intent || normalise(option) === intent) score += 30;
    // Prefer the overall level or rate over optional, random phrase effects.
    if (entry.key === 'volume' && /^(volume|loud|louder|quieter|volu?m?)$/.test(intent)) score += 15;
    if (entry.key === 'speed' && /^(slow down|slow|speed up)$/.test(intent)) score += 30;
    if (option && label.includes(normalise(option.split(' · ')[0]))) option = undefined;
    results.push({ ...entry, title, option, score });
  }
  results.sort((a, b) => b.score - a.score);

  // Reuse Ask Sano's accent aliases and voice metadata. Prefixes also work
  // while typing. Never infer whether a model has been downloaded here.
  const filters = voiceRequest(q);
  const names = terms(q).filter(w => !['voice', 'voices', 'accent', 'accents'].includes(w));
  const choices = filters ? matchingVoices(filters) : !names.length || results.length ? [] : voiceCatalogue.filter(v => {
    const label = tokens([v.name, v.accent, v.pack, v.gender].join(' '));
    return names.every(word => wordScore(word, label) > 0);
  });
  for (const v of choices) results.push({ voice: v.id, title: v.name, group: v.accent + ' · ' + v.pack });
  return results;
}

let nextSearch = 0;
export function setupVoiceSearch(container, voice, suffix, sharedDialogue) {
  const box = document.createElement('div');
  box.className = 'voice-search';
  box.innerHTML = icon('search') + `
    <input type="search" autocomplete="off" spellcheck="false" placeholder="Search settings or voices"
      role="combobox" aria-autocomplete="list" aria-expanded="false" maxlength="90">
    <button type="button" aria-label="Clear search" hidden>${icon('cancel')}</button>
    <div role="listbox" aria-label="Matching controls and voices" hidden></div>
    <span role="status" class="search-status"></span>`;
  const input = box.querySelector('input'), list = box.querySelector('[role=listbox]');
  const reset = box.querySelector('button'), status = box.querySelector('[role=status]');
  list.id = 'voice-results-' + ++nextSearch;
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-label', 'Search voice settings' + suffix);
  // Shared chapter controls only apply when the shared override is enabled.
  if (container.id === 'batch-delivery') container.querySelector('legend').after(box);
  // Speaker cards are assembled before being attached to the document.
  else (voice.closest('label') ?? voice.labels[0]).before(box);

  const controls = new Map();
  const entries = [];
  for (const scope of [container, sharedDialogue].filter(Boolean)) {
    for (const control of scope.querySelectorAll('[data-setting]')) {
      const key = control.dataset.setting;
      const group = scope === sharedDialogue ? 'Dialogue pacing and breaths' :
        control.closest('[data-category]')?.dataset.category || 'Voice settings';
      const options = Array.from(control.options ?? []).filter(o => o.value !== 'off').map(o => o.text);
      controls.set(key, control);
      entries.push({ key, group, options });
    }
  }
  let matches = [], cursor = -1;
  function destination(row) {
    if (row.voice) return { target: voice, hint: row.group };
    const target = controls.get(row.key);
    if (target.closest('.voice-group[hidden], .xsano-settings[hidden]')) {
      return { target: voice, hint: 'Choose an XSano voice first' };
    }
    const [, , parent, hint] = fields[row.key];
    if (parent && (target.disabled || target.closest('[hidden]'))) return { target: controls.get(parent), hint };
    return { target, hint: row.group };
  }

  function close() {
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    cursor = -1;
  }
  function clear() {
    close();
    reset.hidden = true;
    input.value = status.textContent = '';
  }
  function highlight(index) {
    list.children[cursor]?.setAttribute('aria-selected', 'false');
    cursor = index;
    const option = list.children[index];
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }
  function choose(index) {
    const row = matches[index];
    const { target, hint } = destination(row);
    clear();
    for (let node = target; node; node = node.parentElement) {
      if (node.tagName === 'DETAILS') node.open = true;
    }
    if (row.voice && voice.value !== row.voice) {
      voice.value = row.voice;
      voice.dispatchEvent(new Event('input', { bubbles: true }));
      voice.dispatchEvent(new Event('change', { bubbles: true }));
    }
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
    target.classList.add('voice-found');
    target.addEventListener('blur', () => target.classList.remove('voice-found'), { once: true });
    status.textContent = row.title + '. ' + hint;
  }
  function show() {
    close();
    reset.hidden = !input.value;
    if (!input.value.trim()) return;
    matches = findVoiceSettings(input.value, entries);
    for (const [i, row] of matches.entries()) {
      const item = document.createElement('div');
      item.role = 'option';
      item.id = list.id + '-' + i;
      item.setAttribute('aria-selected', 'false');
      item.innerHTML = '<span><strong></strong><small></small></span>' + (row.voice ? '<b>Use</b>' : icon('arrow'));
      item.querySelector('strong').textContent = row.title + (row.option ? ' · ' + row.option : '');
      item.querySelector('small').textContent = destination(row).hint;
      item.onclick = () => choose(i);
      list.append(item);
    }
    if (!matches.length) list.textContent = 'No match. Try “speed”, “hiss” or “echo”.';
    status.textContent = matches.length ? matches.length + (matches.length === 1 ? ' result' : ' results') : list.textContent;
    list.hidden = false;
    list.scrollTop = 0;
    input.setAttribute('aria-expanded', 'true');
  }
  // Search is temporary UI state. It must not invalidate an audio preview,
  // cancel recording estimates or trigger a settings save.
  for (const type of ['input', 'change', 'click']) box.addEventListener(type, event => event.stopPropagation());
  input.oninput = show;
  input.onfocus = show;
  input.onblur = close;
  box.onmousedown = event => { if (event.target !== input) event.preventDefault(); };
  reset.onclick = () => { clear(); input.focus(); };
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      event.stopPropagation();
      clear();
    } else if (!list.hidden && matches.length) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        highlight(event.key === 'ArrowDown' ? (cursor + 1) % matches.length : (cursor <= 0 ? matches.length : cursor) - 1);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        // A broad voice query should not switch voices just by pressing Enter.
        if (cursor < 0 && matches[0].voice) highlight(0);
        else choose(Math.max(0, cursor));
      }
    }
  };
  return { clear };
}
