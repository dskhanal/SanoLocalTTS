const picker = document.getElementById('studio-theme');
const themes = ['Sage', 'Ocean', 'Lavender', 'Sunset', 'Midnight'];
const key = 'sano-local-tts.studio-theme';
for (const theme of themes) picker.add(new Option(theme, theme.toLowerCase()));

function apply(value) {
  picker.value = value;
  if (!picker.value) picker.selectedIndex = 0;
  document.documentElement.dataset.studioTheme = picker.value;
  document.querySelector('meta[name="theme-color"]').content =
    getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim();
  window.dispatchEvent(new Event('studio-theme-change'));
}

let saved;
try { saved = localStorage.getItem(key); } catch { /* Storage may be blocked. */ }
apply(saved);
picker.addEventListener('change', () => {
  apply(picker.value);
  try { localStorage.setItem(key, picker.value); } catch { /* The current tab still uses the selection. */ }
});
window.addEventListener('storage', event => {
  if (event.key === key || event.key === null) apply(event.newValue);
});
