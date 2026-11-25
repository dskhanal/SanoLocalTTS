import { applyExpression, fitDuration } from './voice-effects.js';
import { delivery } from './expression.js';
import { soundLoader } from './sound-samples.js';
import { scriptParts, splitScript, wavBlob, waveform } from './audio.js';
import { phraseSpeed, shapeVolume, varyPhrases } from './script-delivery.js';

// Dialogue may mix 22.05 kHz Piper speech with 24 kHz Kokoro speech.
function resample(samples, from, to) {
  if (from === to) return samples;
  const output = new Float32Array(Math.round(samples.length * to / from));
  for (let i = 0; i < output.length; i++) {
    const position = i * from / to;
    const left = Math.min(Math.floor(position), samples.length - 1);
    const right = Math.min(left + 1, samples.length - 1);
    output[i] = samples[left] + (samples[right] - samples[left]) * (position - left);
  }
  return output;
}

export async function renderMatched(loadEngine, settings, progress) {
  const { voice, cues, preview, speed = 1, pitch = 0, emotion, intensity, variation } = settings;
  const profile = delivery(emotion, intensity);
  // Plan variation against the full transcript so the preview gets the same word repeats and accents.
  const loadSound = soundLoader(settings.sounds, settings.soundMixes);
  const groups = cues.map((cue, index) => scriptParts(cue.text, true).flatMap(part =>
    part.sound ? [part] : splitScript(part.text, { validateWords: !preview || index === 0 }).map(text => ({ text }))
  ));
  varyPhrases(groups.flat().filter(part => part.text), cues.map(cue => cue.text).join('\n'), variation);
  const outputCues = [];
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
    progress(preview ? 'Generating first caption preview…' : 'Matching caption ' + (index + 1) + ' of ' + cues.length + '…');
    const parts = [];
    let speechFrames = 0, soundFrames = 0;
    for (const phrase of groups[index]) {
      if (phrase.sound) {
        const samples = resample(await loadSound(phrase.sound), 24000, rate);
        soundFrames += samples.length;
        parts.push({ samples, sound: true });
        continue;
      }
      engine ??= await loadEngine(voice);
      const audio = await engine.generate(phrase.text, { voice, speed: phraseSpeed(speed * profile.pace, phrase) });
      if (!audio.audio.length) throw new Error('No speech returned for caption ' + (index + 1) + '.');
      const voiced = applyExpression(audio.audio, audio.sampling_rate, profile, pitch);
      const samples = resample(shapeVolume(voiced, phrase.swell), audio.sampling_rate, rate);
      parts.push({ samples });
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
    // Stretch consecutive speech together, reserving each sound clip's full duration.
    let cursor = start, consumed = 0, fittedFrames = 0;
    for (let i = 0; i < parts.length;) {
      const part = parts[i++];
      let samples = part.samples;
      if (!part.sound && speechFrames > available) {
        const first = i - 1;
        let run = samples.length;
        while (i < parts.length && !parts[i].sound) run += parts[i++].samples.length;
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
        samples = fitDuration(samples, rate, target - fittedFrames);
        fittedFrames = target;
      }
      timeline.set(samples, cursor);
      cursor += samples.length;
    }
    lastSpeechFrame = cursor;
    outputCues.push({ ...cue, text: variation?.repeat ? groups[index].map(part => part.text ?? '[' + part.sound + ']').join(' ') : cue.text });
  }
  applyGainAndFades([timeline], rate, Math.round(renderCues[0].start * rate), lastSpeechFrame, settings);
  return { blob: wavBlob([timeline], rate, timeline.length), peaks: waveform([timeline], timeline.length), duration, cues: outputCues };
}

export async function renderNarration(loadEngine, plan, settings, progress) {
  const chunks = [];
  const cues = [];
  const phrases = plan.filter(part => part.text).length;
  let length = 0;
  const fixedRate = settings.speakers || plan.some(part => part.sound) ? 24000 : 0;
  const loadSound = soundLoader(settings.sounds, settings.soundMixes);
  let rate = fixedRate;
  let spoken = 0;
  let pendingPause = 0;

  function appendPause() {
    if (!pendingPause) return;
    const frames = Math.round(pendingPause * rate);
    chunks.push(new Float32Array(frames));
    length += frames;
    pendingPause = 0;
  }

  for (const part of plan) {
    if ('pause' in part) {
      pendingPause += part.pause;
      continue;
    }
    if (part.sound) {
      appendPause();
      const samples = await loadSound(part.sound);
      const start = length / rate;
      chunks.push(samples.slice());
      length += samples.length;
      cues.push({ start, end: length / rate, text: '[' + part.sound + ']' });
      continue;
    }
    progress('Generating narration · ' + (++spoken) + ' of ' + phrases + ' phrases');
    const { voice, speed, pitch = 0, emotion, intensity } = part.speakerSettings ?? settings;
    const profile = delivery(emotion, intensity);
    const engine = await loadEngine(voice);
    const audio = await engine.generate(part.text, { voice, speed: phraseSpeed(speed * profile.pace, part) });
    if (!audio.audio.length) throw new Error('The voice engine returned an empty phrase.');
    rate = fixedRate || audio.sampling_rate;
    appendPause();
    const start = length / rate;
    const samples = resample(audio.audio, audio.sampling_rate, rate);
    const voiced = applyExpression(samples, rate, profile, pitch);
    chunks.push(shapeVolume(voiced, part.swell));
    length += voiced.length;
    cues.push({ start, end: length / rate, text: part.speaker ? '[' + part.speaker + ':] ' + part.text : part.text });
  }
  appendPause();

  applyGainAndFades(chunks, rate, Math.round(cues[0].start * rate), Math.round(cues.at(-1).end * rate), settings);
  return { blob: wavBlob(chunks, rate, length), peaks: waveform(chunks, length), duration: length / rate, cues };
}

function applyGainAndFades(chunks, rate, firstSpeech, lastSpeech, { volume = 100, fadeIn = 0, fadeOut = 0 }) {
  if (volume === 100 && !fadeIn && !fadeOut) return;
  const gain = volume / 100;
  let frame = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++, frame++) {
      const attack = fadeIn ? Math.max(0, frame - firstSpeech) / (fadeIn * rate) : 1;
      const release = fadeOut ? Math.max(0, lastSpeech - 1 - frame) / (fadeOut * rate) : 1;
      const sample = chunk[i] * gain * Math.min(1, attack, release);
      chunk[i] = Math.max(-1, Math.min(1, sample));
    }
  }
}
