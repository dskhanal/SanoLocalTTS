import scriptFinder from './script-search.js';
import { maskScriptMarkers } from './audio.js';
import { captionText } from './caption-language.js';
import { blankScript, narrationText } from './script-delivery.js';

// The three editors usually share one script. Search a separate dialogue
// draft too, but don't count the same words twice just for speaker labels.
export function pageMatches(pages, query) {
  const finder = scriptFinder(query);
  const findPassages = text => finder.find(query.includes('[') ? text : maskScriptMarkers(text));
  const rows = [];
  pages.forEach((page, index) => {
    const number = String(index + 1) === query;
    const [titleMatch] = finder.find(page.title, true);
    const sources = [];
    function add(text, mode, cue) {
      if (!text || text === blankScript) return;
      const ranges = findPassages(text);
      if (ranges.length) sources.push({ text, mode, cue, ranges });
    }
    const script = page.script ?? '', dialogue = page.conversation?.script;
    const speaking = page.source === 'dialogue';
    const singleMode = page.source === 'record' ? 'record' : 'voice';
    if (speaking) add(!dialogue || dialogue === blankScript ? script : dialogue, 'dialogue');
    else add(script, singleMode);
    if (dialogue && dialogue !== blankScript && dialogue !== script) {
      const shared = sources.length && narrationText(dialogue).replace(/\s+/g, ' ').trim() === narrationText(script).replace(/\s+/g, ' ').trim();
      if (!shared) add(speaking ? script : dialogue, speaking ? 'voice' : 'dialogue');
    }
    // Opening the other editor changes page.source. Keep Next and Previous
    // in the same order when both drafts contain this phrase.
    if (sources.length === 2 && speaking) sources.reverse();
    // A recorded chapter can have a transcript without a teleprompter script.
    if (!sources.length && page.record?.cues) {
      const language = page.settings?.captionLocale ?? 'original';
      page.record.cues.forEach((cue, i) => add(captionText(cue, language), 'captions', i));
    }
    if (!number && !titleMatch && !sources.length) return;
    const count = sources.reduce((sum, source) => sum + source.ranges.length, 0);
    rows.push({ index, title: page.title, titleMatch, sources, count: count || 1, number });
  });

  rows.sort((a, b) => Number(b.number) - Number(a.number) || a.index - b.index);
  let total = 0;
  for (const row of rows) {
    row.offset = total;
    total += row.count;
  }
  function at(position, row = rows.find(r => position >= r.offset && position < r.offset + r.count)) {
    if (!row) return;
    let occurrence = position - row.offset;
    for (const source of row.sources) {
      if (occurrence < source.ranges.length) return { row, source, occurrence, range: source.ranges[occurrence] };
      occurrence -= source.ranges.length;
    }
    return { row };
  }
  return { rows, total, at, finder, findPassages };
}

function revealMatch(hit, findPassages) {
  const { source, occurrence } = hit;
  if (!source) return;
  const tab = mode => document.querySelector('[data-mode="' + mode + '"]');
  function open(mode) {
    if (tab(mode).getAttribute('aria-pressed') !== 'true') tab(mode).click();
  }
  if (source.mode === 'captions') open('record');
  open(source.mode);
  const editor = source.mode === 'captions' ? document.querySelectorAll('#cues textarea')[source.cue] :
    document.getElementById({ voice: 'text', dialogue: 'dialogue-text', record: 'prompt-script' }[source.mode]);
  if (!editor) return;
  if (source.mode === 'record') document.getElementById('teleprompter').open = true;
  // Opening a dialogue can add [Narrator:] labels. Resolve offsets again
  // against what is actually on screen before selecting the occurrence.
  const range = editor.value === source.text ? hit.range : findPassages(editor.value)[occurrence];
  if (!range) return;
  editor.focus({ preventScroll: true });
  editor.setSelectionRange(range.start, range.end);
  if (editor.scrollHeight > editor.clientHeight) {
    // Measure the wrapped prefix without changing the draft or undo history.
    const mirror = editor.cloneNode(false);
    const style = getComputedStyle(editor);
    mirror.removeAttribute('id');
    mirror.style.cssText = 'position:fixed;visibility:hidden;height:0;min-height:0;overflow:hidden;padding:0;top:0;border:0';
    mirror.style.width = (editor.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) + 'px';
    mirror.style.font = style.font;
    mirror.style.lineHeight = style.lineHeight;
    mirror.value = editor.value.slice(0, range.end);
    document.body.append(mirror);
    editor.scrollTop = mirror.scrollHeight - editor.clientHeight / 2;
    mirror.remove();
  }
  editor.scrollIntoView({ block: 'nearest' });
}

