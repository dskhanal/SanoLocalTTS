import {pitchPreservingLength} from './model/age-effect.mjs';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const q=(a,p)=>{if(!a.length)return 0;const x=[...a].sort((a,b)=>a-b);let t=(x.length-1)*p,i=Math.floor(t);return x[i]+(x[Math.min(i+1,x.length-1)]-x[i])*(t-i)};
export const DELIVERY_MODES=['standard','tidy','conversation'];
export const HANDOVER_SECONDS=Object.freeze({quick:.08,normal:.18,thinking:.50});
export function trimTakeEdges(x,sr=24000,strength=70){
 if(!x.length||strength<=0)return {audio:x.slice(),lead:0,tail:0};
 const hop=Math.round(sr*.008),rms=[];let peak=0;
 for(let i=0;i<x.length;i+=hop){let e=0,n=Math.min(hop,x.length-i);for(let j=0;j<n;j++){const v=x[i+j];e+=v*v;peak=Math.max(peak,Math.abs(v));}rms.push(Math.sqrt(e/n));}
 // Low threshold plus a deliberately generous safety margin protects unvoiced word onsets.
 const threshold=Math.max(.00035,Math.min(.003,q(rms,.90)*.018),peak*.0025);
 let first=rms.findIndex(v=>v>threshold),last=rms.findLastIndex(v=>v>threshold);
 if(first<0||last<=first)return {audio:x.slice(),lead:0,tail:0};
 const w=clamp(strength/100,0,1),headPad=Math.round(sr*(.115-.025*w)),tailPad=Math.round(sr*(.15-.035*w));
 let lead=Math.min(Math.round(sr*.50),Math.max(0,first*hop-headPad));
 let tail=Math.min(Math.round(sr*.55),Math.max(0,x.length-(last+1)*hop-tailPad));
 // Do not make sub-perceptual cuts; never trim inside the take.
 if(lead<sr*.04)lead=0;if(tail<sr*.04)tail=0;
 const a=x.slice(lead,x.length-tail),fade=Math.min(Math.round(sr*.004),Math.floor(a.length/2));
 for(let i=0;i<fade;i++){if(lead)a[i]*=i/fade;if(tail)a[a.length-1-i]*=i/fade;}
 return {audio:a,lead,tail};
}
function pitchTrack(x,sr){
 const ds=Math.max(1,Math.round(sr/8000)),fs=sr/ds,n=Math.ceil(x.length/ds),y=new Float32Array(n);
 for(let i=0;i<n;i++){let e=0,k=0;for(let j=0;j<ds&&i*ds+j<x.length;j++){e+=x[i*ds+j];k++;}y[i]=e/k;}
 const hop=Math.round(fs*.04),win=Math.round(fs*.045),lo=Math.floor(fs/390),hi=Math.ceil(fs/75),frames=[];
 for(let c=0;c<n;c+=hop){const at=c-(win>>1);if(at<0||at+win>=n){frames.push({hz:0});continue;}
  let mean=0,e=0;for(let j=0;j<win;j++)mean+=y[at+j];mean/=win;
  for(let j=0;j<win;j++)e+=(y[at+j]-mean)**2;
  if(Math.sqrt(e/win)<.009){frames.push({hz:0});continue;}
  const scores=[];let best=0;
  for(let lag=lo;lag<=hi;lag++){let a=1e-10,b=1e-10,d=0;for(let j=lag;j<win;j++){const u=y[at+j]-mean,v=y[at+j-lag]-mean;d+=u*v;a+=u*u;b+=v*v;}const s=d/Math.sqrt(a*b);scores.push(s);best=Math.max(best,s);}
  let lag=scores.findIndex((v,i)=>i>0&&i<scores.length-1&&v>=scores[i-1]&&v>=scores[i+1]&&v>=Math.max(.70,best*.90));
  if(lag<0||best<.70)frames.push({hz:0});else frames.push({hz:fs/(lo+lag)});
 }
 return {frames,hop:hop*ds};
}
export function classifyPhrase(text){
 const words=(text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)||[]).length;
 if(/\?["')\s]*$/.test(text))return 'question';
 if(words<=5&&/^(yes|no|right|exactly|okay|of course|sure|true|precisely|absolutely|indeed)\b/i.test(text.trim()))return 'acknowledgement';
 if(/!["')\s]*$/.test(text))return 'reaction';
 return words>18?'explanation':'statement';
}
export function autoHandover(prev,next,mode='normal',strength=70){
 if(!prev||mode==='none')return 0;
 const w=clamp(strength/100,0,1);const nextType=classifyPhrase(next.text),prevType=classifyPhrase(prev.text);
 const same=prev.voice===next.voice;
 const desired=same?(prevType==='question'?.24:prevType==='explanation'?.22:prevType==='acknowledgement'?.14:.18):(nextType==='acknowledgement'?.11:prevType==='question'&&nextType==='explanation'?.32:prevType==='question'?.25:nextType==='question'?.22:.24);
 return desired*w;
}
export function shapeProsody(x,sr=24000,text='',strength=70){
 const w=clamp(strength/100,0,1);if(w===0||x.length<sr*.24)return x.slice();
 const {frames,hop:pHop}=pitchTrack(x,sr),valid=frames.map(f=>f.hz).filter(f=>f>0),ref=q(valid,.5),kind=classifyPhrase(text);
 const win=Math.round(sr*.92),hop=Math.round(sr*.46),out=new Float64Array(x.length),den=new Float64Array(x.length);
 // Apply slow, conservative phrase contours with overlapping waveform-similarity blocks.
 // Each block restores its sample length; these are not exact word alignments.
 const blocks=[];
 for(let pos=-hop;pos<x.length;pos+=hop){
  const start=Math.max(0,pos),end=Math.min(x.length,pos+win),centre=(start+end)/2;
  const f=frames.slice(Math.max(0,Math.floor(start/pHop)),Math.min(frames.length,Math.ceil(end/pHop))).map(v=>v.hz).filter(Boolean);
  const local=q(f,.5),t=centre/x.length;
  const relative=ref&&local?12*Math.log2(local/ref):0;
  // A modest rise on questions and a gentle falling tail on statements, plus expansion of the voice's existing contour.
  const curve=kind==='question'?1.0*Math.max(0,(t-.52)/.48):kind==='reaction'?.65*Math.sin(Math.PI*t):-.6*Math.max(0,(t-.75)/.25);
  const delta=f.length>=5?clamp(relative*.58+curve,-1.9,1.9)*w:0;
  blocks.push({pos,start,end,delta,weight:f.length});
 }
 const total=blocks.reduce((s,b)=>s+b.weight,0),bias=total?blocks.reduce((s,b)=>s+b.delta*b.weight,0)/total:0;
 for(const {pos,start,end,delta,weight} of blocks){
  const src=x.subarray(start,end),shift=weight>=5?clamp(delta-bias,-2,2):0;
  const warped=Math.abs(shift)<.12||src.length<sr*.20?src:pitchPreservingLength(src,sr,shift);
  for(let i=start;i<end;i++){const k=(i-pos)/win,ww=Math.max(1e-5,.5-.5*Math.cos(2*Math.PI*k));out[i]+=warped[i-start]*ww;den[i]+=ww;}
 }
 const y=Float32Array.from(out,(v,i)=>den[i]>0?v/den[i]:x[i]);
 // Expand the existing speech energy gently around its robust median.
 const eHop=Math.round(sr*.015),env=[];let en=0;
 for(let i=0;i<y.length;i+=eHop){let s=0,n=Math.min(eHop,y.length-i);for(let j=0;j<n;j++)s+=y[i+j]**2;en=.65*en+.35*s/n;env.push(Math.sqrt(en));}
 const mid=q(env.filter(v=>v>.012),.55)||.06;
 let gain=1,peak=0;
 for(let i=0;i<y.length;i++){
  const k=Math.min(env.length-1,Math.floor(i/eHop)),v=env[k],t=i/y.length;
  const db=v>.012?clamp(20*Math.log10(v/mid)*.30,-2.5,3.8):0;
  const phrase=kind==='acknowledgement'?-2.3:kind==='question'?1.15:kind==='reaction'?1.8:kind==='explanation'?-.8:.25;
  const end=kind==='question'?0:-.65*Math.max(0,(t-.84)/.16);
  const g=10**((db+phrase+end)*w/20);
  gain+=(g-gain)*.0025*24000/sr;
  y[i]*=gain;peak=Math.max(peak,Math.abs(y[i]));
 }
 if(peak>.98)for(let i=0;i<y.length;i++)y[i]*=.98/peak;
 return y;
}
