import { enableInstalledSetup } from './offline-downloads.js';

const link = document.getElementById('install-studio');
const standalone = matchMedia('(display-mode: standalone)');
let installPrompt;
link.hidden = standalone.matches || navigator.standalone === true;
link.onclick = async event => {
  event.preventDefault();
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = undefined;
    try {
      await prompt.prompt();
      return;
    } catch { /* The browser can withdraw an install prompt. */ }
  }
  document.getElementById('install-guide').showModal();
};

if (import.meta.env.PROD && window.isSecureContext && window.top === window && 'serviceWorker' in navigator) {
  const status = document.getElementById('offline-status');
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
  });
  window.addEventListener('appinstalled', () => {
    link.hidden = true;
    installPrompt = undefined;
  });

  navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      status.textContent = 'The studio is ready to open offline.';
      if (matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) enableInstalledSetup();
    })
    .catch(() => { status.textContent = 'Offline setup is unavailable in this browser session.'; });
}
