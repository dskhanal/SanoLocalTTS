import test from 'node:test';
import assert from 'node:assert/strict';
import { dialoguePlan, firstExchange, speakerSettings } from '../src/dialogue.js';
import { dialogueLines, spliceDialogueLine } from '../src/dialogue-takes.js';
import { renderMatched, renderNarration } from '../src/render.js';
import { narrationPlan } from '../src/script-delivery.js';
import { paceSpeech, performanceFor, spacingFrames } from '../src/speech-pacing.js';
import { validate } from '../src/xsano/core.mjs';
import { openProject } from '../src/project-file.js';

const rate = 24000;
const defaults = { voice: 'xs_a', pitch: 0, emotion: 'Neutral', speed: 1, intensity: 70 };
const speakers = { Alex: speakerSettings('xs_a', defaults), Sam: speakerSettings('xs_b', defaults) };
const natural = { style: 'natural', strength: 100, turns: 'auto' };
const frames = time => Math.round(time * rate);
const noop = () => {};

// The fake voices have identical 20 ms lead and 40 ms tail silence. Timing
// assertions can distinguish the model's own silence from inserted silence.
const audio = Float32Array.from({ length: 12000 }, (_, i) =>
  i < 480 || i >= 11040 ? 0 : Math.sin(2 * Math.PI * 200 * i / rate) * 0.4);
const engine = (calls = []) => async () => ({ generate(text, options) {
  calls.push({ text, ...options });
  return { audio: audio.slice(), sampling_rate: rate };
} });
async function render(text, pacing = natural, calls = []) {
  const plan = dialoguePlan(text, speakers, undefined, undefined, true);
  const track = await renderNarration(engine(calls), plan, { text, speakers, pacing }, noop);
  track.lines = dialogueLines(text, plan, track.cues, track.duration, true);
  assert.ok(track.lines);
  return track;
}

test('legacy Conversation is retired and zero strength is identical to Original', async () => {
  assert.equal(validate({ delivery: 'conversation' }).delivery, 'standard');
  assert.equal(validate().delivery, 'standard');
  assert.equal(validate({ delivery: 'tidy' }).delivery, 'tidy');
  const script = '[Alex:] A question?\n[Sam:] Absolutely!';
  const original = await render(script, { style: 'original', strength: 100 });
  const zero = await render(script, { style: 'lively', strength: 0 });
  assert.deepEqual(original.cues, zero.cues);
  assert.deepEqual(await original.blob.arrayBuffer(), await zero.blob.arrayBuffer());
  assert.equal(original.duration, 1);
});

test('only delivery changes, including with a pronunciation override and manual emotion', async () => {
  const calls = [];
  const text = '[Alex:] Can we start?\n[Sam:] Yes!\n[Alex:] Remember {WHS(double you, aitch, ess)}.\n[Sam:] [emotion calm 50%]Take a breath.[emotion off]';
  const track = await render(text, natural, calls);
  assert.deepEqual(calls.map(c => c.text), ['Can we start?', 'Yes!', 'Remember double you, aitch, ess.', 'Take a breath.']);
  assert.deepEqual(track.cues.map(c => c.text), ['[Alex:] Can we start?', '[Sam:] Yes!', '[Alex:] Remember WHS.', '[Sam:] Take a breath.']);
  assert.ok(calls[1].speed > 1 && calls[2].speed < 1);
  assert.equal(calls[3].speed, Math.sqrt(0.86));
  assert.equal(track.lines[1].gap, frames(0.14 - 0.06));
  assert.ok(track.lines[2].gap > track.lines[1].gap);
});

test('dialogue never picks up the word repeat checkbox from narration', () => {
  const text = '[Alex:] Tell me how the experiment works.\n[Sam:] We can start with a simple question.';
  const variation = { repeat: true, volume: 'off', seed: 1, slow: false };
  const plan = dialoguePlan(text, speakers, variation);
  assert.deepEqual(plan.map(p => p.text), ['Tell me how the experiment works.', 'We can start with a simple question.']);
  assert.equal(variation.repeat, true);
});

test('trimming protects quiet consonants, internal silence and effect tails', () => {
  const samples = new Float32Array(rate);
  samples.fill(0.002, frames(0.2), frames(0.3));
  samples.fill(0.3, frames(0.3), frames(0.4));
  samples.fill(0.002, frames(0.6), frames(0.7));
  const performance = { weight: 1 };
  const paced = paceSpeech(samples, rate, performance);
  assert.equal(paced.head, frames(0.04));
  assert.equal(paced.tail, frames(0.075));
  assert.deepEqual(paced.samples, samples.slice(frames(0.16), frames(0.775)));
  assert.deepEqual(paceSpeech(samples, rate, performance, true).samples, samples.slice(frames(0.16)));
});

