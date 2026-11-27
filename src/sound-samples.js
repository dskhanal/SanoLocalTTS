import { applySpaceEffects, markedEffects, validSpaceEffects } from './space-effects.js';

export const soundSamples = {
  intro: { url: new URL('./samples/intro.wav', import.meta.url).href, duration: 3 },
  outro: { url: new URL('./samples/outro.wav', import.meta.url).href, duration: 3 },
  thunder: { url: new URL('./samples/thunder.wav', import.meta.url).href, duration: 4 },
  whistle: { url: new URL('./samples/whistle.wav', import.meta.url).href, duration: 1.5 }
};

export function retiredSample(name) {
  return name === 'claps' || name === 'drumroll';
}

export function customSoundName(name) {
  // Older projects can carry their own uploaded clips under these former sample names.
  return retiredSample(name) || /^sound-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
}

export const defaultSoundMix = Object.freeze({ volume: 100, fadeIn: true, fadeOut: true });

export function validSoundMix(mix) {
  return mix && validSpaceEffects(mix) && Number.isInteger(mix.volume) && mix.volume >= 0 && mix.volume <= 200 &&
    typeof mix.fadeIn === 'boolean' && typeof mix.fadeOut === 'boolean';
}

// Both built-ins and uploaded clips use the studio's 24 kHz mono PCM WAV format.
export function soundLoader(uploads = {}, mixes = {}) {
  const clips = new Map();
  return async (name, switches) => {
    const mix = mixes[name] ?? defaultSoundMix;
    const effects = markedEffects(mix, switches);
    const key = [name, effects.echo, effects.reverb, effects.saturation, effects.pauseNoise,
      effects.filter, effects.highPassHz, effects.lowPassHz].join('/');
    if (!clips.has(key)) {
      let blob = uploads[name]?.blob;
      if (!blob) {
        if (retiredSample(name)) throw new Error('[' + name + '] is no longer a built-in sample. Remove its marker or replace it with another cue.');
        if (!Object.hasOwn(soundSamples, name)) throw new Error('Upload a clip for [' + name + '] or choose another sound cue.');
        const response = await fetch(soundSamples[name].url);
        if (!response.ok) throw new Error('Could not load the [' + name + '] sample.');
        blob = await response.blob();
      }
      const pcm = new Int16Array(await blob.arrayBuffer(), 44);
      const { volume, fadeIn, fadeOut } = mix;
      const gain = volume / 100;
      // Use 10% of the clip at either edge, up to half a second at 24 kHz.
      const fadeFrames = Math.max(1, Math.min(12000, Math.round(pcm.length * 0.1)));
      const samples = applySpaceEffects(Float32Array.from(pcm, value => value / 32768), 24000, effects);
      clips.set(key, samples.map((value, i) => {
        const envelope = Math.min(1, fadeIn ? i / fadeFrames : 1, fadeOut ? (pcm.length - 1 - i) / fadeFrames : 1);
        return Math.max(-1, Math.min(1, value * gain * envelope));
      }));
    }
    return clips.get(key);
  };
}
