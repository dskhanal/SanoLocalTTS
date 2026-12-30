import { captionText } from './caption-language.js';
import { voiceName, voices } from './voices.js';

export const normalise = text => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
const phrase = (text, term) => term && (' ' + text + ' ').includes(' ' + term + ' ');
const filler = new Set('a an i you we my it our do does did how why when where what which any is are can could should the will would be has have that on and with in of for to from about this me show tell need want please find search get make use there add give some help'.split(' '));
const helpFiller = new Set('as by at into within all each just work using your its also'.split(' '));
const concepts = [
  'caption captions subtitle subtitles srt vtt cc', 'dialogue dialog conversation',
  'pronounce pronounced pronunciation pronounciation acronym acronyms', 'speed pace pacing faster slower tempo rate',
  'record recording recorded recorder microphone mic microphones', 'voiceover narration narrate tts',
  'silence pause pauses gap gaps', 'offline locally install installed', 'export download save',
  'sound sounds audio', 'hiss noise hum noisy', 'phone telephone call', 'reverb reverberation',
  'music intro outro thunder whistle cue cues', 'breaths breathing breath', 'edit editing cut cuts cutting trim',
  'audiobook book project', 'echo echoes', 'quiz quizzes questions', 'effect effects',
  'powerpoint ppt pptx slides slide', 'emotion emotions emotional mood tone happy sad cheerful',
  'image images picture pictures photo artwork', 'chapter chapters page pages',
  'link links url hyperlink hyperlinks', 'theme themes colour colours color colors appearance',
  'bookmark bookmarks bookmarking', 'remove delete deleting clear', 'voice voices', 'script scripts',
  'batch multiple bulk several', 'quieter volume loud louder', 'speakers speaker',
  'reset resetting', 'files file', 'models model'
];
const related = new Map();
for (const group of concepts) for (const token of group.split(' ')) related.set(token, group.split(' ')[0]);

