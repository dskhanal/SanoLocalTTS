import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchingVoices, searchBook, voiceRequest } from '../src/studio-search.js';
import { searchHelp, helpTopics, sections } from '../src/help-topics.js';
import { chapterReview, durationTarget, fitNarration, reviewScript, suggestedDuration, timeLabel } from '../src/studio-insights.js';
import { speakerSettings } from '../src/dialogue.js';
import { voiceIds } from '../src/voices.js';

const settings = { voice: 'xs_a', pitch: 0, speed: '1', intensity: 70, emotion: 'Neutral' };
const makePage = script => ({
  title: 'Test', script, settings, source: 'voice', sounds: {},
  conversation: { script, speakers: {} }
});
const ids = (request, available) => matchingVoices(request, available).map(voice => voice.id);

test('accent aliases, model metadata and short follow-ups restrict the real voice list', () => {
  assert.deepEqual(ids(voiceRequest('List all voices')), voiceIds);
  assert.deepEqual(ids(voiceRequest('show me kiwi voices')), ['vk_93']);
  assert.deepEqual(ids(voiceRequest('Compare XSano voices')), ['xs_a', 'xs_b']);
  assert.deepEqual(ids(voiceRequest('Compare Heart and Ampixia Heart')), ['af_heart', 'ax_heart']);
  assert.deepEqual(ids(voiceRequest('Northern Irish voices')), ['vk_13', 'vk_101']);
  const australia = voiceRequest('Aussie accents');
  assert.equal(ids(australia).length, 9);
  assert.deepEqual(ids(voiceRequest('Austrlaian voices')), ids(australia));
  const british = voiceRequest('Show me UK voices');
  const women = voiceRequest('only female', british);
  const offline = voiceRequest('only offline', women);
  assert.deepEqual(ids(offline, new Set(['af_heart', 'bf_emma', 'bm_fable'])), ['bf_emma']);
  assert.deepEqual(ids(offline, null), []);
  assert.deepEqual(ids(voiceRequest('XSano male', offline)), ['xs_b']);
  assert.equal(voiceRequest('reduce background noise', offline), null);
});

test('help retrieval uses the actual help topics and only suggests supported answers', () => {
  for (const [question, expected] of [
    ['how do I pronounce WHS?', /pronounced/], ['how do I add a pause?', /Insert a pause/],
    ['how does pacing work?', /pacing/], ['reduce room hiss', /noise/], ['How do I edit a recording?', /revoice/],
    ['How do I add echo?', /echo/], ['add an intro', /music/], ['how do I export captions?', /Export/],
    ['where do I adjust pitch?', /speed and pitch/]
  ]) assert.match(searchHelp(question)[0]?.title ?? '', expected, question);
  assert.deepEqual(searchHelp('weather forecast'), []);
});

test('Ask Sano and the help page share distinct links and answers in every category', () => {
  const ids = [...sections, ...helpTopics].map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const section of sections) assert.ok(helpTopics.some(doc => doc.section === section.id));
  for (const item of helpTopics) {
    assert.equal(searchHelp(item.title)[0]?.id, item.id, item.title);
    assert.ok(item.body.length > 40 && !item.body.includes('**'));
  }
  for (const [question, expected] of [
    ['How do I change the studio theme?', 'theme'], ['How do I create a dialogue?', 'dialogue'],
    ['How do I choose a voice?', 'choose-voice'], ['How do I use Script to keep?', 'cuts'],
    ['How do I add a pause to my script?', 'pauses'], ['How do I export my audiobook as a web package?', 'web-package'],
    ['How do I add a chapter image?', 'chapter-image'], ['How do I add a quiz?', 'quiz'],
    ['Search all chapters', 'chapter-search'], ['How can I import PowerPoint notes?', 'import-powerpoint'],
    ['How do I generate narration for several chapters?', 'batch-narration'],
    ['How do I bookmark?', 'bookmarks'], ['What is SCORM?', 'scorm'],
    ['How do I download Whisper?', 'download-models'], ['Why is there no audio?', 'no-audio']
  ]) assert.equal(searchHelp(question)[0]?.id, expected, question);
  assert.ok(searchHelp('teleprom', true).some(doc => doc.id === 'teleprompter'));
});

