import {publicCatalogPolicy} from './publicCatalogPolicy.js';

export async function readPublicCatalog(pool,selection=publicCatalogPolicy,clock=Date.now){
  const empty={available:false,packages:[],products:[],observedAt:clock(),message:'Chưa có bảng giá công khai. Vui lòng hỏi nhân viên.'};
  if(!selection.approvedBy||!selection.approvedAt||!selection.packages.length&&!selection.products.length)return empty;
  const safeName=name=>typeof name==='string'&&name.length<=100&&!/(?:^|[_\s-])(?:qa|test|demo)(?:[_\s-]|$)/i.test(name);
  const packages=selection.packages.filter(p=>safeName(p.name)&&Number.isSafeInteger(p.durationMinutes)&&p.durationMinutes>0).slice(0,6),products=selection.products.filter(p=>safeName(p.name)).slice(0,6);
  const db=await pool.getConnection();
  try{await db.query('SET TRANSACTION READ ONLY');await db.beginTransaction();
    const read=async(kind,selectors)=>{
      if(!selectors.length)return [];
      const [rows]=await db.execute(kind==='packages'?`SELECT name,duration_minutes AS durationMinutes,price_vnd AS priceVnd FROM time_packages WHERE enabled=TRUE AND name IN (${selectors.map(()=>'?').join(',')}) LIMIT 50`:`SELECT name,price_vnd AS priceVnd,category FROM products WHERE enabled=TRUE AND name IN (${selectors.map(()=>'?').join(',')}) LIMIT 50`,selectors.map(s=>s.name));
      return selectors.flatMap(s=>{const matches=rows.filter(r=>r.name===s.name&&(kind!=='packages'||Number(r.durationMinutes)===s.durationMinutes));if(matches.length!==1)return [];const r=matches[0],priceVnd=Number(r.priceVnd);if(!Number.isSafeInteger(priceVnd)||priceVnd<0)return [];return [kind==='packages'?{name:r.name,durationMinutes:Number(r.durationMinutes),priceVnd}:{name:r.name,priceVnd,category:r.category==='drink'?'drink':'food'}];});
    };
    const result={...empty,packages:await read('packages',packages),products:await read('products',products)};result.available=!!(result.packages.length+result.products.length);if(result.available)delete result.message;await db.commit();return result;
  }catch(e){await db.rollback().catch(()=>{});throw e;}finally{db.release();}
}
export function registerPublicCatalog(app,{pool}){
  app.get('/api/public/catalog',async(_req,res)=>{try{res.set('Cache-Control','public, max-age=30').json(await readPublicCatalog(pool));}catch{res.status(503).set('Cache-Control','no-store').json({available:false,packages:[],products:[],message:'Chưa tải được bảng giá. Vui lòng hỏi nhân viên.'});}});
}
