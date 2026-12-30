import { australianVoices } from './australian-voices.js';
import { vctkVoices } from './vctk-voices.js';

export const voices = {
  'No region specific': 'xs_a xs_b',
  'American English': 'af_heart af_alloy af_aoede af_bella af_jessica af_kore af_nicole af_nova af_river af_sarah af_sky am_adam am_echo am_eric am_fenrir am_liam am_michael am_onyx am_puck am_santa ax_heart',
  'Australian English': Object.keys(australianVoices).join(' '),
  'British English': 'bf_emma bf_isabella bf_alice bf_lily bm_george bm_lewis bm_daniel bm_fable'
};

for (const [id, { accent }] of Object.entries(vctkVoices)) {
  voices[accent] = voices[accent] ? voices[accent] + ' ' + id : id;
}

export function voiceName(id) {
  if (id === 'xs_a') return 'XSano-Female-English-8-bit-94M-ONNX';
  if (id === 'xs_b') return 'XSano-Male-English-8-bit-94M-ONNX';
  if (id === 'ax_heart') return 'Ampixia Heart';
  return vctkVoices[id]?.label ?? (id.slice(3, 4).toUpperCase() + id.slice(4));
}

export const voiceIds = Object.values(voices).flatMap(group => group.split(' '));
