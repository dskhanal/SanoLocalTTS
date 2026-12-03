// Work from the display script so pronunciation hints and sound cues stay out of answers.
export function makeChapterQuizzes(chapters) {
  const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
  const scripts = chapters.map(chapter => chapter.text.split('\n').flatMap(line => {
    const speaker = /^([^:]{1,40}):\s+/.exec(line);
    const speech = speaker ? line.slice(speaker[0].length) : line;
    return [...sentences.segment(speech)].map(({ segment }) => ({
      text: segment.trim(), speaker: speaker?.[1]
    })).filter(part => /[\p{L}\p{N}]/u.test(part.text));
  }));
  return scripts.map((lines, index) => {
    const unique = new Set(lines.map(line => line.text));
    const eligible = (line, i) => i + 1 < lines.length &&
      line.text !== lines[i + 1].text && [line, lines[i + 1]].every(item =>
        lines.filter(other => item.text === other.text).length === 1);
    const exchange = lines.findIndex((line, i) => eligible(line, i) && line.speaker && line.speaker !== lines[i + 1].speaker);
    const pair = exchange >= 0 ? exchange : lines.findIndex(eligible);
    const before = index % 2 === 1;
    const anchor = pair < 0 ? null : lines[pair + Number(before)];
    const answer = pair < 0 ? lines[0] : lines[pair + Number(!before)];
    if (!answer) return null;
    const question = anchor
      ? (answer.speaker ? 'What did ' + answer.speaker + ' say ' : 'Which statement came ') +
        (before ? 'just before' : 'immediately after') + ' “' + anchor.text + '”?'
      : 'Which statement did you hear in this chapter?';
    const choices = [answer.text];
    for (const group of [anchor ? lines : [], ...scripts.filter((_, i) => i !== index)]) {
      for (const { text } of group) {
        if (choices.length === 4) break;
        if (!choices.includes(text) && text !== anchor?.text && (anchor || !unique.has(text))) choices.push(text);
      }
      if (choices.length === 4) break;
    }
    if (choices.length === 1 && anchor) choices.push(anchor.text);
    if (choices.length < 2) return null;
    const correct = (index + 1) % choices.length;
    choices.splice(correct, 0, choices.shift());
    return { question, choices, correct };
  });
}
