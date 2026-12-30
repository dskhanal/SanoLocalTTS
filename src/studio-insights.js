import { scriptParts, spokenWordCount } from './audio.js';
import { captionText, soundOnly } from './caption-language.js';
import { dialoguePlan, dialogueWordCount, matchSpeakerLine } from './dialogue.js';
import { chapterSource, chapterTracks } from './project-chapters.js';
import { narrationPlan, narrationText } from './script-delivery.js';
import { soundSamples } from './sound-samples.js';
import { estimateSeconds } from './speech-pacing.js';

export function timeLabel(seconds) {
  const rounded = Math.round(seconds);
  return rounded < 60 ? rounded + ' sec' : Math.floor(rounded / 60) + ' min ' + rounded % 60 + ' sec';
}

export function durationTarget(text) {
  const clock = text.match(/\b(\d{1,4}):([0-5]\d)\b/);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const duration = text.toLowerCase().match(/\b(\d{1,4}(?:\.\d+)?)\s*-?\s*(minutes?|mins?|m|seconds?|secs?|s)\b/);
  if (!duration) return null;
  if (duration[2].startsWith('s')) return Number(duration[1]);
  const tail = text.slice(duration.index + duration[0].length);
  const seconds = tail.match(/^\s*(?:and\s+)?(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b/i);
  return Number(duration[1]) * 60 + Number(seconds?.[1] ?? 0);
}

// Offer a realistic, slightly shorter target, even when a long intro or
// written pauses account for most of this page's running time.
export function suggestedDuration({ dialogue, seconds, plan, settings, sounds }) {
  if (dialogue || !seconds || settings.speed >= 2) return null;
  const speed = Math.min(2, Number(settings.speed) * 1.2);
  const target = Math.ceil(estimateSeconds(plan, { ...settings, speed }, sounds));
  return target < Math.round(seconds) ? target : null;
}

// Keep the same plan and the same 0.05× steps as the studio. Pauses, cues
// and each speaker's expression must stay in the estimate at every speed.
export function fitNarration(review, target) {
  const { plan, settings, sounds } = review;
  const durations = [];
  for (let step = 10; step <= 40; step++) {
    const speed = step / 20;
    const seconds = estimateSeconds(plan, { ...settings, speed }, sounds);
    durations.push({ speed, seconds });
  }
  const best = durations.find(choice => choice.seconds <= target);
  return { best, fastest: durations.at(-1), slowest: durations[0] };
}

function checkMarkers(text, sounds) {
  const issues = [];
  for (const part of text.matchAll(/\[[^\]\n]*\]/gu)) {
    const marker = part[0];
    if (matchSpeakerLine(marker)) continue;
    const token = scriptParts(marker)[0];
    let message;
    if (token?.pause !== undefined && (token.pause < 0.1 || token.pause > 5)) {
      message = 'Use a pause between 0.1 and 5 seconds.';
    } else if (token?.sound && !Object.hasOwn(sounds, token.sound) && !Object.hasOwn(soundSamples, token.sound)) {
      message = 'This clip is missing. Upload it under Music and sound effects.';
    } else if (token?.text && /^\[(?:pause|filter|echo|reverb|saturation|emotion|sound[- ])/i.test(marker)) {
      message = 'The studio may read this marker aloud. Check the spelling and value.';
    }
    if (message) issues.push({ title: marker, body: message, start: part.index, end: part.index + marker.length });
  }
  return issues;
}

export function reviewScript(page) {
  const dialogue = page.source === 'dialogue';
  const text = dialogue ? page.conversation.script : page.script;
  const settings = dialogue ? { ...page.settings, pacing: page.conversation.pacing } : page.settings;
  const sounds = page.sounds ?? {};
  const words = dialogue ? dialogueWordCount(text) : spokenWordCount(narrationText(text));
  const issues = checkMarkers(text, sounds);
  const result = { dialogue, text, settings, sounds, words, issues };
  if (!words) return result;
  try {
    const plan = dialogue
      ? dialoguePlan(text, page.conversation.speakers, settings.variation)
      : narrationPlan(narrationText(text), false, settings.variation);
    if (plan.some(p => p.sound && !Object.hasOwn(sounds, p.sound) && !Object.hasOwn(soundSamples, p.sound))) return result;
    result.plan = plan;
    result.seconds = estimateSeconds(plan, settings, sounds);
    result.pause = plan.reduce((sum, part) => sum + (part.pause ?? 0), 0);
    const speech = plan.filter(p => p.text);
    const turns = speech.filter((p, i) => i && p.speaker !== speech[i - 1].speaker).length;
    const questions = speech.filter(p => p.text.includes('?')).length;
    const numbers = speech.filter(p => /\d/.test(p.text)).length;
    const long = speech.filter(p => p.text.trim().split(/\s+/).length >= 18).length;
    let style = 'natural', reason = 'A gentle change of pace gives each sentence room to breathe.';
    if (numbers >= 2 || long || (numbers && speech.length === 1)) {
      style = 'measured';
      reason = long ? 'Long explanations benefit from a little more space between phrases.'
        : 'Slowing down gives listeners time to take in the numbers.';
    } else if (turns >= 2 && questions && words / speech.length <= 12) {
      style = 'lively';
      reason = 'Short turns and questions suit quick replies and a little extra emphasis.';
    } else if (turns) reason = 'Automatic speaker gaps leave more time after a question than before a quick reply.';
    else if (questions) reason = 'A small lift at the end of a question helps it stand out.';
    result.recommendation = { style, reason };
    if (dialogue && turns) {
      const seen = new Map();
      for (const [name, speaker] of Object.entries(page.conversation.speakers)) {
        if (seen.has(speaker.voice)) issues.push({ title: 'Shared voice', body: seen.get(speaker.voice) + ' and ' + name + ' use the same voice. Choose different voices if they should sound distinct.', voices: true });
        else seen.set(speaker.voice, name);
      }
    }
    if (!dialogue && settings.variation?.repeat) {
      issues.push({ title: 'Word repeats are on', body: 'Turn this off under Pacing and variation to hear each word exactly as written.', target: 'repeat-words' });
    }
  } catch (error) {
    if (!issues.length) issues.push({ title: 'Check the script', body: error.message });
  }
  return result;
}

// Use the same track and caption language as Download / Publish. A deliberate
// skip is not a missing recording, even if there is no audio on the page.
export function chapterReview(pages) {
  return pages.map((page, index) => {
    const source = chapterSource(page, false);
    const track = page[source];
    const locale = page.settings.captionLocale ?? 'original';
    const row = { index, title: page.title, source };
    if (source === 'skip') return { ...row, state: 'skipped', body: 'Skipped in chapter exports.' };
    if (!track) return { ...row, state: 'audio', body: 'No audio yet.' };
    const cues = track.cues ?? [];
    const blank = cues.some(cue => !soundOnly(cue, locale) && !captionText(cue, locale).trim());
    const summary = chapterTracks[source] + ' · ' + timeLabel(track.duration);
    const state = !cues.length || blank ? 'captions' : 'ready';
    const detail = blank ? 'empty caption' : !cues.length ? 'no captions' : cues.length + (cues.length === 1 ? ' caption' : ' captions');
    return { ...row, state, body: summary + ' · ' + detail, duration: track.duration };
  });
}
