// Use whole-word pairs. Context-dependent choices such as UK "metre"/"meter"
// are left to the caption editor.
const spellings = { 'en-US': new Map(), 'en-GB': new Map() };
function pair(us, uk, endings = ['']) {
  for (const ending of endings) {
    spellings['en-US'].set(uk + ending, us + ending);
    spellings['en-GB'].set(us + ending, uk + ending);
  }
}
for (const [us, uk] of [
  ['color', 'colour'], ['favor', 'favour'], ['flavor', 'flavour'], ['honor', 'honour'],
  ['labor', 'labour'], ['neighbor', 'neighbour'], ['humor', 'humour'], ['harbor', 'harbour']
]) pair(us, uk, ['', 's', 'ed', 'ing']);
pair('favorite', 'favourite', ['', 's']);
pair('colorful', 'colourful');
pair('colorless', 'colourless');
pair('neighborhood', 'neighbourhood', ['', 's']);
pair('behavior', 'behaviour', ['', 's', 'al']);
for (const [us, uk] of [
  ['center', 'centre'], ['theater', 'theatre'], ['liter', 'litre'], ['kilometer', 'kilometre'],
  ['catalog', 'catalogue'], ['defense', 'defence'], ['offense', 'offence'],
  ['traveler', 'traveller'], ['jewelry', 'jewellery'], ['gray', 'grey']
]) pair(us, uk, ['', 's']);
for (const word of ['travel', 'cancel', 'label', 'model']) pair(word, word + 'l', ['ed', 'ing']);
for (const stem of ['organ', 'recogn', 'real', 'custom', 'priorit', 'apolog', 'summar', 'special']) {
  pair(stem + 'iz', stem + 'is', ['e', 'es', 'ed', 'ing']);
}
pair('organization', 'organisation', ['', 's', 'al']);
pair('analyz', 'analys', ['e', 'ed', 'ing']);

function sourceText(cue, language) {
  return spellings[language] ? cue.edits?.[language] ?? cue.text : cue.text;
}

export function soundOnly(cue, language) {
  return /^(?:\s*\[sound\]\s*)+$/i.test(sourceText(cue, language));
}

export function captionText(cue, language) {
  const raw = sourceText(cue, language);
  const text = /\[sound\]/i.test(raw)
    ? raw.replace(/[ \t]*\[sound\][ \t]*/gi, ' ').replace(/ +([,.!?;:])/g, '$1').trim()
    : raw;
  const words = spellings[language];
  if (!words || cue.edits?.[language] !== undefined) return text;
  // Match labels and addresses in one piece so their spelling stays literal.
  return text.replace(/^\s*\[[^\]\n]+:\]|(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w.-]+\.[a-z]+|[\p{L}\p{M}\p{N}_]+/giu, word => {
    const lower = word.toLowerCase();
    const replacement = words.get(lower);
    if (!replacement) return word;
    if (word === lower) return replacement;
    if (word === word.toUpperCase()) return replacement.toUpperCase();
    if (word.slice(1) === lower.slice(1)) return replacement[0].toUpperCase() + replacement.slice(1);
    return word;
  });
}

export function captionFilename(name, format, language) {
  const suffix = Object.hasOwn(spellings, language) ? '.' + language : '';
  return name + suffix + '.' + format.toLowerCase();
}
