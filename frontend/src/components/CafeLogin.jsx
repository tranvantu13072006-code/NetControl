import {AuthPanel} from './AuthPanel.jsx';
import {PublicPriceBoard} from './PublicPriceBoard.jsx';
import cafeRoom from './cafe-room-illustrated.webp';
import './cafe-login.css';

const bulbs=Array.from({length:12},(_,index)=>index);

export function CafeLogin({auth,machineId,machineVerified}) {
  return <section className="cafe-login" aria-label="Đăng nhập máy trạm">
    <img className="cafe-art" src={cafeRoom} alt="" aria-hidden="true" fetchPriority="high" />
    <div className="cafe-atmosphere" aria-hidden="true"><span/><span/><span/></div>
    <div className="cafe-sign" aria-label="VTuu NetControl">
      <div className="cafe-sign-bulbs" aria-hidden="true">{bulbs.map(i=><i key={i}/>)}</div>
      <div className="cafe-sign-name"><span>VTuu</span> <b>NetControl</b></div>
      <div className="cafe-sign-ribbon">KHÔNG GIAN CHƠI CỦA BẠN</div>
    </div>
    <PublicPriceBoard/>
    <div className="cafe-form surface">
      <p className="cafe-form-kicker"><span aria-hidden="true">✦</span> Máy trạm {machineId}</p>
      {auth.loading||!machineVerified?<p className="cafe-form-wait" role="status">{auth.loading?'Đang xác thực tài khoản…':'Đang chờ xác minh máy trạm.'}</p>:<AuthPanel auth={auth} customer/>}
    </div>
    <div className="cafe-room-caption" aria-hidden="true"><span/> CHÀO MỪNG ĐẾN VỚI NETCONTROL</div>
  </section>;
}
