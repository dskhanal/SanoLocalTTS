import { modelRoot } from './model-url.js';
import sizes from 'virtual:studio-model-sizes';
import { kokoroDirectory, piperDirectory, vctkDirectory, soundDirectory, ampixaDirectory, ampixaAssets, modelCaches } from './voice-models.js';
import { voices, voiceName } from './voices.js';

const base = modelRoot;

function files(group, directory, names) {
  return names.map(name => {
    const path = directory + '/' + name;
    return { cache: modelCaches[group], pack: group === 'profiles' ? 'kokoro' : group, url: new URL(path, base).href, name, bytes: sizes[path] };
  });
}
const kokoro = files('kokoro', kokoroDirectory, [
  'config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'
]);
const xsano = files('xsano', 'xsano/model', ['tokenizer.json', 'onnx/model_quantized.onnx', 'voices/af_xsano_a.bin', 'voices/am_xsano_b.bin']);
const ampixa = files('ampixa', ampixaDirectory, ampixaAssets);
const piper = files('piper', piperDirectory, [
  'en_AU-librivox-medium.onnx.json', 'en_AU-librivox-medium.onnx'
]);
const vctk = files('vctk', vctkDirectory, ['tokens.json', 'cmudict-3.0.0.json', 'model.onnx']);
const whisper = files('whisper', 'Xenova/whisper-tiny.en', [
  'config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json',
  'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'
]);
whisper.push(...files('whisper', soundDirectory, ['yamnet.onnx', 'yamnet_class_map.csv']));
const tools = new Map([['whisper', whisper]]);
const panel = document.getElementById('offline-downloads');
const options = document.getElementById('offline-options');
const download = document.getElementById('download-models');
const remove = document.getElementById('remove-models');
const cancel = document.getElementById('cancel-download');
const status = document.getElementById('download-status');
const size = document.getElementById('download-size');
const storageTotal = document.getElementById('offline-storage');
const packSizes = document.querySelectorAll('#storage-breakdown [data-pack]');

for (const [accent, group] of Object.entries(voices)) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = accent;
  details.append(summary);
  for (const id of group.split(' ')) {
    let assets;
    if (id.startsWith('xs_')) assets = xsano;
    else if (id === 'ax_heart') assets = ampixa;
    else if (id.startsWith('au_')) assets = piper;
    else if (id.startsWith('vk_')) assets = vctk;
    else assets = [...kokoro, ...files('profiles', kokoroDirectory, ['voices/' + id + '.bin'])];
    tools.set(id, assets);
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = id;
    label.append(box, voiceName(id), document.createElement('small'));
    details.append(label);
  }
  document.getElementById('offline-voices').append(details);
}

const boxes = [...options.querySelectorAll('input')];
const catalog = assetsFor(tools.keys());
const stored = new Set();
const libraryKey = 'sano-offline-library:' + base.href;
const starterIds = ['af_heart', 'af_alloy', 'bm_fable', 'whisper'];
const starterKey = libraryKey + ':starter-v1';
let saved = new Set();
let controller, busy = false, available = false;

