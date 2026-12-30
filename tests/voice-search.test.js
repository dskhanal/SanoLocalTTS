import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findVoiceSettings } from '../src/voice-search.js';
import { filterChoices } from '../src/audio-filters.js';

const entries = [
  { key: 'emotion', group: 'Voice settings', options: ['Neutral', 'Cheerful', 'Excited'] },
  { key: 'pitch', group: 'Voice settings' },
  { key: 'speed', group: 'Voice settings' },
  { key: 'style', group: 'Pacing and variation', options: ['Original', 'Natural', 'Lively', 'Measured'] },
  { key: 'slow-phrases', group: 'Pacing and variation' },
  { key: 'volume-variation', group: 'Pacing and variation', options: ['Gentle dips', 'Louder accents'] },
  { key: 'volume', group: 'Volume and fades' },
  { key: 'fade-in', group: 'Volume and fades' },
  { key: 'fade-out', group: 'Volume and fades' },
  { key: 'pauseNoise', group: 'Audio cleanup', options: ['Expander · reduce', 'Gate · mute'] },
  { key: 'breath', group: 'Audio cleanup' },
  { key: 'filter', group: 'Filters and effects', options: filterChoices.slice(1).map(([, label]) => label) },
  { key: 'filterStrength', group: 'Filters and effects' },
  { key: 'lowPassHz', group: 'Filters and effects' },
  { key: 'saturation', group: 'Filters and effects' }
];

test('quick search ranks the primary rate and level before optional variation controls', () => {
  for (const [query, key] of [
    ['vol', 'volume'], ['volume', 'volume'], ['make it louder', 'volume'], ['lower the volume', 'volume'],
    ['slow down', 'speed'], ['speak faster', 'speed'], ['speed up', 'speed'],
    ['volume variation', 'volume-variation'], ['slower phrases', 'slow-phrases'],
    ['pitch up', 'pitch'], ['fade out', 'fade-out'], ['pacing', 'style']
  ]) assert.equal(findVoiceSettings(query, entries)[0]?.key, key, query);
});

test('live settings search handles sound descriptions, prefixes, typos and exact effect options', () => {
  for (const [query, key, option] of [
    ['reduce background hiss', 'pauseNoise'], ['noise gate', 'pauseNoise'], ['remove breathing', 'breath'],
    ['emotoin', 'emotion'], ['echo', 'filter', 'Echo'], ['rever', 'filter', 'Reverb'],
    ['phone', 'filter', 'Phone call'], ['low pass', 'filter', 'Low-pass'], ['excited', 'emotion', 'Excited']
  ]) {
    const [first] = findVoiceSettings(query, entries);
    assert.equal(first?.key, key, query);
    assert.equal(first.option, option, query);
  }
  assert.deepEqual(findVoiceSettings('tape', entries).map(r => r.key), ['saturation']);
  assert.deepEqual(findVoiceSettings('turnip', entries), []);
});

test('speaker search uses only its available fields, plus shared dialogue controls', () => {
  const speaker = entries.filter(row => ['speed', 'pitch', 'emotion'].includes(row.key));
  speaker.push({ key: 'turns', group: 'Dialogue pacing and breaths' });
  assert.equal(findVoiceSettings('speaker gap', speaker)[0].key, 'turns');
  assert.deepEqual(findVoiceSettings('volume', speaker), []);
});

test('voice results preserve accent aliases and model metadata from Ask Sano', () => {
  const ids = query => findVoiceSettings(query, entries).map(row => row.voice);
  assert.equal(ids('aussie').length, 9);
  assert.deepEqual(ids('kiwi'), ['vk_93']);
  assert.deepEqual(ids('xsano female'), ['xs_a']);
  assert.deepEqual(ids('isab'), ['bf_isabella']);
  assert.deepEqual(ids('british male'), ['bm_george', 'bm_lewis', 'bm_daniel', 'bm_fable']);
});
