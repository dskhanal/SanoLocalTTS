export function xsanoControls(voice, before) {
  const panel = document.createElement('details');
  panel.className = 'audio-settings xsano-settings';
  panel.innerHTML = `<summary>XSano effects</summary>
    <label>Voice age<select name="age"><option value="adult">Adult (original)</option><option value="baby">Baby-like</option><option value="kid">Child-like</option><option value="teen">Teen-like</option><option value="middle">Middle-aged</option><option value="senior">Older adult</option></select></label>
    <label>Age intensity <output></output><input name="ageIntensity" type="range" value="100"></label>
    <label>Voice tremor <output></output><input name="shake" type="range" value="45"></label>
    <label>Delivery<select name="delivery"><option value="standard">Standard</option><option value="tidy">Tidy</option><option value="conversation" selected>Conversation</option></select></label>
    <label>Delivery strength <output></output><input name="deliveryStrength" type="range" value="85"></label>
    <label><input name="clear" type="checkbox" checked> Read numbers and codes clearly</label>`;
  before.before(panel);
  const fields = [...panel.querySelectorAll('input,select')];
  function settings() {
    return Object.fromEntries(fields.map(f => [f.name, f.type === 'checkbox' ? f.checked : f.type === 'range' ? Number(f.value) : f.value]));
  }
  function update() {
    panel.hidden = !voice.value.startsWith('xs_');
    const values = settings();
    for (const f of fields.filter(f => f.type === 'range')) {
      f.parentElement.querySelector('output').value = f.value + '%';
      f.parentElement.hidden = f.name === 'shake' ? values.age !== 'senior' :
        f.name === 'ageIntensity' ? values.age === 'adult' : values.delivery === 'standard';
    }
  }
  const defaults = settings();
  voice.addEventListener('input', update);
  panel.addEventListener('input', update);
  return { panel, settings, update, restore(values = {}) {
    for (const f of fields) {
      const value = values?.[f.name] ?? defaults[f.name];
      if (f.type === 'checkbox') f.checked = value;
      else f.value = value;
    }
    update();
  }};
}
