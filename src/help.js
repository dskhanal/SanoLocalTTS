import './studio-theme.js';
import { icon } from './icons.js';
import { sections, helpTopics, searchHelp } from './help-topics.js';

const $ = id => document.getElementById(id);
const search = $('help-query'), articles = $('help-articles'), categories = $('category-select');
const links = $('category-links');
let category = sections[0].id;
for (const node of document.querySelectorAll('[data-icon]')) {
  node.replaceWith(document.createRange().createContextualFragment(icon(node.dataset.icon)));
}

for (const section of sections) {
  const link = document.createElement('a');
  link.href = '#' + section.id;
  link.innerHTML = icon(section.icon);
  link.append(section.name);
  links.append(link);
  categories.add(new Option(section.name, section.id));
}

function article(topic, searching) {
  const detail = document.createElement('details');
  detail.id = topic.id;
  const summary = document.createElement('summary');
  const title = document.createElement('span');
  if (searching) {
    const label = document.createElement('small');
    label.textContent = topic.category;
    title.append(label);
  }
  title.append(topic.title);
  summary.append(title);
  const answer = document.createElement('p');
  for (const part of topic.copy.split(/(\*\*[^*]+\*\*|\[[^\]]+\]|\{[^}]+\})/g)) {
    if (part.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = part.slice(2, -2);
      answer.append(strong);
    } else if (part.startsWith('[') || part.startsWith('{')) {
      const code = document.createElement('code');
      code.textContent = part;
      answer.append(code);
    } else answer.append(part);
  }
  detail.append(summary, answer);
  detail.ontoggle = () => {
    if (!detail.isConnected || search.value.trim()) return;
    if (detail.open || location.hash === '#' + topic.id) {
      history.replaceState(null, '', '#' + (detail.open ? topic.id : category));
    }
  };
  return detail;
}

function render(selected) {
  const query = search.value.trim();
  const section = sections.find(group => group.id === category);
  const items = query ? searchHelp(query, true) : helpTopics.filter(item => item.section === category);
  $('guide-heading').textContent = query ? 'Search results' : section.name;
  $('result-count').textContent = items.length + (items.length === 1 ? ' guide' : ' guides');
  $('clear-help').hidden = !search.value;
  $('empty-help').hidden = items.length > 0;
  for (const link of links.children) {
    if (!query && link.hash === '#' + category) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  // On small screens the select replaces the sidebar.
  categories.value = query ? '' : category;
  const rows = items.map(topic => article(topic, Boolean(query)));
  articles.replaceChildren(...rows);
  const current = rows.find(row => row.id === selected);
  if (current) {
    current.open = true;
    current.querySelector('summary').focus({ preventScroll: true });
    if (current.getBoundingClientRect().bottom > window.innerHeight) {
      current.scrollIntoView({ block: 'center' });
    }
  }
}

function navigate(target) {
  const match = helpTopics.find(item => item.id === target);
  category = match?.section ?? sections.find(item => item.id === target)?.id ?? sections[0].id;
  search.value = '';
  history.replaceState(null, '', '#' + (match?.id ?? category));
  render(match?.id);
  if (!match) {
    const heading = $('guide-heading');
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'nearest' });
  }
}

function clearSearch() {
  search.value = '';
  render();
  search.focus();
}

const searchOption = new Option('All topics', '');
searchOption.disabled = true;
categories.prepend(searchOption);
categories.onchange = () => navigate(categories.value);
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(link.hash.slice(1));
});
search.oninput = () => render();
$('help-form').onsubmit = event => {
  event.preventDefault();
  const first = articles.querySelector('details');
  if (first) {
    first.open = true;
    first.querySelector('summary').focus();
  }
};
$('clear-help').onclick = $('browse-help').onclick = clearSearch;
document.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
  if (event.key === '/' && document.activeElement !== search) {
    event.preventDefault();
    search.focus();
  }
  if (event.key === 'Escape' && search.value) clearSearch();
});
window.addEventListener('hashchange', () => navigate(location.hash.slice(1)));
if (location.hash) navigate(location.hash.slice(1));
else render();

// Studio links open a separate tab so audio generation and drafts stay live.
// When opened independently, the link goes to the studio on this host.
if (history.length === 1 && document.referrer && new URL(document.referrer).origin === location.origin) {
  $('return-studio').onclick = event => {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) window.close();
  };
}
