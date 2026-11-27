// Creative voice bands in Hz. A zero cutoff bypasses that stage.
const bands = {
  phone: [300, 3400],
  'walkie-talkie': [550, 2400],
  intercom: [180, 5000]
};

export const filterChoices = [
  ['off', 'Off'], ['phone', 'Phone call'], ['walkie-talkie', 'Walkie-talkie'],
  ['intercom', 'Intercom'], ['high-pass', 'High-pass'], ['low-pass', 'Low-pass'],
  ['echo', 'Echo'], ['reverb', 'Reverb']
];
export const filterStrengths = { light: 0.25, medium: 0.5, strong: 1 };
export const hasFilterStrength = mode => mode === 'echo' || mode === 'reverb';
export const highPassChoices = [40, 80, 150, 300, 550, 1000, 2000];
export const lowPassChoices = [500, 1000, 2000, 3400, 4500, 6000, 8000, 10000];

export function validFilter({ filter = 'off', filterStrength = filterStrengths.medium, highPassHz = 150, lowPassHz = 4500 }) {
  return filterChoices.some(([id]) => id === filter) && Object.values(filterStrengths).includes(filterStrength) && highPassChoices.includes(highPassHz) && lowPassChoices.includes(lowPassHz);
}

// Second-order Butterworth section, with unity gain in the passband.
function filterSection(samples, rate, cutoff, highPass) {
  const angle = 2 * Math.PI * Math.min(cutoff, rate * 0.49) / rate;
  const cos = Math.cos(angle);
  const alpha = Math.sin(angle) / Math.SQRT2;
  const a0 = 1 + alpha;
  const b0 = (highPass ? 1 + cos : 1 - cos) / (2 * a0);
  const b1 = (highPass ? -2 : 2) * b0;
  const a1 = -2 * cos / a0, a2 = (1 - alpha) / a0;
  let z1 = 0, z2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i], y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b0 * x - a2 * y;
    samples[i] = y;
  }
}

export function filterAudio(samples, rate, { filter = 'off', highPassHz = 150, lowPassHz = 4500 }) {
  if (filter === 'off' || hasFilterStrength(filter)) return samples;
  const [high, low] = bands[filter] ?? [filter === 'high-pass' ? highPassHz : 0, filter === 'low-pass' ? lowPassHz : 0];
  const output = samples.slice();
  if (high) filterSection(output, rate, high, true);
  if (low) filterSection(output, rate, low, false);
  return output;
}
