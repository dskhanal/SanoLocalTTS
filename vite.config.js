import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { kokoroDirectory, piperDirectory, vctkDirectory, soundDirectory, ampixaDirectory } from './src/voice-models.js';

export default {
  build: { rollupOptions: { input: ['index.html', 'help.html'] } },
  worker: { format: 'es' },
  plugins: [{
    name: 'studio-model-sizes',
    resolveId(id) {
      if (id === 'virtual:studio-model-sizes') return '\0' + id;
    },
    async load(id) {
      if (id !== '\0virtual:studio-model-sizes') return;
      const sizes = {};
      for (const dir of ['xsano', ampixaDirectory, kokoroDirectory, piperDirectory, vctkDirectory, soundDirectory, 'Xenova/whisper-tiny.en']) {
        const root = join('public/models', dir);
        for (const name of await readdir(root, { recursive: true })) {
          if (/\.(json|bin|onnx|csv|js|wasm|data)$/.test(name)) {
            sizes[dir + '/' + name.replaceAll('\\', '/')] = (await stat(join(root, name))).size;
          }
        }
      }
      return 'export default ' + JSON.stringify(sizes);
    }
  }, {
    name: 'studio-offline',
    apply: 'build',
    async writeBundle({ dir }) {
      const publicFiles = ['index.html', 'help.html', 'samples/ice-cube-challenge-audio.json', 'studio.webmanifest', 'studio-icon.png', 'studio-192.png', 'studio-512.png'];
      const assets = (await readdir(join(dir, 'assets'))).sort().map(file => 'assets/' + file);
      const files = [...publicFiles, ...assets];
      const worker = await readFile(new URL('./scripts/service-worker.js', import.meta.url), 'utf8');
      // Vite hashes the emitted assets. Include unversioned shell contents too
      // so HTML-only releases activate atomically after older windows close.
      const hash = createHash('sha256').update(worker).update(JSON.stringify(files));
      for (const file of publicFiles) hash.update(await readFile(join(dir, file)));
      const release = hash.digest('hex').slice(0, 16);
      const header = 'const release = ' + JSON.stringify(release) + ';\nconst files = ' + JSON.stringify(files) + ';\n';
      await writeFile(join(dir, 'sw.js'), header + worker);
    }
  }]
};
