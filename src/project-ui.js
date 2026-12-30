import { chapterLink, chapterLinks } from './chapter-links.js';
import { setupQuizEditor } from './chapter-quiz.js';
import { setupDeliveryControls } from './delivery-controls.js';
import { loadSampleProject } from './sample-project.js';
import { playerPackage, scormPreview } from './scorm-export.js';
import { captionsFile } from './audio.js';
import { soundOnly, captionFilename, captionText } from './caption-language.js';
import { blankScript, scriptLimit } from './script-delivery.js';
import { importPowerPoint } from './powerpoint-import.js';
import { setupPageSearch } from './page-search.js';
import { chapterSource, chapterTracks, joinChapters, orderedChapters, replaceChapterNarration, selectNewChapterAudio } from './project-chapters.js';
import { chapterZip, openProject, projectFile, projectZip, safeName } from './project-file.js';

export function setupProject({ renderChapter, onProjectOpened, snapshot, draftScripts, restore, validateSettings, getVoiceDefaults, stopPlayback }) {
  const $ = id => document.getElementById(id);
  const empty = snapshot();
  function blankPage(title, includeTitle = true) {
    const page = structuredClone(empty);
    Object.assign(page.settings, structuredClone(getVoiceDefaults()));
    page.settings.speakPageTitle = includeTitle;
    page.matchVoice = page.settings.voice;
    return { ...page, title };
  }
  const newWorkspace = includeTitle => ({ name: 'Untitled audiobook', pages: [blankPage('Page 1', includeTitle)], activePage: 0 });
  let standalone = newWorkspace(false);
  standalone.pages[0].mode = standalone.pages[0].source = 'record';
  let editorProject = newWorkspace(true);
  let project = standalone;
  const newId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
  let projectId = newId();
  function read(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  let expanded = false;
  let working = false;
  let studioBusy = false;
  const current = () => project.pages[project.activePage];
  const position = () => project.activePage + 1;

  function notice(text = '') {
    if ($('pptx-dialog').open) {
      $('pptx-status').textContent = text;
      $('pptx-status').hidden = !text;
    }
    if (!$('downloads-page').hidden) $('chapter-status').textContent = text;
    $('project-status').textContent = text;
    $('project-status').hidden = !text;
  }
  function checkpoint() { Object.assign(current(), snapshot()); }
  function onNewChapterAudio(source) {
    selectNewChapterAudio(current(), source);
    scheduleSave();
  }
  const draftKey = 'sano-local-tts.page-scripts.v1';
  const standaloneKey = 'sano-local-tts.standalone.v1';
  const modeKey = 'sano-local-tts.project-mode.v1';
  let timer, lastDraft, database, dirty = false, initializing = true;
  const storageError = 'Audiobook autosave unavailable. Save audiobook JSON to keep your audio and settings.';
  function saveDraft(savedExpanded = expanded) {
    // Event listeners pass an Event when flushing on pagehide.
    if (typeof savedExpanded !== 'boolean') savedExpanded = expanded;
    let committed = false;
    clearTimeout(timer);
    const currentDraft = draftScripts();
    const pages = project.pages.map((page, index) => {
      const { script, dialogue, mode, source } = index === project.activePage ? currentDraft :
        { script: page.script, dialogue: page.conversation.script, mode: page.mode, source: page.source };
      const speakPageTitle = index === project.activePage ? $('speak-page-title').checked : page.settings.speakPageTitle;
      return { title: page.title, speakPageTitle, script, dialogue: dialogue !== script ? dialogue : undefined, mode, source };
    });
    const draft = JSON.stringify({ name: project.name, activePage: project.activePage, expanded: savedExpanded, pages });
    if (!dirty || initializing) return;
    dirty = false;
    if (database) {
      try {
        const page = snapshot(false);
        page.script = currentDraft.script;
        page.conversation.script = currentDraft.dialogue;
        const pages = project.pages.slice();
        pages[project.activePage] = { ...current(), ...page };
        const tx = database.transaction(['projects', 'catalog', 'session'], 'readwrite');
        const session = tx.objectStore('session');
        const saved = { project: { ...project, pages }, expanded: savedExpanded, listExpanded };
        if (expanded) {
          tx.objectStore('projects').put(saved, projectId);
          tx.objectStore('catalog').put({ id: projectId, name: project.name, pages: pages.length, updated: Date.now() });
          session.put(projectId, 'active');
        } else {
          session.put(saved, 'standalone');
        }
        session.put(expanded, 'projectMode');
        committed = new Promise(resolve => {
          tx.oncomplete = () => resolve(true);
          tx.onabort = () => {
            dirty = true;
            notice(storageError);
            resolve(false);
          };
        });
      } catch {
        dirty = true;
        notice(storageError);
      }
    }
    if (draft === lastDraft) return committed;
    try {
      localStorage.setItem(expanded ? draftKey : standaloneKey, draft);
      localStorage.setItem(modeKey, String(expanded));
      lastDraft = draft;
      if (!database) notice(storageError);
    } catch {
      if (!database) notice(storageError);
    }
    return committed;
  }
  function scheduleSave() {
    if (initializing) return;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(saveDraft, 350);
  }
  function updateLocks() {
    const locked = working || studioBusy;
    $('project-tools').disabled = $('project-sidebar').disabled = locked;
    $('pptx-submit').disabled = $('pptx-close').disabled = working;
    $('project-mode').disabled = locked;
    $('ask-sano').disabled = locked;
    $('selected-page-controls').disabled = $('download-json').disabled = $('page-file-controls').disabled = $('download-full-project').disabled = $('chapter-controls').disabled = $('back-to-project').disabled = locked;
    $('studio-editor').inert = working;
  }
  let listExpanded = true;
  const pageSearch = setupPageSearch({
    getPages: () => studioContext().pages,
    select: index => selectPage(index, true),
    drawPages
  });
  function setListExpanded(value) {
    listExpanded = value;
    $('toggle-page-list').setAttribute('aria-expanded', String(listExpanded));
    $('toggle-page-list').textContent = listExpanded ? 'Hide page list' : 'Show page list';
    $('compact-page-title').hidden = listExpanded;
    drawPages();
  }
  $('toggle-page-list').onclick = () => setListExpanded(!listExpanded);
  function drawPages() {
    $('compact-page-title').textContent = current().title;
    $('move-before').disabled = project.activePage === 0;
    $('move-after').disabled = position() === project.pages.length;
    $('remove-page').disabled = project.pages.length === 1;
    if (pageSearch.draw(project.activePage, listExpanded)) return;
    const buttons = [];
    project.pages.forEach((page, index) => {
      const button = document.createElement('button');
      button.textContent = (index + 1) + ' · ' + page.title;
      if (index === project.activePage) button.setAttribute('aria-current', 'page');
      button.onclick = () => {
        selectPage(index);
        $('page-nav').querySelector('[aria-current]')?.focus({ preventScroll: true });
      };
      buttons.push(button);
    });
    const list = $('page-nav');
    list.replaceChildren(...buttons);
    $('page-no-results').hidden = !listExpanded || Boolean(buttons.length);
    $('page-position').textContent = 'Page ' + position() + ' of ' + project.pages.length;
    $('previous-page').disabled = project.activePage === 0;
    $('next-page').disabled = position() === project.pages.length;
    const active = list.querySelector('[aria-current]');
    if (active && listExpanded && !$('project-tools').hidden) {
      const offset = active.offsetTop - list.scrollTop;
      if (offset < 0) list.scrollTop = active.offsetTop;
      else if (offset + active.offsetHeight > list.clientHeight) list.scrollTop += offset + active.offsetHeight - list.clientHeight;
    }
  }
  function drawPageFiles() {
    const index = Number($('file-page').value);
    const page = project.pages[index];
    const list = $('individual-files');
    list.replaceChildren();
    function add(label, filename, getBlob) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = label;
      button.onclick = () => download(getBlob(), '-' + (index + 1) + '-' + safeName(page.title) + '-' + filename);
      list.append(button);
    }
    add('Script TXT', 'script.txt', () => new Blob([page.script], { type: 'text/plain' }));
    if (page.conversation.script && page.conversation.script !== blankScript && page.conversation.script !== page.script) {
      add('Dialogue script TXT', 'dialogue.txt', () => new Blob([page.conversation.script], { type: 'text/plain' }));
    }
    const language = page.settings.captionLocale ?? 'original';
    for (const [key, name] of Object.entries(chapterTracks)) {
      const track = page[key];
      if (!track) continue;
      const stem = name.toLowerCase().replaceAll(' ', '-');
      add(name + ' WAV', stem + '.wav', () => track.blob);
      if (!track.cues.length || track.cues.some(cue => !soundOnly(cue, language) && !captionText(cue, language).trim())) continue;
      for (const format of ['SRT', 'VTT']) {
        add(name + ' ' + format, captionFilename(stem, format, language),
          () => new Blob([captionsFile(track.cues, format, language)], { type: 'text/plain' }));
      }
    }
    for (const [name, clip] of Object.entries(page.sounds ?? {})) {
      add('[' + name + '] WAV', safeName(name) + '.wav', () => clip.blob);
    }
  }
  $('file-page').onchange = drawPageFiles;
  function pageLabel(page, index) { return (index + 1) + ' · ' + page.title; }
  function drawDownloads() {
    $('download-project-name').textContent = project.name;
    const pageList = $('audio-page-list');
    pageList.replaceChildren(...project.pages.map((page, index) => {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = String(index);
      checkbox.disabled = !Object.keys(chapterTracks).some(key => page[key]);
      label.append(checkbox, document.createTextNode(' ' + pageLabel(page, index) + (checkbox.disabled ? ' (no audio)' : '')));
      return label;
    }));
    updatePageSelection();
    $('file-page').replaceChildren(...project.pages.map((page, i) => new Option(pageLabel(page, i), i)));
    $('file-page').value = project.activePage;
    drawPageFiles();
    $('cover-description').value = project.coverDescription || '';
    drawCoverImage();
    $('chapter-gap').value = project.chapterGap ?? 0;
    $('chapter-format').value = project.chapterFormat ?? 'SRT';
    drawChapterList();
  }
  $('toggle-chapter-list').onclick = () => {
    const list = $('chapter-list');
    list.hidden = !list.hidden;
    $('toggle-chapter-list').setAttribute('aria-expanded', String(!list.hidden));
  };
  $('skip-empty-chapters').onchange = () => {
    project.skipEmptyChapters = $('skip-empty-chapters').checked;
    drawChapterList();
    scheduleSave();
    notice();
  };
  function drawChapterList() {
    $('skip-empty-chapters').checked = project.skipEmptyChapters !== false;
    const order = orderedChapters(project);
    $('chapter-list').replaceChildren(...order.map((page, index) => {
      const item = document.createElement('li');
      const select = document.createElement('select');
      const available = Object.entries(chapterTracks).filter(([key]) => page[key]);
      if (!available.length) select.add(new Option('No audio yet', ''));
      for (const [key, name] of available) select.add(new Option(name, key));
      select.add(new Option('Skip page', 'skip'));
      select.value = chapterSource(page, project.skipEmptyChapters);
      select.disabled = !available.length && $('skip-empty-chapters').checked;
      select.onchange = () => { page.chapterTrack = select.value || undefined; notice(); };
      const title = document.createElement('input');
      title.className = 'chapter-title';
      title.value = page.title;
      title.maxLength = $('page-name').maxLength;
      title.setAttribute('aria-label', 'Rename chapter ' + (index + 1));
      select.setAttribute('aria-label', 'Audio for chapter ' + (index + 1));
      title.oninput = () => {
        const pageIndex = project.pages.indexOf(page);
        page.title = title.value.trim() || 'Page ' + (pageIndex + 1);
        const name = pageLabel(page, pageIndex);
        $('file-page').options[pageIndex].text = name;
        const label = $('audio-page-list').children[pageIndex];
        label.lastChild.textContent = ' ' + name + (label.firstChild.disabled ? ' (no audio)' : '');
        if (page === current()) { $('page-name').value = page.title; updatePromptTitle(); }
        for (const button of moves.children) button.setAttribute('aria-label', 'Move ' + page.title + ' ' + button.dataset.direction);
        drawPages();
        scheduleSave();
      };
      title.onblur = () => { title.value = page.title; };
      title.onkeydown = event => { if (event.key === 'Enter') title.blur(); };
      const moves = document.createElement('span');
      moves.className = 'chapter-order';
      for (const [direction, delta] of [['earlier', -1], ['later', 1]]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.dataset.direction = direction;
        button.textContent = delta < 0 ? '↑' : '↓';
        button.setAttribute('aria-label', 'Move ' + page.title + ' ' + direction);
        const target = index + delta;
        button.disabled = target < 0 || target >= order.length;
        button.onclick = () => {
          const next = [...order];
          [next[index], next[target]] = [next[target], next[index]];
          next.forEach((chapter, rank) => { chapter.chapterOrder = rank; });
          drawChapterList();
          $('chapter-list').children[target].querySelector('select').focus();
          scheduleSave();
        };
        moves.append(button);
      }
      const row = document.createElement('div');
      row.className = 'chapter-row';
      row.append(title, select, moves);
      item.append(row);
      return item;
    }));
  }
  function updatePromptTitle() {
    const prompt = $('prompt-title');
    prompt.hidden = !expanded || !$('speak-page-title').checked;
    prompt.textContent = current().title + ' — pause before reading the script.';
  }
  $('speak-page-title').onchange = updatePromptTitle;
  function draw() {
    $('edit-quiz').textContent = current().quiz?.length ? 'Edit quiz (' + current().quiz.length + ')' : 'Create quiz';
    $('project-mode').setAttribute('aria-checked', String(expanded));
    $('project-mode-label').textContent = expanded ? 'Audiobook Project on' : 'Audiobook Project off';
    $('project-tools').hidden = $('project-sidebar').hidden = !expanded;
    $('project-name').value = project.name;
    $('page-name').value = current().title;
    updatePromptTitle();
    drawChapterImage();
    drawLinks();
    $('chapter-link-label').value = $('chapter-link-url').value = '';
    $('chapter-link-url').setCustomValidity('');
    drawPages();
    updateLocks();
    scheduleSave();
  }
  function selectPage(index, keepSearch = false) {
    if (studioBusy || working) return;
    if (keepSearch && project.activePage === index) return drawPages();
    checkpoint();
    if (!keepSearch) $('page-search').value = '';
    const changed = project.activePage !== index;
    project.activePage = index;
    if (changed) restore(current());
    notice();
    draw();
  }
  function move(offset) {
    checkpoint();
    const page = project.pages.splice(project.activePage, 1)[0];
    project.activePage += offset;
    project.pages.splice(project.activePage, 0, page);
    draw();
  }

  $('previous-page').onclick = () => selectPage(project.activePage - 1);
  $('next-page').onclick = () => selectPage(project.activePage + 1);
  function switchWorkspace() {
    stopPlayback();
    if (expanded) editorProject = project;
    else standalone = project;
    expanded = !expanded;
    project = expanded ? editorProject : standalone;
    lastDraft = undefined;
    $('project-tools').hidden = !expanded;
    $('page-search').value = '';
    restore(current());
    draw();
    if (expanded) onProjectOpened();
  }
  $('project-mode').onclick = () => run('Switching workspace…', async () => {
    let copyWork = false;
    if (!expanded && hasWork()) {
      const dialog = $('workspace-dialog');
      dialog.returnValue = 'cancel';
      const choice = new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
      dialog.showModal();
      const action = await choice;
      if (action === 'cancel') return notice();
      copyWork = action === 'create';
    }
    dirty = true;
    await saveDraft();
    if (copyWork) {
      editorProject = structuredClone(standalone);
      for (const page of editorProject.pages) page.settings.speakPageTitle = true;
      projectId = newId();
    }
    switchWorkspace();
    await saveDraft();
    notice();
  });
  $('project-name').oninput = () => { project.name = $('project-name').value.trim() || 'Untitled audiobook'; };
  $('project-name').onblur = () => { $('project-name').value = project.name; };
  $('page-name').oninput = () => {
    current().title = $('page-name').value.trim() || 'Page ' + position();
    updatePromptTitle();
    drawPages();
  };
  $('page-name').onblur = () => { $('page-name').value = current().title; };
  $('add-page').onclick = () => {
    project.pages.push(blankPage('Page ' + (project.pages.length + 1)));
    selectPage(project.pages.length - 1);
    $('page-name').focus();
    $('page-name').select();
  };
  $('move-before').onclick = () => move(-1);
  $('move-after').onclick = () => move(1);
  $('remove-page').onclick = () => {
    if (project.pages.length < 2 || !window.confirm('Remove “' + current().title + '” and its audio from this audiobook?')) return;
    project.pages.splice(project.activePage, 1);
    project.activePage = Math.min(project.activePage, project.pages.length - 1);
    restore(current());
    notice();
    draw();
  };

  async function run(message, task) {
    if (working || studioBusy) return;
    checkpoint();
    working = true;
    updateLocks();
    notice(message);
    try { await task(); }
    catch (error) { notice(error.message || String(error)); }
    finally { working = false; updateLocks(); }
  }
  const batchDialog = $('batch-dialog');
  const batchPages = $('batch-pages');
  const batchDelivery = setupDeliveryControls($('batch-delivery'), 'batch-', () => {});
  $('batch-settings-mode').onchange = () => {
    $('batch-delivery').hidden = $('batch-settings-mode').value !== 'shared';
  };
  let batchRunning = false;
  const selectedChapters = () => [...batchPages.querySelectorAll('input:checked')];
  function updateBatchSelection() {
    const count = selectedChapters().length;
    $('batch-start').disabled = !count || batchRunning;
    $('batch-start').textContent = 'Generate selected (' + count + ')';
  }
  $('batch-open').onclick = () => {
    checkpoint();
    $('batch-voice').replaceChildren(...[...$('voice').children].map(group => group.cloneNode(true)));
    $('batch-breath').value = String(current().settings.breathDb ?? 0);
    batchDelivery.restore(current().settings);
    $('batch-settings-mode').value = 'chapter';
    $('batch-delivery').hidden = true;
    batchPages.querySelectorAll('label').forEach(label => label.remove());
    project.pages.forEach((page, index) => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = index;
      box.disabled = !page.script.trim() || page.script === blankScript;
      label.append(box, ' ' + (index + 1) + ' · ' + page.title + (box.disabled ? ' (empty)' : ''));
      batchPages.append(label);
    });
    $('batch-status').textContent = '';
    updateBatchSelection();
    batchDialog.showModal();
  };
  batchPages.onchange = updateBatchSelection;
  for (const id of ['batch-all', 'batch-none']) $(id).onclick = () => {
    for (const box of batchPages.querySelectorAll('input:enabled')) box.checked = id === 'batch-all';
    updateBatchSelection();
  };
  $('batch-close').onclick = () => batchDialog.close();
  batchDialog.oncancel = event => { if (batchRunning) event.preventDefault(); };
  $('batch-start').onclick = () => run('Generating chapter narration…', async () => {
    const selected = selectedChapters();
    const overrides = $('batch-settings-mode').value === 'shared'
      ? { ...batchDelivery.settings(), breathDb: Number($('batch-breath').value) }
      : { voice: $('batch-voice').value };
    const engine = new Worker(new URL('./synthesis.js', import.meta.url), { type: 'module' });
    const output = $('batch-status');
    let completed = 0;
    const controller = new AbortController();
    const stop = $('batch-stop');
    stop.onclick = () => controller.abort();
    stop.hidden = false;
    batchRunning = true;
    const controls = ['batch-pages', 'batch-delivery', 'batch-settings-mode', 'batch-voice', 'batch-close', 'batch-all', 'batch-none', 'batch-start'];
    controls.forEach(id => { $(id).disabled = true; });
    try {
      for (const box of selected) {
        const page = project.pages[Number(box.value)];
        output.textContent = 'Generating ' + (completed + 1) + ' of ' + selected.length + ' · ' + page.title;
        const settings = { ...page.settings, ...overrides };
        const track = await renderChapter(engine, { ...page, settings }, settings.voice, controller.signal);
        replaceChapterNarration(page, track, settings.voice);
        page.settings = settings;
        if (page === current()) restore(page);
        scheduleSave();
        box.checked = false;
        completed++;
      }
      output.textContent = 'Generated narration and captions for ' + completed + (completed === 1 ? ' chapter.' : ' chapters.');
    } catch (error) {
      if (controller.signal.aborted) output.textContent = 'Stopped. ' + completed + ' of ' + selected.length + ' chapters completed.';
      else output.textContent += ' — ' + error.message + '. Completed chapters have been kept.';
    } finally {
      engine.terminate();
      stop.onclick = null;
      stop.hidden = true;
      batchRunning = false;
      controls.forEach(id => { $(id).disabled = false; });
      updateBatchSelection();
      notice(output.textContent);
    }
  });
  function download(blob, suffix) {
    const link = document.createElement('a');
    link.download = safeName(project.name) + suffix;
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function datedSuffix(ending) {
    const now = new Date();
    const timestamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(),
      now.getHours(), now.getMinutes(), now.getSeconds()].map(value => String(value).padStart(2, '0')).join('-');
    return '-' + timestamp + ending;
  }
  async function save(zip, close = false) {
    await run(zip ? 'Packing all pages…' : 'Saving audiobook…', async () => {
      const blob = await (zip ? projectZip(project) : projectFile(project));
      if (!zip) {
        dirty = true;
        const saved = await saveDraft();
        download(blob, datedSuffix('.json'));
        if (!saved) return notice('JSON downloaded. Browser storage was unavailable, so the audiobook remains open.');
        if (close) {
          switchWorkspace();
          await saveDraft();
        }
        return notice('Audiobook saved in this browser and downloaded as JSON.');
      }
      download(blob, datedSuffix('.zip'));
      notice('Audiobook ZIP exported.');
    });
  }
  function drawLinks() {
    const list = $('chapter-link-list');
    list.replaceChildren();
    for (const [index, link] of chapterLinks(current().links).entries()) {
      const item = document.createElement('li');
      const anchor = document.createElement('a');
      anchor.href = link.url; anchor.textContent = link.label; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'subtle'; remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove ' + link.label);
      remove.onclick = () => { const links = chapterLinks(current().links); links.splice(index, 1); current().links = links; drawLinks(); scheduleSave(); };
      item.append(anchor, ' ', remove); list.append(item);
    }
  }
  $('chapter-link-url').oninput = e => e.target.setCustomValidity('');
  $('add-chapter-link').onclick = () => {
    const address = $('chapter-link-url'), label = $('chapter-link-label');
    const link = chapterLink(label.value, address.value.trim());
    if (!link) { address.setCustomValidity('Enter an http or https web address without login details.'); address.reportValidity(); return; }
    current().links = [...chapterLinks(current().links), link];
    address.value = label.value = ''; drawLinks(); scheduleSave();
  };
  setupQuizEditor(current, draw);
  $('cover-description').oninput = event => { project.coverDescription = event.target.value; scheduleSave(); };
  function drawCoverImage() {
    const image = $('cover-thumbnail');
    const source = project.coverImage;
    const available = /^data:image\/(?:png|jpeg|webp);base64,/i.test(source || '');
    $('cover-current').hidden = !available;
    if (available) image.src = source;
    else image.removeAttribute('src');
  }
  $('remove-cover').onclick = () => { delete project.coverImage; drawCoverImage(); scheduleSave(); };
  $('choose-chapter-image').onclick = () => $('chapter-image-file').click();
  function drawChapterImage() {
    const page = current();
    $('chapter-image-current').hidden = !page.chapterImage;
    $('chapter-upload-label').textContent = page.chapterImage ? 'Replace image' : 'Add image';
    if (page.chapterImage) $('chapter-thumbnail').src = page.chapterImage;
    else $('chapter-thumbnail').removeAttribute('src');
    $('chapter-image-alt').value = page.chapterImageAlt || '';
  }
  function clearChapterImage() {
    delete current().chapterImage;
    delete current().chapterImageAlt;
    drawChapterImage();
  }
  $('remove-chapter-image').onclick = () => { clearChapterImage(); scheduleSave(); };
  $('chapter-image-alt').oninput = event => {
    current().chapterImageAlt = event.target.value;
    scheduleSave();
  };
  function imageUpload(input, apply) {
    $(input).onchange = event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      run('Preparing image…', async () => {
        const image = await createImageBitmap(file);
        try {
          const factor = Math.min(1, 1600 / Math.max(image.width, image.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.width * factor));
          canvas.height = Math.max(1, Math.round(image.height * factor));
          canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
          apply(canvas.toDataURL('image/webp', .85));
          scheduleSave();
        } finally { image.close(); }
      });
    };
  }
  imageUpload('cover-file', image => { project.coverImage = image; drawCoverImage(); });
  imageUpload('chapter-image-file', image => { current().chapterImage = image; drawChapterImage(); });
  $('chapter-gap').oninput = () => {
    if ($('chapter-gap').validity.valid) project.chapterGap = $('chapter-gap').valueAsNumber;
  };
  $('chapter-format').onchange = () => { project.chapterFormat = $('chapter-format').value; };
  function exportChapters(kind) {
    if (!$('chapter-gap').reportValidity()) return;
    void run('Joining chapters and synchronizing captions…', async () => {
      if (kind === 'scorm' || kind === 'web') download(await playerPackage(project, kind), datedSuffix('-' + kind + '.zip'));
      else if (kind === 'zip') download(await chapterZip(project), datedSuffix('-chapters.zip'));
      else {
        const { wav, captions } = await joinChapters(project);
        const audio = kind === 'wav';
        download(audio ? wav : captions, datedSuffix('-chapters.' + (audio ? 'wav' : (project.chapterFormat ?? 'SRT').toLowerCase())));
      }
      notice('Chapter download started.');
    });
  }
  const previewDialog = $('scorm-preview-dialog');
  const previewFrame = $('scorm-preview-frame');
  let playerPreview;
  $('preview-scorm').onclick = () => {
    if (!$('chapter-gap').reportValidity()) return;
    void run('Preparing chapter player preview…', async () => {
      playerPreview = await scormPreview(project);
      previewFrame.srcdoc = playerPreview.html;
      previewDialog.showModal();
      notice();
    });
  };
  $('close-scorm-preview').onclick = () => previewDialog.close();
  previewDialog.onclose = () => {
    previewFrame.removeAttribute('srcdoc');
    playerPreview?.release();
    playerPreview = undefined;
    $('preview-scorm').focus();
  };
  $('download-web').onclick = () => exportChapters('web');
  $('download-scorm').onclick = () => exportChapters('scorm');
  $('download-chapters').onclick = () => exportChapters('zip');
  $('download-chapter-audio').onclick = () => exportChapters('wav');
  $('download-chapter-captions').onclick = () => exportChapters('captions');
  $('download-json').onclick = () => save(false);
  $('save-project-only').onclick = () => save(false);
  $('save-project').onclick = () => save(false, true);
  $('back-to-project').onclick = () => {
    $('downloads-page').hidden = true;
    $('editor-page').hidden = false;
    $('download-package').focus();
  };
  function updatePageSelection() {
    const list = $('audio-page-list');
    const count = list.querySelectorAll(':checked').length;
    $('selected-page-count').value = count + (count === 1 ? ' page selected' : ' pages selected');
    $('select-all-audio-pages').disabled = !list.querySelector('input:not([disabled]):not(:checked)');
    $('clear-all-audio-pages').disabled = count === 0;
    $('download-selected-pages').disabled = count === 0;
  }
  function selectAudioPages(checked) {
    for (const input of $('audio-page-list').querySelectorAll('input:not([disabled])')) input.checked = checked;
    updatePageSelection();
  }
  $('audio-page-list').onchange = updatePageSelection;
  $('select-all-audio-pages').onclick = () => selectAudioPages(true);
  $('clear-all-audio-pages').onclick = () => selectAudioPages(false);
  $('download-selected-pages').onclick = () => {
    const selected = new Set(Array.from($('audio-page-list').querySelectorAll(':checked'), input => Number(input.value)));
    if (!selected.size) return;
    void run('Packing selected pages…', async () => {
      download(await projectZip(project, selected), datedSuffix('-selected-pages.zip'));
      notice('Audio and captions exported for ' + selected.size + (selected.size === 1 ? ' page.' : ' pages.'));
    });
  };
  $('download-full-project').onclick = () => save(true);
  $('download-package').onclick = () => {
    checkpoint();
    drawDownloads();
    stopPlayback();
    $('editor-page').hidden = true;
    $('downloads-page').hidden = false;
    window.scrollTo(0, 0);
    $('downloads-heading').focus();
    notice();
  };
  function hasWork() {
    return project.pages.length > 1 || !['Untitled audiobook', 'Untitled project'].includes(project.name) || current().title !== 'Page 1' ||
      (current().conversation.pacing?.style ?? 'original') !== 'original' ||
      Object.keys(current().sounds ?? {}).length > 0 || Object.keys(current().soundMixes ?? {}).length > 0 || current().conversation.theme !== empty.conversation.theme || (current().conversation.breathDb ?? 0) !== 0 || current().script !== empty.script || current().conversation.script !== empty.conversation.script || current().dialogue || current().voice || current().record || JSON.stringify(current().settings) !== JSON.stringify(blankPage('Page 1', expanded).settings);
  }
  async function keepCurrent() {
    if (!hasWork()) return true;
    dirty = true;
    return await saveDraft() || window.confirm('Browser storage could not save this audiobook. Continue without saving it?');
  }
  $('new-project').onclick = () => run('Starting an audiobook…', async () => {
    if (!await keepCurrent()) return notice('Current audiobook kept.');
    projectId = newId();
    project = { name: 'Untitled audiobook', pages: [blankPage('Page 1')], activePage: 0 };
    $('page-search').value = '';
    restore(current());
    notice();
    draw();
    requestAnimationFrame(() => { $('project-name').focus(); $('project-name').select(); });
  });
  const importDialog = $('pptx-dialog');
  $('import-pptx').onclick = () => {
    $('pptx-file').value = $('pptx-range').value = '';
    $('pptx-status').hidden = true;
    importDialog.showModal();
  };
  $('pptx-close').onclick = () => importDialog.close();
  importDialog.oncancel = event => { if (working) event.preventDefault(); };
  $('pptx-form').onsubmit = event => {
    event.preventDefault();
    const file = $('pptx-file').files[0];
    if (!file) return;
    const range = $('pptx-range').value.trim();
    void run('Importing PowerPoint slides and notes…', async () => {
      let slides = await importPowerPoint(file, $('pptx-content').value);
      if (range) {
        const selected = new Set();
        for (const item of range.split(',')) {
          const match = item.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
          const first = Number(match?.[1]), last = Number(match?.[2] ?? first);
          if (!match || first < 1 || last < first || last > slides.length) {
            throw new Error('Choose slide numbers from 1 to ' + slides.length + '.');
          }
          for (let n = first; n <= last; n++) selected.add(n);
        }
        slides = slides.filter((slide, index) => selected.has(index + 1));
      }
      const pages = slides.map(({ title, script }) => {
        const page = blankPage(title);
        page.script = script;
        page.conversation.script = script;
        return page;
      });
      const first = hasWork() ? project.pages.length : 0;
      if (!first) project.name = file.name.replace(/\.pptx$/i, '').trim().slice(0, 100) || project.name;
      project.pages = [...project.pages.slice(0, first), ...pages];
      project.activePage = first;
      $('page-search').value = '';
      stopPlayback();
      restore(current());
      draw();
      importDialog.close();
      notice('Imported ' + pages.length + (pages.length === 1 ? ' slide.' : ' slides.'));
    });
  };
  const picker = $('open-dialog');
  async function removeStockSampleCopies(sample, keepId) {
    const tx = database.transaction(['projects', 'catalog'], 'readwrite');
    const projects = tx.objectStore('projects');
    const catalog = tx.objectStore('catalog');
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const entries = await read(catalog.getAll());
    await Promise.all(entries.filter(entry => entry.id !== keepId && entry.name === sample.name).map(async entry => {
      const saved = (await read(projects.get(entry.id)))?.project;
      if (!saved || saved.coverImage !== sample.coverImage || saved.coverDescription !== sample.coverDescription ||
          saved.pages.length !== sample.pages.length) return;
      const matches = saved.pages.every((page, i) => {
        const stock = sample.pages[i];
        return !page.links?.length && !page.quiz?.length && (!page.chapterImage || page.chapterImage === stock.chapterImage && page.chapterImageAlt === stock.chapterImageAlt) && page.title === stock.title && page.script === stock.script &&
          JSON.stringify(page.conversation) === JSON.stringify(stock.conversation) &&
          JSON.stringify(page.settings) === JSON.stringify(stock.settings) &&
          !page.record && !page.matched && !Object.keys(page.sounds || {}).length &&
          ['voice', 'dialogue'].every(key => !page[key] || (page[key].blob?.size === stock[key]?.blob?.size &&
            JSON.stringify(page[key].cues) === JSON.stringify(stock[key]?.cues)));
      });
      if (matches) {
        projects.delete(entry.id);
        catalog.delete(entry.id);
      }
    }));
    await done;
  }
  $('open-sample-project').onclick = () => {
    picker.close();
    void run('Opening sample audiobook…', async () => {
      if (!await keepCurrent()) return notice('Current audiobook kept.');
      const sample = await loadSampleProject(validateSettings);
      stopPlayback();
      projectId = newId();
      project = sample;
      $('page-search').value = '';
      setListExpanded(true);
      restore(current());
      draw();
      dirty = true;
      if (await saveDraft()) await removeStockSampleCopies(sample, projectId);
      notice('Opened The ice cube challenge. All four chapters are ready to play.');
    });
  };
  $('open-close').onclick = () => picker.close();
  $('browse-project').onclick = () => $('project-file').click();
  $('open-project').onclick = async () => {
    const list = $('saved-projects');
    list.replaceChildren();
    picker.showModal();
    $('saved-message').textContent = 'Loading saved audiobooks…';
    try {
      checkpoint();
      if (database && hasWork()) { dirty = true; await saveDraft(); }
      const entries = await read(database.transaction('catalog').objectStore('catalog').getAll());
      entries.sort((a, b) => b.updated - a.updated);
      $('saved-message').textContent = entries.length ? 'Saved in this browser' : 'No audiobooks saved in this browser yet.';
      for (const item of entries) {
        const button = document.createElement('button');
        button.className = 'secondary';
        button.textContent = item.name;
        const detail = document.createElement('small');
        detail.textContent = [item.id === projectId ? 'Current audiobook' : '', item.pages + (item.pages === 1 ? ' page' : ' pages'), new Date(item.updated).toLocaleString()].filter(Boolean).join(' · ');
        button.append(detail);
        button.onclick = () => {
          picker.close();
          void run('Opening audiobook…', async () => {
            if (item.id !== projectId) {
              if (!await keepCurrent()) return notice('Current audiobook kept.');
              const saved = await read(database.transaction('projects').objectStore('projects').get(item.id));
              if (!saved) throw new Error('This audiobook is no longer available.');
              stopPlayback();
              projectId = item.id;
              project = saved.project;
              setListExpanded(saved.listExpanded !== false);
              restore(current());
            }
            $('page-search').value = '';
            draw();
            dirty = true;
            await saveDraft();
            notice('Opened ' + project.name + '.');
          });
        };
        const row = document.createElement('div');
        const clear = document.createElement('button');
        clear.type = 'button';
        clear.className = 'preview-link';
        clear.textContent = 'Clear';
        clear.setAttribute('aria-label', 'Clear ' + item.name + ' from this browser');
        const confirmation = document.createElement('div');
        confirmation.hidden = true;
        const question = document.createElement('span');
        question.textContent = 'Clear “' + item.name + '” and its saved audio from this browser?';
        const cancel = document.createElement('button');
        cancel.textContent = 'Cancel';
        const confirm = document.createElement('button');
        confirm.textContent = 'Confirm clear';
        confirmation.append(question, cancel, confirm);
        clear.onclick = () => {
          confirmation.hidden = false;
          cancel.focus();
        };
        cancel.onclick = () => {
          confirmation.hidden = true;
          clear.focus();
        };
        confirm.onclick = async () => {
          const active = item.id === projectId;
          picker.inert = true;
          if (active) clearTimeout(timer);
          try {
            const tx = database.transaction(['projects', 'catalog', 'session'], 'readwrite');
            tx.objectStore('projects').delete(item.id);
            tx.objectStore('catalog').delete(item.id);
            if (active) tx.objectStore('session').delete('active');
            await new Promise((resolve, reject) => {
              tx.oncomplete = resolve;
              tx.onabort = () => reject(tx.error);
            });
            if (active) {
              stopPlayback();
              projectId = newId();
              project = { name: 'Untitled audiobook', pages: [blankPage('Page 1')], activePage: 0 };
              $('page-search').value = '';
              restore(current());
              draw();
              clearTimeout(timer);
              dirty = false;
              lastDraft = undefined;
              localStorage.removeItem(draftKey);
            }
            row.remove();
            $('saved-message').textContent = list.children.length ? 'Saved in this browser' : 'No audiobooks saved in this browser yet.';
          } catch {
            $('saved-message').textContent = 'Could not clear this audiobook. Please try again.';
          } finally {
            picker.inert = false;
            (list.querySelector('button') ?? $('browse-project')).focus();
          }
        };
        row.append(button, clear, confirmation);
        list.append(row);
      }
    } catch { $('saved-message').textContent = 'Browser audiobooks are unavailable. You can still open a JSON file.'; }
  };
  $('project-file').onchange = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    picker.close();
    void run('Reading audiobook…', async () => {
      const loaded = await openProject(file, validateSettings);
      if (!await keepCurrent()) return notice('Current audiobook kept.');
      picker.close();
      stopPlayback();
      projectId = newId();
      project = loaded;
      $('page-search').value = '';
      restore(current());
      draw();
      notice('Opened ' + project.pages.length + (project.pages.length === 1 ? ' page.' : ' pages.'));
    });
  };
  function restoreScripts() {
    try {
      const projectDraft = localStorage.getItem(draftKey);
      const standaloneDraft = localStorage.getItem(standaloneKey);
      const mode = localStorage.getItem(modeKey);
      for (const [key, raw] of [[draftKey, projectDraft], [standaloneKey, standaloneDraft]]) {
        if (!raw) continue;
        const saved = JSON.parse(raw);
        const modes = ['voice', 'dialogue', 'record'];
        if (!Array.isArray(saved.pages) || !Number.isInteger(saved.activePage) || !saved.pages[saved.activePage] ||
            typeof saved.name !== 'string' || !saved.pages.every(page => page && typeof page.title === 'string' &&
              typeof page.script === 'string' && page.script.length <= scriptLimit &&
              (page.dialogue === undefined || (typeof page.dialogue === 'string' && page.dialogue.length <= scriptLimit)) &&
              modes.includes(page.source) && [...modes, 'captions'].includes(page.mode))) throw new Error();
        const workspace = { name: saved.name, activePage: saved.activePage, pages: saved.pages.map(draft => {
          const page = blankPage(draft.title, draft.speakPageTitle ?? (key === draftKey));
          page.script = draft.script;
          page.conversation.script = draft.dialogue ?? draft.script;
          page.source = draft.source;
          page.mode = draft.mode;
          return page;
        }) };
        if (key === draftKey) editorProject = workspace;
        else standalone = workspace;
        if (mode === null && key === draftKey) expanded = Boolean(saved.expanded);
      }
      if (mode !== null) expanded = mode === 'true';
      project = expanded ? editorProject : standalone;
      restore(current());
      draw();
    } catch {
      notice('Could not restore the browser draft.');
    }
  }
  async function openAutosave() {
    working = true;
    updateLocks();
    let restored = false;
    try {
      database = await new Promise((resolve, reject) => {
        const req = indexedDB.open('sano-local-tts-project', 2);
        req.onupgradeneeded = event => {
          const db = req.result;
          if (!event.oldVersion) db.createObjectStore('projects');
          const catalog = db.createObjectStore('catalog', { keyPath: 'id' });
          const session = db.createObjectStore('session');
          if (event.oldVersion === 1) {
            const old = req.transaction.objectStore('projects').get('current');
            old.onsuccess = () => {
              if (!old.result) return;
              const { project } = old.result;
              catalog.put({ id: 'current', name: project.name, pages: project.pages.length, updated: Date.now() });
              session.put('current', 'active');
            };
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const active = await read(database.transaction('session').objectStore('session').get('active'));
      const saved = active && await read(database.transaction('projects').objectStore('projects').get(active));
      const session = database.transaction('session').objectStore('session');
      const [single, mode] = await Promise.all([read(session.get('standalone')), read(session.get('projectMode'))]);
      if (saved || single || mode !== undefined) {
        if (saved) {
          projectId = active;
          editorProject = saved.project;
          setListExpanded(saved.listExpanded !== false);
        }
        if (single) standalone = single.project;
        expanded = mode ?? Boolean(saved?.expanded);
        project = expanded ? editorProject : standalone;
        $('project-tools').hidden = !expanded;
        restore(current());
        draw();
        if (expanded) onProjectOpened();
        restored = true;
      }
    } catch {
      database = undefined;
    } finally {
      if (!restored) restoreScripts();
      initializing = working = false;
      updateLocks();
      if (!database) notice(storageError);
      if (lastDraft && database && !restored) scheduleSave();
    }
  }
  for (const event of ['input', 'change', 'click']) {
    document.querySelector('main').addEventListener(event, e => {
      if (!e.target.closest('.chapter-search, #page-search-tools')) scheduleSave();
    });
  }
  void openAutosave();
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraft(); });
  window.addEventListener('pagehide', saveDraft);
  drawPages();
  function studioContext() {
    // Search unsaved edits as well, without switching tabs or synchronising
    // the three editors just because the user asked a question.
    const active = { ...current(), ...snapshot(false) };
    const draft = draftScripts();
    active.script = draft.script;
    active.conversation.script = draft.dialogue;
    const pages = project.pages.slice();
    pages[project.activePage] = active;
    return { pages, active, expanded, index: project.activePage };
  }
  return { clearChapterImage, onNewChapterAudio, scheduleSave, studioContext, selectPage,
    setBusy(value) { if (studioBusy && !value) scheduleSave(); studioBusy = value; updateLocks(); } };
}
