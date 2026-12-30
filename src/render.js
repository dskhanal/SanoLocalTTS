import { applySpaceEffects, markedEffects } from './space-effects.js';
import { narrationBuffer } from './narration-buffer.js';
import { applyExpression, fitDuration, softenSpeechEdges } from './voice-effects.js';
import { performanceFor, paceSpeech, spacingFrames } from './speech-pacing.js';
import { soundLoader } from './sound-samples.js';
import { scriptCaption, scriptParts, sentencePhrases, wavBlob, waveform } from './audio.js';
import { phraseSpeed, shapeVolume, varyPhrases } from './script-delivery.js';

import { resample } from './resample.js';

export async function renderMatched(loadEngine, settings, progress) {
  const { voice, cues, preview, speed = 1, pitch = 0, variation } = settings;
  // Plan variation against the full transcript so the preview gets the same word repeats and accents.
  const loadSound = soundLoader(settings.sounds, settings.soundMixes);
  const groups = cues.map((cue, index) => scriptParts(cue.text, true).flatMap(part =>
    part.sound ? [part] : Array.from(sentencePhrases(part.text, { validateWords: !preview || index === 0 }),
      sentence => sentence.map((text, i) => ({ ...part, text, sentenceEnd: i === sentence.length - 1 }))).flat()
  ));
  varyPhrases(groups.flat().filter(part => part.text), cues.map(cue => cue.text).join('\n'), variation);
  const outputCues = [];
  const breathRanges = [];
  let lastSpeechFrame = 0;
  // Recordings are stored at 48 kHz. Use absolute frame offsets to avoid drift.
  const rate = 48000;
  const first = cues[0];
  const previewFrames = Math.round(first.end * rate) - Math.round(first.start * rate);
  const duration = preview ? previewFrames / rate : settings.duration;
  const renderCues = preview ? [{ ...first, start: 0, end: duration }] : cues;
  const timeline = new Float32Array(Math.round(duration * rate));
  let engine;
  let previousEnd = 0;
  for (const [index, cue] of renderCues.entries()) {
    const start = Math.round(cue.start * rate);
    const end = Math.min(timeline.length, Math.round(cue.end * rate));
    if (!(start >= previousEnd && end > start)) throw new Error('Invalid timing for caption ' + (index + 1) + '.');
    previousEnd = end;
    progress(preview ? 'Generating first caption preview…' : 'Matching recording timing…', index, renderCues.length, 'captions');
    const parts = [];
    let speechFrames = 0, soundFrames = 0;
    for (const phrase of groups[index]) {
      if (phrase.sound) {
        const samples = resample(await loadSound(phrase.sound, phrase.effects), 24000, rate);
        soundFrames += samples.length;
        parts.push({ samples, sound: true });
        continue;
      }
      const performance = performanceFor(phrase, settings, settings.pacing);
      const { profile } = performance;
      engine ??= await loadEngine(voice);
      const audio = await engine.generate(phrase.text, { voice, xsano: settings.xsano, speed: phraseSpeed(speed * profile.pace, phrase) });
      if (!audio.audio.length) throw new Error('No speech returned for caption ' + (index + 1) + '.');
      const voiced = applyExpression(audio.audio, audio.sampling_rate, profile, pitch);
      const paced = paceSpeech(voiced, audio.sampling_rate, performance, true);
      const samples = softenSpeechEdges(resample(shapeVolume(paced.samples, phrase.swell), audio.sampling_rate, rate), rate);
      parts.push({ samples, effects: phrase.effects, sentenceEnd: phrase.sentenceEnd });
      speechFrames += samples.length;
    }
    if (!parts.length) throw new Error('Enter text for caption ' + (index + 1) + '.');
    const available = end - start - soundFrames;
    if (available < 0 || (speechFrames && !available)) {
      throw new Error('The sound clips fill caption ' + (index + 1) + '. Choose a shorter clip or remove a marker.');
    }
    if (soundFrames && speechFrames > 4 * available) {
      throw new Error('Caption ' + (index + 1) + ' would need speech faster than 4× to fit. Shorten the clip or the caption text.');
    }
    // Fit each sentence as a unit and keep its actual playback range separate from the caption slot.
    let cursor = start, consumed = 0, fittedFrames = 0;
    for (let i = 0; i < parts.length;) {
      const part = parts[i++];
      let samples = part.samples;
      if (!part.sound && speechFrames > available) {
        const first = i - 1;
        let run = samples.length;
        while (!parts[i - 1].sentenceEnd && i < parts.length && !parts[i].sound) run += parts[i++].samples.length;
        if (i > first + 1) {
          samples = new Float32Array(run);
          let offset = 0;
          for (const phrase of parts.slice(first, i)) {
            samples.set(phrase.samples, offset);
            offset += phrase.samples.length;
          }
        }
        consumed += run;
        const target = Math.round(consumed * available / speechFrames);
        if (target === fittedFrames) throw new Error('Choose a shorter sound clip to leave room for speech in caption ' + (index + 1) + '.');
        samples = softenSpeechEdges(fitDuration(samples, rate, target - fittedFrames), rate);
        fittedFrames = target;
      }
      if (parts[i - 1].sentenceEnd) breathRanges.push({ start: cursor / rate, end: (cursor + samples.length) / rate });
      if (!part.sound) samples = applySpaceEffects(samples, rate, markedEffects(settings, part.effects));
      timeline.set(samples, cursor);
      cursor += samples.length;
    }
    lastSpeechFrame = cursor;
    outputCues.push({ ...cue, text: variation?.repeat ? groups[index].map(part => part.caption ?? part.text ?? '[' + part.sound + ']').join(' ') : scriptCaption(cue.text) });
  }
  progress('Finishing audio…', renderCues.length, renderCues.length, 'captions');
  applyGainAndFades(timeline, rate, Math.round(renderCues[0].start * rate), lastSpeechFrame, settings);
  return { blob: wavBlob([timeline], rate, timeline.length), peaks: waveform([timeline], timeline.length), duration, rate, cues: outputCues, breathRanges };
}

