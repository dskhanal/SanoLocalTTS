/* global lesson, scriptFinder */
(() => {
  const el = id => document.getElementById(id);
  const audio = el('audio');
  const chapters = el('chapters');
  let preferredView = lesson.startWithCaptionedImage ? 'image' : 'caption';
  el('open-chapter-image').onclick = () => {
    const image = el('chapter-image');
    el('large-chapter-image').src = image.src;
    el('large-image-description').textContent = image.alt;
    el('large-image-description').hidden = !image.alt;
    el('image-viewer').showModal();
  };
  el('playback-speed').onchange = event => {
    const rate = Number(event.target.value);
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
  };
  document.title = el('title').textContent = lesson.title;
  el('cover-title').textContent = lesson.title;
  if (lesson.description) {
    el('description').textContent = lesson.description;
    el('description').hidden = false;
  }
  if (/^data:image\/(?:png|webp|jpeg);base64,/i.test(lesson.coverImage || '')) {
    el('cover-image').src = lesson.coverImage;
    el('cover-image').hidden = false;
  }
  const fullscreen = el('fullscreen');
  const displaySettings = el('display-settings');
  fullscreen.hidden = !document.fullscreenEnabled;
  function syncFullscreen() {
    const active = Boolean(document.fullscreenElement);
    fullscreen.title = active ? 'Exit full screen' : 'Enter full screen';
    fullscreen.setAttribute('aria-label', fullscreen.title);
    fullscreen.setAttribute('aria-pressed', String(active));
    el('fullscreen-icon').setAttribute('d', active ? 'M3 9h6V3m12 6h-6V3M9 21v-6H3m12 6v-6h6' : 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6');
  }
  document.addEventListener('fullscreenchange', syncFullscreen);
  fullscreen.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { syncFullscreen(); }
  };
  el('begin').onclick = () => {
    el('mode-menu').open = false;
    el('skip-title').before(displaySettings);
    el('cover').hidden = true;
    el('lesson-layout').hidden = false;
    reporter?.begin(current);
    startChapterAudio();
    el('reading').focus();
  };
  el('title').onclick = () => {
    reporter?.leave();
    audio.pause();
    updateProgress(true);
    el('lesson-layout').hidden = true;
    el('mode-menu').open = false;
    document.body.append(displaySettings);
    el('cover').hidden = false;
    cancelIntro();
    el('begin').focus();
  };
  const root = document.documentElement;
  const theme = el('theme'), color = el('color');
  const highlight = el('highlight-enabled'), highlightColor = el('highlight-color');
  const underline = el('underline-enabled'), underlineColor = el('underline-color');
  const firstCues = lesson.chapters.map(chapter => lesson.cues.find(cue => cue.start >= chapter.start && cue.start < chapter.end));
  let introTimer;
  function cancelIntro() {
    clearTimeout(introTimer);
    introTimer = undefined;
  }
  function startChapterAudio() {
    cancelIntro();
    const chapter = lesson.chapters[current];
    if (skipTitles && audio.currentTime < chapter.scriptStart) seekAudio(chapter.scriptStart);
    const first = firstCues[current]?.start ?? chapter.start;
    const lead = Math.max(0, first - audio.currentTime) / audio.playbackRate;
    const delay = audio.currentTime <= chapter.start + .12 ? Math.max(0, 1000 - lead * 1000) : 0;
    if (delay) {
      audio.pause();
      introTimer = setTimeout(() => {
        cancelIntro();
        audio.play().catch(playbackState);
      }, delay);
      render();
    } else audio.play().catch(playbackState);
  }
  const hideSpoken = el('hide-spoken');
  const spacing = el('caption-spacing');
  let captionPercent = 100;
  const preferenceKey = 'sano.chapter-player.appearance';
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    if (Number.isInteger(saved?.captionPercent) && saved.captionPercent >= 75 && saved.captionPercent <= 200) captionPercent = saved.captionPercent;
    if (saved?.theme === 'light') theme.value = 'light';
    if (/^#[0-9a-f]{6}$/i.test(saved?.color)) color.value = saved.color;
    if (Array.from(spacing.options).some(option => option.value === saved?.spacing)) spacing.value = saved.spacing;
    hideSpoken.checked = saved?.hideSpoken === true;
    underline.checked = saved?.underline === true;
    if (/^#[0-9a-f]{6}$/i.test(saved?.underlineColor)) underlineColor.value = saved.underlineColor;
    highlight.checked = saved?.highlight !== false;
    highlightColor.value = /^#[0-9a-f]{6}$/i.test(saved?.highlightColor) ? saved.highlightColor : color.value;
  } catch { /* Browser storage is optional in an LMS frame. */ }
  function contrast(value) {
    const channels = value.slice(1).match(/../g).map(hex => {
      const n = parseInt(hex, 16) / 255;
      return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4;
    });
    const luminance = .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
    return luminance > .179 ? '#000' : '#fff';
  }
  function appearance() {
    root.style.setProperty('--caption-spacing', spacing.value);
    root.style.setProperty('--underline-color', underlineColor.value);
    root.dataset.underline = underline.checked ? 'on' : 'off';
    root.dataset.theme = theme.value;
    root.dataset.highlight = highlight.checked ? 'on' : 'off';
    root.style.setProperty('--accent', color.value);
    root.style.setProperty('--on-accent', contrast(color.value));
    root.style.setProperty('--highlight', highlightColor.value);
    root.style.setProperty('--on-highlight', contrast(highlightColor.value));
  }
  function saveAppearance() {
    appearance();
    try { localStorage.setItem(preferenceKey, JSON.stringify({ theme: theme.value, color: color.value, highlight: highlight.checked, highlightColor: highlightColor.value, underline: underline.checked, underlineColor: underlineColor.value, spacing: spacing.value, hideSpoken: hideSpoken.checked, captionPercent })); } catch {}
  }
  function segmented(select, container) {
    for (const option of select.options) {
      const button = document.createElement('button');
      button.textContent = option.text;
      button.setAttribute('aria-pressed', String(select.value === option.value));
      button.onclick = () => {
        select.value = option.value;
        saveAppearance();
        for (const sibling of container.children) sibling.setAttribute('aria-pressed', String(sibling === button));
      };
      container.append(button);
    }
  }
  segmented(theme, el('theme-buttons'));
  segmented(spacing, el('spacing-buttons'));
  for (const [name, hex] of Object.entries({Green:'#9ce3a1', Blue:'#82a9f0', Amber:'#f3b767', Rose:'#e78eb4', Lavender:'#b9a4ee'})) {
    const swatch = document.createElement('button');
    swatch.style.background = hex;
    swatch.setAttribute('aria-label', name + ' accent');
    swatch.onclick = () => { color.value = hex; saveAppearance(); };
    el('palette').insertBefore(swatch, color);
  }
  function closeDisplay() {
    el('mode-menu').open = false;
    el('mode-menu').querySelector('summary').focus();
  }
  el('close-display').onclick = closeDisplay;
  function toggleFontPanel(open) {
    el('font-panel').hidden = !open;
    el('aa').setAttribute('aria-expanded', String(open));
    if (open) el('font-slider').focus();
  }
  el('aa').onclick = () => toggleFontPanel(el('font-panel').hidden);
  document.addEventListener('click', event => {
    if (!el('font-panel').hidden && !event.target.closest('.font-tool')) toggleFontPanel(false);
  });
  el('font-panel').onkeydown = event => {
    if (event.key === 'Escape') {
      toggleFontPanel(false);
      el('aa').focus();
    }
  };
  el('font-slider').oninput = event => resizeCaption(Number(event.target.value) - captionPercent);
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && el('mode-menu').open) closeDisplay(); });
  appearance();
  theme.onchange = color.onchange = highlight.onchange = highlightColor.onchange = saveAppearance;
  hideSpoken.onchange = () => { saveAppearance(); render(); };
  underline.onchange = underlineColor.onchange = spacing.onchange = saveAppearance;
  color.oninput = underlineColor.oninput = highlightColor.oninput = appearance;
  function shortTitle(title) {
    const words = title.trim().split(/\s+/);
    return words.length > 6 ? words.slice(0, 6).join(' ') : title;
  }
  let quizSeek = false;
  function seekAudio(time) {
    quizSeek = true;
    reporter?.seek(time);
    audio.currentTime = time;
  }
  function playChapter(chapter) {
    seekAudio(skipTitles && chapter.scriptStart ? chapter.scriptStart : chapter.start);
    render();
    startChapterAudio();
  }
  lesson.chapters.forEach((chapter, index) => {
    const label = shortTitle(chapter.title);
    chapters.add(new Option((index + 1) + ' · ' + label, index));
    const button = document.createElement('button');
    const number = document.createElement('span');
    number.className = 'number';
    number.textContent = index + 1;
    const title = document.createElement('span');
    title.textContent = label;
    const length = document.createElement('small');
    length.textContent = clock(chapter.end - chapter.start);
    title.append(length);
    const tick = document.createElement('span');
    tick.className = 'nav-tick';
    tick.setAttribute('aria-hidden', 'true');
    button.append(tick, number, title);
    button.title = chapter.title;
    button.setAttribute('aria-label', (index + 1) + '. ' + chapter.title);
    button.onclick = () => {
      if (el('search').value) clearSearch();
      playChapter(chapter);
      el('reading').focus();
    };
    el('nav').append(button);
  });
  const chapterButtons = Array.from(el('nav').children);
  const count = lesson.chapters.length;
  el('metadata').textContent = count + (count === 1 ? ' chapter · ' : ' chapters · ') + clock(lesson.chapters.at(-1).end) + ' · Captions and script included';
  function clock(seconds) {
    const total = Math.floor(seconds || 0);
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }
  const mute = el('mute');
  function syncMute() {
    mute.setAttribute('aria-pressed', String(audio.muted));
    mute.title = audio.muted ? 'Unmute audio' : 'Mute audio';
    el('mute-indicator').setAttribute('d', audio.muted ? 'M16 9l6 6m0-6-6 6' : 'M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14');
  }
  mute.onclick = () => { audio.muted = !audio.muted; };
  audio.addEventListener('volumechange', syncMute);
  syncMute();
  function playbackState() {
    el('play').textContent = audio.paused ? '▶' : 'Ⅱ';
    el('play').setAttribute('aria-label', audio.paused ? 'Play' : 'Pause');
  }
  let playbackFrame;
  function tick() {
    render();
    if (!audio.paused) playbackFrame = requestAnimationFrame(tick);
  }
  audio.onplay = () => { playbackState(); cancelAnimationFrame(playbackFrame); tick(); };
  audio.onpause = () => { playbackState(); cancelAnimationFrame(playbackFrame); render(); };
  el('play').onclick = () => { cancelIntro(); if (audio.paused) audio.play().catch(playbackState); else audio.pause(); };
  function skipSeconds(delta) {
    cancelIntro();
    if (!Number.isFinite(audio.duration)) return;
    seekAudio(Math.max(0, Math.min(audio.duration, audio.currentTime + delta)));
    render();
  }
  el('rewind-five').onclick = () => skipSeconds(-5);
  el('forward-five').onclick = () => skipSeconds(5);
  el('seek').oninput = () => { cancelIntro(); seekAudio(Number(el('seek').value)); render(); };
  function findApi(frame) {
    try {
      while (frame) {
        if (frame.API) return frame.API;
        if (frame.parent === frame) break;
        frame = frame.parent;
      }
    } catch { /* A standalone launch may have a cross-origin parent. */ }
  }
  const api = lesson.preview ? undefined : findApi(window) || findApi(window.opener);
  const connected = api?.LMSInitialize('') === 'true';
  if (connected && api.LMSGetValue('cmi.core.lesson_status') === 'not attempted') api.LMSSetValue('cmi.core.lesson_status', 'incomplete');
  // Interaction rows belong to this LMS learner/attempt. One chapter row is one
  // forward pass; a backward seek or a fresh chapter visit starts another pass.
  function createReporter(api) {
    const launched = performance.now();
    // The summary can be read on resume; interaction rows retain the full history.
    let summary = { version: 1, started: null, finished: null, views: {} };
    try {
      const saved = JSON.parse(api.LMSGetValue('cmi.suspend_data'));
      if (saved?.version === 1 && saved.views && typeof saved.views === 'object') summary = saved;
    } catch {}
    function saveSummary() {
      const data = JSON.stringify(summary);
      if (data.length <= 4096) api.LMSSetValue('cmi.suspend_data', data);
    }
    const session = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    let serial = 0, pass, begun = false, finished = false, pendingSearch = '';
    let lastTime = audio.currentTime, lastClock = launched, visible = !document.hidden;
    function duration(seconds) {
      const cs = Math.min(3599999999, Math.max(0, Math.round(seconds * 100)));
      return String(Math.floor(cs / 360000)).padStart(4, '0') + ':' +
        String(Math.floor(cs / 6000) % 60).padStart(2, '0') + ':' +
        String(Math.floor(cs / 100) % 60).padStart(2, '0') + '.' + String(cs % 100).padStart(2, '0');
    }
    function interaction(kind, response, seconds = 0, date = new Date()) {
      const count = api.LMSGetValue('cmi.interactions._count');
      if (!/^\d+$/.test(count)) return;
      const base = 'cmi.interactions.' + count + '.';
      const id = kind + '_' + session + '_' + (++serial);
      if (api.LMSSetValue(base + 'id', id) !== 'true') return;
      api.LMSSetValue(base + 'type', 'fill-in');
      api.LMSSetValue(base + 'time', date.toISOString().slice(11, 19));
      api.LMSSetValue(base + 'student_response', response);
      api.LMSSetValue(base + 'latency', duration(seconds));
      api.LMSSetValue(base + 'result', 'neutral');
    }
    function startPass(index) {
      pass = { index, at: new Date(), spent: 0, media: 0, listening: 0 };
    }
    function endPass() {
      if (!pass) return;
      if (pass.spent <= 0 && pass.media <= 0) { pass = undefined; return; }
      const chapter = lesson.chapters[pass.index];
      const qualified = chapter.end > chapter.start && pass.media >= (chapter.end - chapter.start) / 2;
      const number = pass.index + 1;
      const views = (Number(summary.views[number]) || 0) + Number(qualified);
      if (qualified) summary.views[number] = views;
      interaction('chapter_' + number, JSON.stringify({
        start: pass.at.toISOString(), end: new Date().toISOString(),
        listeningSeconds: +pass.listening.toFixed(2), view50: qualified, repeatViews50: Math.max(0, views - 1)
      }), pass.spent, pass.at);
      pass = undefined;
    }
    function sample() {
      const now = performance.now(), time = audio.currentTime;
      if (pass) {
        const chapter = lesson.chapters[pass.index];
        const delta = Math.max(0, Math.min(time, chapter.end) - Math.max(lastTime, chapter.start));
        // All player seeks rebase lastTime before playback continues.
        const listening = delta / audio.playbackRate;
        pass.media += delta;
        pass.listening += listening;
        pass.spent += visible ? (now - lastClock) / 1000 : listening;
      }
      lastClock = now;
      lastTime = time;
    }
    function search() {
      if (pendingSearch) interaction('search', pendingSearch.slice(0, 255));
      pendingSearch = '';
    }
    function commit() {
      saveSummary();
      api.LMSSetValue('cmi.core.session_time', duration((performance.now() - launched) / 1000));
      api.LMSCommit('');
    }
    document.addEventListener('visibilitychange', () => { sample(); visible = !document.hidden; });
    return {
      begin(index) {
        if (!begun) {
          const date = new Date().toISOString();
          summary.started ??= date;
          interaction('started', date);
          begun = true;
        }
        sample(); startPass(index); commit();
      },
      seek(target) {
        sample();
        if (pass && target < lastTime) { const index = pass.index; endPass(); startPass(index); }
        lastTime = target;
      },
      chapter(index) {
        if (!pass) return;
        const from = lastTime;
        sample();
        const chapter = lesson.chapters[index];
        const carry = Math.max(0, Math.min(audio.currentTime, chapter.end) - Math.max(from, chapter.start));
        if (visible) pass.spent = Math.max(0, pass.spent - carry / audio.playbackRate);
        endPass();
        startPass(index);
        // Carry playback across the exact chapter boundary between time updates.
        pass.media = carry;
        pass.listening = pass.spent = pass.media / audio.playbackRate;
        commit();
      },
      sample,
      checkpointPass() {
        if (!pass) return;
        const index = pass.index;
        sample(); endPass(); startPass(index); commit();
      },
      query(text) { pendingSearch = text.trim(); },
      search,
      leave() { sample(); endPass(); search(); commit(); },
      finish() {
        summary.finished ??= new Date().toISOString();
        if (!finished) { interaction('completed', new Date().toISOString()); finished = true; }
        commit();
      },
      reset() { sample(); endPass(); begun = finished = false; summary = { version: 1, started: null, finished: null, views: {} }; interaction('reset', new Date().toISOString()); commit(); }
    };
  }

  const reporter = connected ? createReporter(api) : null;
  if (connected) el('lms-activity-note').hidden = false;
  let current = -1;
  const lessonKey = JSON.stringify([lesson.title, lesson.chapters.map(c => [c.title, c.end])]);
  const learnerScope = connected ? JSON.stringify(api.LMSGetValue('cmi.core.student_id')) + '.' : '';
  const progressKey = 'sano.played.' + learnerScope + lessonKey;
  const skipQuizzes = el('skip-quizzes');
  skipQuizzes.closest('.mode-row').hidden = !lesson.chapters.some(chapter => chapter.quiz);
  const quizPreferenceKey = progressKey + '.skipQuizzes';
  try { skipQuizzes.checked = localStorage.getItem(quizPreferenceKey) === 'true'; } catch {}
  skipQuizzes.onchange = () => {
    try { localStorage.setItem(quizPreferenceKey, String(skipQuizzes.checked)); } catch {}
  };
  const skipTitleKey = progressKey + '.skipTitles';
  const skipButton = el('skip-title');
  let skipTitles = false;
  try { skipTitles = localStorage.getItem(skipTitleKey) === 'true'; } catch {}
  skipButton.setAttribute('aria-pressed', String(skipTitles));
  skipButton.disabled = !lesson.chapters.some(chapter => chapter.scriptStart > chapter.start);
  skipButton.onclick = () => {
    skipTitles = !skipTitles;
    skipButton.setAttribute('aria-pressed', String(skipTitles));
    try { localStorage.setItem(skipTitleKey, String(skipTitles)); } catch {}
    const chapter = lesson.chapters[current];
    if (skipTitles && audio.currentTime < chapter.scriptStart) seekAudio(chapter.scriptStart);
    updateProgress();
    render();
  };

  const bookmarkKey = 'sano.bookmarks.' + learnerScope + lessonKey;
  let bookmarks = [];
  try {
    const saved = JSON.parse(localStorage.getItem(bookmarkKey));
    if (Array.isArray(saved)) bookmarks = saved.filter(time => Number.isFinite(time) && time >= 0 && time <= lesson.chapters.at(-1).end);
  } catch {}
  function drawBookmarks() {
    const list = el('bookmark-list');
    list.replaceChildren();
    for (const time of bookmarks) {
      const chapter = lesson.chapters.findLast(item => item.start <= time) || lesson.chapters[0];
      const label = chapter.title + ' · ' + clock(time - chapter.start);
      const row = document.createElement('li');
      const jump = document.createElement('button');
      jump.textContent = label;
      jump.onclick = () => {
        el('bookmarks').open = false;
        seekAudio(time);
        render();
        cancelIntro();
        el('reading').focus();
        audio.play().catch(playbackState);
      };
      const remove = document.createElement('button');
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove bookmark ' + label);
      remove.onclick = () => {
        bookmarks = bookmarks.filter(entry => entry !== time);
        saveBookmarks('Bookmark removed.');
        el('add-bookmark').focus();
      };
      row.append(jump, remove);
      list.append(row);
    }
  }
  function saveBookmarks(message) {
    try { localStorage.setItem(bookmarkKey, JSON.stringify(bookmarks)); }
    catch { message += ' Browser storage is unavailable. Changes apply to this session only.'; }
    el('bookmark-note').textContent = message;
    drawBookmarks();
  }
  el('add-bookmark').onclick = () => {
    const time = audio.currentTime;
    if (bookmarks.some(entry => Math.abs(time - entry) < .5)) {
      el('bookmark-note').textContent = 'This moment is already bookmarked.';
      return;
    }
    bookmarks.push(time);
    bookmarks.sort((a,b) => a-b);
    saveBookmarks('Bookmark added.');
  };
  el('bookmark-note').textContent = bookmarks.length ? '' : 'No bookmarks yet.';
  drawBookmarks();
  let previous = [];
  try {
    const saved = JSON.parse(localStorage.getItem(progressKey));
    if (Array.isArray(saved)) previous = saved.filter(pair => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite));
  } catch {}
  function updateProgress(save = false) {
    const intervals = [...previous];
    for (let i = 0; i < audio.played.length; i++) intervals.push([audio.played.start(i), audio.played.end(i)]);
    const merged = [];
    for (const [start, end] of intervals.sort((a,b) => a[0] - b[0])) {
      const last = merged.at(-1);
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    const chapters = lesson.chapters.filter(chapter => chapter.end > chapter.start);
    let total = 0, first = 0;
    let currentComplete = false, completed = 0;
    for (const [index, chapter] of lesson.chapters.entries()) {
      if (chapter.end <= chapter.start) continue;
      const listeningStart = skipTitles && chapter.scriptStart ? chapter.scriptStart : chapter.start;
      while (first < merged.length && merged[first][1] <= listeningStart) first++;
      let listened = 0;
      for (let i = first; i < merged.length && merged[i][0] < chapter.end; i++) {
        listened += Math.min(merged[i][1], chapter.end) - Math.max(merged[i][0], listeningStart);
      }
      const duration = chapter.end - listeningStart;
      const complete = listened > 0 && duration - listened < .001;
      const button = chapterButtons[index];
      const tick = complete ? '✓' : '';
      if (button.firstChild.textContent !== tick) {
        button.firstChild.textContent = tick;
        button.setAttribute('aria-label', (index + 1) + '. ' + chapter.title + (complete ? ', completed' : ''));
      }
      if (complete) completed++;
      if (chapter === lesson.chapters[current]) currentComplete = complete;
      total += complete ? 1 : listened / duration;
    }
    const percent = chapters.length ? Math.floor(100 * total / chapters.length) : 0;
    el('completed-count').textContent = completed + ' of ' + chapters.length + ' chapters complete';
    el('completed-meter').max = chapters.length;
    el('completed-meter').value = completed;
    el('chapter-complete').hidden = !currentComplete;
    el('cover-progress').textContent = percent + '% complete';
    if (save) {
      try { localStorage.setItem(progressKey, JSON.stringify(merged)); } catch {}
    }
    return percent;
  }
  let resetBookmark = false;
  el('reset-progress').onclick = () => {
    if (!window.confirm('Reset listening progress for this audiobook and start again at 0%?')) return;
    reporter?.reset();
    previous = [];
    resetBookmark = true;
    audio.load();
    if (connected) {
      api.LMSSetValue('cmi.core.lesson_location', '0');
      api.LMSSetValue('cmi.core.lesson_status', 'incomplete');
      api.LMSCommit('');
    }
    updateProgress(true);
  };
  updateProgress();
  el('sidebar-back').onclick = el('back').onclick = () => playChapter(lesson.chapters[current - 1]);
  el('sidebar-next').onclick = el('next').onclick = () => playChapter(lesson.chapters[current + 1]);
  function searchable(text) {
    return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  const searchIndex = lesson.chapters.map(chapter => ({
    title: searchable(chapter.title),
    body: searchable(chapter.text)
  }));
  function searchResults() {
    const query = searchable(el('search').value);
    const terms = [...new Set(query.split(' ').filter(Boolean))];
    const ranked = searchIndex.map(({ title, body }, index) => {
      const hits = terms.filter(term => title.includes(term) || body.includes(term));
      const phrase = query && (title.includes(query) ? 8 : body.includes(query) ? 4 : 0);
      const titleHits = hits.filter(term => title.includes(term)).length;
      return { index, hits: hits.length, score: phrase + titleHits * 2 };
    }).filter(result => !query || result.hits)
      .sort((a,b) => b.hits - a.hits || b.score - a.score || a.index - b.index);
    const nav = el('nav');
    nav.classList.toggle('searching', Boolean(query));
    const finder = scriptFinder(query);
    nav.replaceChildren(...ranked.map(({ index }) => {
      const button = chapterButtons[index];
      button.querySelector('.script-hit')?.remove();
      button.removeAttribute('aria-describedby');
      if (query) {
        const text = lesson.chapters[index].text;
        const term = terms.find(word => searchIndex[index].body.includes(word));
        const range = finder.find(text, true)[0] ?? (term && scriptFinder(term).find(text, true)[0]);
        if (range) {
          const excerpt = document.createElement('small');
          excerpt.className = 'script-hit';
          excerpt.id = 'script-hit-' + index;
          finder.highlight(excerpt, text, range);
          button.lastElementChild.append(excerpt);
          button.setAttribute('aria-describedby', excerpt.id);
        }
      }
      return button;
    }));
    el('search-results').textContent = !query ? '' : !ranked.length ? 'No matching chapters' :
      ranked.length + (ranked.length === 1 ? ' matching chapter' : ' matching chapters');
  }
  function clearSearch() {
    reporter?.search();
    el('search').value = '';
    searchResults();
  }
  el('search').oninput = () => { reporter?.query(el('search').value); searchResults(); };
  el('search').onchange = () => reporter?.search();
  el('search-panel').onkeydown = event => {
    if (event.key === 'Escape') { clearSearch(); el('search').focus(); }
    if (event.target === el('search') && event.key === 'Enter') el('nav').querySelector('button')?.click();
  };
  let lastCue, lastStart = -1, lastSolo = false, words = [];
  function renderCaption(cue, time) {
    const changed = lastCue !== cue;
    if (changed) words = cue?.text.trim().split(/\s+/) ?? [];
    const active = cue?.words?.find(word => word.start <= time && time < word.end);
    const wordIndex = active?.index ?? -1;
    const solo = hideSpoken.checked;
    const start = solo ? wordIndex : Math.floor(wordIndex / 3) * 3;
    const caption = el('caption-line');
    if (solo && active) {
      const fade = Math.min(.1, (active.end - active.start) / 3);
      const entry = Math.min(1, (time - active.start) / fade);
      const exit = Math.min(1, (active.end - time) / fade);
      const opacity = Math.min(1 - .45 * (1 - entry) ** 2, exit * exit * (3 - 2 * exit));
      caption.style.setProperty('--word-opacity', String(opacity));
    }
    if (!changed && start === lastStart && solo === lastSolo) return;
    const rebuild = changed || solo !== lastSolo;
    lastCue = cue;
    lastSolo = solo;
    caption.classList.toggle('solo-word', solo);
    if (rebuild || solo) {
      caption.replaceChildren();
      if (solo && active) {
        const mark = document.createElement('mark');
        mark.textContent = words[wordIndex];
        caption.append(mark);
      } else if (!solo) {
        // Keep the inline boxes stable while the spoken group changes.
        for (let i = 0; i < words.length; i += 3) {
          const group = document.createElement('span');
          group.textContent = words.slice(i, i + 3).join(' ');
          if (i) caption.append(' ');
          caption.append(group);
        }
      }
    } else if (lastStart >= 0) {
      caption.children[lastStart / 3]?.classList.remove('spoken');
    }
    if (!solo && start >= 0) caption.children[start / 3]?.classList.add('spoken');
    lastStart = start;
  }
  const quizDialog = el('chapter-quiz');
  let quizChapter = -1;
  function openQuiz(index) {
    const questions = lesson.chapters[index]?.quiz;
    if (skipQuizzes.checked || !questions?.length || quizChapter === index || quizDialog.open || el('cover').hidden === false) return false;
    quizChapter = index;
    cancelIntro();
    audio.pause();
    function showQuestion(position) {
      const quiz = questions[position];
      el('quiz-continue').onclick = () => quizDialog.close(el('quiz-continue').value);
      el('quiz-title').textContent = questions.length > 1 ? 'Quiz · ' + (position + 1) + ' of ' + questions.length : 'Quiz';
      el('quiz-question').textContent = quiz.question;
      el('quiz-feedback').textContent = '';
      quizDialog.returnValue = '';
      el('quiz-replay').hidden = true;
      el('quiz-continue').value = 'skip';
      el('quiz-continue').textContent = 'Skip quiz';
      renderQuizAnswers(el('quiz-options'), quiz, message => {
        el('quiz-feedback').textContent = message;
        if (position + 1 < questions.length) {
          el('quiz-continue').textContent = 'Next question';
          el('quiz-continue').onclick = () => showQuestion(position + 1);
          el('quiz-continue').focus();
          return;
        }
        el('quiz-continue').textContent = index + 1 < count ? 'Next chapter' : 'Finish';
        el('quiz-continue').value = index + 1 < count ? 'next' : 'finish';
        el('quiz-replay').hidden = false;
        el('quiz-continue').focus();
      });
    }
    showQuestion(0);
    quizDialog.onclose = () => {
      if (quizDialog.returnValue === 'replay') {
        quizChapter = -1;
        playChapter(lesson.chapters[index]);
      } else if (index + 1 < count) {
        playChapter(lesson.chapters[index + 1]);
      } else if (quizDialog.returnValue === 'finish') {
        el('title').click();
      } else {
        el('play').focus();
      }
    };
    quizDialog.showModal();
    return true;
  }
  el('quiz-replay').onclick = () => quizDialog.close('replay');
  el('quiz-continue').onclick = () => quizDialog.close(
    el('quiz-continue').value
  );
  function render() {
    if (quizDialog.open) return;
    const time = audio.currentTime;
    el('elapsed').textContent = clock(time);
    el('rewind-five').disabled = !Number.isFinite(audio.duration) || time <= 0;
    el('forward-five').disabled = !Number.isFinite(audio.duration) || time >= audio.duration;
    if (Number.isFinite(audio.duration)) {
      el('duration').textContent = clock(audio.duration);
      el('seek').disabled = false;
      el('seek').max = audio.duration;
      el('seek').value = time;
      el('seek').setAttribute('aria-valuetext', clock(time));
    }
    let i = 0;
    while (i + 1 < lesson.chapters.length && lesson.chapters[i + 1].start <= time) i++;
    const explicitSeek = quizSeek || audio.seeking;
    quizSeek = false;
    if (!explicitSeek && !audio.paused && current >= 0 && current < count - 1 &&
        time >= lesson.chapters[current].end && openQuiz(current)) return;
    const activeChapter = lesson.chapters[i];
    if (skipTitles && !audio.paused && !audio.seeking && time < activeChapter.scriptStart) {
      seekAudio(activeChapter.scriptStart);
      return;
    }
    if (current !== i) {
      if (current >= 0) chapterButtons[current].removeAttribute('aria-current');
      if (current >= 0 && el('cover').hidden) el('mode-menu').open = false;
      const advancing = current >= 0 && !audio.paused && !audio.seeking && time - lesson.chapters[i].start < .12;
      cancelIntro();
      reporter?.chapter(i);
      current = i;
      quizChapter = -1;
      updateProgress();
      el('sidebar-back').disabled = el('back').disabled = i === 0;
      el('sidebar-next').disabled = el('next').disabled = i === lesson.chapters.length - 1;
      chapterButtons[i].setAttribute('aria-current', 'true');
      chapters.value = i;
      el('position').textContent = 'Chapter ' + (i + 1) + ' of ' + count;
      const chapter = lesson.chapters[i];
      const resources = el('chapter-links'), list = resources.querySelector('ul');
      resources.open = false;
      list.replaceChildren();
      for (const link of chapter.links || []) {
        if (!/^https?:\/\//i.test(link.url)) continue;
        const a = document.createElement('a'), li = document.createElement('li');
        a.href = link.url; a.textContent = link.label || link.url;
        a.target = '_blank'; a.rel = 'noopener noreferrer';
        li.append(a); list.append(li);
      }
      resources.hidden = !list.childElementCount;
      el('heading').textContent = chapter.title;
      const art = el('chapter-image');
      el('chapter-figure').hidden = !chapter.image;
      art.alt = chapter.imageAlt || '';
      if (chapter.image) art.src = chapter.image;
      else art.removeAttribute('src');
      updateView();
      if (advancing) startChapterAudio();
      el('script').replaceChildren(...chapter.text.split(/\n+/).filter(Boolean).map(text => {
        const p = document.createElement('p');
        p.textContent = text;
        return p;
      }));
    }
    let low = 0, high = lesson.cues.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (lesson.cues[mid].start <= time) low = mid + 1;
      else high = mid;
    }
    const candidate = lesson.cues[low - 1];
    const chapter = lesson.chapters[current];
    const following = lesson.cues[low];
    // Keep the last line readable through short pauses within the same chapter.
    const bridgePause = !hideSpoken.checked && candidate && following &&
      candidate.start >= chapter.start && following.start < chapter.end &&
      following.start - candidate.end <= 1.5;
    const cue = candidate && (time < candidate.end || bridgePause) ? candidate : undefined;
    const titleFirst = introTimer !== undefined || time < (firstCues[current]?.start ?? Infinity);
    const reading = el('reading');
    reading.classList.toggle('title-first', titleFirst);
    const area = el('caption-area');
    const moving = cue && cue !== lastCue && !audio.paused && !audio.seeking &&
      !area.hidden && !hideSpoken.checked && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    renderCaption(cue, time);
    if (moving) {
      const line = el('caption');
      const duration = Math.max(0, Math.min(600, (cue.end - time) * 550 / audio.playbackRate));
      for (const animation of line.getAnimations()) animation.cancel();
      line.animate([
        { transform: 'translateY(8px)', opacity: .86 },
        { transform: 'translateY(0)', opacity: 1 }
      ], { duration, easing: 'cubic-bezier(.3,0,.2,1)' });
    }
  }
  render();
  function resizeCaption(delta) {
    captionPercent = Math.max(75, Math.min(200, captionPercent + delta));
    el('caption').style.fontSize = captionPercent + '%';
    el('script').style.fontSize = (1.125 * captionPercent / 100) + 'rem';
    el('caption-size').value = el('font-percent').value = captionPercent + '%';
    el('font-slider').value = captionPercent;
    el('font-slider').setAttribute('aria-valuetext', captionPercent + ' percent');
    el('caption-smaller').disabled = captionPercent === 75;
    el('caption-larger').disabled = captionPercent === 200;
    if (delta) saveAppearance();
  }
  resizeCaption(0);
  el('caption-smaller').onclick = () => resizeCaption(-25);
  el('caption-larger').onclick = () => resizeCaption(25);
  function updateView() {
    const hasImage = Boolean(lesson.chapters[current]?.image);
    const mode = preferredView === 'image' && !hasImage ? 'caption' : preferredView;
    const imageMode = mode === 'image';
    const textMode = imageMode ? el('image-text').value : mode;
    el('image-tab').disabled = !hasImage;
    el('chapter-body').classList.toggle('image-mode', imageMode);
    el('image-options').hidden = !imageMode;
    const description = lesson.chapters[current]?.imageAlt || '';
    el('image-description').textContent = description;
    el('image-description').hidden = !hasImage || !description;
    el('script').hidden = textMode !== 'script';
    el('caption-area').hidden = textMode !== 'caption';
    for (const view of ['caption', 'script', 'image']) {
      el(view + '-tab').setAttribute('aria-pressed', String(view === mode));
    }
  }
  for (const view of ['caption', 'script', 'image']) {
    el(view + '-tab').onclick = () => {
      preferredView = view;
      updateView();
    };
  }
  el('image-text').onchange = updateView;
  chapters.onchange = () => playChapter(lesson.chapters[chapters.selectedIndex]);
  audio.ontimeupdate = () => {
    render();
    reporter?.sample();
    if (el('chapter-complete').hidden) updateProgress();
  };
  audio.onloadedmetadata = () => {
    const bookmark = connected && Number(api.LMSGetValue('cmi.core.lesson_location'));
    if (!resetBookmark && bookmark > 0 && bookmark < audio.duration) seekAudio(bookmark);
    render();
  };
  audio.onended = () => {
    openQuiz(count - 1);
    reporter?.checkpointPass();
    const percent = updateProgress(true);
    if (!connected || percent < 100) return;
    api.LMSSetValue('cmi.core.lesson_status', 'completed');
    reporter.finish();
  };
  window.addEventListener('pagehide', () => {
    updateProgress(true);
    if (!connected) return;
    reporter.leave();
    api.LMSSetValue('cmi.core.lesson_location', String(audio.currentTime));
    api.LMSSetValue('cmi.core.exit', audio.ended ? '' : 'suspend');
    api.LMSCommit('');
    api.LMSFinish('');
  }, { once: true });
})();
