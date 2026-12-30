import { validPacing } from './speech-pacing.js';

export function pacingControls(container, dialogue = false) {
  const rows = document.createElement('div');
  rows.className = 'space-controls pacing-controls';
  rows.innerHTML = `
    <label>Speaking style<select class="pacing-style" data-setting="style">
      <option value="original">Original</option><option value="natural">Natural</option>
      <option value="measured">Measured</option><option value="lively">Lively</option>
    </select></label>
    <label><span>Strength <output></output></span>
      <input type="range" min="0" max="100" step="5" data-setting="styleStrength" aria-label="Speaking style strength">
    </label>
    ${dialogue ? `<label>Speaker gap<select class="turn-spacing" data-setting="turns">
      <option value="auto">Automatic</option><option value="quick">Quick</option><option value="relaxed">Relaxed</option>
    </select></label>` : ''}
    <p></p>`;
  container.before(rows);
  const style = rows.querySelector('.pacing-style');
  const strength = rows.querySelector('input');
  const turns = rows.querySelector('.turn-spacing');
  const hint = rows.querySelector('p');
  const descriptions = {
    original: '',
    natural: 'Quick replies and more time for key points.',
    measured: 'A slower pace with more space to take in details.',
    lively: 'Brighter reactions and a faster back-and-forth.'
  };
  function update() {
    const off = style.value === 'original';
    strength.closest('label').hidden = off;
    rows.querySelector('output').value = strength.value + '%';
    strength.setAttribute('aria-valuetext', strength.value + '%');
    if (turns) turns.closest('label').hidden = off;
    hint.hidden = off;
    hint.textContent = descriptions[style.value];
  }
  rows.addEventListener('input', update);
  function restore(pacing) {
    const value = validPacing(pacing) ? pacing : undefined;
    style.value = value?.style ?? 'original';
    strength.value = value?.strength ?? 75;
    if (turns) turns.value = value?.turns ?? 'auto';
    update();
  }
  restore();
  return {
    restore,
    settings: () => ({ style: style.value, strength: Number(strength.value), ...(turns && { turns: turns.value }) })
  };
}