// Only correct a single edit on longer words. Keep names and numbers exact
// when a query has more than one possible spelling.
export function near(a, b) {
  if (a.length < 4 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) return a.length < b.length
    ? a.slice(i) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

export function rankDocuments(query, docs, help = false) {
  const q = normalise(query);
  if (!q) return [];
  let terms = [...new Set(q.split(' ').filter(word => !filler.has(word) || (help && word === 'search')))];
  if (help && terms.length > 1) terms = terms.filter(word => !helpFiller.has(word));
  if (!terms.length && !help) terms = q.split(' ');
  const records = docs.map(doc => {
    const title = normalise(doc.title);
    const text = normalise(help && doc.keywords ? doc.body + ' ' + doc.keywords : doc.body);
    return { doc, title, text, words: new Set((title + ' ' + text).split(' ')) };
  });
  const vocabulary = new Set();
  for (const record of records) for (const word of record.words) vocabulary.add(word);
  const keys = terms.map(term => {
    if (!vocabulary.has(term) && !(help && related.has(term))) {
      const fixes = [...vocabulary].filter(word => near(term, word));
      if (fixes.length === 1) return fixes[0];
    }
    return term;
  });
  const scored = [];
  // A distinctive word like "WHS" matters more than common help text
  // such as "work" or "type". Synonyms should also match a heading.
  const importance = new Map(keys.map(key => [key, Math.log(1 + records.length /
    (1 + records.filter(r => r.words.has(key)).length))]));
  for (const { doc, title, text, words } of records) {
    const tags = help ? new Set([...words].map(t => related.get(t)).filter(Boolean)) : null;
    const titleTags = help ? title.split(' ').map(t => related.get(t)).filter(Boolean) : [];
    let score = 0, hits = 0;
    for (const word of keys) {
      const exact = words.has(word);
      if (!exact && !tags?.has(related.get(word))) continue;
      hits++;
      const inTitle = phrase(title, word) ? 5 : titleTags.includes(related.get(word)) ? 4 : 0;
      score += ((exact ? 3 : 1) + inTitle) * importance.get(word);
    }
    if (!hits || hits < Math.ceil(keys.length / 2) || (!help && hits < Math.min(keys.length, 2))) continue;
    if (phrase(title, q)) score += 16;
    if (phrase(text, q)) score += 10;
    scored.push({ doc, score, keys });
  }
  return scored.sort((a, b) => b.score - a.score);
}

// Choose the most relevant sentence from the original text, keeping its
// original character position so the editor can select it without a rewrite.
export function excerpt(body, keys, query) {
  const q = normalise(query);
  let best = { score: -1, start: 0, end: 0 };
  for (const part of body.matchAll(/[^\n.!?]+[.!?]*/gu)) {
    const text = normalise(part[0]);
    const score = (phrase(text, q) ? 20 : 0) + keys.filter(k => phrase(text, k)).length;
    if (score > best.score) best = { score, start: part.index, end: part.index + part[0].length };
  }
  const selected = body.slice(best.start, best.end);
  const term = keys.find(k => selected.toLowerCase().includes(k));
  const offset = selected.length <= 200 ? 0 : Math.max(0, selected.toLowerCase().indexOf(term) - 64);
  return { ...best, snippet: (offset ? '…' : '') + selected.slice(offset, offset + 200).trim() + (selected.length > offset + 200 ? '…' : '') };
}

const accents = {
  'No region specific': ['neutral accent', 'no region', 'region neutral'],
  American: ['america', 'us', 'usa', 'united states'], British: ['britain', 'uk', 'england'],
  Australian: ['australia', 'aussie', 'aus'], 'New Zealand': ['kiwi', 'nz'],
  Indian: ['india'], 'South African': ['south africa'], Canadian: ['canada'], Irish: ['ireland'],
  'Northern Irish': ['northern ireland'], Scottish: ['scotland'], Welsh: ['wales']
};

export const voiceCatalogue = Object.entries(voices).flatMap(([group, ids]) => ids.split(' ').map(id => {
  const name = voiceName(id);
  const pack = id.startsWith('xs_') ? 'XSano' : id.startsWith('au_') ? 'Piper'
    : id.startsWith('vk_') ? 'VCTK' : id === 'ax_heart' ? 'Ampixia' : 'Kokoro';
  // Use only labels supplied by the voice model, never infer from a name.
  const gender = id === 'xs_a' || /^[ab]f_/.test(id) ? 'female' : id === 'xs_b' || /^[ab]m_/.test(id) ? 'male' : '';
  return { id, name, pack, gender, accent: group.replace(/ English$/, '') };
}));

export function voiceRequest(query, prior) {
  const q = normalise(query);
  const words = q.split(' ');
  const follow = prior && /^(only|just|and|how about|what about|instead|same|also|offline|saved|downloaded|female|male)\b/.test(q);
  const matches = Object.entries(accents).filter(([name, aliases]) =>
    [name.toLowerCase(), ...aliases].some(alias => phrase(q, alias)) ||
    words.some(w => w.length >= 5 && near(w, name.toLowerCase()))).map(([name]) => name);
  if (matches.includes('Northern Irish') && matches.includes('Irish') && !/\birish\b/.test(q.replace(/northern irish/g, ''))) {
    matches.splice(matches.indexOf('Irish'), 1);
  }
  const packs = [...new Set(voiceCatalogue.map(v => v.pack).filter(name => phrase(q, name.toLowerCase())))];
  const names = voiceCatalogue.filter(v => !v.id.startsWith('xs_') && phrase(q, normalise(v.name)) &&
    (v.id !== 'am_echo' || /\b(voices?|compare|kokoro)\b/.test(q)));
  if (names.some(v => v.id === 'ax_heart') && !phrase(q.replace('ampixia heart', ''), 'heart')) {
    const simple = names.findIndex(v => v.id === 'af_heart');
    if (simple >= 0) names.splice(simple, 1);
  }
  const genders = ['female', 'male'].filter(g => phrase(q, g));
  const offline = /\b(offline|downloaded|on device|saved|cached|without internet)\b/.test(q);
  const voice = /\b(voices?|accents?|narrators?|models?)\b/.test(q);
  if (!matches.length && !packs.length && !genders.length && !names.length &&
      !(voice && (offline || /\b(available|show|find|list|choose|compare|all|which|recommend)\b/.test(q) || /^voices?$/.test(q))) &&
      !(follow && offline)) return null;
  return {
    accents: matches.length ? matches : follow ? prior.accents : [],
    packs: names.length > 1 ? [] : packs.length ? packs : follow && !matches.length ? prior.packs : [],
    genders: genders.length ? genders : follow ? prior.genders : [],
    ids: names.length ? names.map(v => v.id) : follow && !matches.length && !packs.length ? prior.ids : [],
    offline: offline || Boolean(follow && prior.offline && !/\ball\b/.test(q))
  };
}

export function matchingVoices(request, available) {
  const matches = (choices, value) => !choices.length || choices.includes(value);
  return voiceCatalogue.filter(v => matches(request.accents, v.accent) && matches(request.genders, v.gender) &&
    matches(request.packs, v.pack) && matches(request.ids, v.id) && (!request.offline || available?.has(v.id)));
}

// Index only the open workspace. Each page gets one result with both ways
// back to the source when its script and timed audio match the same search.
export function searchBook(query, pages, scope = 'all') {
  const documents = [];
  pages.forEach((page, index) => {
    const dialogue = page.source === 'dialogue';
    if (scope !== 'captions') {
      documents.push({ index, title: page.title, body: dialogue ? page.conversation.script : page.script, mode: page.source });
      if (page.conversation?.script && page.conversation.script !== page.script) {
        documents.push({ index, title: '', body: dialogue ? page.script : page.conversation.script, mode: dialogue ? 'voice' : 'dialogue' });
      }
    }
    if (scope === 'scripts') return;
    for (const mode of new Set([page.source, 'voice', 'dialogue', 'record'])) {
      const cues = page[mode]?.cues;
      if (!cues?.length) continue;
      const body = cues.map(cue => captionText(cue, page.settings.captionLocale ?? 'original').replace(/\n/g, ' ')).join('\n');
      documents.push({ index, title: '', body, cues, mode });
    }
  });
  const results = new Map();
  for (const { doc, keys } of rankDocuments(query, documents)) {
    const { index, mode, body, cues } = doc;
    const row = results.get(index) ?? { index, title: pages[index].title };
    if (cues ? row.caption : row.script) continue;
    const range = excerpt(body, keys, query);
    if (cues) {
      const position = body.slice(0, range.start).split('\n').length - 1;
      row.caption = { mode, position, time: cues[position].start };
    } else row.script = { mode, range: range.score > 0 ? range : null };
    if (!row.snippet && range.score > 0) row.snippet = range.snippet;
    results.set(index, row);
  }
  return [...results.values()];
}
