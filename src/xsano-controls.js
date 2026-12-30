export function xsanoControls(voice, character, trim) {
  const panel = document.createElement('div');
  panel.className = 'xsano-settings';
  panel.innerHTML = `
    <label>Voice age<select name="age"><option value="adult">Adult (original)</option><option value="baby">Baby-like</option><option value="kid">Child-like</option><option value="teen">Teen-like</option><option value="middle">Middle-aged</option><option value="senior">Older adult</option></select></label>
    <label>Age intensity <output></output><input name="ageIntensity" type="range" value="100"></label>
    <label>Voice tremor <output></output><input name="shake" type="range" value="45"></label>
    <label>Delivery<select name="delivery"><option value="standard" selected>Standard</option><option value="tidy">Tidy pauses</option></select></label>
    <label>Delivery strength <output></output><input name="deliveryStrength" type="range" value="85"></label>
    <label><input name="clear" type="checkbox" checked> Read numbers and codes clearly</label>`;
  character.append(panel);
  trim.innerHTML = `
    <label>Trim quiet edges<select name="delivery"><option value="standard">Off</option><option value="tidy">Tidy</option></select></label>
    <label>Trim strength <output></output><input name="deliveryStrength" type="range" value="85"></label>`;
  const fields = [...panel.querySelectorAll('input,select'), ...trim.querySelectorAll('input,select')];
  for (const field of fields) field.dataset.setting = field.name;
  function settings() {
    return Object.fromEntries(fields.map(f => [f.name, f.type === 'checkbox' ? f.checked : f.type === 'range' ? Number(f.value) : f.value]));
  }
  function update() {
    character.hidden = trim.hidden = !voice.value.startsWith('xs_');
    const values = settings();
    for (const f of fields.filter(f => f.type === 'range')) {
      f.parentElement.querySelector('output').value = f.value + '%';
      f.parentElement.hidden = f.name === 'shake' ? values.age !== 'senior' :
        f.name === 'ageIntensity' ? values.age === 'adult' : values.delivery === 'standard';
    }
  }
  const defaults = settings();
  voice.addEventListener('input', update);
  voice.addEventListener('change', update);
  panel.addEventListener('input', update);
  trim.addEventListener('input', update);
  return { settings, restore(values = {}) {
    for (const f of fields) {
      const value = values?.[f.name] ?? defaults[f.name];
      if (f.type === 'checkbox') f.checked = value;
      else f.value = f.name === 'delivery' && !['standard', 'tidy'].includes(value) ? 'standard' : value;
    }
    update();
  }};
}
