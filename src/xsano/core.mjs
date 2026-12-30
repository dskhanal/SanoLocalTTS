import {phonemize as espeak} from 'phonemizer';
import {XSanoVoiceRuntime,normaliseClearText,correctXSanoPronunciation} from './model/xsano-runtime.mjs';
import {applyAgeEffect,pitchPreservingLength,AGE_PRESETS} from './model/age-effect.mjs';
import {DELIVERY_MODES,HANDOVER_SECONDS,trimTakeEdges,shapeProsody,classifyPhrase,autoHandover} from './prosody.mjs';
import {SR,DEFAULT} from './shared.mjs';
export {SR,DEFAULT,wavBuffer} from './shared.mjs';
const EMOTIONS={Neutral:[0,1,0,0],Calm:[-1.6,.86,-3.5,-.18],Cheerful:[2,1.08,2,.16],Serious:[-2.8,.94,-1,.12],Excited:[3,1.18,3.5,.32]};
const FILTERS={off:[0,0],phone:[300,3400],'walkie-talkie':[550,2400],intercom:[180,5000],'high-pass':[150,0],'low-pass':[0,4500],echo:[0,0],reverb:[0,0]};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function validate(values={}){
 const o={...DEFAULT,...values},ranges={deliveryStrength:[0,100],speed:[.5,2],pitch:[-4,4],ageIntensity:[0,100],shake:[0,100],intensity:[0,100],filterStrength:[0,1],highPassHz:[20,10000],lowPassHz:[100,11000],echo:[0,1],reverb:[0,1],volume:[0,200],fadeIn:[0,2],fadeOut:[0,2]};
 for(const [k,[a,b]] of Object.entries(ranges)){o[k]=Number(o[k]);if(!Number.isFinite(o[k])||o[k]<a||o[k]>b)throw Error(k+' must be '+a+'–'+b);}
 if(!DELIVERY_MODES.includes(o.delivery)||!['A','B'].includes(o.voice)||!Object.hasOwn(AGE_PRESETS,o.age)||!Object.hasOwn(EMOTIONS,o.emotion)||!Object.hasOwn(FILTERS,o.filter)||!['off','tape','tube'].includes(o.saturation)||!['off','gate','expander'].includes(o.pauseNoise))throw Error('Invalid voice or effect preset');
 return o;
}
export function expression(o){const [pitch,pace,bright,emphasis]=EMOTIONS[o.emotion],w=o.intensity/100;return {speed:clamp(o.speed*pace**w,.5,2),pitch:o.pitch+pitch*w,bright:bright*w,emphasis:emphasis*w};}
// eSpeak US-English frontend, with a consistent Kokoro/Misaki-like token mapping.
// Preserve punctuation outside eSpeak because it otherwise drops it.
// Keep the two-token oɪ diphthong: the legacy Q token was rendered as /oʊ/ by these voice profiles.
export async function englishPhones(text) {
 let s=text.replace(/[‘’]/g,"'").replace(/[«»“”]/g,'"').replace(/\bDr\.(?=\s+[A-Z])/g,'Doctor').replace(/\bMr\.(?=\s+[A-Z])/g,'Mister').replace(/\bMs\.(?=\s+[A-Z])/g,'Miss').replace(/\bMrs\.(?=\s+[A-Z])/g,'Missus');
 const parts=s.split(/([;:,.!?—…"()]+)/g),out=[];
 for(const [i,p] of parts.entries()){
  if(i%2){out.push(p);continue;}
  if(!p.trim()){out.push(p.length?' ':'');continue;}
  let ph=(await espeak(p.trim(),'en-us')).join(' ');
  ph=ph.replace(/tʃ/g,'ʧ').replace(/dʒ/g,'ʤ').replace(/aɪ/g,'I').replace(/aʊ/g,'W').replace(/eɪ/g,'A').replace(/oʊ/g,'O').replace(/ɔɪ/g,'oɪ').replace(/ɚ/g,'əɹ').replace(/ɝ/g,'ɜɹ').replace(/ɜː/g,'ɜɹ').replace(/ɔːɹ/g,'ɔɹ').replace(/oːɹ/g,'ɔɹ').replace(/ː/g,'').replace(/ʲ/g,'j').replace(/r/g,'ɹ').replace(/x/g,'k').replace(/ɬ/g,'l').replace(/ɐ/g,'ə');
  ph=correctXSanoPronunciation(ph,p);
  out.push((/^\s/.test(p)?' ':'')+ph+(/\s$/.test(p)?' ':''));
 }
 return out.join('').replace(/\s+/g,' ').trim();
}
export function parseScript(text,values={}){
 const initial=validate(values),o={...initial},parts=[];
 // Unknown tags are explicit errors, not spoken silently.
 for(const token of text.split(/(\[[^\]\n]+\])/g)){
  if(!token.trim())continue;
  if(!token.startsWith('[')){parts.push({text:token.trim(),settings:{...o}});continue;}
  const [cmd,...arg]=token.slice(1,-1).trim().split(/\s+/),a=arg[0]?.toLowerCase(),val=arg.slice(1).join(' ');
  if(cmd.toLowerCase()==='pause'){const n=Number((a||'').replace(/s$/,''));if(!Number.isFinite(n)||n<0||n>30)throw Error('Pause must be 0–30 seconds');parts.push({pause:n,kind:'explicit-pause'});continue;}
  if(cmd.toLowerCase()==='handover'){if(!Object.hasOwn(HANDOVER_SECONDS,a))throw Error('Handover must be quick, normal, or thinking');parts.push({pause:HANDOVER_SECONDS[a],kind:'explicit-handover',handover:a});continue;}
  switch(cmd.toLowerCase()){
   case 'emotion':o.emotion=a==='off'?initial.emotion:a==='happy'?'Cheerful':a?.[0].toUpperCase()+a?.slice(1);o.intensity=a==='off'||!val?initial.intensity:Number(val.replace('%',''));break;
   case 'filter':o.filter=a==='off'?initial.filter:a;o.filterStrength=val?({light:.25,medium:.5,strong:1}[val.toLowerCase()]??Number(val)):initial.filterStrength;break;
   case 'saturation':o.saturation=a==='off'?initial.saturation:a;break;
   case 'voice':o.voice=a==='off'?initial.voice:a?.toUpperCase();break;
   case 'age':o.age=a==='off'?initial.age:a;o.ageIntensity=a==='off'||!val?initial.ageIntensity:Number(val.replace('%',''));break;
   case 'shake':o.shake=a==='off'?initial.shake:Number(a?.replace('%',''));break;
   case 'speed':o.speed=a==='off'?initial.speed:Number(a);break;
   case 'delivery':o.delivery=a==='off'?initial.delivery:a;o.deliveryStrength=a==='off'||!val?initial.deliveryStrength:Number(val.replace('%',''));break;
   case 'pitch':o.pitch=a==='off'?initial.pitch:Number(a);break;
   default:throw Error('Unsupported script cue ['+cmd+']');
  }
  Object.assign(o,validate(o));
 }
 if(!parts.length)throw Error('Enter text or a pause');return parts;
}
function biquad(x,hz,high){
 if(!hz)return x;hz=clamp(hz,20,SR*.46);
 const w=2*Math.PI*hz/SR,c=Math.cos(w),a=Math.sin(w)/Math.SQRT2,a0=1+a;
 const b0=(high?(1+c):(1-c))/2/a0,b1=(high?-(1+c):1-c)/a0,b2=b0,a1=-2*c/a0,a2=(1-a)/a0;
 const y=new Float32Array(x.length);let x1=0,x2=0,y1=0,y2=0;
 for(let i=0;i<x.length;i++){const z=b0*x[i]+b1*x1+b2*x2-a1*y1-a2*y2;y[i]=z;x2=x1;x1=x[i];y2=y1;y1=z;}
 return y;
}
export function applyEffects(raw,values,text=''){
 const o=validate(values),e=expression(o);
 let x=applyAgeEffect(raw,SR,o);
 if(e.pitch)x=pitchPreservingLength(x,SR,e.pitch);
 if(o.delivery==='conversation'&&o.deliveryStrength>0)x=shapeProsody(x,SR,text,o.deliveryStrength);
 if(e.bright){const high=biquad(x,1800,true),g=10**(e.bright/20)-1;for(let i=0;i<x.length;i++)x[i]+=g*high[i];}
 if(e.emphasis){let en=0,mean=0;const env=new Float32Array(x.length);for(let i=0;i<x.length;i++){en=.996*en+.004*x[i]*x[i];env[i]=Math.sqrt(en);mean+=env[i];}mean/=Math.max(1,x.length);for(let i=0;i<x.length;i++)x[i]*=1+e.emphasis*clamp(env[i]/(mean+1e-6)-.65,-.4,1.5);}
 if(o.pauseNoise!=='off'){let en=0;for(let i=0;i<x.length;i++){en=.998*en+.002*x[i]*x[i];let g=clamp((Math.sqrt(en)-.003)/.009,0,1);if(o.pauseNoise==='expander')g=.25+.75*g;x[i]*=g;}}
 let [hp,lp]=FILTERS[o.filter];if(o.filter==='high-pass')hp=o.highPassHz;if(o.filter==='low-pass')lp=o.lowPassHz;
 if(hp)x=biquad(x,hp,true);if(lp)x=biquad(x,lp,false);
 if(o.saturation!=='off'){const g=o.saturation==='tape'?1.4:1.65;for(let i=0;i<x.length;i++)x[i]=Math.tanh(g*x[i])/g;}
 const echo=Math.max(o.echo,o.filter==='echo'?o.filterStrength:0),reverb=Math.max(o.reverb,o.filter==='reverb'?o.filterStrength:0),orig=x.slice();
 for(const [sec,g] of [[.19,.32*echo],[.38,.12*echo],[.57,.045*echo],[.03,.22*reverb],[.043,.17*reverb],[.067,.15*reverb],[.105,.09*reverb],[.16,.05*reverb]]){if(!g)continue;const d=Math.round(sec*SR);for(let i=d;i<x.length;i++)x[i]+=g*orig[i-d];}
 let peak=0;for(let i=0;i<x.length;i++){x[i]*=o.volume/100;peak=Math.max(peak,Math.abs(x[i]));}
 if(peak>.98)for(let i=0;i<x.length;i++)x[i]*=.98/peak;
 if(!x.every(Number.isFinite))throw Error('Effect returned invalid audio');return x;
}
function fade(x,o){const a=Math.min(x.length,Math.round(o.fadeIn*SR)),b=Math.min(x.length,Math.round(o.fadeOut*SR));for(let i=0;i<a;i++)x[i]*=i/Math.max(1,a-1);for(let i=0;i<b;i++)x[x.length-1-i]*=i/Math.max(1,b-1);}
export class Bench{
 constructor(runtime){this.runtime=runtime;this.cache=new Map();this.cacheBytes=0;}
 static async load(ort,{baseUrl=new URL('./model/',import.meta.url),fetcher=fetch,sessionOptions={executionProviders:['wasm']}}={}){return new Bench(await XSanoVoiceRuntime.load(ort,{baseUrl,fetcher,sessionOptions}));}
 async chunks(text,clear){
  const spoken=clear?normaliseClearText(text):text;
  const sentences=typeof Intl.Segmenter==='function'?[...new Intl.Segmenter('en',{granularity:'sentence'}).segment(spoken)].map(x=>x.segment.trim()):spoken.split(/(?<=[.!?])\s+/);
  const result=[];
  const split=async t=>{const ph=await englishPhones(t);if(!ph)return;
   if(ph.length>420){const w=t.split(/\s+/);if(w.length<2)throw Error('Single word too long');const mid=Math.ceil(w.length/2);await split(w.slice(0,mid).join(' '));await split(w.slice(mid).join(' '));return;}
   const unknown=[...new Set([...ph].filter(x=>!Object.hasOwn(this.runtime.vocab,x)))];if(unknown.length)throw Error('Unsupported phoneme(s): '+unknown.join(' ')+'. Use pronunciation override or English spelling.');
   result.push({spoken:t,phonemes:ph});
  };for(const s of sentences){if(s.trim())await split(s.trim());}return result;
 }
 async raw(phonemes,o){
  const key=JSON.stringify([phonemes,o.voice,expression(o).speed,o.clear]);
  if(this.cache.has(key)){const audio=this.cache.get(key);this.cache.delete(key);this.cache.set(key,audio);return {audio,cached:true};}
  const response=await this.runtime.generatePhonemes(phonemes,{voice:o.voice,speed:expression(o).speed,clear:o.clear,age:'adult'});
  const audio=response.audio.slice();this.cache.set(key,audio);this.cacheBytes+=audio.byteLength;
  while(this.cacheBytes>24*1024*1024&&this.cache.size>1){const k=this.cache.keys().next().value;this.cacheBytes-=this.cache.get(k).byteLength;this.cache.delete(k);}
  return {audio,cached:false};
 }
 async render(text,values={},progress=()=>{},isCancelled=()=>false){
  const started=performance.now(),o=validate(values),segments=parseScript(text,o),blocks=[],meta=[],timeline=[],warnings=[];let length=0,cached=0,inferences=0,prior=null,explicitGap=false,trimmedSamples=0,autoGapSamples=0;
  const gap=(seconds,kind,choice)=>{const n=Math.round(seconds*SR);if(n<=0)return;timeline.push({kind,startSample:length,endSample:length+n,seconds:n/SR,...(choice?{choice}: {})});blocks.push(new Float32Array(n));length+=n;};
  for(const [si,seg] of segments.entries()){
   if(isCancelled())throw Error('Cancelled');if(seg.pause!==undefined){gap(seg.pause,seg.kind||'explicit-pause',seg.handover);explicitGap=true;continue;}
   const parts=await this.chunks(seg.text,seg.settings.clear);progress({stage:'synthesizing',segment:si+1,total:segments.length,chunks:parts.length});
   for(const [pi,p] of parts.entries()){
    if(isCancelled())throw Error('Cancelled');progress({stage:'synthesizing',segment:si+1,total:segments.length,chunk:pi+1,chunks:parts.length,spoken:p.spoken});
    const opts={...seg.settings},kind=classifyPhrase(p.spoken),natural=opts.delivery!=='standard'&&opts.deliveryStrength>0;
    // Only modest phrase-level rate differences; the user's speed remains the reference.
    if(opts.delivery==='conversation'&&opts.deliveryStrength>0){const w=opts.deliveryStrength/100;const factor=kind==='acknowledgement'?1+.07*w:kind==='explanation'?1-.035*w:kind==='reaction'?1+.03*w:1;opts.speed=clamp(opts.speed*factor,.5,2);}
    const r=await this.raw(p.phonemes,opts);if(isCancelled())throw Error('Cancelled');if(r.cached)cached++;else inferences++;
    const next={text:p.spoken,voice:opts.voice};
    if(opts.delivery==='conversation'&&opts.deliveryStrength>0&&prior&&!explicitGap){const g=autoHandover(prior,next,'normal',opts.deliveryStrength);autoGapSamples+=Math.round(g*SR);gap(g,'auto-handover');}
    const trimmed=natural?trimTakeEdges(r.audio,SR,opts.deliveryStrength):{audio:r.audio,lead:0,tail:0};trimmedSamples+=trimmed.lead+trimmed.tail;
    const audio=applyEffects(trimmed.audio,opts,p.spoken);
    const startSample=length,endSample=length+audio.length;
    meta.push({text:seg.text,spoken:p.spoken,phonemes:p.phonemes,start:startSample/SR,end:endSample/SR,startSample,endSample,voice:opts.voice,age:opts.age,cached:r.cached,delivery:opts.delivery,phraseType:kind,trimmedLead:trimmed.lead,trimmedTail:trimmed.tail,effectiveSpeed:expression(opts).speed});
    timeline.push({kind:'speech',startSample,endSample,voice:opts.voice,text:p.spoken});
    blocks.push(audio);length=endSample;prior=next;explicitGap=false;
   }
  }
  const x=new Float32Array(length);let at=0;for(const b of blocks){x.set(b,at);at+=b.length;}
  if(o.delivery==='conversation'&&o.deliveryStrength>0){let peak=0;for(const v of x)peak=Math.max(peak,Math.abs(v));if(peak>.88)for(let i=0;i<x.length;i++)x[i]*=.88/peak;}
  fade(x,o);if(!length)throw Error('No speech generated');
  if(o.speed>1.5)warnings.push('Very fast speech can lose words; verify critical numbers.');
  return {audio:x,meta,timeline,deliveryStats:{trimmedSamples,autoGapSamples,trimmedSeconds:trimmedSamples/SR,autoGapSeconds:autoGapSamples/SR},seconds:length/SR,ms:performance.now()-started,cached,inferences,warnings,settings:o};
 }
}
