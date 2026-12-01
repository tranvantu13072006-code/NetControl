export function financeSeries(rows){
  if(!Array.isArray(rows)||rows.length<2||rows.length>31)return null;
  const values=rows.map(row=>{
    if(typeof row.date!=='string'||typeof row.sessionCharge!=='string'||!/^\d{1,3}(?:\.\d{3})*\s*đ$/u.test(row.sessionCharge))return null;
    const value=Number(row.sessionCharge.replace(/[^\d]/g,''));return Number.isSafeInteger(value)?{date:row.date,value,display:row.sessionCharge}:null;
  });return values.every(Boolean)?values:null;
}
export function machineKpis(rows){
  if(!Array.isArray(rows)||!rows.length)return null;
  const fields=['total','ready','busy','held'];if(!rows.every(row=>fields.every(key=>Number.isSafeInteger(row[key])&&row[key]>=0)))return null;
  return fields.map(key=>rows.reduce((sum,row)=>sum+row[key],0));
}
