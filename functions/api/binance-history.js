import {body,encoder,handle,hex,json,now,one,requireThat,session} from '../../lib/core.js';

export function receivedPayments(records,uid){
  return records.filter(row=>row?.receiverInfo?.binanceId?.toString()===uid &&
    ['C2C','PAY'].includes(row.orderType) &&
    typeof row.transactionId==='string' && Number.isSafeInteger(row.transactionTime) &&
    /^[A-Z0-9]{2,15}$/.test(row.currency||'') &&
    typeof row.amount==='string' && /^\d+(\.\d+)?$/.test(row.amount) && /[1-9]/.test(row.amount))
    .map(row=>({id:row.transactionId,amount:row.amount,currency:row.currency,time:row.transactionTime,type:row.orderType}));
}

export async function loadBinancePayments(env,db){
  const {BINANCE_API_KEY:key,BINANCE_API_SECRET:secret,BINANCE_RECEIVER_UID:uid}=env;
  requireThat(key&&secret&&/^\d{1,30}$/.test(uid||''),'Configura la API de lectura y el UID receptor de Binance',503);
  const current=now();
  const limit=await one(db,`INSERT INTO auth_limits(key,attempts,until) VALUES('binance.history',1,?)
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN until<=? THEN 1 ELSE attempts+1 END,
    until=CASE WHEN until<=? THEN excluded.until ELSE until END RETURNING attempts`,current+300,current,current);
  requireThat(limit.attempts<=1,'Espera cinco minutos antes de volver a consultar Binance',429);
  const endTime=Date.now();
  const query=new URLSearchParams({startTime:String(endTime-7*86400000),endTime:String(endTime),
    timestamp:String(endTime),recvWindow:'5000',limit:'100'});
  const signingKey=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=await crypto.subtle.sign('HMAC',signingKey,encoder.encode(query.toString()));
  query.append('signature',hex(signature));
  let response;
  try{
    response=await fetch('https://api.binance.com/sapi/v1/pay/transactions?'+query,{
      headers:{'X-MBX-APIKEY':key},redirect:'error',signal:AbortSignal.timeout(10000)
    });
  }catch{requireThat(false,'No se pudo conectar con Binance',502)}
  requireThat(response.ok,'Binance rechazó la consulta. Revisa permisos, restricciones de IP o disponibilidad regional.',502);
  const result=await response.json();
  requireThat(result.code==='000000'&&Array.isArray(result.data),'Binance no devolvió un historial válido',502);
  return {payments:receivedPayments(result.data,uid),scanned:result.data.length};
}

export const onRequestPost=context=>handle(context,async(request,env,db)=>{
  requireThat((await session(request,db,'admin'))?.role==='admin','Sin autorización',403);
  await body(request);
  return json(await loadBinancePayments(env,db));
});
