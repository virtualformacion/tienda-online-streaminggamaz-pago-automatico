import {digest,handle,json,one,requireThat,statement} from '../../lib/core.js';

export async function signedEvent(event, secret){
  const {signature,timestamp,data}=event;
  if(!Array.isArray(signature?.properties)||signature.properties.length>20||!Number.isSafeInteger(timestamp)) return false;
  const required=['transaction.id','transaction.status','transaction.amount_in_cents'];
  if(!required.every(key=>signature.properties.includes(key))) return false;
  const props=signature.properties.map(path=>typeof path==='string'&&/^[a-z_.]+$/.test(path)
    ? path.split('.').reduce((obj,key)=>obj&&Object.hasOwn(obj,key)?obj[key]:undefined,data):undefined);
  if(props.some(value=>!['string','number'].includes(typeof value))) return false;
  const computed=await digest(props.join('')+timestamp+secret);
  const provided=String(signature.checksum||'').toLowerCase();
  if(!/^[0-9a-f]{64}$/.test(provided)) return false;
  return [...computed].reduce((diff,value,index)=>diff|(value.charCodeAt(0)^provided.charCodeAt(index)),0)===0;
}

export async function reconcile(db,order,tx){
  const expected=order.quantity*order.unit_amount;
  const match=tx.currency==='COP'&&tx.amount_in_cents===expected;
  const mutations=[statement(db,`INSERT INTO receipts(provider,tx,order_id,gross,currency,status) VALUES('wompi',?,?,?,?,?)
    ON CONFLICT(provider,tx) DO UPDATE SET status=excluded.status WHERE order_id=excluded.order_id
    AND (receipts.status NOT IN ('APPROVED','VOIDED') OR excluded.status='VOIDED')`,tx.id,order.id,tx.amount_in_cents,tx.currency,tx.status)];
  const recorded="EXISTS(SELECT 1 FROM receipts WHERE provider='wompi' AND tx=? AND order_id=orders.id AND status=?)";
  if(tx.status==='APPROVED' && match){
    mutations.push(statement(db,`UPDATE orders SET state=CASE WHEN state='pending' AND deadline>unixepoch()
      AND EXISTS(SELECT 1 FROM customers WHERE id=orders.customer_id AND blocked=0 AND deleted=0)
      THEN 'paid' ELSE 'review' END,paid_at=CASE WHEN state='pending' AND deadline>unixepoch()
      AND EXISTS(SELECT 1 FROM customers WHERE id=orders.customer_id AND blocked=0 AND deleted=0)
      THEN unixepoch() END WHERE id=? AND state IN ('pending','expired','failed') AND ${recorded}`,order.id,tx.id,tx.status));
  }else if(tx.status==='APPROVED'){
    mutations.push(statement(db,`UPDATE orders SET state='review' WHERE id=? AND state IN ('pending','expired','failed') AND ${recorded}`,order.id,tx.id,tx.status));
  }else if(['DECLINED','ERROR','VOIDED'].includes(tx.status)){
    mutations.push(statement(db,`UPDATE orders SET state='failed' WHERE id=? AND state='pending' AND ${recorded}`,order.id,tx.id,tx.status));
  }
  await db.batch(mutations);
}

export const onRequestPost=context=>handle(context,async (request,env,db)=>{
  requireThat(env.WOMPI_EVENTS&&env.WOMPI_PUBLIC_KEY,'Wompi sin configurar',503);
  const raw=await request.text();
  requireThat(raw.length<=65536,'Evento demasiado grande',413);
  let event;
  try {event=JSON.parse(raw)}catch{requireThat(false,'Evento inválido')}
  requireThat(event&&await signedEvent(event,env.WOMPI_EVENTS),'Firma inválida',401);
  if(event.event!=='transaction.updated') return json({ok:true});
  const source=event.data.transaction;
  requireThat(/^[a-zA-Z0-9_-]{1,100}$/.test(source.id),'Transacción inválida');
  const base=env.WOMPI_PUBLIC_KEY.startsWith('pub_test_')?'https://sandbox.wompi.co':'https://production.wompi.co';
  const response=await fetch(base+'/v1/transactions/'+encodeURIComponent(source.id),{signal:AbortSignal.timeout(10000)});
  requireThat(response.ok,'Wompi no disponible',503);
  const tx=(await response.json()).data;
  requireThat(tx?.id===source.id&&typeof tx.reference==='string'&&typeof tx.currency==='string'&&Number.isSafeInteger(tx.amount_in_cents),
    'Respuesta Wompi inválida',503);
  const order=await one(db,"SELECT * FROM orders WHERE id=? AND method='wompi' AND binance_amount IS NULL AND zeno_order=0",tx.reference);
  if(order) await reconcile(db,order,tx);
  return json({ok:true});
});
