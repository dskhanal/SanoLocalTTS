import { offlineVoiceIds } from './offline-downloads.js';
import { durationTarget, reviewScript, chapterReview, fitNarration, suggestedDuration, timeLabel } from './studio-insights.js';
import { matchingVoices, normalise, searchBook, voiceRequest } from './studio-search.js';
import { searchHelp, sections } from './help-topics.js';
import { clock } from './audio.js';

const $ = id => document.getElementById(id);
const node = (tag, text) => {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  return element;
};
const count = (n, word) => n + ' ' + word + (n === 1 ? '' : word === 'match' ? 'es' : 's');
const button = (label, run, kind = 'secondary') => {
  const control = node('button', label);
  control.type = 'button';
  control.className = kind;
  control.onclick = run;
  return control;
};
export function setupAssistant({ project, audition, monitor }) {
  const dialog = $('sano-dialog'), field = $('sano-query'), panel = $('sano-results');
  const reset = $('sano-reset'), live = $('sano-status');
  let context, review, voiceFilters, request = 0, sample;
  const scriptMode = () => review.dialogue ? 'dialogue' : 'voice';

  function stopSample() {
    if (!sample) return;
    sample.controller.abort();
    sample.player.pause();
    if (sample.url) URL.revokeObjectURL(sample.url);
    sample.player.remove();
    sample.message.remove();
    sample = undefined;
  }
  function leave(action) {
    stopSample();
    dialog.close();
    action();
  }
  function showTab(mode) {
    const tab = document.querySelector('[data-mode="' + mode + '"]');
    if (tab.getAttribute('aria-pressed') !== 'true') tab.click();
  }
  function reveal(control, range) {
    for (let parent = control; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    control.scrollIntoView({ block: 'center' });
    control.focus({ preventScroll: true });
    if (range) control.setSelectionRange(range.start, range.end);
  }
  function change(control, value) {
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
    reveal(control);
  }
  function openScript(index, mode, range) {
    leave(() => {
      if (index !== context.index) project.selectPage(index);
      showTab(mode);
      reveal($({ dialogue: 'dialogue-text', voice: 'text', record: 'prompt-script' }[mode]), range);
    });
  }
  function heading(title, body) {
    panel.replaceChildren(node('h3', title));
    if (body) panel.append(node('p', body));
    live.textContent = title;
    panel.scrollTop = 0;
  }
  function card({ tag, title, body, actions = [] }, parent = panel) {
    const article = node('article');
    if (tag) article.append(node('small', tag));
    article.append(node('h4', title));
    if (body) article.append(node('p', body));
    if (actions.length) {
      const row = node('div');
      row.className = 'actions';
      row.append(...actions);
      article.append(row);
    }
    parent.append(article);
    return article;
  }
  function topics(labels) {
    const group = node('div');
    group.className = 'actions sano-topics';
    for (const label of labels) group.append(button(label, () => ask(label)));
    panel.append(group);
  }
  function list(items, render) {
    let shown = 0;
    function more() {
      const end = Math.min(shown + 4, items.length);
      const batch = node('div');
      while (shown < end) card(render(items[shown++]), batch);
      next.before(batch);
      next.hidden = shown >= items.length;
      next.textContent = 'Show more · ' + (items.length - shown) + ' left';
    }
    const next = button('', more, 'more-results');
    panel.append(next);
    more();
  }
  function welcome() {
    request++;
    stopSample();
    voiceFilters = undefined;
    field.value = '';
    reset.hidden = true;
    const { active, expanded, index } = context;
    const hasAudio = active[active.source]?.duration;
    const page = expanded ? 'Page ' + (index + 1) + ' · ' + active.title : 'Current script';
    if (review.words || review.issues.length) {
      heading(page, count(review.words, 'spoken word') + (review.seconds ? ' · About ' + timeLabel(review.seconds) + ' of ' + (review.dialogue ? 'dialogue' : 'narration') : ''));
      if (review.issues.length) {
        card({ title: count(review.issues.length, 'detail') + ' to check', body: review.issues[0].body,
          actions: [button('Review script', () => ask('Check my script'))] });
      } else if (review.recommendation) styleCard();
    } else if (hasAudio) {
      heading(expanded ? page : 'Current audio', timeLabel(hasAudio) + ' · ' + count(active[active.source].cues.length, 'caption'));
    } else {
      heading('What would you like to make?', 'Find a voice, check your timing or get help with a studio tool.');
    }
    const ideas = expanded ? ['Check my audiobook', 'Which pages need audio?'] : [];
    if (review.words) {
      ideas.push('Check my script');
      const target = suggestedDuration(review);
      if (target) ideas.push('Fit this into ' + timeLabel(target));
      else if (review.seconds) ideas.push('Suggest a speaking style');
    }
    if (active.source === 'record') ideas.push('How do I edit a recording?');
    topics([...ideas, 'Compare XSano voices', 'Australian voices', 'Offline voices', 'How do I pronounce a word?', 'Reduce noise']);
    field.focus();
  }

  function styleCard() {
    const { style, reason } = review.recommendation;
    const label = style[0].toUpperCase() + style.slice(1);
    const active = review.settings.pacing?.style === style && review.settings.pacing.strength > 0;
    const mode = scriptMode();
    card({ tag: review.dialogue ? 'Dialogue · Speaking style' : 'Text to speech · Speaking style',
      title: label + (active ? ' is selected' : ' could fit this script'), body: reason,
      actions: [button(active ? 'Review settings' : 'Use ' + label, () => leave(() => {
        showTab(mode);
        const parent = $(mode + '-panel').querySelector('.pacing-controls');
        if (!active) {
          change(parent.querySelector('.pacing-style'), style);
          const strength = parent.querySelector('input');
          if (!Number(strength.value)) change(strength, 75);
        } else reveal(parent.querySelector('.pacing-style'));
      }), 'primary')] });
  }
  function inspect(target, styleOnly) {
    if (!review.words && !review.issues.length) {
      heading('Start with a script', 'Paste your text to check pacing, pause markers and the estimated duration.');
      topics(['Create a voiceover', 'Write a dialogue']);
      return;
    }
    const { seconds, pause, settings, dialogue } = review;
    heading(seconds ? 'About ' + timeLabel(seconds) + ' of ' + (dialogue ? 'dialogue' : 'narration') : 'Script check',
      count(review.words, 'spoken word') + (pause ? ' · ' + Number(pause.toFixed(2)) + ' sec of written pauses' : '') +
      (seconds ? '. Estimates exclude the page title and vary by voice.' : '.'));
    for (const issue of review.issues) {
      const action = issue.voices ? button('Compare voices', () => ask('Compare XSano voices'))
        : issue.target ? button('Review setting', () => leave(() => { showTab('voice'); reveal($(issue.target)); }))
        : button('Go to script', () => openScript(context.index, scriptMode(), issue.start != null ? issue : null));
      card({ ...issue, actions: [action] });
    }
    if (!seconds) return;
    if (target !== null && !dialogue) {
      const { best, fastest, slowest } = fitNarration(review, target);
      const outside = !best || target > slowest.seconds + 1;
      const closest = best ?? fastest;
      const same = Number(settings.speed) === closest.speed;
      const actions = same ? [] : [button('Set speed to ' + closest.speed.toFixed(2) + '×', () => leave(() => {
        showTab('voice');
        change($('speed'), closest.speed);
      }), 'primary')];
      card({ tag: 'Target · ' + timeLabel(target), title: outside ? 'Outside the speed range' : same ? 'Your current speed fits' : 'Try ' + closest.speed.toFixed(2) + '×',
        body: 'At ' + closest.speed.toFixed(2) + '× the script should take about ' + timeLabel(closest.seconds) +
          '. Written pauses and clips stay the same length.' + (outside ? ' Adjust those separately to get closer.' : ''), actions });
    } else {
      if (target !== null) panel.append(node('p', 'Each speaker has a separate speed. Adjust them individually to aim for ' + timeLabel(target) + '.'));
      if (review.recommendation) styleCard();
    }
    topics([...(styleOnly ? [] : ['How does pacing work?']), 'Find voices', 'Pronunciation help']);
  }
  async function previewVoice(voice, article) {
    stopSample();
    const message = node('p', 'Preparing preview…'), player = node('audio');
    const current = { message, player, controller: new AbortController() };
    sample = current;
    message.setAttribute('role', 'status');
    article.append(message);
    try {
      const blob = await audition(voice.id, current.controller.signal, text => { message.textContent = text; });
      if (sample !== current) return;
      current.url = URL.createObjectURL(blob);
      player.src = current.url;
      player.controls = true;
      player.setAttribute('aria-label', voice.name + ' preview');
      message.remove();
      article.append(player);
      await player.play().catch(() => {});
    } catch (error) {
      if (!current.controller.signal.aborted) message.textContent = 'Preview unavailable. ' + error.message;
    }
  }
  async function findVoices(filters, id) {
    voiceFilters = filters;
    heading('Checking voices on this device…');
    const available = await offlineVoiceIds().catch(() => null);
    if (id !== request || !dialog.open) return;
    const rows = matchingVoices(filters, available);
    const title = [filters.offline && 'Offline', ...filters.accents, ...filters.genders, ...filters.packs].filter(Boolean).join(' · ');
    heading(title || 'Studio voices', rows.length ? count(rows.length, 'match') + '. Preview uses the same sample for each voice.' +
      (rows.every(v => available?.has(v.id)) ? '' : ' First use may download a model.')
      : !available && filters.offline ? 'This browser could not verify its offline files.'
      : 'No voices match all these filters. Try a different accent or browse the library.');
    list(rows, voice => {
      const details = [voice.accent, voice.pack, available?.has(voice.id) && 'Ready offline', context.active.settings.voice === voice.id && 'Narration voice'];
      const actions = [button('Preview', event => previewVoice(voice, event.currentTarget.closest('article'))),
        button('Use for narration', () => leave(() => { showTab('voice'); change($('voice'), voice.id); }))];
      if (review.dialogue) {
        const cards = [...$('speakers').querySelectorAll('.speaker-card')];
        for (const speaker of cards) {
          const name = speaker.querySelector('legend').textContent;
          actions.push(button('Use for ' + name, () => leave(() => {
            showTab('dialogue');
            change(speaker.querySelector('select'), voice.id);
          })));
        }
      }
      return { title: voice.name, body: details.filter(Boolean).join(' · '), actions };
    });
    if (!filters.offline && rows.length) topics(['Only offline']);
    panel.append(button('Manage offline voices', () => leave(() => reveal($('offline-downloads').querySelector('summary'))), 'more-results'));
  }

  function chapters(q) {
    const rows = chapterReview(context.pages);
    const skipped = rows.filter(row => row.state === 'skipped').length;
    const ready = rows.filter(row => row.state === 'ready').length;
    const missing = /\b(missing|need|needs|without|no|incomplete)\b/.test(q);
    const filter = /\bskipped\b/.test(q) ? 'skipped' : !missing ? ''
      : /\b(captions?|subtitles?)\b/.test(q) ? 'captions' : /\b(audio|narration|voiceovers?)\b/.test(q) ? 'audio' : '';
    const matches = rows.filter(row => filter ? row.state === filter : row.state !== 'ready' && row.state !== 'skipped');
    const total = rows.reduce((sum, row) => sum + (row.duration ?? 0), 0);
    const summary = ready + ' of ' + (rows.length - skipped) + ' included pages have audio and captions. ' +
      skipped + ' skipped. ' + (total ? timeLabel(total) + ' of audio before chapter gaps.' : '');
    heading(filter ? count(matches.length, 'page') + ({ skipped: ' skipped', audio: ' without audio', captions: ' with incomplete captions' })[filter]
      : context.expanded ? 'Audiobook check' : 'Current page', summary);
    list(matches, row => ({
      tag: 'Page ' + (row.index + 1), title: row.title, body: row.body,
      actions: [button('Open page', () => leave(() => {
        if (row.index !== context.index) project.selectPage(row.index);
        if (row.state === 'captions' && row.source !== 'matched') {
          showTab(row.source);
          showTab('captions');
        }
        $('studio-editor').scrollIntoView({ block: 'start' });
      }))]
    }));
    if (context.expanded) {
      const actions = node('div');
      actions.className = 'actions';
      if (rows.some(row => row.state === 'audio')) actions.append(button('Generate Narration', () => leave(() => $('batch-open').click())));
      actions.append(button('Download / Publish', () => leave(() => $('download-package').click())));
      panel.append(actions);
    }
    topics(['Pages missing captions', 'Skipped chapters']);
  }

  function searchPages(query, scope = 'all') {
    const hits = searchBook(query, context.pages, scope);
    if (!hits.length) return false;
    heading(count(hits.length, 'page') + ' found', 'Ranked by matches in ' +
      (scope === 'all' ? 'titles, scripts and captions.' : scope + '.'));
    list(hits, ({ title, index, snippet, script, caption }) => {
      const actions = [];
      if (script) actions.push(button('Open script', () => openScript(index, script.mode, script.range)));
      if (caption) {
        const open = play => leave(() => {
          if (index !== context.index) project.selectPage(index);
          showTab(caption.mode);
          showTab('captions');
          reveal($('cues').querySelectorAll('textarea')[caption.position] ?? $('caption-locale'));
          if (play) monitor.audition(caption.time);
        });
        actions.push(button('Play from ' + clock(caption.time), () => open(true)));
        if (!script) actions.push(button('Open caption', () => open(false)));
      }
      return { tag: 'Page ' + (index + 1), title, body: snippet, actions };
    });
    return true;
  }

  function helpLink(topic, label) {
    const link = node('a', label);
    link.className = 'secondary help-link';
    link.href = './help.html#' + topic.id;
    link.target = '_blank';
    link.rel = 'noopener';
    link.title = 'Open ' + (topic.title ?? topic.name) + ' in a new tab';
    return link;
  }

  function help(query) {
    const hits = searchHelp(query);
    if (!hits.length) return false;
    heading('Studio help');
    for (const doc of hits.slice(0, 3)) {
      card({ tag: doc.category, title: doc.title, body: doc.body, actions: [helpLink(doc, 'Show in Help')] });
    }
    return true;
  }

  function helpMenu() {
    heading('Studio help', 'Ask a question here or choose a section to open the full guide.');
    const group = node('div');
    group.className = 'actions sano-topics';
    for (const section of sections) group.append(helpLink(section, section.name));
    panel.append(group);
  }

  function noMatch() {
    heading('No clear match', 'Try a voice name, a phrase from your script or a studio task.');
    topics(['Find voices', 'Check my script', 'How do I export audio?', 'Help topics']);
  }

  function ask(question) {
    const raw = question.trim();
    if (!raw) return welcome();
    const id = ++request;
    stopSample();
    field.value = raw;
    reset.hidden = false;
    const q = normalise(raw);
    const previous = voiceFilters;
    voiceFilters = undefined;
    const howTo = /^(how (do|can|to|does|should|would)|where (is|are|can|do)|can i|help|why|what (is|are|does)|show me how)\b/.test(q);
    const projectCheck = /\b(chapters?|pages?|audiobook|book|project|slides?)\b/.test(q) &&
      /\b(check|ready|missing|need|needs|without|incomplete|skipped|no|how many|how long)\b/.test(q);
    const target = durationTarget(raw);
    const lookup = raw.match(/^(?:find|search(?: for)?|look for|where (?:is|do i mention)|which (?:pages?|chapters?) (?:include|mention|contain|discuss)s?)\s+(.+)/i);
    const specific = raw.match(/^(?:search|find)(?: in)? (?:my |the )?(scripts?|pages?|chapters?|captions?)(?: for)?\s+(.+)/i);
    const requested = specific?.[2] || lookup?.[1] || raw;
    const scope = specific ? specific[1].toLowerCase().replace(/s?$/, 's') : 'all';
    if (/^(hello|hi|what can you do)( sano)?$/.test(q)) return welcome();
    if (/^(help|studio help|help topics|show help|help menu)$/.test(q)) helpMenu();
    else if (specific || (lookup && (/[“"]/.test(raw) || q.startsWith('which ')))) {
      if (!searchPages(requested, ['captions', 'scripts'].includes(scope) ? scope : 'all')) heading('No matching pages', 'Try a shorter phrase or a chapter title.');
    } else if (howTo) {
      if (!help(raw) && !(lookup && searchPages(requested))) noMatch();
    } else if (projectCheck) {
      chapters(q);
    } else if (target != null && !/\b(pause|silence|gap|fade)\b/.test(q) && /\b(fit|target|under|within|last|make|limit|about|into|length|shorten|stretch)\b/.test(q)) {
      inspect(target);
    } else if (/\b(check|review|analyse|analyze)\b.*\b(script|dialogue|text|timing)\b|\b(how long|word count|how many words|duration|reading time)\b/.test(q)) {
      inspect(null);
    } else if (/\b(suggest|recommend|choose|best|which|what)\b/.test(q) && /\b(style|pace|pacing|speed|delivery|tone)\b/.test(q)) {
      inspect(null, true);
    } else {
      const filters = voiceRequest(raw, previous);
      if (filters) void findVoices(filters, id);
      else if (lookup) {
        if (!searchPages(requested) && !help(raw)) noMatch();
      } else if (!help(raw) && !searchPages(raw)) noMatch();
    }
    field.focus();
    field.select();
  }

  $('ask-sano').onclick = () => {
    context = project.studioContext();
    review = reviewScript(context.active);
    dialog.showModal();
    welcome();
  };
  $('sano-form').onsubmit = event => { event.preventDefault(); ask(field.value); };
  $('sano-close').onclick = () => dialog.close();
  reset.onclick = welcome;
  dialog.onclose = () => {
    request++;
    stopSample();
    context = review = voiceFilters = undefined;
    field.value = live.textContent = '';
    panel.replaceChildren();
  };
}
