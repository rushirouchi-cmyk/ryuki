const K=require('./core.js'),Papa=require('papaparse'),fs=require('fs'),JSZip=require('jszip');
const U='/mnt/user-data/uploads/';
const rd=f=>fs.readFileSync(f,'utf8');
const ck=(n,a,b)=>console.log((a===b?'OK  ':'NG  ')+n,a,b);
(async()=>{
const f=n=>fs.readdirSync(U).find(x=>x.startsWith(n));
const files={d:f('6aa4abfd'),c:f('a109bb48'),j:f('694e4887'),a7:f('f2b44ea7'),a8:f('c617a038'),ap:f('3e018982')};
const P=n=>K.parseCSV(rd(U+files[n]),Papa);
for(const n of Object.keys(files)){const r=P(n);console.log(n,K.detect(Object.keys(r[0]),files[n]).kind,r.length)}
const daily=K.indeedDaily(P('d')); const cost=K.indeedDaily(P('c'));
const m={};[...daily,...cost].forEach(r=>{const o=m[r.date]||(m[r.date]={imp:0,clk:0,st:0,app:0,cost:0});for(const k in o)o[k]=Math.max(o[k],r[k])});
const t=Object.values(m).reduce((a,r)=>K.add(a,r),K.zero());
ck('imp',t.imp,21019);ck('clk',t.clk,1884);ck('app',t.app,31);ck('cost',t.cost,42000);
const jobs=K.indeedJobs(P('j'),{from:'2026-11-01',to:'2026-11-30'});
const jt=jobs.reduce((a,r)=>K.add(a,r),K.zero());console.log('jobs',jobs.length,jt);
const apps=K.indeedApplicants([...P('a7'),...P('a8')]);
const uniq=new Map(apps.map(a=>[a.id,a]));console.log('apps',apps.length,'uniq',uniq.size,'Nov',[...uniq.values()].filter(a=>a.date.startsWith('2026-11')).length);
const mt=K.matchApplicants([...uniq.values()],jobs);console.log('match',mt.hit,mt.total);
const ap=K.airApplicants(P('ap'));console.log('airapps',ap.length,ap[0]);
const z2=await JSZip.loadAsync(fs.readFileSync(U+f('dc39a504')));
for(const n of Object.keys(z2.files)){const rows=K.parseCSV(await z2.files[n].async('string'),Papa);const d=K.detect(Object.keys(rows[0]),n);if(d.dist==='all'){const ads=K.airAds(rows,'all',{from:'2026-11-07',to:'2026-12-07'});const s=ads.reduce((a,r)=>K.add(a,r),K.zero());console.log(n,d,s)}}
const z1=await JSZip.loadAsync(fs.readFileSync(U+f('48283ac9')));
for(const n of Object.keys(z1.files)){const rows=K.parseCSV(await z1.files[n].async('string'),Papa);const d=K.detect(Object.keys(rows[0]),n);const rg=K.rangeFromName(n);const j=K.airJobs(rows,rg);console.log(n,d.kind,d.dist,rows.length,j.length)}
console.log(K.weekStart('2026-12-07'),K.weekStart('2026-12-06'));
// HR
const C=[{候補者ID:'1',担当者:'後内',初回面談日:'2026/11/25'},{候補者ID:'9',担当者:'後内',初回面談日:'2026/11/20'}];
const S=[{候補者ID:'9',担当者:'後内',推薦日:'2026/11/06',初回面接日:'2026/11/25','内定日':'','承諾日':'','入社日':'','提示年収(万円)':'','手数料率(空欄は標準)':''}];
console.log(K.hrMetrics(C,S,'2026-11'));
})();
