import { useEffect, useRef, useState } from 'react';
import { api, money } from './auth.js';
import { Icon } from './Workspace.jsx';
import { catalogImageFor } from './productImages.js';

const placeholder = '/menu/placeholder.svg';

function ProductImage({ product }) {
 const [failedSource, setFailedSource] = useState(null);
 const source = catalogImageFor(product.name);
 const usePlaceholder = source === placeholder || failedSource === source;
 return <img className={usePlaceholder || product.category === 'drink' ? 'food-image-contain' : undefined}
   src={usePlaceholder ? placeholder : source} alt={`Minh họa ${product.name}`}
   loading="lazy" decoding="async" width="600" height="600"
   onError={usePlaceholder ? undefined : () => setFailedSource(source)} />;
}
export function FoodMenu({ auth, connected, active, command, onCreated }) {
 const [products,setProducts]=useState([]),[catalog,setCatalog]=useState({}),[cart,setCart]=useState({});
 const [q,setQ]=useState(''),[search,setSearch]=useState(''),[category,setCategory]=useState(''),[cursor,setCursor]=useState(null);
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[review,setReview]=useState(false),[refresh,setRefresh]=useState(0);
 const [method,setMethod]=useState('cash');
 const alive=useRef(false),generation=useRef(0),draft=useRef(null);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{const timer=setTimeout(()=>setSearch(q.trim()),250);return()=>clearTimeout(timer);},[q]);
 const path='/api/products?'+new URLSearchParams({view:'menu',includeUnavailable:'true',q:search,category});
 useEffect(()=>{
  let cancelled=false;generation.current++;
  if(!connected) return;
  setLoading(true);setError('');setCursor(null);
  api(path,{token:auth.token}).then(data=>{if(!cancelled){setProducts(data.products);setCursor(data.nextCursor);setCatalog(previous=>({...previous,...Object.fromEntries(data.products.map(p=>[p.productId,p]))}));}})
   .catch(()=>{if(!cancelled)setError('Chưa tải được menu. Kiểm tra kết nối và thử lại.');}).finally(()=>{if(!cancelled)setLoading(false);});
  return()=>{cancelled=true;};
 },[path,auth.token,connected,refresh]);
 async function more(){const current=generation.current;setLoading(true);try{const data=await api(path+'&cursor='+encodeURIComponent(cursor),{token:auth.token});if(!alive.current||generation.current!==current)return;setProducts(previous=>[...new Map([...previous,...data.products].map(p=>[p.productId,p])).values()]);setCatalog(previous=>({...previous,...Object.fromEntries(data.products.map(p=>[p.productId,p]))}));setCursor(data.nextCursor);}catch{if(alive.current)setError('Chưa tải được trang menu tiếp theo.');}finally{if(alive.current)setLoading(false);}}
 const items=Object.entries(cart).filter(([,quantity])=>quantity>0).map(([productId,quantity])=>({productId,quantity})).sort((a,b)=>Number(a.productId)-Number(b.productId));
 const estimate=items.reduce((sum,item)=>sum+item.quantity*(catalog[item.productId]?.priceVnd||0),0);
 const itemCount=items.reduce((sum,item)=>sum+item.quantity,0);
 function quantity(productId,value){setCart(previous=>({...previous,[productId]:Math.max(0,Math.min(20,value))}));setReview(false);}
 async function place(event){
  event.preventDefault();if(busy||!active||!items.length)return;
  if(!review){setReview(true);return;}
  const signature=JSON.stringify({items,paymentMethod:method});
  if(draft.current?.signature!==signature)draft.current={signature,payload:{items,paymentMethod:method,requestId:crypto.randomUUID()}};
  setBusy(true);setError('');
  try{const order=await command('order:create',draft.current.payload);if(alive.current){onCreated(order,estimate);setCart({});draft.current=null;setReview(false);}}
  catch(cause){if(alive.current)setError(cause.message+' Kiểm tra lịch sử trước khi gửi lại; giữ cùng giỏ để retry cùng mã.');}
  finally{if(alive.current)setBusy(false);}
 }
 return <section className="food-menu" aria-label="Menu đồ ăn và nước uống">
  <div className="menu-tools"><div className="segmented" role="group" aria-label="Danh mục món">{[['','Tất cả'],['food','Đồ ăn'],['drink','Nước uống']].map(([id,label])=><button type="button" key={id} aria-pressed={category===id} onClick={()=>setCategory(id)}>{label}</button>)}</div>
   <label className="menu-search"><span className="sr-only">Tìm món</span><input type="search" placeholder="Tìm đồ ăn, nước uống…" value={q} maxLength={80} onChange={e=>setQ(e.target.value)} /></label>
   <button type="button" className="text-button" disabled={!connected||loading} onClick={()=>setRefresh(v=>v+1)}>Làm mới menu</button>
  </div>
  <a className="client-cart-link text-button" href="#client-cart-title"><Icon name="orders" size={18} /> Giỏ hàng <span aria-live="polite">{itemCount} món</span><Icon name="arrow" size={16} /></a>
  {error&&<p className="session-error" role="alert">{error}</p>}
  <div className="food-layout"><div>
   {loading&&<p className="history-note" role="status">Đang tải món…</p>}
   {!loading&&!error&&!products.length&&<div className="empty-state">Không tìm thấy món phù hợp. Thử từ khóa hoặc danh mục khác.</div>}
   <div className="food-grid" aria-busy={loading}>{products.map(product=>{const qty=cart[product.productId]||0;return <article className={`food-card ${!product.enabled?'unavailable':''}`} key={product.productId}>
    <ProductImage product={product}/><div className="food-card-content"><div className="food-category">{product.category==='food'?'Đồ ăn':'Nước uống'}<span>{product.enabled?'Đang bán':'Tạm ngừng'}</span></div><h3>{product.name}</h3>
     {product.description && <p>{product.description}</p>}
     <div className="food-card-actions"><div className="food-price">{money(product.priceVnd)}</div><div className="quantity-control">
      {qty>0 && <><button type="button" aria-label={`Giảm ${product.name}`} disabled={busy} onClick={()=>quantity(product.productId,qty-1)}>−</button><output aria-label={`Số lượng ${product.name}`}>{qty}</output></>}
      <button className="food-add" type="button" aria-label={`Tăng ${product.name}`} disabled={busy||!product.enabled||!active||qty>=20||(!qty&&items.length>=10)} onClick={()=>quantity(product.productId,qty+1)}>+</button>
     </div></div></div>
   </article>;})}</div>
   {cursor&&<button type="button" className="text-button" disabled={loading||!connected} onClick={more}>Món tiếp theo</button>}
  </div><form className="food-cart" onSubmit={place}>
   <h3 id="client-cart-title" tabIndex={-1}><Icon name="orders" size={20} /> Giỏ hàng của bạn <span>{itemCount}</span></h3>
   {!items.length&&<p className="history-note">Giỏ đang trống. Chọn dấu + để thêm món.</p>}
   <ul>{items.map(item=><li key={item.productId}><div><strong>{catalog[item.productId]?.name}</strong><small>{money(catalog[item.productId]?.priceVnd)} × {item.quantity}</small></div><button type="button" className="text-button" disabled={busy} aria-label={`Bỏ ${catalog[item.productId]?.name}`} onClick={()=>quantity(item.productId,0)}>×</button></li>)}</ul>
   <div className="cart-total"><span>Tổng dự kiến</span><strong>{money(estimate)}</strong></div>
   {!!items.length && <fieldset disabled={busy}><legend>Thanh toán</legend><label><input type="radio" name="order-payment" value="cash" checked={method==='cash'} onChange={()=>{setMethod('cash');setReview(false);}}/> Tiền mặt</label><label><input type="radio" name="order-payment" value="bank_transfer" checked={method==='bank_transfer'} onChange={()=>{setMethod('bank_transfer');setReview(false);}}/> Chuyển khoản</label></fieldset>}
   {review&&<div className="cart-review" role="group" aria-label="Xác nhận giỏ hàng"><strong>Gửi {items.reduce((n,i)=>n+i.quantity,0)} món · {money(estimate)}?</strong><p>{method==='cash'?'Tiền mặt — chưa thu tiền.':'Chuyển khoản — chỉ Admin xác nhận đã thu.'} Server chốt giá khi lưu đơn.</p><button type="button" className="text-button" disabled={busy} onClick={()=>setReview(false)}>Chỉnh lại giỏ</button></div>}
   <button className="primary-button" disabled={busy||!active||!items.length}>{busy?'Đang gửi…':review?'Xác nhận đặt món':'Xem lại đơn'}</button>
   {!!items.length && <p className="history-note">Tối đa 10 loại và 20 phần mỗi món.</p>}
   {!active&&<p className="notice notice-warning">Cần phiên còn thời gian tại máy này và kết nối Server để đặt món.</p>}
  </form></div>
 </section>;
}