test('explicit pauses and inline markers never acquire an automatic gap', async () => {
  const text = '[pause 2s]\n[Alex:] Are [filter phone]you[filter off] there?\n[pause 0.4s]\n[Sam:] Yes. [pause 0.2s] Absolutely.\n[pause 2s]';
  const track = await render(text);
  assert.equal(firstExchange(text), text.split('\n').slice(1, 4).join('\n'));
  assert.equal(track.cues[0].start, 2);
  assert.deepEqual(track.cues.slice(1).map((c, i) => frames(c.start) - frames(track.cues[i].end)), [0, 0, 9600, 4800]);
  assert.equal(track.duration - track.cues.at(-1).end, 2);
  assert.equal(firstExchange('[Alex:] One.\n[Alex:] Two.'), '');
});

test('style strength changes speech timing and speaker gap only affects turn changes', () => {
  const text = { text: 'How does it work?' };
  const quick = { ...natural, turns: 'quick' }, relaxed = { ...natural, turns: 'relaxed' };
  const a = { speaker: 'Alex', kind: 'question', quiet: 0 }, b = { speaker: 'Sam', kind: 'reply', quiet: 0 };
  assert.ok(spacingFrames(a, b, quick, rate) < spacingFrames(a, b, relaxed, rate));
  assert.equal(spacingFrames(a, a, quick, rate), spacingFrames(a, a, relaxed, rate));
  assert.equal(spacingFrames(a, { ...b, quiet: 12000 }, natural, rate), 0);
  const speeds = ['measured', 'natural', 'lively'].map(style => performanceFor(text, defaults, { ...natural, style }).profile.pace);
  assert.ok(speeds[0] < speeds[1] && speeds[1] < speeds[2]);
  const shaped = paceSpeech(audio, rate, performanceFor(text, defaults, natural)).samples;
  assert.equal(shaped.length, audio.length);
  assert.ok(shaped.every(Number.isFinite));
  assert.notDeepEqual(shaped, audio);
  assert.deepEqual(shaped.slice(-960), audio.slice(-960));
});

test('insert, replace and remove recalculate both adjacent joins like a full render', async () => {
  let rows = ['[Alex:] Really?', '[Sam:] Sure!', '[Alex:] I get it.'];
  let current = await render(rows.join('\n'));
  for (const [operation, index, text] of [
    ['replace', 1, '[Sam:] Because we need 4 cups.'], ['insert', 1, '[Alex:] Can we check?'],
    ['insert', 2, '[pause 0.5s]'], ['remove', 2], ['remove', 0], ['remove', 1], ['insert', 0, '[Sam:] Okay.']
  ]) {
    const take = text ? await render(text) : null;
    current = await spliceDialogueLine(current, index, text, take, operation, natural);
    rows.splice(index, operation === 'insert' ? 0 : 1, ...(text ? [text] : []));
    const full = await render(rows.join('\n'));
    assert.deepEqual(current.cues, full.cues);
    assert.deepEqual(current.lines.map(l => l.frames), full.lines.map(l => l.frames));
    assert.deepEqual(await current.blob.arrayBuffer(), await full.blob.arrayBuffer());
  }
});

test('narration has timed sentence gaps and matching a recording keeps the original cue slots', async () => {
  const text = 'Is this working? Yes!';
  const narrated = await renderNarration(engine(), narrationPlan(text), { ...defaults, pacing: natural }, noop);
  assert.ok(narrated.cues[1].start > narrated.cues[0].end);
  const cues = [{ text: 'Is this working?', start: 0.25, end: 1.15 }, { text: 'Yes!', start: 1.3, end: 2.1 }];
  const matched = await renderMatched(engine(), { ...defaults, cues, duration: 3, pacing: natural }, noop);
  assert.deepEqual(matched.cues, cues);
  assert.equal(matched.duration, 3);
});

test('an audiobook can reopen timed lines and rejects invalid gaps', async () => {
  const script = '[Alex:] Is this working?\n[Sam:] Yes!';
  const { cues, lines, blob } = await render(script);
  const page = { title: 'Check', source: 'dialogue', mode: 'dialogue', settings: defaults, script,
    conversation: { script, speakers, pacing: natural }, sounds: {}, voice: null, record: null, matched: null,
    dialogue: { name: 'take', asset: 0, cues, lines }, recorder: { original: null } };
  const file = { text: async () => JSON.stringify({ format: 'open-local-tts-project', version: 7, activePage: 0,
    name: 'Test', pages: [page], audio: [Buffer.from(await blob.arrayBuffer()).toString('base64')] }) };
  const saved = await openProject(file, () => true);
  assert.deepEqual(saved.pages[0].conversation.pacing, natural);
  assert.deepEqual(saved.pages[0].dialogue.lines, lines);
  page.dialogue.cues = [];
  const cleared = await openProject(file, () => true);
  assert.deepEqual(cleared.pages[0].dialogue.lines, lines);
  lines[1].gap = -1;
  await assert.rejects(openProject(file, () => true), /speaker gap/);
});
