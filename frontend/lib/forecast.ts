export type Projection = {year:number; actual:number|null; estimate:number|null; lower:number|null; upper:number|null;band:number|null};
function fit(x:number[],y:number[]){const mx=x.reduce((a,b)=>a+b,0)/x.length,my=y.reduce((a,b)=>a+b,0)/y.length;const den=x.reduce((s,v)=>s+(v-mx)**2,0);const slope=den?x.reduce((s,v,i)=>s+(v-mx)*(y[i]-my),0)/den:0;return {slope,intercept:my-slope*mx};}
export function projectTrend(series:{year:number;value:number|null}[],horizon=3){
 const data=series.filter((p):p is {year:number;value:number}=>p.value!=null&&Number.isFinite(p.value));
 if(data.length<3)return null;
 const x=data.map(p=>p.year),y=data.map(p=>p.value),m=fit(x,y),res=y.map((v,i)=>v-(m.slope*x[i]+m.intercept));
 const rmse=Math.sqrt(res.reduce((s,v)=>s+v*v,0)/res.length),n=data.length;
 const hold=fit(x.slice(0,-1),y.slice(0,-1)),pred=hold.slope*x[n-1]+hold.intercept;
 const mape=y[n-1]!==0?Math.abs((y[n-1]-pred)/y[n-1])*100:null;
 const rows:Projection[]=[...data.map(p=>({year:p.year,actual:p.value,estimate:null,lower:null,upper:null,band:null})),...Array.from({length:horizon},(_,i)=>{const year=x[n-1]+i+1,estimate=Math.max(0,m.slope*year+m.intercept),range=1.28*rmse*Math.sqrt(i+1),lower=Math.max(0,estimate-range),upper=estimate+range;return {year,actual:null,estimate,lower,upper,band:upper-lower};})];
 return {rows,rmse,mape,next:rows[n].estimate??0,method:'Regresi linear',horizon};
}
