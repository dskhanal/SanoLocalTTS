import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageMatches } from '../src/page-search.js';
import scriptFinder from '../src/script-search.js';
import { blankScript } from '../src/script-delivery.js';

function chapter(title, script, source = 'voice', dialogue = script) {
  return { title, script, source, conversation: { script: dialogue } };
}

test('search covers all scripts, including unrecorded chapters, and keeps repeated matches in reading order', () => {
  const pages = [
    chapter('Introduction', 'A map, then a MAP.'),
    chapter('Nothing here', blankScript),
    chapter('Directions', '[Jo:] Read the map.', 'dialogue'),
    chapter('Closing', 'Take your map.', 'record')
  ];
  const results = pageMatches(pages, 'map');
  assert.equal(results.total, 4);
  assert.deepEqual(results.rows.map(row => row.index), [0, 2, 3]);
  assert.deepEqual(results.at(1).range, { start: 14, end: 17 });
  assert.equal(results.at(2).source.mode, 'dialogue');
  assert.equal(results.at(3).source.mode, 'record');
  assert.equal(results.at(4), undefined);
  pages[1].script = 'An unsaved map.';
  assert.equal(pageMatches(pages, 'map').total, 5);
});

test('shared dialogue is counted once while independent drafts stay searchable', () => {
  const pages = [
    chapter('Welcome', 'Good morning. How are you?', 'voice', '[Alex:] Good morning.\n[Sam:] How are you?'),
    chapter('Farewell', 'Good evening.', 'dialogue', '[Jo:] Good night.')
  ];
  const results = pageMatches(pages, 'good');
  assert.equal(results.total, 3);
  assert.equal(results.at(0).source.mode, 'voice');
  assert.equal(results.at(1).source.mode, 'voice');
  assert.equal(results.at(2).source.mode, 'dialogue');
  pages[1].source = 'voice';
  assert.equal(pageMatches(pages, 'good').at(2).source.mode, 'dialogue');
  assert.equal(pageMatches(pages, '[Alex:]').at(0).source.mode, 'dialogue');
});

test('title and number navigation still works alongside script matches', () => {
  const pages = [chapter('Year 2', '[pause 2s]\nAn overview'), chapter('Review', 'A different page')];
  const results = pageMatches(pages, '2');
  assert.equal(results.at(0).row.index, 1);
  assert.equal(results.at(0).source, undefined);
  assert.equal(results.at(1).row.index, 0);
  assert.equal(pageMatches(pages, 'review').at(0).row.index, 1);
  assert.equal(pageMatches(pages, 'unrelated').total, 0);
});

test('ordinary searches skip control markers and explicit marker searches can still find them', () => {
  const script = '[pause 2s]\nWelcome [emotion happy 80%] back. [emotion off] [pause 2s]';
  const pages = [chapter('Start', script)];
  assert.equal(pageMatches(pages, '2').total, 0);
  assert.equal(pageMatches(pages, 'happy').total, 0);
  assert.equal(pageMatches(pages, '[pause 2s]').total, 2);
  const { start, end } = pageMatches(pages, 'back').at(0).range;
  assert.equal(script.slice(start, end), 'back');
});

test('recordings without a script open at the matching localised caption', () => {
  const page = chapter('Recorded', blankScript, 'record');
  page.settings = { captionLocale: 'en-GB' };
  page.record = { cues: [{ text: '[sound]' }, { text: 'A new color' }] };
  const hit = pageMatches([page], 'colour').at(0);
  assert.equal(hit.source.mode, 'captions');
  assert.equal(hit.source.cue, 1);
  assert.equal(hit.source.text.slice(hit.range.start, hit.range.end), 'colour');
});

test('phrase searches preserve the original accented, punctuated text and offsets', () => {
  const text = '🙂 The Café —\nau lait is here.\nAnother line.';
  const finder = scriptFinder('cafe au LAIT');
  const [hit] = finder.find(text);
  assert.equal(text.slice(hit.start, hit.end), 'Café —\nau lait');
  assert.deepEqual(finder.snippet(text, hit), { before: '🙂 The ', match: 'Café —\nau lait', after: ' is here.' });
  assert.equal(scriptFinder('[pause 2s]').find('pause 2s [pause 2s]').length, 1);
  assert.deepEqual(scriptFinder('([').find('abc (['), [{ start: 4, end: 6 }]);
  assert.deepEqual(scriptFinder(' ').find(text), []);
});
