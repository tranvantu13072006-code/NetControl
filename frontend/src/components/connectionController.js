// A transport connection does not verify session data. All clock/snapshot writes pass here.
export const SYNC_INTERVAL = 60000, FRESHNESS_LIMIT = 75000;
export const connectionLabel = c => ({ connecting: c.reconnecting ? 'Đang kết nối lại' : 'Đang kết nối Server', connected: 'Đã kết nối · Chưa đồng bộ', syncing: 'Đang đồng bộ phiên', ready: 'Sẵn sàng · Đã đồng bộ', stale: 'Dữ liệu chưa xác minh', offline: 'Mất kết nối Server', unregistered: 'Máy chưa đăng ký' }[c.status]);
const valid = s => s && typeof s.serverInstanceId === 'string' && s.serverInstanceId.length > 0 && Number.isSafeInteger(s.revision) && s.revision >= 0 && Number.isFinite(s.serverNow) && s.sessions && typeof s.sessions === 'object' && !Array.isArray(s.sessions);

// Presentation only. Mutations still require status === ready and the current clock.
export function sessionPresentation(view, now = performance.now()) {
  const previous = view.lastVerified;
  const refreshing = view.connection.status === 'syncing' && view.connection.transportConnected && !!previous
    && now - previous.clock.monotonicAt >= 0 && now - previous.clock.monotonicAt < FRESHNESS_LIMIT;
  return { sessionSnapshot: refreshing ? previous.sessionSnapshot : view.sessionSnapshot,
    clock: refreshing ? previous.clock : view.clock, refreshing,
    displayReliable: refreshing || (view.connection.status === 'ready' && !!view.clock && !!view.sessionSnapshot) };
}

