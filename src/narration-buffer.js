import { addPeaks, pcm16, wavHeader } from './audio.js';

// A committed IndexedDB Blob is an immutable snapshot. All renders can share one
// scratch key: write and read it in the same transaction, then discard the key.
// Worker termination can leave at most one block, which the next write replaces.
function openScratch() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sano-local-tts-render', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('audio');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storeBlob(db, blob) {
  const snapshot = await new Promise((resolve, reject) => {
    const tx = db.transaction('audio', 'readwrite');
    const store = tx.objectStore('audio');
    store.put(blob, 0);
    const read = store.get(0);
    tx.oncomplete = () => resolve(read.result);
    tx.onabort = () => reject(tx.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction('audio', 'readwrite');
    tx.objectStore('audio').delete(0);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  return snapshot;
}

export function narrationBuffer(useStorage) {
  const block = new Float32Array(256 * 1024);
  const sections = [];
  let used = 0, frames = 0, db;

  async function persist(blob) {
    if (!useStorage) return blob;
    try {
      db ??= await openScratch();
      return await storeBlob(db, blob);
    } catch (error) {
      throw new Error('Could not store the next audio section. Check available browser storage or split the script across audiobook pages.', { cause: error });
    }
  }

  // An omitted source appends silence in bounded pieces, even for adjacent pauses.
  async function append(count, samples) {
    if ((frames + count) * 2 + 36 > 0xffffffff) throw new Error('This track exceeds the 4 GB WAV limit. Split it across audiobook pages.');
    for (let offset = 0; offset < count;) {
      const size = Math.min(block.length - used, count - offset);
      if (samples) block.set(samples.subarray(offset, offset + size), used);
      else block.fill(0, used, used + size);
      used += size;
      offset += size;
      if (used === block.length) {
        sections.push(await persist(new Blob([block])));
        used = 0;
      }
    }
    frames += count;
  }

  async function finish(rate, applyDelivery) {
    const parts = [wavHeader(rate, frames)];
    const peaks = new Float32Array(600);
    let offset = 0;
    // The final length is now known for track-wide fades and waveform bins.
    async function encode(samples) {
      applyDelivery(samples, offset);
      addPeaks(peaks, samples, frames, offset);
      const pcm = new Blob([pcm16(samples)]);
      parts.push(db ? await persist(pcm) : pcm);
      offset += samples.length;
    }
    for (let i = 0; i < sections.length; i++) {
      const samples = new Float32Array(await sections[i].arrayBuffer());
      sections[i] = null;
      await encode(samples);
    }
    if (used) await encode(block.subarray(0, used));
    return { blob: new Blob(parts, { type: 'audio/wav' }), peaks, duration: frames / rate };
  }

  return { append, finish, get frames() { return frames; }, close() { db?.close(); } };
}
