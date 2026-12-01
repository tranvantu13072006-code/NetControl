export function durationBreakdown(row){
  const total=(Number(row.expiresAt)-Number(row.startedAt))/60000,extra=Number(row.confirmedExtensionMinutes);
  if(!Number.isSafeInteger(total)||!Number.isSafeInteger(extra)||total<=0||extra<0||extra>=total)return {originalMinutes:null,confirmedExtensionMinutes:null,totalAllocatedMinutes:null};
  return {originalMinutes:total-extra,confirmedExtensionMinutes:extra,totalAllocatedMinutes:total};
}
export function registerSessionFacts(app,{pool,auth}){
  app.get('/api/my/session-facts',auth.middleware('customer'),async(req,res)=>{
    if(Object.keys(req.query).length)return res.status(400).json({message:'Không nhận mã tài khoản hoặc phiên từ bên ngoài.'});
    const db=await pool.getConnection();
    try{await db.query('SET TRANSACTION READ ONLY');await db.beginTransaction();
      const [[row]]=await db.execute("SELECT CAST(s.session_id AS CHAR) sessionId,s.started_at startedAt,s.expires_at expiresAt,(SELECT COALESCE(SUM(e.duration_minutes),0) FROM session_extensions e WHERE e.session_id=s.session_id AND e.status='confirmed') confirmedExtensionMinutes FROM sessions s WHERE s.user_id=? AND s.status='active' AND s.expires_at>? ORDER BY s.session_id DESC LIMIT 1",[req.user.userId,Date.now()]);
      await db.commit();res.set('Cache-Control','no-store').json({session:row?{sessionId:row.sessionId,...durationBreakdown(row)}:null,asOf:Date.now()});
    }catch{await db.rollback().catch(()=>{});res.status(503).json({message:'Chưa đối chiếu được thời lượng phiên và gia hạn.'});}finally{db.release();}
  });
}
