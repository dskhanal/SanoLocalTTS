import { icon } from './icons.js';
import { pacingControls } from './pacing-controls.js';
import { spaceControls } from './space-controls.js';
import { xsanoControls } from './xsano-controls.js';
import { setupVoiceSearch } from './voice-search.js';

// The same sections serve every voice. Dialogue has its own shared pacing
// controls and doesn't offer per-speaker mastering or variation.
export function setupVoiceSections(container, voice, suffix, sharedDialogue) {
  container.classList.add('voice-controls');
  const groups = document.createElement('div');
  groups.className = 'voice-groups';
  const summaries = [];
  function section(title, symbol, description) {
    const group = document.createElement('details');
    group.className = 'audio-settings voice-group';
    group.dataset.category = title;
    const header = document.createElement('summary');
    header.innerHTML = icon(symbol) + '<span><strong></strong><small></small></span>';
    header.querySelector('strong').textContent = title;
    const hint = header.querySelector('small');
    summaries.push(() => { hint.textContent = description(); });
    group.append(header);
    groups.append(group);
    return group;
  }

  const field = key => container.querySelector('[data-setting="' + key + '"]');
  const choice = key => field(key).selectedOptions[0]?.textContent.split(' · ')[0];
  const variation = container.querySelector('.variation-controls');
  let pacing;
  if (variation) {
    const delivery = section('Pacing and variation', 'pace', () => {
      const labels = [];
      if (field('style').value !== 'original') labels.push(choice('style'));
      if (field('volume-variation').value !== 'off') labels.push(choice('volume-variation'));
      if (field('repeat-words').checked) labels.push('Repeats');
      if (field('slow-phrases').checked) labels.push('Slower phrases');
      return labels.join(' · ') || 'Speaking style, emphasis and repeats';
    });
    delivery.append(variation);
    pacing = pacingControls(variation);
  }

  const character = section('Voice character', 'character', () => {
    const age = field('age').value === 'adult' ? 'Adult' : choice('age');
    return age + (field('clear').checked ? ' · Clear numbers and codes' : ' · Standard pronunciation');
  });
  const levels = container.querySelector('.level-controls');
  if (levels) {
    const volume = section('Volume and fades', 'volume', () => {
      const fades = [];
      if (+field('fade-in').value) fades.push('In ' + choice('fade-in'));
      if (+field('fade-out').value) fades.push('Out ' + choice('fade-out'));
      return field('volume').value + '% · ' + (fades.join(' · ') || 'Fades off');
    });
    volume.append(levels);
  }

  const cleanup = section('Audio cleanup', 'shield', () => {
    const labels = [];
    if (field('pauseNoise').value !== 'off') labels.push(choice('pauseNoise'));
    if (breath && +field('breath').value) labels.push(choice('breath') + ' breath softening');
    if (!trim.hidden && field('delivery').value === 'tidy') labels.push('Trim edges');
    return labels.join(' · ') || ['Noise reduction', breath && 'breaths', !trim.hidden && 'trimming'].filter(Boolean).join(' · ');
  });
  const noise = document.createElement('div');
  noise.className = 'space-controls';
  const breath = container.querySelector('.breath-control');
  if (breath) noise.append(breath);
  const trim = document.createElement('div');
  trim.className = 'xsano-settings';
  cleanup.append(noise, trim);

  const filters = section('Filters and effects', 'wave', () => {
    const labels = [];
    if (field('saturation').value !== 'off') labels.push(choice('saturation'));
    if (field('filter').value !== 'off') labels.push(choice('filter'));
    return labels.join(' · ') || 'Echo, reverb, saturation and filters';
  });
  const fx = document.createElement('div');
  fx.className = 'space-controls';
  filters.append(fx);
  container.append(groups);

  const effects = spaceControls(fx, suffix, noise);
  const xsano = xsanoControls(voice, character, trim);
  const search = setupVoiceSearch(container, voice, suffix, sharedDialogue);
  function refresh() {
    for (const update of summaries) update();
  }
  groups.addEventListener('input', refresh);
  groups.addEventListener('change', refresh);
  voice.addEventListener('input', refresh);
  voice.addEventListener('change', refresh);
  return { effects, xsano, pacing, groups, refresh, search };
}
