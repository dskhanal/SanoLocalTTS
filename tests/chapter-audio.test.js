import assert from 'node:assert/strict';
import test from 'node:test';
import { wavBlob } from '../src/audio.js';
import { chapterSource, joinChapters, selectNewChapterAudio } from '../src/project-chapters.js';

function page() {
  const tracks = ['voice', 'dialogue', 'record', 'matched'].map((name, index) => {
    const samples = new Float32Array(240).fill((index + 1) / 8);
    const rate = name === 'record' || name === 'matched' ? 48000 : 24000;
    return [name, { blob: wavBlob([samples], rate, samples.length),
      cues: [{ text: name, start: 0, end: samples.length / rate }] }];
  });
  return { title: 'Chapter', source: 'voice', chapterTrack: 'voice', script: 'Narration',
    conversation: { script: '[Maya:] Dialogue' }, settings: {}, ...Object.fromEntries(tracks) };
}

test('chapter WAV and captions follow each new take even after returning to an older editor', async () => {
  const chapter = page();
  for (const source of ['dialogue', 'matched', 'record', 'voice']) {
    selectNewChapterAudio(chapter, source);
    chapter.source = source === 'voice' ? 'dialogue' : 'voice';
    assert.equal(chapterSource(chapter), source);
    const { wav, cues } = await joinChapters({ pages: [chapter] });
    assert.deepEqual(await wav.arrayBuffer(), await chapter[source].blob.arrayBuffer());
    assert.equal(cues[0].text, source);
  }
});

test('a manual choice lasts until the next take and new takes leave explicitly skipped chapters out', () => {
  const chapter = page();
  selectNewChapterAudio(chapter, 'record');
  chapter.chapterTrack = 'dialogue';
  assert.equal(chapterSource(chapter), 'dialogue');
  selectNewChapterAudio(chapter, 'voice');
  assert.equal(chapterSource(chapter), 'voice');
  chapter.chapterTrack = 'skip';
  selectNewChapterAudio(chapter, 'dialogue');
  assert.equal(chapterSource(chapter), 'skip');
});

test('the first take in an empty chapter is included without changing another chapter', () => {
  const empty = { source: 'voice' };
  const other = page();
  assert.equal(chapterSource(empty), 'skip');
  empty.record = other.record;
  selectNewChapterAudio(empty, 'record');
  assert.equal(chapterSource(empty), 'record');
  assert.equal(chapterSource(other), 'voice');
});