export async function renderNarration(loadEngine, plan, settings, progress) {
  const longScript = !settings.preview && settings.text?.length > 6000;
  const buffer = narrationBuffer(longScript);
  try {
    const cues = [];
    const total = plan.filter(part => !('pause' in part)).length;
    const unit = plan.some(part => part.sound) ? 'segments' : 'phrases';
    const label = settings.speakers ? 'Generating dialogue…' : 'Generating narration…';
    const fixedRate = settings.speakers || plan.some(part => part.sound) ? 24000 : 0;
    const loadSound = soundLoader(settings.sounds, settings.soundMixes);
    let rate = fixedRate, completed = 0, pendingPause = 0, previous;

    async function appendPause() {
      if (pendingPause) await buffer.append(Math.round(pendingPause * rate));
      pendingPause = 0;
    }

    for (const part of plan) {
      if ('pause' in part) {
        previous = undefined;
        pendingPause += part.pause;
        continue;
      }
      progress(label, completed, total, unit);
      let samples, caption;
      if (part.sound) {
        previous = undefined;
        samples = await loadSound(part.sound, part.effects);
        caption = '[' + part.sound + ']';
      } else {
        const voiceSettings = part.speakerSettings ?? settings;
        const { voice, speed, pitch = 0 } = voiceSettings;
        const performance = performanceFor(part, voiceSettings, part.title ? undefined : settings.pacing);
        const { profile, kind } = performance;
        const engine = await loadEngine(voice);
        const audio = await engine.generate(part.text, { voice, xsano: voiceSettings.xsano, speed: phraseSpeed(speed * profile.pace, part) });
        if (!audio.audio.length) throw new Error('The voice engine returned an empty phrase.');
        rate = fixedRate || audio.sampling_rate;
        const voiced = applyExpression(resample(audio.audio, audio.sampling_rate, rate), rate, profile, pitch);
        const effects = markedEffects(voiceSettings, part.effects);
        const paced = paceSpeech(voiced, rate, performance, effects.echo || effects.reverb);
        samples = applySpaceEffects(softenSpeechEdges(shapeVolume(paced.samples, part.swell), rate), rate, effects);
        if (kind) {
          const entry = { speaker: part.speaker, kind, quiet: paced.head };
          const exit = { speaker: part.speaker, kind, quiet: effects.echo || effects.reverb ? 0 : paced.tail };
          const gap = spacingFrames(previous, entry, settings.pacing, rate);
          if (gap) await buffer.append(gap);
          // The line editor needs the measured joins, including in cached previews.
          if (part.speaker) part.timing = { entry, exit, gap };
          previous = part.breathEnd ? exit : undefined;
        } else previous = undefined;
        caption = (part.speaker ? '[' + part.speaker + ':] ' : '') + (part.caption ?? part.text);
      }
      await appendPause();
      const start = buffer.frames / rate;
      await buffer.append(samples.length, samples);
      const cue = { start, end: buffer.frames / rate, text: caption };
      if (!settings.speakers) cue.breathEnd = Boolean(part.breathEnd);
      cues.push(cue);
      completed++;
    }
    await appendPause();
    progress('Finishing the WAV…', completed, total, unit);
    const first = settings.lineFade?.first ?? Math.round((cues[0]?.start ?? 0) * rate);
    const last = settings.lineFade?.tail != null ? buffer.frames + settings.lineFade.tail : Math.round((cues.at(-1)?.end ?? 0) * rate);
    const track = await buffer.finish(rate, (samples, offset) => applyGainAndFades(samples, rate, first, last, settings, offset));
    return { ...track, rate, cues };
  } finally {
    buffer.close();
  }
}

function applyGainAndFades(samples, rate, firstSpeech, lastSpeech, { volume = 100, fadeIn = 0, fadeOut = 0 }, frame = 0) {
  if (volume === 100 && !fadeIn && !fadeOut) return;
  const gain = volume / 100;
  for (let i = 0; i < samples.length; i++, frame++) {
    const attack = fadeIn ? Math.max(0, frame - firstSpeech) / (fadeIn * rate) : 1;
    const release = fadeOut ? Math.max(0, lastSpeech - 1 - frame) / (fadeOut * rate) : 1;
    const sample = samples[i] * gain * Math.min(1, attack, release);
    samples[i] = Math.max(-1, Math.min(1, sample));
  }
}