function selectedIds() {
  return boxes.filter(box => box.checked).map(box => box.value);
}
function assetsFor(ids) {
  const assets = new Map();
  for (const id of ids) {
    for (const asset of tools.get(id)) assets.set(asset.url, asset);
  }
  return assets;
}
function selectionPlan(ids) {
  const chosen = [...assetsFor(ids).values()];
  const retained = assetsFor([...saved].filter(id => !ids.includes(id)));
  return {
    missing: chosen.filter(asset => !stored.has(asset.url)),
    removable: chosen.filter(asset => stored.has(asset.url) && !retained.has(asset.url))
  };
}
function formatBytes(bytes) {
  return bytes < 100000 ? Math.ceil(bytes / 1000) + ' KB' : (bytes / 1e6).toFixed(1) + ' MB';
}
function updateStorageTotal() {
  const byPack = new Map();
  for (const url of stored) {
    const { pack, bytes } = catalog.get(url);
    byPack.set(pack, (byPack.get(pack) ?? 0) + bytes);
  }
  let total = 0;
  for (const row of packSizes) {
    const bytes = byPack.get(row.dataset.pack) ?? 0;
    row.textContent = available ? formatBytes(bytes) : '—';
    total += bytes;
  }
  storageTotal.textContent = available ? formatBytes(total) : '—';
}
function update() {
  updateStorageTotal();
  const ids = selectedIds();
  const { missing, removable } = selectionPlan(ids);
  for (const box of boxes) {
    const ready = tools.get(box.value).every(asset => stored.has(asset.url));
    let label = '';
    if (saved.has(box.value)) label = ready ? 'Saved' : 'Incomplete';
    else if (ready) label = 'Available in shared pack';
    box.parentElement.querySelector('small').textContent = label;
  }
  const bytes = missing.reduce((sum, asset) => sum + asset.bytes, 0);
  const saving = ids.some(id => !saved.has(id));
  const canRemove = ids.some(id => saved.has(id)) || removable.length > 0;
  size.textContent = '';
  if (ids.length && available) {
    size.textContent = bytes ? formatBytes(bytes) + ' to download' : saving ? 'Already on device' : 'Selection saved';
  }
  download.textContent = saving && !bytes ? 'Save selected' : 'Download selected';
  remove.textContent = canRemove ? 'Remove selected (' + formatBytes(removable.reduce((sum, asset) => sum + asset.bytes, 0)) + ')' : 'Remove selected';
  download.disabled = !available || busy || (!saving && !bytes);
  remove.disabled = !available || busy || !canRemove;
  options.disabled = !available || busy;
  cancel.hidden = !controller;
}

async function cachedAssets() {
  const present = new Set();
  for (const name of Object.values(modelCaches)) {
    if (!await caches.has(name)) continue;
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      if (catalog.get(request.url)?.cache === name) present.add(request.url);
    }
  }
  return present;
}

// Look at the actual files, including shared packs and voices used in previews.
// This does not change the download selection or claim any cached models.
export async function offlineVoiceIds() {
  const present = await cachedAssets();
  return new Set([...tools].filter(([, assets]) => assets.every(asset => present.has(asset.url))).map(([id]) => id));
}

async function readLibrary() {
  const present = await cachedAssets();
  stored.clear();
  for (const url of present) stored.add(url);
  saved = new Set(JSON.parse(localStorage.getItem(libraryKey) ?? '[]').filter(id => tools.has(id)));
  // Earlier versions only stored files. Preserve every previously available
  // speaker in an unclaimed shared pack, and any identifiable Kokoro profile.
  const claimedPacks = new Set([...saved].map(id => tools.get(id)));
  for (const [id, assets] of tools) {
    if (claimedPacks.has(assets)) continue;
    if (assets.every(asset => stored.has(asset.url)) ||
        (assets.at(-1).cache === modelCaches.profiles && stored.has(assets.at(-1).url))) saved.add(id);
  }
}
function persistLibrary() {
  localStorage.setItem(libraryKey, JSON.stringify([...saved].sort()));
}
function withLibraryLock(action) {
  return navigator.locks ? navigator.locks.request(libraryKey, action) : action();
}

async function refresh() {
  if (!panel.open || busy) return;
  busy = true;
  update();
  try {
    await withLibraryLock(readLibrary);
    available = true;
    status.textContent = '';
  } catch {
    available = false;
    status.textContent = 'Browser storage is unavailable. Open the studio over HTTPS or localhost and allow site storage.';
  } finally {
    busy = false;
    update();
  }
}
panel.addEventListener('toggle', refresh);
window.addEventListener('storage', event => {
  if (event.key === libraryKey || event.key === null) void refresh();
});
options.addEventListener('change', () => { status.textContent = ''; update(); });
cancel.onclick = () => controller?.abort();

