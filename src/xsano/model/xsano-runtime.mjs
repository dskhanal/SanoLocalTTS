import {applyAgeEffect} from './age-effect.mjs';
// XSano binary model adapter. Provide the existing application's phonemizer and ORT namespace.
// This module only synthesizes speech; the player may apply pitch, emotion and effects to returned PCM.
const VOICES = {A:'af_xsano_a.bin', B:'am_xsano_b.bin'};
const DIGITS = ['zero','one','two','three','four','five','six','seven','eight','nine'];
const digits = s => [...s].map(ch=>DIGITS[Number(ch)]).join(' ');
const small = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
function words(n) {n=Number(n);if(n<20)return small[n];if(n<100)return tens[Math.floor(n/10)]+(n%10?' '+small[n%10]:'');if(n<1000)return small[Math.floor(n/100)]+' hundred'+(n%100?' '+words(n%100):'');if(n<1000000)return words(Math.floor(n/1000))+' thousand'+(n%1000?' '+words(n%1000):'');return digits(String(n));}
export function normaliseClearText(text) {
 let s=text.replace(/\{([^{}()]*)\(([^{}()]*)\)\}/g,(_,caption,pronunciation)=>pronunciation);
 s=s.replace(/(?<![\w.])(\d{1,2}):([0-5]\d)(?!\d)/g,(_,h,m)=>words(h)+' '+(Number(m)===0?"o'clock":Number(m)<10?'oh '+words(m):words(m)));
 s=s.replace(/\b([ap])\.\s*m\.(?=\s|$|[,;])/gi,(_,a)=>a.toUpperCase()+' M ');
 s=s.replace(/\b((?:(?:access|security|verification|entry)\s+code|PIN|code))(\s*(?:is|:)?\s*)(\d{2,12})\b/gi,(_,a,b,c)=>a+b+digits(c));
 s=s.replace(/(?<![\w.])0\d+(?![\w.])/g,digits);
 s=s.replace(/(?<![\w.])(\d+)\.(\d+)(?![\w.])/g,(_,a,b)=>words(a)+' point '+digits(b));
 s=s.replace(/\b(\d+)\s*%/g,(_,n)=>words(n)+' percent');
 // Keep known acronyms for the existing phonemizer.
 return s.replace(/[ \t]+/g,' ').trim();
}
// XSano English pronunciation maintenance (0.4.5).
// Apply only evidenced, lexical corrections. Keep unresolved sounds at baseline.
export function normalizeXSanoPhones(phonemes) {
  if(typeof phonemes!=='string')throw new TypeError('Phonemes must be a string');
  return phonemes
    .replace(/Q/g,'oɪ')                          // legacy "oy" token
    .replace(/ʔ([ˈˌ]?)n\u0329/g,'t$1ən')       // syllabic n after glottal allophone
    .replace(/([nlmŋ])\u0329/g,'ə$1');         // unsupported syllabic sonorant mark
}
export function correctXSanoPronunciation(phonemes, text='') {
  let ph=normalizeXSanoPhones(phonemes);
  // These guards avoid modifying unrelated words with a coincidentally similar phone sequence.
  if(/\bpayrolls?\b/i.test(text)) ph=ph.replace(/pˈAɹOl/g,'pˈAɹˌOl');
  if(/\bovertures?\b/i.test(text)) ph=ph.replace(/ˈOvəɹtjˌʊɹ/g,'ˈOvəɹʧəɹ');
  if(/\bpiezoelectric(?:ity|ally)?\b/i.test(text)) ph=ph.replace(/pˌizOlˈɛktɹɪk/g,'pizˌOɪlˈɛktɹɪk');
  return ph;
}

export class XSanoVoiceRuntime {
 constructor(ort,session,vocab,profiles){Object.assign(this,{ort,session,vocab,profiles});}
 static async load(ort,{baseUrl=new URL('./',import.meta.url),sessionOptions={executionProviders:['wasm']},fetcher=fetch}={}){
  const base=new URL(baseUrl,globalThis.location?.href??import.meta.url);
  const get=async path=>{const r=await fetcher(new URL(path,base));if(!r.ok)throw Error(path+': '+r.status);return r};
  const [model,token,a,b]=await Promise.all([get('onnx/model_quantized.onnx').then(r=>r.arrayBuffer()),get('tokenizer.json').then(r=>r.json()),get('voices/'+VOICES.A).then(r=>r.arrayBuffer()),get('voices/'+VOICES.B).then(r=>r.arrayBuffer())]);
  const profiles={A:new Float32Array(a),B:new Float32Array(b)};
  if(Object.values(profiles).some(p=>p.length!==510*256))throw Error('Invalid voicepack');
  return new XSanoVoiceRuntime(ort,await ort.InferenceSession.create(model,sessionOptions),token.model.vocab,profiles);
 }
 async generatePhonemes(phonemes,{voice='A',speed=1,clear=true,stretch=null,age='adult',ageIntensity=100,shake=45}={}){
  if(!Object.hasOwn(this.profiles,voice))throw Error('Voice must be A or B');
  if(!Number.isFinite(speed)||speed<.5||speed>2)throw Error('Speed must be 0.5–2');
  const normalized=normalizeXSanoPhones(phonemes);
  const ps=clear?normalized.replaceAll('T','t'):normalized;
  if(!ps.length||ps.length>480)throw Error('Phoneme fragment length must be 1–480');
  const ids=[0,...[...ps].map(c=>{const n=this.vocab[c];if(n===undefined)throw Error('Unknown phoneme '+c);return n;}),0];
  // Existing SanoLocalTTS Kokoro worker indexes style by token sequence length minus 2.
  const row=Math.min(ps.length,509)*256;
  const style=this.profiles[voice].subarray(row,row+256);
  const T=this.ort.Tensor;
  const neuralSpeed=speed;
  const out=await this.session.run({input_ids:new T('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]),style:new T('float32',style,[1,256]),speed:new T('float32',Float32Array.of(neuralSpeed),[1])});
  let audio=out.waveform.data;
  if(speed>neuralSpeed)audio=await stretch(audio,24000,Math.round(audio.length*neuralSpeed/speed));
  audio=applyAgeEffect(audio,24000,{voice,age,ageIntensity,shake});
  return {audio,sampling_rate:24000,phonemes:ps,neuralSpeed,age,ageIntensity,shake};
 }
 async generate(text,{phonemize,voice='A',speed=1,clear=true,stretch=null,age='adult',ageIntensity=100,shake=45}={}){
  if(typeof phonemize!=='function')throw Error('Supply the existing Kokoro English phonemizer');
  const spoken=clear?normaliseClearText(text):text;
  const phonemes=correctXSanoPronunciation(await phonemize(spoken,'en-us'),spoken);
  return {...await this.generatePhonemes(phonemes,{voice,speed,clear,stretch,age,ageIntensity,shake}),spoken,text};
 }
}
