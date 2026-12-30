// Also bundled into the standalone player. Preserve UTF-16 offsets so a match
// can select the original characters, including accented letters, in an editor.
export default function scriptFinder(query) {
  function fold(text) {
    return text.replace(/[^\x00-\x7f]/gu, char => {
      const plain = char.normalize('NFD').replace(/\p{M}/gu, '');
      return plain.length === char.length ? plain : char;
    });
  }
  const raw = fold(query.trim());
  const terms = raw.match(/[\p{L}\p{N}]+/gu);
  // Allow a phrase to span punctuation and line breaks. Explicit script
  // markers and punctuation-only queries are literal, never regular expressions.
  const literal = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = terms && !/[\[\]{}]/.test(raw) ? terms.join('[^\\p{L}\\p{N}]+') : literal;
  const matcher = new RegExp(pattern, 'giu');

  function find(text, firstOnly = false) {
    const ranges = [];
    if (raw && text) {
      for (const hit of fold(text).matchAll(matcher)) {
        ranges.push({ start: hit.index, end: hit.index + hit[0].length });
        if (firstOnly) break;
      }
    }
    return ranges;
  }

  function snippet(text, range) {
    const { start, end } = range;
    const before = text.slice(Math.max(0, start - 31), start).split('\n').at(-1).trimStart();
    const after = text.slice(end, end + 51).split('\n', 1)[0].trimEnd();
    return {
      before: before.length > 30 ? '…' + before.slice(-30).replace(/^\S{1,14}\s+/, '') : before,
      match: text.slice(start, end),
      after: after.length > 50 ? after.slice(0, 50).replace(/\s+\S{0,18}$/, '') + '…' : after
    };
  }

  function highlight(element, text, range) {
    const parts = snippet(text, range);
    const mark = document.createElement('mark');
    mark.textContent = parts.match;
    element.replaceChildren(parts.before, mark, parts.after);
  }
  return { find, snippet, highlight };
}