export function setupPageSearch({ getPages, select, drawPages }) {
  const $ = id => document.getElementById(id);
  const input = $('page-search'), list = $('page-nav');
  const previous = $('previous-match'), next = $('next-match');
  let results, cursor = -1;

  function visit(position) {
    if (!results?.total || $('project-sidebar').disabled) return;
    cursor = (position + results.total) % results.total;
    const { at, findPassages } = results;
    const hit = at(cursor);
    select(hit.row.index);
    if (hit.source) revealMatch(hit, findPassages);
    else list.querySelector('[aria-current]')?.focus({ preventScroll: true });
  }

  function draw(active, expanded) {
    const query = input.value.trim();
    $('page-search-clear').hidden = !input.value;
    $('page-search-tools').hidden = !query;
    $('page-browser-tools').hidden = Boolean(query);
    list.hidden = !expanded && !query;
    if (!query) {
      cursor = -1;
      results = undefined;
      return false;
    }
    results = pageMatches(getPages(), query);
    const { rows, at, total, finder } = results;
    if (cursor >= total) cursor = -1;
    const matches = total === 1 ? '1 match' : total + ' matches';
    $('page-match-count').textContent = !total ? 'No matches' :
      (cursor < 0 ? matches : (cursor + 1) + ' of ' + total) + ' · ' + rows.length + (rows.length === 1 ? ' page' : ' pages');
    previous.disabled = next.disabled = total < 2;
    $('page-no-results').hidden = Boolean(total);
    list.replaceChildren(...rows.map(row => {
      const selected = cursor >= row.offset && cursor < row.offset + row.count;
      const position = selected ? cursor : row.offset;
      const { source, range } = at(position, row);
      const button = document.createElement('button');
      button.type = 'button';
      if (row.index === active) button.setAttribute('aria-current', 'page');
      const title = document.createElement('span');
      if (row.titleMatch) finder.highlight(title, row.title, row.titleMatch);
      else title.textContent = row.title;
      title.prepend((row.index + 1) + ' · ');
      button.append(title);
      if (source) {
        const preview = document.createElement('small');
        finder.highlight(preview, source.text, range);
        button.append(preview);
      }
      button.onclick = () => visit(position);
      return button;
    }));
    const selected = list.querySelector('[aria-current]');
    if (cursor < 0) list.scrollTop = 0;
    else if (selected) {
      if (selected.offsetTop < list.scrollTop) list.scrollTop = selected.offsetTop;
      const bottom = selected.offsetTop + selected.offsetHeight;
      if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }
    return true;
  }
  function clear() {
    input.value = '';
    drawPages();
    input.focus();
  }
  input.oninput = () => { cursor = -1; drawPages(); };
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); clear(); }
    if (event.key === 'Enter') {
      event.preventDefault();
      visit(event.shiftKey ? (cursor < 0 ? -1 : cursor - 1) : cursor + 1);
    }
  };
  $('page-search-clear').onclick = clear;
  previous.onclick = () => visit(cursor < 0 ? -1 : cursor - 1);
  next.onclick = () => visit(cursor + 1);
  $('studio-editor').addEventListener('input', event => {
    if (results && event.target.matches('#text,#dialogue-text,#prompt-script,#cues textarea,#caption-locale')) {
      cursor = -1;
      drawPages();
    }
  });
  return { draw };
}
