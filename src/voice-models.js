// These revisions also version the model URLs stored in browser caches.
export const kokoroRevision = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';
export const piperRevision = '3faad046064c56f7316ffd745d5a8b14035f35df';
export const kokoroDirectory = 'kokoro/' + kokoroRevision;
export const piperDirectory = 'piper/' + piperRevision;
export const vctkRevision = '322afd6339654a6ecffc09c290b246e600d43536';
export const vctkDirectory = 'vctk/' + vctkRevision;
export const soundRevision = 'fc1697c7001385c7aead5a7411cf0474a4812a5d';
export const soundDirectory = 'yamnet/' + soundRevision;
export const whisperRevision = '79fb389fc764e7c395bd330e9531d9d32ada7049';

// Keep explicit downloads in the same caches that the inference workers read.
export const ampixaDirectory = 'ampixa-heart/aa1deb1e3914cf53e64cd4958d7acc9a4b31ce5a';
export const ampixaAssets = ['snt_g2p.js', 'trellis_frontend.js', 'snt_nano_heart.js',
  'snt_g2p.data', 'snt_g2p.wasm', 'snt_nano_heart.wasm', 'front_f32.bin', 'model_f32.bin'];
export const modelCaches = {
  // Asset bytes have not changed since v0.4.3; reuse downloaded graph and profiles.
  xsano: 'sano-local-tts-xsano-v043',
  ampixa: 'sano-local-tts-ampixa',
  kokoro: 'transformers-cache',
  profiles: 'sano-local-tts-kokoro-profiles',
  piper: 'kokoro-studio-piper',
  vctk: 'sano-local-tts-vctk',
  whisper: 'sano-local-tts-whisper-' + whisperRevision
};
