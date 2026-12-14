import type {Observation, Source, Filters, Summary, Insight, Cluster, Options, Status, TableSource} from './types';
export type Row = Observation & {geography_level:string};
export type Dataset = {rows:Row[]; options:Options; status:Status; tables:TableSource[]; clusters:Record<string,Cluster>};
export type Packed = Omit<Dataset,'rows'> & {version:number; fields:string[]; sources:Source[]; rows:unknown[][]};
export function unpack(p:Packed):Dataset {
  if(p.version!==1 || !Array.isArray(p.rows)) throw new Error('Format snapshot tidak didukung.');
  return {...p,rows:p.rows.map(values=>({...p.sources[values[p.fields.length] as number],...Object.fromEntries(p.fields.map((k,i)=>[k,values[i]]))}) as Row)};
}
const sum=(a:number[])=>a.reduce((s,v)=>s+v,0);
const valid=(r:Row)=>r.value!==null && Number.isFinite(r.value);
const unique=<T,>(a:T[])=>[...new Set(a)];
const group=<T,>(a:T[],key:(r:T)=>string)=>{const m=new Map<string,T[]>();for(const r of a){const k=key(r);if(!m.has(k))m.set(k,[]);m.get(k)!.push(r);}return m;};
export function filtered(rows:Row[],f:Filters,includeYear=true) {
  return rows.filter(r=>(['year','district','commodity','category','unit','indicator'] as const).every(k=>{
    if(!f[k]||(!includeYear&&k==='year'))return true;
    const selected=k==='district'&&f[k].includes(',')?f[k].split(',').map(v=>v.trim()):[f[k]];
    return selected.includes(String(r[k]));
  }));
}
function production(rows:Row[],f:Filters) {
  let a=filtered(rows,{...f,indicator:'Produksi'},false);
  if(a.some(r=>r.geography_level==='kecamatan'))a=a.filter(r=>r.geography_level==='kecamatan');
  const units=unique(a.flatMap(r=>r.unit?[r.unit]:[])).sort();
  const unit=f.unit || (units.length===1?units[0]:null);
  return {rows:unit?a.filter(r=>r.unit===unit):[],unit,units};
}
export function provenance(rows:Row[]):Source[] {
  const m=new Map<string,Source>();for(const r of rows){const s:Source={source:r.source,source_table_id:r.source_table_id,source_table_title:r.source_table_title,year:r.year,last_synced:r.last_synced,last_updated:r.last_updated,source_url:r.source_url};m.set(JSON.stringify(s),s);}return [...m.values()];
}
const identity=(r:Row)=>JSON.stringify([r.district_code,r.commodity,r.category,r.unit]);
export function matched(rows:Row[],year:number) {
  const current=rows.filter(r=>r.year===year&&valid(r)), previous=rows.filter(r=>r.year===year-1&&valid(r));
  const old=new Map(previous.map(r=>[identity(r),r.value!]));
  const pairs=current.filter(r=>old.has(identity(r)));
  const a=pairs.length?sum(pairs.map(r=>r.value!)):null,b=pairs.length?sum(pairs.map(r=>old.get(identity(r))!)):null;
  return {current:a,previous:b,change_percent:a!==null&&b!==null&&b>0?(a-b)/b*100:null,matched_observations:pairs.length,current_observations:current.length,previous_observations:previous.length};
}
function rank(rows:Row[],key:'district'|'commodity') {
  return [...group(rows.filter(valid),r=>r[key])].map(([name,a])=>({name,value:sum(a.map(r=>r.value!))})).sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name));
}
export function summarize(rows:Row[],f:Filters):Summary {
  const p=production(rows,f),year=Number(f.year||Math.max(...p.rows.map(r=>r.year))),current=p.rows.filter(r=>r.year===year),v=current.filter(valid);
  return {year,unit:p.unit,total:v.length?sum(v.map(r=>r.value!)):null,yoy:matched(p.rows,year),active_commodities:unique(v.filter(r=>r.value!>0).map(r=>r.commodity)).length,district_count:unique(v.filter(r=>r.geography_level==='kecamatan').map(r=>r.district)).length,observations:current.length,missing:current.length-v.length,top_commodities:rank(current,'commodity'),top_districts:rank(current.filter(r=>r.geography_level==='kecamatan'),'district'),provenance:provenance(current),message:p.units.length>1&&!p.unit?'Pilih satu satuan untuk analisis.':null};
}
export function trends(rows:Row[],f:Filters) {
  const p=production(rows,f);
  const series=[...group(p.rows,r=>String(r.year))].map(([year,a])=>({year:Number(year),value:a.some(valid)?sum(a.filter(valid).map(r=>r.value!)):null})).sort((a,b)=>a.year-b.year);
  const commodity_trends=[];
  for(const [commodity,a] of group(p.rows,r=>r.commodity)) {
    const years=unique(a.filter(valid).map(r=>r.year)).sort((a,b)=>a-b);
    if(years.length<3)continue;
    const districts=[...group(a,r=>r.district_code).values()].map(rs=>new Map(rs.filter(valid).map(r=>[r.year,r.value!]))).filter(m=>years.every(y=>m.has(y)));
    if(!districts.length)continue;
    const values=years.map(y=>sum(districts.map(m=>m.get(y)!))),mean=sum(values)/years.length;
    if(mean<=0)continue;
    const xm=sum(years)/years.length,slope=sum(years.map((x,i)=>(x-xm)*(values[i]-mean)))/sum(years.map(x=>(x-xm)**2));
    const relative_slope=slope/mean,cv=Math.sqrt(sum(values.map(v=>(v-mean)**2))/(values.length-1))/mean;
    commodity_trends.push({commodity,slope,relative_slope,classification:relative_slope>.02?'Increasing':relative_slope<-.02?'Decreasing':'Stable',observations:years.length,districts:districts.length,cv,unit:p.unit,provenance:provenance(a)});
  }
  return {series,unit:p.unit??'',commodity_trends,note:'Total observasi tersedia. Tren/CV memakai panel kecamatan lengkap (≥3 tahun).'};
}

