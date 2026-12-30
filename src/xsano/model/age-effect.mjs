// XSano Voice v0.4 — experimental, duration-preserving age colour.
// These are artistic presets, NOT estimated speaker ages or additional trained voices.
export const AGE_PRESETS = Object.freeze({
  adult: Object.freeze({label:'Adult (original)',A:0,B:0,formant:1,tilt:0}),
  baby: Object.freeze({label:'Baby-like (stylised)',A:6,B:8,formant:1.23,tilt:1.0}),
  kid: Object.freeze({label:'Child-like',A:4,B:6,formant:1.17,tilt:0.7}),
  teen: Object.freeze({label:'Teen-like',A:1.8,B:3,formant:1.08,tilt:0.3}),
  middle: Object.freeze({label:'Middle-aged',A:-0.8,B:-0.5,formant:0.99,tilt:-0.5}),
  senior: Object.freeze({label:'Older adult',A:-1.3,B:0.8,formant:1.0,tilt:-1.2})
});
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function ageParameters({age='adult',ageIntensity=100,voice='A'}={}) {
  if(!Object.hasOwn(AGE_PRESETS,age))throw RangeError('Unknown age preset');
  if(!['A','B'].includes(voice))throw RangeError('Unknown voice');
  if(!Number.isFinite(ageIntensity)||ageIntensity<0||ageIntensity>100)throw RangeError('Age intensity must be 0–100');
  const p=AGE_PRESETS[age], w=ageIntensity/100;
  return {semitones:p[voice]*w,formant:p.formant**w,tilt:p.tilt*w};
}
function fft(r,i,inverse=false){
 const n=r.length;
 for(let a=1,j=0;a<n;a++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(a<j){[r[a],r[j]]=[r[j],r[a]];[i[a],i[j]]=[i[j],i[a]];}}
 for(let len=2;len<=n;len<<=1){const a=(inverse?2:-2)*Math.PI/len,wr=Math.cos(a),wi=Math.sin(a);
   for(let k=0;k<n;k+=len){let u=1,v=0;for(let j=0;j<len/2;j++){const p=k+j,q=p+len/2,br=r[q]*u-i[q]*v,bi=r[q]*v+i[q]*u;r[q]=r[p]-br;i[q]=i[p]-bi;r[p]+=br;i[p]+=bi;const w=u*wr-v*wi;v=u*wi+v*wr;u=w;}}}
 if(inverse)for(let a=0;a<n;a++){r[a]/=n;i[a]/=n;}
}
const sinc=x=>Math.abs(x)<1e-8?1:Math.sin(Math.PI*x)/(Math.PI*x);
// Anti-aliased resampling; time-scale restoration later keeps original caption length.
function resample(x,ratio){
 const n=Math.max(1,Math.round(x.length/ratio)),y=new Float32Array(n),cut=Math.min(1,1/ratio),half=16;
 for(let j=0;j<n;j++){const t=j*ratio,c=Math.floor(t);let sum=0,w=0;
   for(let k=c-half+1;k<=c+half;k++){if(k<0||k>=x.length)continue;const d=t-k;const a=cut*sinc(cut*d)*(.5+.5*Math.cos(Math.PI*d/half));sum+=x[k]*a;w+=a;}
   y[j]=w?sum/w:0;}
 return y;
}
// Waveform similarity overlap-add. Nominal source position is anchored to elapsed time,
// not to previous matches, preventing cumulative timing drift across a long utterance.
function stretch(x,n,sr){
 if(n===x.length)return x.slice();
 const frame=Math.max(64,Math.round(sr*.035)),hop=Math.round(frame/2),over=frame-hop,search=Math.round(sr*.009);
 if(x.length<frame*2||n<frame*2){const z=new Float32Array(n);for(let i=0;i<n;i++){let t=i*(x.length-1)/Math.max(1,n-1),j=Math.floor(t);z[i]=(x[j]||0)*(1-t+j)+(x[j+1]||0)*(t-j);}return z;}
 const y=new Float32Array(n+frame);y.set(x.subarray(0,frame));let previous=0;
 for(let out=hop;out<n;out+=hop){
   const expected=Math.round(out*x.length/n),low=clamp(expected-search,0,x.length-frame),high=clamp(expected+search,0,x.length-frame);
   let best=clamp(expected,low,high),score=-Infinity;
   const lowForward=Math.min(high,Math.max(low,previous+Math.round(hop*.12)));
   for(let k=lowForward;k<=high;k+=2){let dot=0,aa=1e-10,bb=1e-10;
     for(let j=0;j<over;j+=3){const a=y[out+j],b=x[k+j];dot+=a*b;aa+=a*a;bb+=b*b;}
     const c=dot/Math.sqrt(aa*bb)-.025*Math.abs(k-expected)/Math.max(1,search);
     if(c>score){score=c;best=k;}}
   for(let j=0;j<frame;j++){const v=x[best+j];if(j<over){const w=.5-.5*Math.cos(Math.PI*j/Math.max(1,over-1));y[out+j]=y[out+j]*(1-w)+v*w;}else y[out+j]=v;}
   previous=best;
 }
 return y.slice(0,n);
}
// Shift pitch, then restore duration. Independent of the separate playback pitch slider.
export function pitchPreservingLength(pcm,sr,semitones) {
 if(Math.abs(semitones)<1e-8||pcm.length===0)return Float32Array.from(pcm);
 return stretch(resample(pcm,2**(semitones/12)),pcm.length,sr);
}
// Cepstral-envelope warping: shift broad resonances without moving individual harmonics.
// A bounded correction avoids amplifying narrow spectral nulls or harsh sibilants.
function colour(pcm,sr,warp,tilt){
 const n=1024,hop=256,half=n/2,win=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/n));
 const out=new Float64Array(pcm.length),weight=new Float64Array(pcm.length);
 const r=new Float64Array(n),im=new Float64Array(n),e=new Float64Array(n),ei=new Float64Array(n);
 const lifter=Math.round(sr*.00155);
 for(let pos=-half;pos<pcm.length;pos+=hop){
  r.fill(0);im.fill(0);let rms=0;
  for(let j=0;j<n;j++){const s=pos+j,x=s>=0&&s<pcm.length?pcm[s]:0;r[j]=x*win[j];rms+=r[j]*r[j];}
  if(rms<1e-12)continue;
  fft(r,im);ei.fill(0);for(let k=0;k<n;k++)e[k]=Math.log(Math.max(1e-7,Math.hypot(r[k],im[k])));
  fft(e,ei,true);for(let k=0;k<n;k++){const q=Math.min(k,n-k);const w=q<lifter*.7?1:q>=lifter?0:.5+.5*Math.cos(Math.PI*(q-lifter*.7)/(lifter*.3));e[k]*=w;ei[k]=0;}
  fft(e,ei);
  for(let k=0;k<=half;k++){const hz=k*sr/n,idx=clamp(k/warp,0,half),l=Math.floor(idx),a=idx-l;
    const target=e[l]*(1-a)+e[Math.min(half,l+1)]*a;
    const mix=clamp((hz-140)/250,0,1)*clamp((6500-hz)/2500,0,1);
    const gain=Math.exp(clamp((target-e[k])*mix,-.85,.85)+tilt*Math.log(10)/20*clamp(Math.log2(Math.max(hz,300)/1400)/2,-1,1));
    r[k]*=gain;im[k]*=gain;if(k>0&&k<half){r[n-k]*=gain;im[n-k]*=gain;}
  }
  fft(r,im,true);for(let j=0;j<n;j++){const s=pos+j;if(s>=0&&s<out.length){out[s]+=r[j]*win[j];weight[s]+=win[j]*win[j];}}
 }
 return Float32Array.from(out,(v,i)=>weight[i]>1e-8?v/weight[i]:0);
}
// Gentle irregular voiced-only tremor, not a sickness simulation. No noise is added.
// Short-window periodicity separates vowels from silence and most fricatives.
// The time displacement has zero long-term drift: the output length stays exact.
export function applySeniorTremor(pcm,sr,shake=45){
 if(!Number.isFinite(shake)||shake<0||shake>100)throw RangeError('Shakiness must be 0–100');
 if(!Number.isFinite(sr)||sr<8000||sr>96000||!pcm.every(Number.isFinite))throw RangeError('Invalid audio');
 if(shake===0||pcm.length<sr*.05)return Float32Array.from(pcm);
 const amount=shake/100, ds=Math.max(1,Math.round(sr/6000)), fs=sr/ds;
 const frame=Math.round(fs*.035),hop=Math.round(fs*.010),lo=Math.floor(fs/420),hi=Math.ceil(fs/70);
 const ny=Math.ceil(pcm.length/ds),x=new Float32Array(ny);
 for(let i=0;i<ny;i++){let sum=0,n=0;for(let j=0;j<ds&&i*ds+j<pcm.length;j++){sum+=pcm[i*ds+j];n++;}x[i]=sum/n;}
 const env=new Float32Array(Math.ceil(ny/hop)+2);let peak=0;
 for(const v of x)peak=Math.max(peak,Math.abs(v));
 for(let k=0;k<env.length;k++){
  const st=k*hop-Math.floor(frame/2);let mean=0,energy=0;
  for(let j=0;j<frame;j++)mean+=(x[st+j]||0);mean/=frame;
  for(let j=0;j<frame;j++)energy+=((x[st+j]||0)-mean)**2;
  if(Math.sqrt(energy/frame)<Math.max(.003,peak*.017))continue;
  let best=0;
  for(let lag=lo;lag<=hi;lag++){
   let dot=0,a=1e-9,b=1e-9;
   for(let j=lag;j<frame;j++){const u=(x[st+j]||0)-mean,v=(x[st+j-lag]||0)-mean;dot+=u*v;a+=u*u;b+=v*v;}
   best=Math.max(best,dot/Math.sqrt(a*b));
  }
  env[k]=clamp((best-.58)/.28,0,1);
 }
 // Deterministic mixed oscillators produce a slight, non-metronomic wobble.
 // Analytic displacement approximates two fractional pitch modulations.
 const out=new Float32Array(pcm.length);let gate=0;
 const a=.023*amount,b=.010*amount,f=4.6,g=5.9;
 for(let i=0;i<pcm.length;i++){
  const t=i/sr,k=i/(ds*hop),j=Math.floor(k),q=k-j;
  const v=env[j]*(1-q)+(env[j+1]||0)*q;gate+=(v-gate)*(v>gate?.003:.0018)*24000/sr;
  const edge=clamp(Math.min(i,pcm.length-1-i)/(sr*.025),0,1),w=gate*edge;
  const shift=w*sr*(a*Math.sin(2*Math.PI*f*t+.4)/(2*Math.PI*f)+b*Math.sin(2*Math.PI*g*t+1.8)/(2*Math.PI*g));
  const at=clamp(i+shift,0,pcm.length-1),l=Math.floor(at),u=at-l;
  const sample=pcm[l]*(1-u)+pcm[Math.min(l+1,pcm.length-1)]*u;
  const shimmer=1+w*amount*(.065*Math.sin(2*Math.PI*4.25*t+1.3)+.022*Math.sin(2*Math.PI*6.1*t+.9));
  out[i]=clamp(sample*shimmer,-.98,.98);
 }
 return out;
}
export function applyAgeEffect(pcm,samplingRate,options={}){
 if(!Number.isFinite(samplingRate)||samplingRate<8000||samplingRate>96000)throw RangeError('Unsupported sample rate');
 const p=ageParameters(options);
 const shake=options.shake??45;
 if(!Number.isFinite(shake)||shake<0||shake>100)throw RangeError('Shakiness must be 0–100');
 if(!pcm.every(Number.isFinite))throw RangeError('PCM must be finite');
 if(p.semitones===0&&p.formant===1&&p.tilt===0)return Float32Array.from(pcm);
 if(pcm.length===0)return new Float32Array(0);
 const shifted=pitchPreservingLength(pcm,samplingRate,p.semitones);
 const out=colour(shifted,samplingRate,p.formant/2**(p.semitones/12),p.tilt);
 let orig=0,after=0,peak=0;
 for(let j=0;j<out.length;j++){orig+=pcm[j]*pcm[j];after+=out[j]*out[j];peak=Math.max(peak,Math.abs(out[j]));}
 const gain=Math.min(2,Math.sqrt(orig/Math.max(after,1e-20)),.98/Math.max(peak,1e-20));
 for(let j=0;j<out.length;j++)out[j]*=gain;
 return options.age==='senior'?applySeniorTremor(out,samplingRate,shake*(options.ageIntensity??100)/100):out;
}
