import {useEffect,useState} from 'react';

const formatPrice=value=>new Intl.NumberFormat('vi-VN').format(value)+' đ';
const formatDuration=minutes=>minutes%60===0?`${minutes/60} giờ`:`${minutes} phút`;

export function PublicPriceBoard(){
  const [state,setState]=useState({status:'loading',catalog:null});
  useEffect(()=>{
    const controller=new AbortController();
    fetch((import.meta.env.VITE_SERVER_URL||'')+'/api/public/catalog',{signal:controller.signal})
      .then(response=>{if(!response.ok)throw Error('CATALOG_UNAVAILABLE');return response.json();})
      .then(catalog=>{if(!controller.signal.aborted)setState({status:catalog.available?'ready':'empty',catalog});})
      .catch(()=>{if(!controller.signal.aborted)setState({status:'error',catalog:null});});
    return()=>controller.abort();
  },[]);
  const packages=Array.isArray(state.catalog?.packages)?state.catalog.packages:[];
  const products=Array.isArray(state.catalog?.products)?state.catalog.products:[];
  return <aside className="cafe-board" aria-label="Bảng giá công khai">
    <div className="cafe-board-pin cafe-board-pin-left" aria-hidden="true"/><div className="cafe-board-pin cafe-board-pin-right" aria-hidden="true"/>
    <div className="cafe-board-title"><span aria-hidden="true">✦</span><strong>BẢNG GIÁ</strong><span aria-hidden="true">✦</span></div>
    <div className="cafe-board-paper" aria-live="polite">
      {state.status==='loading'?<p className="cafe-board-message">Đang tải bảng giá…</p>:state.status==='error'?<p className="cafe-board-message">Chưa tải được bảng giá. Vui lòng hỏi nhân viên.</p>:state.status==='empty'?<p className="cafe-board-message">Chưa có bảng giá công khai. Vui lòng hỏi nhân viên.</p>:<>
        {packages.length>0&&<><h3>GIỜ CHƠI</h3><dl>{packages.map(p=><div key={`${p.name}-${p.durationMinutes}`}><dt>{formatDuration(p.durationMinutes)}</dt><dd>{formatPrice(p.priceVnd)}</dd></div>)}</dl></>}
        {products.length>0&&<><h3>ĐỒ UỐNG</h3><dl>{products.map(p=><div key={p.name}><dt>{p.name}</dt><dd>{formatPrice(p.priceVnd)}</dd></div>)}</dl></>}
        <p className="cafe-board-note">Giá niêm yết · Hỏi nhân viên để chọn gói</p>
      </>}
    </div>
  </aside>;
}
