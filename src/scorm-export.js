import { measureWords, alignCue } from './player-timing.js';
import { chapterSource, orderedChapters, joinChapters } from './project-chapters.js';
import { createArchive } from './project-file.js';
import { displayText } from './pronunciation.js';
import { captionsFile } from './audio.js';
import playerHtml from './scorm-player.html?raw';
import playerJs from './scorm-player.js?raw';
import quizAnswersJs from './quiz-answers.js?raw';
import scriptFinderJs from './script-search.js?raw';

async function playerAssets(project, preview = false) {
  const { wav, cues, timeline } = await joinChapters(project);
  const chapters = timeline.map(chapter => ({
    ...chapter,
    text: displayText(chapter.text)
      .replace(/\[([^\[\]\n]+):\]/g, '$1:')
      .replace(/\[[^\]\n]*\]/g, ' ')
      .replace(/[{}]/g, '')
      .split('\n').map(line => line.trim().replace(/[ \t]+/g, ' ').replace(/ +([,.!?;:])/g, '$1')).join('\n')
  }));
  if (project.playerTiming !== false) {
    const pages = orderedChapters(project).filter(page => chapterSource(page, project.skipEmptyChapters) !== 'skip');
    for (const [index, page] of pages.entries()) {
      const chapter = timeline[index];
      const captions = cues.filter(cue => cue.start >= chapter.start && cue.start < chapter.end);
      if (!captions.length) continue;
      const track = page[chapterSource(page, project.skipEmptyChapters)];
      const words = await measureWords(track.blob);
      let i = 0;
      for (const cue of captions) {
        while (i < words.length && words[i].end + chapter.start <= cue.start) i++;
        let j = i;
        while (j < words.length && words[j].start + chapter.start < cue.end) j++;
        cue.words = alignCue(cue, words.slice(i, j), chapter.start);
      }
    }
  }
  const lesson = { startWithCaptionedImage: project.startWithCaptionedImage === true, coverImage: project.coverImage, description: project.coverDescription, title: project.name, chapters, cues, preview };
  return {
    'lesson.js': new Blob(['const lesson = ', JSON.stringify(lesson), ';'], { type: 'text/javascript' }),
    'player.js': new Blob([quizAnswersJs.replace('export default function', 'function'), '\n',
      scriptFinderJs.replace('export default function', 'function'), '\n', playerJs], { type: 'text/javascript' }),
    'script.txt': new Blob([[project.name, ...chapters.map((chapter, index) =>
      (index + 1) + '. ' + chapter.title + '\n\n' + chapter.text.trim()
    )].join('\n\n') + '\n'], { type: 'text/plain;charset=utf-8' }),
    'audio.wav': wav,
    'captions.vtt': new Blob([captionsFile(cues, 'VTT')])
  };
}

export async function scormPreview(project) {
  const assets = await playerAssets(project, true);
  const urls = [];
  let html = playerHtml;
  for (const [name, blob] of Object.entries(assets)) {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    const attribute = name === 'script.txt' ? 'href' : 'src';
    html = html.replaceAll(attribute + '="' + name + '"', attribute + '="' + url + '"');
  }
  return { html, release: () => urls.forEach(url => URL.revokeObjectURL(url)) };
}

function scormManifest(project, files) {
  const title = project.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="sano-lesson" version="1.0" xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion></metadata>
  <organizations default="course"><organization identifier="course"><title>${title}</title>
    <item identifier="lesson" identifierref="player"><title>${title}</title></item>
  </organization></organizations>
  <resources><resource identifier="player" type="webcontent" adlcp:scormtype="sco" href="index.html">
    ${files.map(name => '<file href="' + name + '"/>').join('\n    ')}
  </resource></resources>
</manifest>`;
}

export async function playerPackage(project, format) {
  const assets = await playerAssets(project, format === 'web');
  const { add, finish } = createArchive();
  const files = { 'index.html': new Blob([playerHtml]), ...assets };
  if (format === 'scorm') await add('imsmanifest.xml', new Blob([scormManifest(project, Object.keys(files))]));
  for (const [name, blob] of Object.entries(files)) await add(name, blob);
  return finish();
}
