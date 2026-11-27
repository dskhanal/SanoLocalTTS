import { strFromU8, unzipSync } from 'fflate';
import { scriptLimit, withDefaultPauses } from './script-delivery.js';

const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));

export async function importPowerPoint(file, content = 'both') {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let files;
  try {
    files = unzipSync(bytes, { filter: entry => /^ppt\/.*\.(xml|rels)$/i.test(entry.name) && !entry.name.startsWith('ppt/media/') });
  } catch {
    throw new Error('Choose a PowerPoint presentation saved as a .pptx file.');
  }
  function xml(path) {
    if (!files[path]) throw new Error('The presentation is missing ' + path + '.');
    const doc = new DOMParser().parseFromString(strFromU8(files[path]), 'application/xml');
    if (elements(doc, 'parsererror').length) throw new Error('Could not read ' + path + '.');
    return doc;
  }
  function relationships(part) {
    const path = part.replace(/([^/]+)$/, '_rels/$1.rels');
    if (!files[path]) return [];
    return elements(xml(path), 'Relationship').filter(rel => rel.getAttribute('TargetMode') !== 'External').map(rel => ({
      id: rel.getAttribute('Id'), type: rel.getAttribute('Type').split('/').pop(),
      path: new URL(rel.getAttribute('Target'), 'https://package.invalid/' + part).pathname.slice(1)
    }));
  }
  function paragraph(p) {
    return Array.from(p.getElementsByTagName('*'), el =>
      el.localName === 't' ? el.textContent : el.localName === 'br' ? '\n' : '').join('').trim();
  }
  const presentation = 'ppt/presentation.xml';
  const slides = relationships(presentation);
  const order = elements(xml(presentation), 'sldIdLst')[0];
  if (!order?.children.length) throw new Error('No slides found in this presentation.');
  return Array.from(order.children, (entry, i) => {
    const id = Array.from(entry.attributes).find(attr => attr.localName === 'id' && attr.namespaceURI)?.value;
    const slide = slides.find(rel => rel.id === id && rel.type === 'slide');
    if (!slide) throw new Error('Could not locate slide ' + (i + 1) + '.');
    const doc = xml(slide.path);
    const paragraphs = content === 'notes' ? [] : elements(doc, 'p').map(paragraph).filter(Boolean);
    const titleShape = elements(doc, 'sp').find(shape => ['title', 'ctrTitle'].includes(elements(shape, 'ph')[0]?.getAttribute('type')));
    const title = titleShape && elements(titleShape, 'p').map(paragraph).filter(Boolean).join(' ');
    const notes = content !== 'slides' && relationships(slide.path).find(rel => rel.type === 'notesSlide');
    const noteText = notes ? elements(xml(notes.path), 'sp').filter(shape => {
      const placeholder = elements(shape, 'ph')[0];
      return !placeholder || placeholder.getAttribute('type') === 'body';
    }).flatMap(shape => elements(shape, 'p').map(paragraph)).filter(Boolean) : [];
    const script = withDefaultPauses([paragraphs.join('\n'), noteText.join('\n')].filter(Boolean).join('\n\n'));
    if (script.length > scriptLimit) throw new Error('Slide ' + (i + 1) + ' exceeds the script limit. Split it in PowerPoint and import again.');
    return { title: (title || 'Slide ' + (i + 1)).slice(0, 100), script };
  });
}
