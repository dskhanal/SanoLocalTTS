import { filterAudio, filterStrengths, hasFilterStrength, validFilter } from './audio-filters.js';
import { reducePauseNoise } from './noise-gate.js';

export function markedEffects(settings, switches) {
  const filter = switches?.filter ?? settings.filter;
  if (!switches && !hasFilterStrength(filter)) return settings;
  const mix = { ...settings, ...switches };
  if (hasFilterStrength(filter)) {
    mix[filter] = mix.filterStrength ?? filterStrengths.medium;
    mix.filter = 'off';
  }
  for (const effect of ['echo', 'reverb']) {
    if (switches?.[effect] !== undefined) {
      mix[effect] = switches[effect] ? (filter === effect ? mix.filterStrength : settings[effect]) || filterStrengths.medium : 0;
    }
  }
  return mix;
}

export function validSpaceEffects(settings) {
  const { echo = 0, reverb = 0, saturation = 'off', pauseNoise = 'off' } = settings;
  return validFilter(settings) && ['off', 'gate', 'expander'].includes(pauseNoise) && ['off', 'tape', 'tube'].includes(saturation) && [echo, reverb].every(amount => [0, 0.25, 0.5, 1].includes(amount));
}

// Average the nonlinear part of the transfer curve between adjacent samples.
// Leave the direct signal at its original phase and block DC in the tube's asymmetric component.
function saturate(samples, rate, mode) {
  const tube = mode === 'tube';
  const removeDc = 1 - Math.exp(-2 * Math.PI * 12 / rate);
  const output = new Float32Array(samples.length);
  let previous = samples[0], dc = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const square = x * x, lastSquare = previous * previous;
    const cubic = (x + previous) * (square + lastSquare) / 4;
    let shaped = x - (tube ? 0.10 : 0.18) * cubic;
    if (tube) {
      const quadratic = (square + x * previous + lastSquare) / 3;
      dc += removeDc * (quadratic - dc);
      shaped += 0.08 * (quadratic - dc);
    }
    output[i] = Math.max(-1, Math.min(1, shaped));
    previous = x;
  }
  return output;
}

// Mix within the original sample range so inserting a clip or replacing a line
// keeps its duration. All delays are specified in seconds, independent of voice rate.
export function applySpaceEffects(samples, rate, settings = {}) {
  const { echo = 0, reverb = 0, saturation = 'off', pauseNoise = 'off' } = settings;
  if (!samples.length) return samples;
  if (pauseNoise !== 'off') samples = reducePauseNoise(samples, rate, pauseNoise);
  if (saturation !== 'off') samples = saturate(samples, rate, saturation);
  samples = filterAudio(samples, rate, settings);
  if (!echo && !reverb) return samples;
  const output = new Float32Array(samples.length);
  const delay = Math.max(1, Math.round(rate * 0.19));
  const combs = reverb ? [0.0297, 0.0371, 0.0411, 0.0437].map(seconds => ({
    buffer: new Float32Array(Math.max(1, Math.round(seconds * rate))), index: 0, damped: 0
  })) : [];
  const diffusers = reverb ? [0.005, 0.0017].map(seconds => ({
    buffer: new Float32Array(Math.max(1, Math.round(seconds * rate))), index: 0
  })) : [];
  const damping = Math.exp(-2 * Math.PI * 3200 / rate);
  const release = Math.max(1, Math.round(rate * 0.012));
  for (let i = 0; i < samples.length; i++) {
    const dry = samples[i];
    let wet = 0;
    if (echo && i >= delay) {
      let repeat = samples[i - delay];
      if (i >= 2 * delay) repeat += 0.42 * samples[i - 2 * delay];
      if (i >= 3 * delay) repeat += 0.18 * samples[i - 3 * delay];
      wet += echo * 0.6 * repeat;
    }
    if (reverb) {
      let room = 0;
      for (const line of combs) {
        const reflection = line.buffer[line.index];
        line.damped += (1 - damping) * (reflection - line.damped);
        line.buffer[line.index] = dry + 0.74 * line.damped;
        line.index = (line.index + 1) % line.buffer.length;
        room += reflection * 0.25;
      }
      for (const line of diffusers) {
        const delayed = line.buffer[line.index];
        const scattered = delayed - 0.5 * room;
        line.buffer[line.index] = room + 0.5 * scattered;
        line.index = (line.index + 1) % line.buffer.length;
        room = scattered;
      }
      wet += reverb * 0.6 * room;
    }
    const mix = (dry + wet * Math.min(1, (samples.length - 1 - i) / release)) / (1 + 0.3 * echo + 0.4 * reverb);
    output[i] = Math.max(-1, Math.min(1, mix));
  }
  return output;
}