export function correlations(rows:Row[],f:Filters) {
  const p=production(rows,{...f,commodity:'',district:''}),year=Number(f.year||Math.max(...p.rows.map(r=>r.year)));
  const current=p.rows.filter(r=>r.year===year&&r.geography_level==='kecamatan'&&valid(r));
  const names=rank(current,'commodity').slice(0,6).map(r=>r.name);
  const grouped=group(current,r=>r.district_code);
  const values=new Map<string,Map<string,number>>();
  for(const [district,items] of grouped){const byCommodity=new Map<string,number>();for(const [name,rs] of group(items,r=>r.commodity))byCommodity.set(name,sum(rs.map(r=>r.value!)));values.set(district,byCommodity);}
  const matrix:(number|null)[][]=[],counts:number[][]=[];
  for(const left of names){const row:(number|null)[]=[],countRow:number[]=[];for(const right of names){const pairs=[...values.values()].flatMap(v=>v.has(left)&&v.has(right)?[[v.get(left)!,v.get(right)!]]:[]);countRow.push(pairs.length);if(pairs.length<5){row.push(null);continue;}const a=pairs.map(v=>v[0]),b=pairs.map(v=>v[1]),ma=sum(a)/a.length,mb=sum(b)/b.length,denA=Math.sqrt(sum(a.map(v=>(v-ma)**2))),denB=Math.sqrt(sum(b.map(v=>(v-mb)**2)));row.push(denA&&denB?sum(a.map((v,i)=>(v-ma)*(b[i]-mb)))/(denA*denB):null);}matrix.push(row);counts.push(countRow);}
  return {year:Number.isFinite(year)?year:null,unit:p.unit,commodities:names,matrix,counts};
}
function quantile(sorted:number[],q:number){const position=(sorted.length-1)*q,low=Math.floor(position),high=Math.ceil(position);return low===high?sorted[low]:sorted[low]+(sorted[high]-sorted[low])*(position-low);}
export function anomalies(rows:Row[],f:Filters) {
  const p=production(rows,{...f,commodity:'',district:''}),year=Number(f.year||Math.max(...p.rows.map(r=>r.year))),current=p.rows.filter(r=>r.year===year&&r.geography_level==='kecamatan'&&valid(r)),items:{district:string;district_code:string;commodity:string;year:number;value:number;z_score:number;method:'z-score'|'IQR'}[]=[];
  for(const [commodity,observations] of group(current,r=>r.commodity)){const values=[...group(observations,r=>r.district_code)].map(([district_code,rs])=>({district_code,district:rs[0].district,value:sum(rs.map(r=>r.value!))})).sort((a,b)=>a.value-b.value);if(values.length<4)continue;const magnitudes=values.map(v=>v.value),q1=quantile(magnitudes,.25),q3=quantile(magnitudes,.75),low=q1-1.5*(q3-q1),high=q3+1.5*(q3-q1),mean=sum(magnitudes)/magnitudes.length,deviation=magnitudes.length>1?Math.sqrt(sum(magnitudes.map(v=>(v-mean)**2))/(magnitudes.length-1)):0;for(const v of values){const z=deviation?(v.value-mean)/deviation:0;if(Math.abs(z)>=3||v.value<low||v.value>high)items.push({...v,commodity,year,z_score:z,method:Math.abs(z)>=3?'z-score':'IQR'});}}
  return {year:Number.isFinite(year)?year:null,unit:p.unit,items:items.sort((a,b)=>Math.abs(b.z_score)-Math.abs(a.z_score)||a.commodity.localeCompare(b.commodity)||a.district.localeCompare(b.district)).slice(0,8)};
}

