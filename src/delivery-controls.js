import { setupVoiceSections } from './voice-sections.js';
import { expressionControls } from './expression.js';
import { defaultVariation } from './script-delivery.js';

export const voiceSettingIds = ['voice', 'speed', 'pitch', 'volume', 'fade-in', 'fade-out'];

export function setupDeliveryControls(container, prefix, onChange) {
  const template = document.getElementById('delivery-template').content.cloneNode(true);
  for (const node of template.querySelectorAll('[id]')) node.id = prefix + node.id;
  for (const node of template.querySelectorAll('[for]')) node.setAttribute('for', prefix + node.getAttribute('for'));
  const breath = template.querySelector('[data-setting="breath"]');
  breath.id = (prefix || 'narration-') + 'breath';
  breath.parentElement.title = prefix === 'match-' ? 'Soften breaths at sentence and caption endings' : 'Soften breaths at sentence and script endings';
  container.append(template);
  const control = id => document.getElementById(prefix + id);
  const expression = expressionControls(control('tts-expression'), () => {});
  const suffix = prefix === 'batch-' ? ' for chapter narration' : prefix ? ' for replacement voice' : ' for narration';
  const { effects, xsano, pacing, refresh, search } = setupVoiceSections(container, control('voice'), suffix);
  xsano.restore();
  refresh();
  let seed = 0;

  function settings() {
    const values = Object.fromEntries(voiceSettingIds.map(id => [id, control(id).value]));
    return { ...values, pacing: pacing.settings(), xsano: xsano.settings(), ...expression.settings(), ...effects.settings(), variation: {
      volume: control('volume-variation').value, repeat: control('repeat-words').checked,
      slow: control('slow-phrases').checked, seed
    } };
  }

  function update() {
    const { speed, volume, variation } = settings();
    control('speed-out').value = Number(speed).toFixed(2) + '×';
    control('volume-out').value = volume + '%';
    control('shuffle-delivery').disabled = variation.volume === 'off' && !variation.repeat && !variation.slow;
  }

  container.addEventListener('input', () => { update(); onChange(); });
  control('shuffle-delivery').onclick = () => {
    seed = crypto.getRandomValues(new Uint32Array(1))[0];
    container.dispatchEvent(new Event('input', { bubbles: true }));
  };
  return { settings, refresh, restore(values) {
    search.clear();
    for (const id of voiceSettingIds) control(id).value = values[id];
    const variation = values.variation ?? defaultVariation;
    seed = variation.seed;
    control('volume-variation').value = variation.volume;
    control('repeat-words').checked = variation.repeat;
    control('slow-phrases').checked = variation.slow;
    xsano.restore(values.xsano);
    pacing.restore(values.pacing);
    expression.restore(values);
    effects.restore(values);
    update();
    refresh();
  } };
}