async function save(asset, signal, onBytes) {
  const cache = await caches.open(asset.cache);
  if (await cache.match(asset.url)) return;
  const response = await fetch(asset.url, { signal, cache: 'no-cache' });
  if (response.status !== 200 || !response.body) throw new Error('Could not download ' + asset.name + ' (HTTP ' + response.status + ').');
  let count = 0;
  const stream = response.body.pipeThrough(new TransformStream({
    transform(chunk, output) {
      count += chunk.byteLength;
      output.enqueue(chunk);
      onBytes(count);
    },
    flush() {
      if (count !== asset.bytes) throw new Error('Incomplete file: ' + asset.name);
    }
  }));
  await cache.put(asset.url, new Response(stream, { headers: {
    'Content-Length': String(asset.bytes),
    'Content-Type': response.headers.get('Content-Type') || 'application/octet-stream'
  } }));
}

async function downloadFiles(ids, starter = false) {
  if (busy) return;
  busy = true;
  controller = new AbortController();
  const { signal } = controller;
  update();
  try {
    await withLibraryLock(async () => {
      await readLibrary();
      available = true;
      if (starter) {
        if (localStorage.getItem(starterKey)) return;
        panel.open = true;
        for (const box of boxes) box.checked = ids.includes(box.value);
        update();
        status.textContent = 'Preparing offline voices and captions…';
        void navigator.storage?.persist?.().catch(() => {});
      }
      signal.throwIfAborted();
      // Persist intent before I/O so partial downloads can be resumed or removed.
      for (const id of ids) saved.add(id);
      persistLibrary();
      const { missing } = selectionPlan(ids);
      const total = missing.reduce((sum, asset) => sum + asset.bytes, 0);
      let done = 0, lastPercent = -1;
      function progress(bytes) {
        const percent = Math.floor(100 * (done + bytes) / total);
        if (percent !== lastPercent) status.textContent = (starter ? 'Setting up offline voices and captions · ' : 'Downloading selected files · ') + percent + '%';
        lastPercent = percent;
      }
      for (const asset of missing) {
        signal.throwIfAborted();
        progress(0);
        await save(asset, signal, progress);
        stored.add(asset.url);
        updateStorageTotal();
        done += asset.bytes;
      }
      if (starter) {
        await readLibrary();
        if (selectionPlan(ids).missing.length) throw new Error('Offline files are incomplete.');
        localStorage.setItem(starterKey, 'complete');
      }
    });
    status.textContent = starter ? 'Ready offline · Heart, Alloy, Fable and Whisper.' : 'Selected downloads are ready for offline use.';
  } catch (error) {
    if (signal.aborted) {
      if (starter) localStorage.setItem(starterKey, 'cancelled');
      status.textContent = 'Download cancelled. Completed files are saved.';
    }
    else if (error.name === 'QuotaExceededError') status.textContent = 'There is not enough browser storage. Free up space and retry.';
    else status.textContent = 'Download interrupted. Check your connection and site storage, then retry. Completed files are saved.';
  } finally {
    controller = undefined;
    busy = false;
    update();
  }
}
download.onclick = () => downloadFiles(selectedIds());

export function enableInstalledSetup() {
  const start = () => {
    try {
      if (busy || !navigator.onLine || localStorage.getItem(starterKey)) return;
      void downloadFiles(starterIds, true);
    } catch {
      status.textContent = 'Offline setup needs access to browser storage.';
    }
  };
  start();
  window.addEventListener('online', start);
}

remove.onclick = async () => {
  if (busy) return;
  busy = true;
  const ids = selectedIds();
  update();
  try {
    let freed = 0;
    await withLibraryLock(async () => {
      await readLibrary();
      if (ids.some(id => starterIds.includes(id))) localStorage.setItem(starterKey, 'customized');
      const { removable } = selectionPlan(ids);
      // Record legacy ownership before deleting anything. On failure the same
      // selection can retry against the files that actually remain.
      persistLibrary();
      for (const asset of removable) {
        const cache = await caches.open(asset.cache);
        if (await cache.delete(asset.url)) freed += asset.bytes;
        stored.delete(asset.url);
        updateStorageTotal();
      }
      for (const id of ids) saved.delete(id);
      persistLibrary();
    });
    status.textContent = 'Selection removed · ' + formatBytes(freed) + ' freed.';
  } catch {
    status.textContent = 'Removal interrupted. Choose Remove selected to retry.';
  } finally {
    busy = false;
    update();
  }
};