type ClusterFeature={district:string;total_production:number;average_production:number;active_commodities:number;yoy_growth:number|null;production_volatility:number|null;concentration:number|null;coverage:number};
const median=(values:number[])=>{const a=[...values].sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length?(a.length%2?a[m]:(a[m-1]+a[m])/2):0;};
const distance=(a:number[],b:number[])=>Math.sqrt(a.reduce((s,v,i)=>s+(v-b[i])**2,0));
function fitClusters(matrix:number[][],k:number,seed:number){
  let state=seed>>>0;const random=()=>{state=(state*1664525+1013904223)>>>0;return state/4294967296;};
  const centers:number[][]=[matrix[Math.floor(random()*matrix.length)]];
  while(centers.length<k){const weights=matrix.map(row=>Math.min(...centers.map(c=>distance(row,c)))**2),total=sum(weights);let index=-1;if(total>0){let pick=random()*total;for(let i=0;i<weights.length;i++){pick-=weights[i];if(pick<=0){index=i;break;}}}if(index<0||centers.some(c=>c===matrix[index]))index=matrix.findIndex((row,i)=>!centers.includes(row)&&matrix.some((other,j)=>j!==i&&distance(row,other)>0));if(index<0)break;centers.push(matrix[index]);}
  if(centers.length<k)return null;
  let labels=matrix.map(()=>-1);
  for(let iteration=0;iteration<100;iteration++){
    let changed=false;const buckets=Array.from({length:k},()=>[] as number[]);
    matrix.forEach((row,i)=>{let best=0,d=Infinity;centers.forEach((c,j)=>{const next=distance(row,c);if(next<d){d=next;best=j;}});if(labels[i]!==best)changed=true;labels[i]=best;buckets[best].push(i);});
    for(let j=0;j<k;j++){if(!buckets[j].length){const farthest=matrix.map((row,i)=>({i,d:distance(row,centers[labels[i]])})).sort((a,b)=>b.d-a.d)[0];if(!farthest)return null;centers[j]=matrix[farthest.i];labels[farthest.i]=j;changed=true;continue;}centers[j]=matrix[0].map((_,col)=>sum(buckets[j].map(i=>matrix[i][col]))/buckets[j].length);}
    if(!changed)break;
  }
  const sizes=Array.from({length:k},(_,j)=>labels.filter(v=>v===j).length);if(Math.min(...sizes)<2)return null;
  let score=0;for(let i=0;i<matrix.length;i++){const own=labels[i],same=matrix.map((row,j)=>j!==i&&labels[j]===own?distance(matrix[i],row):null).filter((v):v is number=>v!==null);const a=same.reduce((s,v)=>s+v,0)/same.length;let b=Infinity;for(let c=0;c<k;c++)if(c!==own){const other=matrix.map((row,j)=>labels[j]===c?distance(matrix[i],row):null).filter((v):v is number=>v!==null);if(other.length)b=Math.min(b,other.reduce((s,v)=>s+v,0)/other.length);}score+=(b-a)/Math.max(a,b,1e-12);}
  const inertia=matrix.reduce((s,row,i)=>s+distance(row,centers[labels[i]])**2,0);return {labels,score:score/matrix.length,inertia};
}
export function clusterResult(data:Dataset,f:Filters):Cluster {
  const allProduction=production(data.rows,{...f,year:'',district:''}),selectedYear=Number(f.year||Math.max(...allProduction.rows.map(r=>r.year)));
  const snapshotCluster=data.clusters[JSON.stringify([selectedYear,allProduction.unit,f.category||''])];
  if(snapshotCluster&&!f.commodity&&!f.cluster_k)return snapshotCluster;
  const p=allProduction,years=unique(p.rows.map(r=>r.year)).sort((a,b)=>a-b),byDistrict=group(p.rows.filter(r=>r.geography_level==='kecamatan'&&valid(r)),r=>r.district),features:ClusterFeature[]=[];
  for(const [district,observations] of byDistrict){const yearly=years.map(y=>sum(observations.filter(r=>r.year===y).map(r=>r.value!))),observed=yearly.filter(v=>v>0);if(observed.length<Math.max(3,Math.ceil(years.length*.6)))continue;const byCrop=group(observations,r=>r.commodity),totals=[...byCrop].map(([,rs])=>sum(rs.map(r=>r.value!))),total=sum(totals),mean=yearly.length?sum(yearly)/yearly.length:0,xMean=years.length?sum(years)/years.length:0,den=sum(years.map(y=>(y-xMean)**2)),slope=den?sum(years.map((y,i)=>(y-xMean)*(yearly[i]-mean)))/den:0,growth=yearly.slice(1).flatMap((value,i)=>yearly[i]>0?[(value-yearly[i])/yearly[i]]:[]),growthMean=growth.length?sum(growth)/growth.length:0,volatility=growth.length>=2?Math.sqrt(sum(growth.map(v=>(v-growthMean)**2))/(growth.length-1)):null;features.push({district,total_production:total,average_production:sum(observations.map(r=>r.value!))/observations.length,active_commodities:totals.filter(v=>v>0).length,yoy_growth:mean?slope/mean:null,production_volatility:volatility,concentration:total?sum(totals.map(v=>(v/total)**2)):null,coverage:observed.length/Math.max(1,years.length)});}
  const unavailable={available:false,message:'Data belum mencukupi untuk analisis cluster yang reliabel.',eligible_districts:features.length,unit:p.unit??'',year:years[years.length-1]};if(features.length<6)return unavailable;
  const keys:(keyof ClusterFeature)[]=['total_production','average_production','active_commodities','yoy_growth','production_volatility','concentration','coverage'];const active=keys.filter(key=>{const values=features.map(v=>v[key]).filter((v):v is number=>typeof v==='number'&&Number.isFinite(v));return values.length/features.length>=.6&&new Set(values).size>1;});if(active.length<2)return unavailable;
  const medians:Record<string,number>=Object.fromEntries(active.map(key=>[key,median(features.map(v=>v[key]).filter((n):n is number=>typeof n==='number'&&Number.isFinite(n)))]));
  const raw:number[][]=features.map(v=>active.map(key=>typeof v[key]==='number'&&Number.isFinite(v[key] as number)?v[key] as number:medians[key]));
  const means=active.map((_,j)=>sum(raw.map(v=>v[j]))/raw.length),stds=active.map((_,j)=>Math.sqrt(sum(raw.map(v=>(v[j]-means[j])**2))/raw.length));
  const matrix=raw.map(v=>v.map((n,j)=>stds[j]?(n-means[j])/stds[j]:0)),uniqueRows=new Set(matrix.map(v=>v.join('|'))).size,candidates:{k:number;silhouette:number;labels:number[];inertia:number}[]=[];
  for(let k=2;k<=Math.min(6,features.length-1,uniqueRows);k++){let best:{labels:number[];score:number;inertia:number}|null=null;for(let run=0;run<10;run++){const fit=fitClusters(matrix,k,42+k*101+run*7919);if(fit&&(!best||fit.inertia<best.inertia))best=fit;}if(best)candidates.push({k,silhouette:best.score,labels:best.labels,inertia:best.inertia});}
  if(!candidates.length||Math.max(...candidates.map(c=>c.silhouette))<=0)return unavailable;const requested=Number(f.cluster_k),selected=candidates.find(c=>c.k===requested)??[...candidates].sort((a,b)=>b.silhouette-a.silhouette||a.k-b.k)[0],labels=selected.labels,overall=median(features.map(v=>v.total_production)),diversity=median(features.map(v=>v.active_commodities));const clusters=Array.from({length:selected.k},(_,id)=>{const members=features.filter((_,i)=>labels[i]===id),avg=(key:keyof ClusterFeature)=>{const values=members.map(v=>v[key]).filter((n):n is number=>typeof n==='number'&&Number.isFinite(n));return values.length?sum(values)/values.length:null;},production=avg('total_production')??0,crops=avg('active_commodities')??0;return {id,name:`Cluster ${String.fromCharCode(65+id)}`,description:`Produksi ${production>overall?'di atas':'di bawah/setara'} median; diversifikasi ${crops>diversity?'di atas':'di bawah/setara'} median`,districts:members.map(v=>v.district),centroid:Object.fromEntries(active.map(key=>[key,avg(key)]))};});
  return {available:true,k:selected.k,silhouette:selected.silhouette,features:active,unit:p.unit??'',year:years[years.length-1],points:features.map((v,i)=>({district:v.district,cluster:labels[i],total_production:v.total_production,active_commodities:v.active_commodities})),clusters,candidates:candidates.map(({k,silhouette})=>({k,silhouette})),method:'≥60% tahun produksi tercatat; imputasi median; standardisasi; k-means dengan seed tetap; silhouette untuk jumlah cluster.'};
}
export function analyze(data:Dataset,f:Filters) {
  const summary=summarize(data.rows,f),history=trends(data.rows,f),correlation=correlations(data.rows,f),outliers=anomalies(data.rows,f),clusters=clusterResult(data,f),p=production(data.rows,f),year=summary.year,total=summary.total;
  const insights:Insight[]=[];
  const add=(type:string,severity:string,title:string,message:string,evidence:Record<string,unknown>,priority:number,sources=summary.provenance)=>insights.push({type,severity,title,message,evidence,priority,provenance:sources});
  if(total!==null) {
    const leader=summary.top_commodities[0],top=summary.top_districts[0];
    if(leader&&total>0){const share=leader.value/total*100;add('leader','positive','Komoditas dengan produksi terbesar',`${leader.name} menyumbang ${share.toFixed(1)}% dari produksi tercatat pada ${year} (${p.unit}).`,{commodity:leader.name,production:leader.value,total,share_percent:share},75);if(share>=40)add('concentration','neutral','Produksi terkonsentrasi',`${share.toFixed(1)}% volume tercatat berasal dari satu komoditas; bukan ukuran nilai ekonomi.`,{commodity:leader.name,share_percent:share},78);}
    if(top)add('leader','positive','Sentra produksi tercatat',`${top.name} memiliki produksi tercatat tertinggi pada ${year}: ${top.value.toLocaleString('id-ID')} ${p.unit}.`,top,70);
    const changes=[...group(p.rows,r=>r.commodity)].map(([name,rows])=>({name,rows,change:matched(rows,year)})).filter(v=>v.change.change_percent!==null);
    const threshold=sum(changes.map(v=>v.change.previous??0))*.01;
    const eligible=changes.filter(({change:c})=>c.previous!>0&&c.previous!>=threshold&&c.matched_observations>=.8*Math.max(c.current_observations,c.previous_observations));
    for(const sign of [1,-1]){const v=eligible.filter(v=>sign*v.change.change_percent!>=5).sort((a,b)=>sign*(b.change.change_percent!-a.change.change_percent!))[0];if(v)add(sign===1?'growth':'decline',sign===1?'positive':'warning',sign===1?'Pertumbuhan persentase tertinggi':'Penurunan produksi terbesar',`${v.name} ${sign===1?'meningkat':'turun'} ${Math.abs(v.change.change_percent!).toFixed(1)}% pada ${year} dibanding ${year-1}, pada kecamatan dengan data di kedua tahun.`,{...v.change,minimum_base:threshold,unit:p.unit},85+Math.min(10,Math.abs(v.change.change_percent!)/10),provenance(v.rows));}
    if(history.commodity_trends.length){const t=[...history.commodity_trends].sort((a,b)=>Math.abs(b.relative_slope)-Math.abs(a.relative_slope))[0];const {provenance:s,...e}=t;add('trend','neutral','Arah perubahan antar tahun',`${t.commodity}: ${t.classification}, berdasarkan ${t.observations} tahun pada ${t.districts} kecamatan dengan data lengkap.`,e,60,s);const v=[...history.commodity_trends].sort((a,b)=>b.cv-a.cv)[0];if(v.cv>=.3){const {provenance:s,...e}=v;add('volatility','warning','Variasi produksi tinggi',`${v.commodity} menunjukkan variasi relatif tertinggi pada panel lengkap (CV ${v.cv.toFixed(2)}).`,e,80,s);}}
    if(summary.missing)add('data_quality','warning','Cakupan data perlu diperhatikan',`${summary.missing} dari ${summary.observations} observasi tidak memiliki nilai. Total dan peringkat hanya mencakup nilai tersedia.`,{missing:summary.missing,observations:summary.observations},100);
    if(clusters.available)add('cluster','neutral','Pola produksi kecamatan',`K-Means menemukan ${clusters.k} kelompok pada ${clusters.points?.length} kecamatan yang memenuhi cakupan minimum.`,{silhouette:clusters.silhouette,k:clusters.k,features:clusters.features},65);
  }
  return {summary,trends:history,correlations:correlation,anomalies:outliers,clusters,insights:insights.sort((a,b)=>b.priority-a.priority).slice(0,6)};
}
export function explore(data:Dataset,f:Filters) {
  let rows=filtered(data.rows,f);
  if(f.search){const q=f.search.toLocaleLowerCase();rows=rows.filter(r=>[r.district,r.commodity,r.source_table_title].some(s=>s.toLocaleLowerCase().includes(q)));}
  const key=(['year','district','commodity','indicator','value','unit','category'].includes(f.sort)?f.sort:'year') as keyof Row;
  const direction=f.direction==='asc'?1:-1;
  return [...rows].sort((a,b)=>a[key]==null?(b[key]==null?0:1):b[key]==null?-1:direction*(typeof a[key]==='number'?Number(a[key])-Number(b[key]):String(a[key]).localeCompare(String(b[key]))));
}
export function csv(rows:Row[]) {
  const keys=['year','district_code','district','commodity','category','indicator','value','unit','source','source_table_id','source_table_title','source_url','last_synced','last_updated','geography_level'] as const;
  const escape=(v:unknown)=>{let s=v==null?'':String(v);if(typeof v==='string'&&/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
  return '\uFEFF'+[keys.join(',')+',api_notice,processing_note',...rows.map(r=>[...keys.map(k=>r[k]),'Layanan ini menggunakan API Badan Pusat Statistik (BPS).','Data BPS diolah aplikasi independen; bukan analisis resmi BPS.'].map(escape).join(','))].join('\r\n');
}
