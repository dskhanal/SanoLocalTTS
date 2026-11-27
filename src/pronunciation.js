// A pronunciation belongs to one caption even when it contains several words.
const override = /\{[^\S\r\n]*([^\s{}()][^{}()\r\n]*)\([^\S\r\n]*([^\s{}()][^{}()\r\n]*)\)\}/g;

export function spokenText(text) {
  return text.replace(override, (_, display, spoken) => spoken.trim());
}

export function displayText(text) {
  return text.replace(override, (_, display) => display.trim());
}

// Keep overrides intact while finding sentence, phrase and sound-cue boundaries.
export function protectPronunciations(text) {
  if (!text.includes('{')) return { text, restore: value => value };
  let prefix = '\uE000';
  while (text.includes(prefix)) prefix += prefix;
  const entries = [];
  const masked = text.replace(override, match => {
    const index = entries.length;
    entries.push(match);
    return prefix + index + '\uE001';
  });
  const token = new RegExp(prefix + '(\\d+)\uE001', 'g');
  return { text: masked, restore: value => value.replace(token, (_, i) => entries[i]) };
}
