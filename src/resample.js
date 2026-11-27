// Each supported pair of model and export rates repeats a small set of
// fractional positions (e.g. 160 phases from 22.05 to 24 kHz).
const kernels = new Map();
const radius = 24;
function kernelFor(from, to) {
  const key = from + '/' + to;
  if (kernels.has(key)) return kernels.get(key);
  let divisor = from, remainder = to;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  const phases = to / divisor;
  const cutoff = Math.min(1, to / from);
  const taps = [];
  for (let phase = 0; phase < phases; phase++) {
    const weights = new Float64Array(2 * radius);
    let sum = 0;
    for (let j = 0; j < weights.length; j++) {
      const distance = j - radius + 1 - phase / phases;
      const angle = Math.PI * distance / radius;
      const window = 0.42 + 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle);
      const sinc = distance === 0 ? cutoff : Math.sin(Math.PI * cutoff * distance) / (Math.PI * distance);
      weights[j] = window * sinc;
      sum += weights[j];
    }
    for (let j = 0; j < weights.length; j++) weights[j] /= sum;
    taps.push(weights);
  }
  const kernel = { phases, step: from / divisor, taps };
  kernels.set(key, kernel);
  return kernel;
}

export function resample(samples, from, to) {
  if (from === to || !samples.length) return samples;
  const { phases, step, taps } = kernelFor(from, to);
  const output = new Float32Array(Math.round(samples.length * to / from));
  for (let i = 0; i < output.length; i++) {
    const position = i * step;
    const first = Math.floor(position / phases) - radius + 1;
    const weights = taps[position % phases];
    let sum = 0;
    for (let j = 0; j < weights.length; j++) {
      const index = Math.max(0, Math.min(samples.length - 1, first + j));
      sum += samples[index] * weights[j];
    }
    output[i] = sum;
  }
  return output;
}