export function createConnectionController({socket,onState,onAuthExpired=()=>{},now=()=>performance.now(),every=setInterval,cancelEvery=clearInterval,later=setTimeout,cancelLater=clearTimeout}) {
  let view={connection:{status:'connecting',transportConnected:false,reconnecting:false,message:'Đang kết nối Server…'},snapshot:null,sessionSnapshot:null,clock:null,lastVerified:null};
  let epoch=0,disposed=false,pending=null,instance=null,lastSyncAt=null,freshnessTimer,interval;
  const handlers=[];
  function publish(status,message,extra={}) {
    if(disposed)return;
    view={...view,...extra,connection:{...view.connection,status,message,transportConnected:socket.connected,lastSyncAt,generation:epoch}};onState(view);
  }
  function stale(message) {cancelLater(freshnessTimer);publish('stale',message,{clock:null,lastVerified:null});}
  function sync(retries=1) {
    if(disposed||!socket.connected||pending)return;
    const request={epoch,sent:now()};pending=request;
    publish('syncing','Đã kết nối, đang xác minh dữ liệu phiên với Server.',{clock:null});
    socket.timeout(5000).emit('sessions:sync',(error,state)=>{
      if(disposed||request.epoch!==epoch||pending!==request||!socket.connected)return;
      pending=null;
      if(error)return stale('Đồng bộ quá thời gian chờ. Dữ liệu phiên chưa được xác minh.');
      if(!valid(state)||state.verified!==true)return stale(state?.code==='DATABASE_UNAVAILABLE'?'Server chưa xác minh được dữ liệu từ database.':'Chưa nhận được snapshot hợp lệ từ Server.');
      if(instance&&state.serverInstanceId!==instance)return stale('Server đã đổi phiên khởi động. Cần kết nối lại để đồng bộ.');
      const previous=view.sessionSnapshot;
      if(previous?.serverInstanceId===state.serverInstanceId&&state.revision<previous.revision) {
        if(retries>0)return sync(retries-1); // One bounded retry; never apply an older clock sample.
        return stale('Snapshot trả về đã cũ. Hãy đồng bộ lại dữ liệu.');
      }
      instance=state.serverInstanceId;const receivedAt=now();lastSyncAt=receivedAt;
      const clock={serverTimeMs:state.serverNow+(receivedAt-request.sent)/2,monotonicAt:receivedAt};
      cancelLater(freshnessTimer);freshnessTimer=later(()=>stale('Đã quá hạn xác minh dữ liệu phiên. Hãy đồng bộ lại.'),FRESHNESS_LIMIT);
      publish('ready','Server đã xác nhận dữ liệu phiên.',{snapshot:view.snapshot?.serverInstanceId===instance?view.snapshot:null,sessionSnapshot:state,clock,lastVerified:{sessionSnapshot:state,clock}});
    });
  }
  const connected=()=>{
    epoch++;pending=null;instance=null;lastSyncAt=null;cancelLater(freshnessTimer);
    view={...view,snapshot:null,sessionSnapshot:null,clock:null,lastVerified:null};publish('connected','Đã kết nối Server, chờ đồng bộ phiên.');sync();
  };
  const disconnected=reason=>{
    epoch++;pending=null;instance=null;lastSyncAt=null;cancelLater(freshnessTimer);
    publish('offline','Mất kết nối Server. Đang chờ kết nối lại.',{snapshot:null,sessionSnapshot:null,clock:null,lastVerified:null});
    if(reason==='io server disconnect')onAuthExpired();
  };
  const failed=error=>{
    if(['UNAUTHENTICATED','FORBIDDEN'].includes(error.data?.code))onAuthExpired();
    if(error.data?.code==='UNKNOWN_MACHINE')return publish('unregistered','Máy trạm chưa được đăng ký.',{snapshot:null,sessionSnapshot:null,clock:null,lastVerified:null});
    publish('offline','Chưa kết nối được Server. Hệ thống sẽ thử lại.',{clock:null});
  };
  const retrying=()=>{view={...view,connection:{...view.connection,reconnecting:true}};publish('connecting','Đang kết nối lại Server.',{clock:null});};
  const sessions=state=>{
    if(disposed||!socket.connected||!valid(state)||(instance&&state.serverInstanceId!==instance))return;
    const previous=view.sessionSnapshot;
    if(previous&&(previous.serverInstanceId!==state.serverInstanceId||state.revision<previous.revision))return;
    if(state.verified!==true)return stale('Server đang khôi phục dữ liệu phiên. Chưa thể xác minh snapshot.');
    view={...view,sessionSnapshot:state,...(view.connection.status==='ready'&&view.clock?{lastVerified:{sessionSnapshot:state,clock:view.clock}}:{})};onState(view); // A push cannot repair failed verification or invent a clock.
  };
  const machines=state=>{
    if(disposed||!socket.connected||!Number.isSafeInteger(state?.revision)||(instance&&state.serverInstanceId!==instance))return;
    if(view.snapshot&&(state.serverInstanceId!==view.snapshot.serverInstanceId||state.revision<view.snapshot.revision))return;
    view={...view,snapshot:state};onState(view);
  };
  return {
    start(){for(const [event,handler] of [['connect',connected],['disconnect',disconnected],['connect_error',failed],['sessions:state',sessions],['machines:state',machines]]){socket.on(event,handler);handlers.push([event,handler]);}socket.io.on('reconnect_attempt',retrying);interval=every(()=>sync(),SYNC_INTERVAL);socket.connect();},
    sync:()=>sync(),getState:()=>view,
    command(event,payload){return new Promise((resolve,reject)=>{
      const commandEpoch=epoch;
      if(disposed||!socket.connected)return reject(new Error('Chưa kết nối với Server.'));
      const dependent=/^(session|extension|order):/.test(event);
      if(dependent&&view.connection.status!=='ready')return reject(new Error('Dữ liệu phiên chưa được xác minh. Hãy đồng bộ trước khi thao tác.'));
      socket.timeout(5000).emit(event,payload,(error,result)=>{
        if(disposed||commandEpoch!==epoch||!socket.connected)return reject(new Error('Kết nối đã thay đổi. Kiểm tra trạng thái mới nhất trước khi thử lại.'));
        if(error){if(dependent){stale('Chưa rõ kết quả thao tác. Đang xác minh lại dữ liệu phiên.');sync();}return reject(new Error('Chưa nhận được xác nhận. Kiểm tra trạng thái/lịch sử trước khi thử lại cùng yêu cầu; không tự tạo yêu cầu mới.'));}
        if(result?.code==='DATABASE_UNAVAILABLE')stale('Server chưa xác minh được dữ liệu từ database.');
        if(result?.ok) resolve(event==='session:transfer'&&payload?.operationId ? result.operation :
          result.extension??result.order??result.announcement??result.message??result.session??result.support);
        else reject(Object.assign(new Error(result?.message||'Chưa xử lý được yêu cầu.'), { code:result?.code, operation:result?.operation }));
      });
    });},
    dispose(){disposed=true;epoch++;pending=null;cancelEvery(interval);cancelLater(freshnessTimer);for(const [event,handler] of handlers)socket.off(event,handler);socket.io.off('reconnect_attempt',retrying);socket.disconnect();},
  };
}
