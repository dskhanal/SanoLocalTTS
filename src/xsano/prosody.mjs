const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const q=(a,p)=>{if(!a.length)return 0;const x=[...a].sort((a,b)=>a-b);let t=(x.length-1)*p,i=Math.floor(t);return x[i]+(x[Math.min(i+1,x.length-1)]-x[i])*(t-i)};
export const DELIVERY_MODES=['standard','tidy'];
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
