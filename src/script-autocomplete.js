import { filterChoices, hasFilterStrength } from './audio-filters.js';

import { emotionTags } from './expression.js';

const emotionMarkers = [...Object.keys(emotionTags), 'off'].map(name => 'emotion ' + name);
const closingTags = ['[filter off]', '[emotion off]'];
const filterMarkers = filterChoices.map(([mode]) => 'filter ' + mode);

// Insert through the browser's editing command so completion participates in Undo.
function insert(editor, text, from, to) {
  if (editor.maxLength >= 0 && editor.value.length - (to - from) + text.length > editor.maxLength) return false;
  editor.setSelectionRange(from, to);
  if (!document.execCommand('insertText', false, text)) {
    editor.setRangeText(text, from, to, 'end');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return true;
}

export function setupScriptAutocomplete(editor, cueNames, isEnabled, { emotionOnly = false } = {}) {
  let suggestion, pair;
  function selectedSuggestion() {
    return suggestion && editor.selectionStart === suggestion.start && editor.selectionEnd === suggestion.end &&
      editor.value.slice(suggestion.start, suggestion.end) === suggestion.suffix;
  }
  editor.addEventListener('blur', () => { suggestion = pair = undefined; });
  editor.addEventListener('keydown', event => {
    if (!isEnabled() || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (selectedSuggestion()) {
      if (event.key === 'Escape') {
        event.preventDefault();
        insert(editor, '', suggestion.start, suggestion.end);
        suggestion = undefined;
      } else if (['Tab', 'Enter', ' ', 'ArrowRight'].includes(event.key)) {
        editor.setSelectionRange(suggestion.end, suggestion.end);
        suggestion = undefined;
        if (event.key === 'Tab' || event.key === 'ArrowRight') event.preventDefault();
      }
    } else if (event.key === 'Tab' && pair && editor.selectionStart === pair.body && editor.selectionEnd === pair.body + 1 && editor.value.slice(pair.body).startsWith(' ' + pair.close)) {
      event.preventDefault();
      editor.setSelectionRange(pair.body + 1, pair.body + 1);
    } else if (event.key === 'Tab' && editor.selectionStart === editor.selectionEnd) {
      const pos = editor.selectionStart;
      const before = editor.value.slice(0, pos);
      const after = editor.value.slice(pos);
      let step = 0;
      const closing = closingTags.find(tag => (!emotionOnly || tag === '[emotion off]') && after.startsWith(tag));
      if (closing) step = closing.length;
      else if (!emotionOnly && /\{[^{}()\n]+$/.test(before) && after.startsWith('()}')) step = 1;
      else if (!emotionOnly && /\{[^{}()\n]+\([^{}()\n]*$/.test(before) && after.startsWith(')}')) step = 2;
      if (step) {
        event.preventDefault();
        editor.setSelectionRange(pos + step, pos + step);
      }
    }
  });
  editor.addEventListener('beforeinput', event => {
    if (!isEnabled() || !event.cancelable || event.isComposing || event.inputType !== 'insertText' || !event.data || [...event.data].length !== 1) return;
    const key = event.data;
    const start = editor.selectionStart, end = editor.selectionEnd;
    const before = editor.value.slice(0, start);
    const after = editor.value.slice(end);
    const suggesting = selectedSuggestion();
    suggestion = undefined;
    // If someone types the complete opening marker, consume the remaining
    // letters they typed into the placeholder and keep the existing closing tag.
    if (pair && key === ']' && after.startsWith(pair.close) && before.startsWith(pair.opening, pair.from)) {
      const [rest, strength, ...extra] = before.slice(pair.body).toLowerCase().split(' ');
      if (pair.emotion && rest === pair.rest && !extra.length && (strength === undefined || /^(100|[1-9]?[0-9])%$/.test(strength))) {
        const opening = pair.opening.replace(' 80%]', strength ? ' ' + strength + ']' : ']');
        if (insert(editor, opening, pair.from, end)) event.preventDefault();
        pair = undefined;
        return;
      }
      if (!pair.emotion && rest === pair.rest && !extra.length && (strength === undefined || (pair.spatial && ['light', 'medium', 'strong'].includes(strength)))) {
        const opening = strength ? pair.opening.replace(' medium]', ' ' + strength + ']') : pair.opening;
        if (insert(editor, opening, pair.from, end)) event.preventDefault();
        pair = undefined;
        return;
      }
    }
    if (suggesting && key === ']') {
      event.preventDefault();
      editor.setSelectionRange(end, end);
      return;
    }
    if (!emotionOnly && start === end && key === after[0] && (
      (key === '(' && /\{[^{}()\n]+$/.test(before) && after.startsWith('()}')) ||
      (key === ')' && /\{[^{}()\n]+\([^{}()\n]*$/.test(before) && after.startsWith(')}')) ||
      (key === '}' && /\{[^{}()\n]+\([^{}()\n]*\)$/.test(before))
    )) {
      event.preventDefault();
      editor.setSelectionRange(start + 1, start + 1);
      return;
    }
    if (!suggesting && start !== end) return;
    if (!emotionOnly && before.endsWith('{') && !/[\s{}()]/u.test(key) && !/^[^{}\n]*[()}]/.test(after)) {
      if (insert(editor, key + '()}', start, end)) {
        event.preventDefault();
        editor.setSelectionRange(start + key.length, start + key.length);
      }
      return;
    }
    const prefix = before.match(/\[((?:echo |reverb |saturation |emotion |filter )?[a-z0-9-]*)$/i);
    if (!prefix || (!suggesting && /^[a-z0-9-]*[:\]]/i.test(after)) || /\{[^{}\n]*$/.test(before)) return;
    if (!emotionOnly && !prefix[1] && key === '=') {
      if (insert(editor, 'pause 2s]', start, end)) event.preventDefault();
      return;
    }
    if (!/[a-z0-9-]/i.test(key)) return;
    const typed = (prefix[1] + key).toLowerCase();
    const candidates = emotionOnly ? emotionMarkers : [...cueNames(), 'echo on', 'echo off', 'reverb on', 'reverb off', 'saturation tape', 'saturation tube', 'saturation off', ...filterMarkers, ...emotionMarkers];
    const matches = candidates.filter(name => name.startsWith(typed));
    if (matches.length !== 1) return;
    const name = matches[0];
    const remainder = name.slice(typed.length);
    const close = closingTags.find(tag => name.startsWith(tag.slice(1, tag.indexOf(' ') + 1)));
    if (close && '[' + name + ']' !== close) {
      const spatial = hasFilterStrength(name.slice('filter '.length));
      const emotion = name.startsWith('emotion ');
      const opening = '[' + name + (emotion ? ' 80%]' : spatial ? ' medium]' : ']');
      const from = start - prefix[0].length;
      const next = opening + ' ' + (after.startsWith(close) ? '' : close);
      if (insert(editor, next, from, end)) {
        event.preventDefault();
        const body = from + opening.length;
        pair = { from, body, opening, rest: remainder, spatial, emotion, close };
        editor.setSelectionRange(body, body + 1);
      }
      return;
    }
    const suffix = remainder + ']';
    const replaceEnd = '[' + name + ']' === close && after.startsWith(close) ? end + close.length : end;
    if (insert(editor, key + suffix, start, replaceEnd)) {
      event.preventDefault();
      suggestion = { start: start + key.length, end: start + key.length + suffix.length, suffix };
      editor.setSelectionRange(suggestion.start, suggestion.end);
    }
  });
}
