import {deliveredItems} from '../../lib/delivery.js';
import {zenoReady} from '../../lib/zeno.js';
import {centsFromUSDT} from '../../lib/binance.js';
import {loadBinancePayments} from './binance-history.js';
import {all,body,expire,handle,json,now,one,requireThat,run,session,statement,wompiReady} from '../../lib/core.js';

export const onRequest=context=>handle(context,async(request,env,db)=>{
  requireThat((await session(request,db,'admin'))?.role==='admin','Sin autorización',403);
  await expire(db);
  if(request.method==='GET'){
    const orderId=new URL(request.url).searchParams.get('sale');
    if(orderId){
      const sale=await one(db,`SELECT o.paid_at,o.state,o.delivery,o.warranty,c.email,c.phone
        FROM orders o JOIN customers c ON c.id=o.customer_id
        WHERE o.id=? AND o.product_id IS NOT NULL AND coalesce(o.paid_at,o.created)>unixepoch()-35*86400`,orderId);
      requireThat(sale,'Venta no encontrada',404);
      const items=await all(db,`SELECT p.name,pr.name AS profile,unixepoch(i.expires_at) AS expires_at,
        (i.state='sold' AND i.expires_at>datetime('now') AND ?='paid') AS active
        FROM inventory i JOIN products p ON p.id=i.product_id
        LEFT JOIN profiles pr ON pr.id=i.profile_id
        WHERE i.order_id=? AND i.sold_at IS NOT NULL
        UNION ALL
        SELECT name,profile,expires_at,0 AS active FROM expired_sale_items WHERE order_id=?
        ORDER BY expires_at`,sale.state,orderId,orderId);
      const delivery=sale.state==='paid' ? {
        message:sale.delivery,warranty:sale.warranty,items:await deliveredItems(db,env,orderId)
      } : null;
      return json({sale,items,delivery});
    }
    const query=new URL(request.url).searchParams;
    const offset=Math.max(0,Math.min(100000,Number.parseInt(query.get('offset'),10)||0));
    const type=query.get('type');
    const reference=type==='purchases'?(query.get('reference')||'').trim().toLowerCase():'';
    const day=type==='purchases'?(query.get('day')||''):'';
    const start=day?Date.parse(day+'T00:00:00-05:00')/1000:null;
    requireThat(!day||(/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(start)&&
      new Date((start-18000)*1000).toISOString().slice(0,10)===day),'Fecha inválida');
    const filter=type==='topups'?'AND o.product_id IS NULL':type==='purchases'?'AND o.product_id IS NOT NULL':'';
    const [settings,orders,totals,balances]=await Promise.all([
      one(db,'SELECT * FROM settings WHERE id=1'),
      all(db,`SELECT o.id,o.name,o.state,o.cop,o.currency,o.unit_amount,o.quantity,CASE WHEN o.zeno_order=1 THEN 'zeno' WHEN o.binance_amount IS NOT NULL THEN 'binance' ELSE o.method END AS method,o.binance_tx,o.binance_amount,o.created,o.paid_at,(SELECT action='sale.recorded' FROM audit WHERE subject=o.id
          AND action IN ('sale.recorded','sale.unrecorded') ORDER BY id DESC LIMIT 1) AS sale_recorded,o.product_id,c.name AS buyer,
        (SELECT group_concat(r.tx||' · '||r.status||' · '||
          CASE WHEN r.currency='COP' THEN
            replace(printf('%,d',r.gross/100),',','.')||
            CASE WHEN r.gross%100=0 THEN '' ELSE printf(',%02d',r.gross%100) END
          ELSE printf('%.2f',r.gross/100.0) END||' '||r.currency,' | ')
          FROM receipts r WHERE r.order_id=o.id) AS receipts
        FROM orders o JOIN customers c ON c.id=o.customer_id WHERE coalesce(o.paid_at,o.created)>unixepoch()-(CASE WHEN o.product_id IS NULL THEN 90 ELSE 35 END)*86400 ${filter}
        ${reference?'AND o.id=?':''}
        ${day?'AND coalesce(o.paid_at,o.created)>=? AND coalesce(o.paid_at,o.created)<?':''}
        ORDER BY o.created DESC,o.id LIMIT 30 OFFSET ?`,...(reference?[reference]:[]),...(day?[start,start+86400]:[]),offset),
      one(db,`SELECT count(*) AS quantity,coalesce(sum(cop),0) AS sales FROM orders WHERE state='paid' AND product_id IS NOT NULL`),
      one(db,'SELECT coalesce(sum(balance),0) AS cop FROM customers')
    ]);
    return json({settings,orders,totals,balances,wompiReady:Boolean(wompiReady(env)),zenoReady:zenoReady(env),binanceReady:Boolean(env.BINANCE_API_KEY&&env.BINANCE_API_SECRET&&env.BINANCE_RECEIVER_UID)});
  }
  const input=await body(request);
  if(input.action==='recordSale'){
    requireThat(typeof input.id==='string'&&typeof input.recorded==='boolean','Marca de venta inválida');
    const result=await run(db,`INSERT INTO audit(action,subject)
      SELECT ?,id FROM orders WHERE id=? AND state='paid' AND product_id IS NOT NULL`,
      input.recorded?'sale.recorded':'sale.unrecorded',input.id);
    requireThat(result.meta.changes,'Venta pagada no encontrada',404);
    return json({ok:true});
  }
  if(input.action==='approveBinance'){
    requireThat(input.confirmed===true,'Confirma que el abonante corresponde al cliente');
    const order=await one(db,`SELECT * FROM orders WHERE id=? AND binance_amount IS NOT NULL
      AND binance_tx IS NOT NULL AND state='pending' AND deadline>unixepoch()`,input.id);
    requireThat(order&&order.binance_uid===env.BINANCE_RECEIVER_UID,'Pedido Binance no disponible',409);
    const {payments}=await loadBinancePayments(env,db);
    const payment=payments.find(p=>p.id===order.binance_tx);
    requireThat(payment&&payment.currency==='USDT'&&centsFromUSDT(payment.amount)===order.binance_amount
      &&payment.time>=order.created*1000&&payment.time<=order.deadline*1000,'El historial de Binance no confirma el identificador, importe y fecha de este pedido',409);
    const [receipt]=await db.batch([
      statement(db,`INSERT INTO receipts(provider,tx,order_id,gross,currency,status)
        SELECT 'binance',binance_tx,id,binance_amount,'USDT','APPROVED' FROM orders
        WHERE id=? AND binance_tx=? AND state='pending' AND deadline>unixepoch()
          AND EXISTS(SELECT 1 FROM customers WHERE id=orders.customer_id AND deleted=0 AND blocked=0)
        ON CONFLICT(provider,tx) DO NOTHING`,order.id,order.binance_tx),
      statement(db,`UPDATE orders SET state='paid',paid_at=unixepoch() WHERE id=? AND changes()=1`,order.id)
    ]);
    requireThat(receipt.meta.changes,'El abono ya se aplicó o el pedido venció',409);
    return json({ok:true});
  }
  if(input.action==='paymentSettings'){
    requireThat(typeof input.sales==='boolean'&&typeof input.wompi==='boolean','Configuración inválida');
    requireThat(!input.wompi||wompiReady(env),'Configura Wompi antes de activarlo',409);
    requireThat(!input.sales||/^[a-f0-9]{64}$/i.test(env.INVENTORY_KEY||''),'Configura el cifrado antes de activar las ventas',409);
    await db.batch([
      statement(db,'UPDATE settings SET wompi=?,sales=? WHERE id=1',Number(input.wompi),Number(input.sales)),
      statement(db,"INSERT INTO audit(action,subject) VALUES('settings.payments','store')")
    ]);
    return json({ok:true});
  }
  if(['settings','exchangeSettings'].includes(input.action)){
    const rate=Number(input.rate), date=Date.parse(input.rateDate+'T12:00:00-05:00')/1000;
    const source=String(input.rateSource||'').trim();
    requireThat(!rate||(Number.isFinite(rate)&&Math.abs(rate*100-Math.round(rate*100))<0.000001&&rate>=100&&rate<=100000&&/^https:\/\/[^\s]{1,400}$/.test(source)
      && Number.isSafeInteger(date)&&date<=now()+43200&&date>=now()-7*86400),'Ingresa una tasa COP por USD, fecha reciente y enlace HTTPS verificable');
    requireThat(!input.wompi||wompiReady(env),'Configura Wompi antes de activarlo',409);
    requireThat(!input.sales||/^[a-f0-9]{64}$/i.test(env.INVENTORY_KEY||''),'Configura el cifrado antes de activar las ventas',409);
    await db.batch([
      statement(db,'UPDATE settings SET rate=?,rate_source=?,rate_at=?,wompi=coalesce(?,wompi),sales=coalesce(?,sales) WHERE id=1',rate||null,rate?source:null,rate?Math.min(date,now()):null,input.action==='settings'?Number(input.wompi===true):null,input.action==='settings'?Number(input.sales===true):null),
      statement(db,"INSERT INTO audit(action,subject) VALUES('settings.update','store')")
    ]);
  }else if(input.action==='adjust'){
    requireThat(Number.isSafeInteger(input.amount)&&input.amount!==0&&Math.abs(input.amount)<=1000000000&&
      typeof input.reference==='string'&&/^[\w -]{4,100}$/.test(input.reference),'Ajuste inválido');
    try{
      const [result]=await db.batch([
        statement(db,'INSERT INTO adjustments SELECT ?,id,? FROM customers WHERE id=? AND deleted=0',input.reference,input.amount,input.id),
        statement(db,"INSERT INTO audit(action,subject) SELECT 'balance.adjust',? WHERE changes()=1",input.id)
      ]);
      requireThat(result.meta.changes,'Cliente no encontrado',404);
    }catch{requireThat(false,'No se aplicó el ajuste. Comprueba el saldo y la referencia.',409)}
  }else if(input.action==='refund'){
    requireThat(typeof input.reference==='string'&&/^[\w -]{4,100}$/.test(input.reference)&&input.confirmed===true,'Confirma e indica la referencia de la devolución');
    try{
      const [result]=await db.batch([
        statement(db,`INSERT INTO refunds(order_id,reference) SELECT id,? FROM orders WHERE id=? AND (
          state='paid' OR (state='review' AND EXISTS(SELECT 1 FROM receipts WHERE order_id=orders.id AND (status IN ('APPROVED','VOIDED') OR (provider='zeno' AND gross>0))))
        )`,input.reference,input.id),
        statement(db,"DELETE FROM orders WHERE id=? AND state='refunded' AND changes()=1",input.id)
      ]);
      requireThat(result.meta.changes,'Pedido no reembolsable',409);
    }catch{requireThat(false,'No se registró la devolución. Revisa el saldo o una referencia duplicada.',409)}
  }else requireThat(false,'Acción inválida');
  return json({ok:true});
});
