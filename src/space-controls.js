import { filterChoices, filterStrengths, hasFilterStrength, highPassChoices, lowPassChoices } from './audio-filters.js';

export function spaceControls(container, suffix = '', cleanup = container) {
  const controls = {};
  const strengths = Object.entries(filterStrengths).map(([name, amount]) => [amount, name[0].toUpperCase() + name.slice(1)]);
  let legacyEcho = 0, legacyReverb = 0;
  const modes = [['off', 'Off'], ['tape', 'Tape'], ['tube', 'Tube']];
  const noiseModes = [['off', 'Off'], ['expander', 'Expander · reduce'], ['gate', 'Gate · mute']];
  const frequencies = choices => choices.map(hz => [hz, hz + ' Hz']);
  for (const [key, title, options] of [['saturation', 'Subtle saturation', modes], ['pauseNoise', 'Noise gate / expander', noiseModes],
    ['filter', 'Filter', filterChoices], ['filterStrength', 'Filter strength', strengths], ['highPassHz', 'High-pass cutoff', frequencies(highPassChoices)],
    ['lowPassHz', 'Low-pass cutoff', frequencies(lowPassChoices)]]) {
    const label = document.createElement('label');
    label.textContent = title;
    const select = document.createElement('select');
    select.dataset.setting = key;
    select.setAttribute('aria-label', title + suffix);
    for (const [amount, text] of options) {
      select.add(new Option(text, amount));
    }
    label.append(select);
    if (key === 'pauseNoise' && cleanup !== container) cleanup.prepend(label);
    else container.append(label);
    controls[key] = select;
  }
  function showFilterOptions() {
    controls.filterStrength.parentElement.hidden = !hasFilterStrength(controls.filter.value);
    controls.highPassHz.parentElement.hidden = controls.filter.value !== 'high-pass';
    controls.lowPassHz.parentElement.hidden = controls.filter.value !== 'low-pass';
  }
  controls.filter.onchange = () => {
    legacyEcho = legacyReverb = 0;
    showFilterOptions();
  };
  controls.filterStrength.value = filterStrengths.medium;
  controls.highPassHz.value = 150;
  controls.lowPassHz.value = 4500;
  showFilterOptions();
  return {
    settings: () => ({ echo: legacyEcho, reverb: legacyReverb, saturation: controls.saturation.value, pauseNoise: controls.pauseNoise.value,
      filter: controls.filter.value, filterStrength: Number(controls.filterStrength.value), highPassHz: Number(controls.highPassHz.value), lowPassHz: Number(controls.lowPassHz.value) }),
    restore({ echo = 0, reverb = 0, saturation = 'off', pauseNoise = 'off', filter = 'off', filterStrength = filterStrengths.medium, highPassHz = 150, lowPassHz = 4500 }) {
      // Older projects could combine two spatial effects with a frequency filter.
      legacyEcho = echo;
      legacyReverb = reverb;
      if (filter === 'off' && Boolean(echo) !== Boolean(reverb)) {
        filter = echo ? 'echo' : 'reverb';
        filterStrength = echo || reverb;
        legacyEcho = legacyReverb = 0;
      }
      controls.filterStrength.value = filterStrength;
      controls.saturation.value = saturation;
      controls.pauseNoise.value = pauseNoise;
      controls.filter.value = filter;
      controls.highPassHz.value = highPassHz;
      controls.lowPassHz.value = lowPassHz;
      showFilterOptions();
    }
  };
}
