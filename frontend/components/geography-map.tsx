'use client';
import { useEffect, useMemo, useState } from 'react';

type Feature = {type:string; properties:Record<string,string>; geometry:{type:string;coordinates:any}};
type Geo = {features:Feature[]};
type Entry = {district:string; cluster?:number; total_production?:number};
const palette=['#17654b','#c58a32','#647c9c','#8a6e9b','#4c9991','#bf6954'];
const norm=(s:string)=>s.toLocaleLowerCase('id-ID').replace(/[ ._-]/g,'');
function rings(g:Feature['geometry']):number[][][][]{
 if(g.type==='Polygon') return [g.coordinates];
 if(g.type==='MultiPolygon') return g.coordinates;
 return [];
}
export default function GeographyMap({data,metric,onSelect,onSelectGroup,selectedDistricts=[]}:{data:Entry[];metric:'production'|'cluster';onSelect?:(v:string)=>void;onSelectGroup?:(names:string[])=>void;selectedDistricts?:string[]}){
 const [geo,setGeo]=useState<Geo|null>(null),[error,setError]=useState('');
 useEffect(()=>{const c=new AbortController();const base=process.env.NEXT_PUBLIC_BASE_PATH||'';fetch(`${base}/data/bogor.geo.json`,{signal:c.signal}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(setGeo).catch(()=>{if(!c.signal.aborted)setError('Batas kecamatan belum dapat dimuat. Coba muat ulang halaman.')});return()=>c.abort()},[]);
 const shapes=useMemo(()=>{
  if(!geo?.features?.length)return [];
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(const f of geo.features)for(const poly of rings(f.geometry))for(const ring of poly)for(const p of ring){minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);minY=Math.min(minY,p[1]);maxY=Math.max(maxY,p[1]);}
  const scale=Math.min(660/(maxX-minX),450/(maxY-minY));
  const project=(p:number[])=>[20+(p[0]-minX)*scale,470-(p[1]-minY)*scale];
  return geo.features.map((f,index)=>{const name=f.properties.KECAMATAN;const key=norm(name);const d=data.find(x=>norm(x.district)===key);const paths=rings(f.geometry).flatMap(poly=>poly.map(r=>r.filter((_,i)=>i===0||i===r.length-1||i%3===0).map(project).map(([x,y])=>`${x.toFixed(1)},${y.toFixed(1)}`).join(' ')));return {name:`${name}-${index}`,district:name,d,paths}})
 },[geo,data]);
 if(error)return <div className="map-empty">{error}<small>Sumber batas: Geoportal Kabupaten Bogor</small></div>;
 if(!shapes.length)return <div className="map-empty">Memuat peta batas kecamatan…</div>;
 const vals=data.map(d=>d.total_production).filter((v):v is number=>v!=null).sort((a,b)=>a-b);
 const quantile=(v:number)=>{if(!vals.length)return 0;let lo=0,hi=vals.length;while(lo<hi){const m=(lo+hi)>>1;if(vals[m]<v)lo=m+1;else hi=m;}return Math.min(4,Math.floor(lo/Math.max(1,vals.length)*5));};const ramp=['#e8f0e8','#c9dfcc','#97c49e','#5b9c70','#236747'];
 const select=(district:string,entry:Entry|undefined)=>{if(metric==='cluster'&&entry?.cluster!=null&&onSelectGroup)onSelectGroup(data.filter(d=>d.cluster===entry.cluster).map(d=>d.district));else onSelect?.(district)};
 return <div className="map-wrap"><svg viewBox="0 0 700 500" role="img" aria-label={`Peta kecamatan Kabupaten Bogor menurut ${metric==='cluster'?'kelompok cluster':'produksi'}`}>
  {shapes.map(s=><g key={s.name} onClick={()=>select(s.district,s.d)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(s.district,s.d)}}} className="map-region" role={onSelect||onSelectGroup?'button':undefined} aria-label={`${s.district}, ${metric==='cluster'&&s.d?.cluster!=null?`Cluster ${String.fromCharCode(65+s.d.cluster)}`:'wilayah produksi'}`} aria-pressed={selectedDistricts.some(n=>norm(n)===norm(s.district))} tabIndex={onSelect||onSelectGroup?0:undefined}>
   {s.paths.map((points,i)=><polygon key={i} points={points} fill={metric==='cluster'&&s.d?.cluster!=null?palette[s.d.cluster%palette.length]:s.d?.total_production!=null?ramp[quantile(s.d.total_production)]:'#e8ece7'} opacity={selectedDistricts.length&&!selectedDistricts.some(n=>norm(n)===norm(s.district)) ? .38 : 1} stroke="#fff" strokeWidth="1.2"/>)}
   <title>{s.district}: {s.d?.cluster!=null&&metric==='cluster'?`Cluster ${String.fromCharCode(65+s.d.cluster)}`:s.d?.total_production!=null?`${s.d.total_production.toLocaleString('id-ID')} produksi tercatat`:'Data tidak tersedia'}</title>
  </g>)}
 </svg><div className="map-legend">{metric==='cluster'?palette.slice(0,Math.max(1,Math.min(6,new Set(data.map(d=>d.cluster).filter(v=>v!=null)).size))).map((c,i)=><span key={c}><i style={{background:c}}/>Cluster {String.fromCharCode(65+i)}</span>):ramp.map((c,i)=><span key={c}><i style={{background:c}}/>{i===0?'Rendah':i===4?'Tinggi':null}</span>)}</div><small className="map-source">Batas administrasi: Geoportal Kabupaten Bogor · Klik wilayah untuk filter</small></div>
}
