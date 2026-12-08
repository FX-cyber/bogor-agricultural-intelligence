'use client';
import { useEffect, useMemo, useState } from 'react';
import { apiUrl } from '@/lib/api';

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
export default function GeographyMap({data,metric,onSelect}:{data:Entry[];metric:'production'|'cluster';onSelect?:(v:string)=>void}){
 const [geo,setGeo]=useState<Geo|null>(null),[error,setError]=useState('');
 useEffect(()=>{const c=new AbortController();fetch(apiUrl('/api/geography/kecamatan'),{signal:c.signal}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(setGeo).catch(()=>setError('Peta batas kecamatan belum tersedia.'));return()=>c.abort()},[]);
 const shapes=useMemo(()=>{
  if(!geo?.features?.length)return [];
  const all=geo.features.flatMap(f=>rings(f.geometry).flatMap(poly=>poly.flatMap(r=>r))).filter(p=>p.length>=2);
  const xs=all.map(p=>p[0]),ys=all.map(p=>p[1]),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const scale=Math.min(660/(maxX-minX),450/(maxY-minY));
  const project=(p:number[])=>[20+(p[0]-minX)*scale,470-(p[1]-minY)*scale];
  return geo.features.map(f=>{const name=f.properties.KECAMATAN;const key=norm(name);const d=data.find(x=>norm(x.district)===key);const paths=rings(f.geometry).flatMap(poly=>poly.map(r=>r.map(project).map(([x,y])=>`${x.toFixed(1)},${y.toFixed(1)}`).join(' ')));return {name,d,paths}})
 },[geo,data]);
 if(error)return <div className="map-empty">{error}<small>Sumber batas: Geoportal Kabupaten Bogor</small></div>;
 if(!shapes.length)return <div className="map-empty">Memuat peta batas kecamatan…</div>;
 const vals=data.map(d=>d.total_production).filter((v):v is number=>v!=null).sort((a,b)=>a-b);
 const mid=vals.length?vals[Math.floor(vals.length/2)]:0;
 return <div className="map-wrap"><svg viewBox="0 0 700 500" role="img" aria-label={`Peta kecamatan Kabupaten Bogor menurut ${metric==='cluster'?'kelompok cluster':'produksi'}`}>
  {shapes.map(s=><g key={s.name} onClick={()=>onSelect?.(s.name)} className="map-region" role={onSelect?'button':undefined} tabIndex={onSelect?0:undefined}>
   {s.paths.map((points,i)=><polygon key={i} points={points} fill={metric==='cluster'&&s.d?.cluster!=null?palette[s.d.cluster%palette.length]:s.d?.total_production!=null?(s.d.total_production>=mid?'#347c5c':'#c8dfc9'):'#e8ece7'} stroke="#fff" strokeWidth="1.2"/>)}
   <title>{s.name}: {s.d?.cluster!=null&&metric==='cluster'?`Cluster ${String.fromCharCode(65+s.d.cluster)}`:s.d?.total_production!=null?`${s.d.total_production.toLocaleString('id-ID')} produksi tercatat`:'Data tidak tersedia'}</title>
  </g>)}
 </svg><div className="map-legend">{metric==='cluster'?palette.slice(0,Math.max(1,Math.min(6,new Set(data.map(d=>d.cluster).filter(v=>v!=null)).size))).map((c,i)=><span key={c}><i style={{background:c}}/>Cluster {String.fromCharCode(65+i)}</span>):<><span><i style={{background:'#c8dfc9'}}/>Di bawah median</span><span><i style={{background:'#347c5c'}}/>Di atas median</span></>}</div><small className="map-source">Batas administrasi: Geoportal Kabupaten Bogor · Klik kecamatan untuk detail</small></div>
}
