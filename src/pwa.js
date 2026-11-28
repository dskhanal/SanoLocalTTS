import { enableInstalledSetup } from './offline-downloads.js';

if (import.meta.env.PROD && window.isSecureContext && window.top === window && 'serviceWorker' in navigator) {
  const button = document.getElementById('install-studio');
  const status = document.getElementById('offline-status');
  let installPrompt;

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    button.hidden = false;
  });
  button.onclick = async () => {
    const prompt = installPrompt;
    installPrompt = undefined;
    button.hidden = true;
    if (prompt) await prompt.prompt();
  };
  window.addEventListener('appinstalled', () => {
    button.hidden = true;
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