test('page search ranks phrases, tolerates a typo and preserves the exact source range', () => {
  const line = 'At the end of the experiment, the class wrapped an ice cube in a piece of foil.';
  const page = makePage('First sentence.\n' + line + '\nLast sentence.');
  const second = makePage('There is no metal here.');
  second.title = 'Foil';
  const hits = searchBook('foil', [page, second]);
  assert.deepEqual(hits.map(hit => hit.index), [1, 0]);
  assert.equal(hits[1].snippet, line);
  const { start, end } = hits[1].script.range;
  assert.equal(page.script.slice(start, end), line);
  assert.equal(searchBook('experimnet', [page])[0].snippet, line);
  assert.equal(searchBook('unrelated', [page]).length, 0);
});

test('caption search respects locale edits, filters by source and returns the exact playback point', () => {
  const page = makePage('Wool keeps the ice frozen.');
  page.settings = { ...settings, captionLocale: 'en-GB' };
  page.record = { cues: [
    { text: 'A\nnew idea.', start: 1.5 }, { text: 'Wool.', edits: { 'en-GB': 'Wool or aluminium?' }, start: 6.75 }
  ] };
  assert.deepEqual(searchBook('aluminium', [page], 'scripts'), []);
  const [hit] = searchBook('aluminium', [page], 'captions');
  assert.deepEqual(hit.caption, { mode: 'record', position: 1, time: 6.75 });
  assert.equal(hit.script, undefined);
  const all = searchBook('wool', [page]);
  assert.equal(all.length, 1);
  assert.ok(all[0].script && all[0].caption);
});

test('review detects invalid pauses and missing clips and never rewrites the script', () => {
  const page = makePage('[pause 9s]\n[Alex:] Hello {WHS(double you, aitch, ess)}.\n[sound-campus]');
  const saved = structuredClone(page);
  const review = reviewScript(page);
  assert.equal(review.words, 5); // Hello double you aitch ess
  assert.deepEqual(review.issues.map(i => page.script.slice(i.start, i.end)), ['[pause 9s]', '[sound-campus]']);
  assert.equal(review.seconds, undefined);
  assert.deepEqual(page, saved);
});

test('duration fitting counts written pauses and sounds as fixed time and respects speed limits', () => {
  const result = reviewScript(makePage('[pause 2s] One two three four five. [intro] [pause 2s]'));
  assert.equal(result.seconds, 9);
  assert.equal(durationTarget('Fit into 1.5 minutes'), 90);
  assert.equal(durationTarget('Make it 1 minute and 15 seconds'), 75);
  assert.equal(durationTarget('Fit this into 1:30'), 90);
  assert.equal(durationTarget('Make it 30s'), 30);
  assert.equal(fitNarration(result, 8).best.speed, 2);
  assert.equal(fitNarration(result, 7).best, undefined);
  assert.equal(fitNarration(result, 25).slowest.seconds, 11);
  assert.equal(settings.speed, '1');
});

test('suggested time fits the page, including long scripts and fixed clips', () => {
  const long = reviewScript(makePage('[intro] ' + 'One two three four five. '.repeat(45)));
  const target = suggestedDuration(long);
  assert.ok(target > 60 && target < long.seconds);
  assert.equal(durationTarget('Fit this into ' + timeLabel(target)), target);
  assert.ok(fitNarration(long, target).best);
  assert.equal(suggestedDuration(reviewScript(makePage('[intro] Yes.'))), null);
});

test('pacing advice uses speaker changes and density and highlights duplicate assignments', () => {
  const page = makePage('[A:] Ready?\n[B:] Yes!\n[A:] Let us begin.');
  page.source = 'dialogue';
  page.conversation.speakers = { A: speakerSettings('xs_a', settings), B: speakerSettings('xs_a', settings) };
  const review = reviewScript(page);
  assert.equal(review.recommendation.style, 'lively');
  assert.ok(review.issues.some(issue => issue.voices));
  assert.equal(reviewScript(makePage('There are 43 samples. We need 24 more.')).recommendation.style, 'measured');
  assert.equal(reviewScript(makePage('[pause 2s]\n[pause 2s]')).words, 0);
});

test('audiobook checks the actual publish track, missing cues and deliberate skips', () => {
  const voice = { blob: new Blob(), cues: [{ text: 'Narration' }], duration: 7 };
  const record = { blob: new Blob(), cues: [], duration: 6 };
  const page = { ...makePage('Test'), voice, record };
  const rows = chapterReview([page, { ...page, chapterTrack: 'record' },
    { ...page, chapterTrack: 'skip' }, makePage('Missing'), { ...page, voice: { ...voice, cues: [{ text: ' ' }] } }]);
  assert.deepEqual(rows.map(row => row.state), ['ready', 'captions', 'skipped', 'audio', 'captions']);
  assert.equal(rows[1].duration, 6);
  assert.equal(rows[2].duration, undefined);
});
