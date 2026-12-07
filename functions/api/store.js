import {zenoLink,zenoReady} from '../../lib/zeno.js';
import {all,body,countryOf,digest,expire,handle,json,now,one,requireThat,run,session,usdCents,validRate,vault,wompiReady} from '../../lib/core.js';

async function quoteCart(db,items,currency,rate){
  requireThat(Array.isArray(items)&&items.length>=1&&items.length<=20&&items.every(item=>
    item&&typeof item.id==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(item.id)&&
    Number.isSafeInteger(item.quantity)&&item.quantity>=1&&item.quantity<=50)&&
    new Set(items.map(item=>item.id)).size===items.length,'Carrito inválido');
  const products=await all(db,`SELECT * FROM products WHERE active=1 AND approved=1
    AND id IN (SELECT value FROM json_each(?))`,JSON.stringify(items.map(item=>item.id)));
  const lines=items.map(item=>{
    const product=products.find(row=>row.id===item.id);
    requireThat(product,'Un servicio del carrito ya no está disponible',409);
    const copUnit=Math.round(product.price_cop*(100-product.discount)/100);
    const minor=currency==='COP'?copUnit*100:usdCents(copUnit,rate);
    requireThat(copUnit>0&&minor>=1,'Precio no disponible para '+product.name,409);
    return {id:item.id,quantity:item.quantity,days:product.days,name:product.name,warranty:product.warranty,delivery:product.delivery,copUnit,minor};
  });
  const cop=lines.reduce((sum,line)=>sum+line.copUnit*line.quantity,0);
  const total=lines.reduce((sum,line)=>sum+line.minor*line.quantity,0);
  requireThat(cop<=1000000000,'Importe del carrito demasiado alto');
  return {lines,cop,total};
}

async function checkout(request,env,db,customer,input){
  const country=countryOf(request);
  requireThat(country,'No se pudo identificar tu país',409);
  const settings=await one(db,'SELECT * FROM settings WHERE id=1');
  requireThat(settings.sales&&/^[a-f0-9]{64}$/i.test(env.INVENTORY_KEY||''),'Compras y recargas desactivadas',409);
  const currency=country==='CO'?'COP':'USD';
  requireThat(currency==='COP'||validRate(settings),'Tasa USD pendiente de actualización',409);
  const {method,requestId}=input;
  const cart=input.action==='checkoutCart';
  const productId=cart?input.items?.[0]?.id:input.productId;
  const binance=method==='binance';
  const databaseMethod=binance?'wompi':method;
  requireThat(/^[a-f0-9]{32}$/.test(requestId||''),'Referencia de solicitud inválida');
  requireThat(method==='balance'||(method==='wompi'&&currency==='COP'&&wompiReady(env))||(binance&&zenoReady(env)),'Método no disponible');
  const found=await one(db,'SELECT * FROM orders WHERE id=?',requestId);
  if(found){
    requireThat(found.customer_id===customer.customer_id && found.method===databaseMethod && Boolean(found.zeno_order)===binance && !found.binance_amount && found.product_id===(productId||null) && matchesCart(found,input,cart),'Referencia en uso',409);
    return paymentLink(request,env,db,found);
  }
  const basket=cart?await quoteCart(db,input.items,currency,settings.rate):null;
  const product=!cart&&productId ? await one(db,'SELECT * FROM products WHERE id=? AND active=1 AND approved=1',productId):null;
  requireThat(cart||!productId||product,'Servicio no disponible',404);
  requireThat(cart||product||method!=='balance','Selecciona un servicio');
  const quantity=product?input.quantity:1;
  const copUnit=basket?basket.cop:product?Math.round(product.price_cop*(100-product.discount)/100):input.amount;
  const cop=copUnit*quantity;
  requireThat(Number.isSafeInteger(quantity)&&quantity>0&&Number.isSafeInteger(copUnit)&&copUnit>0&&Number.isSafeInteger(cop)&&cop<=1000000000,'Cantidad o importe inválido');
  const unitAmount=basket?basket.total:currency==='COP'?copUnit*100:usdCents(copUnit,settings.rate);
  requireThat(unitAmount>=1,'Importe por debajo del mínimo de la moneda');
  if(cart||input.quotedTotal!==undefined) requireThat(input.currency===currency&&input.quotedTotal===quantity*unitAmount,'El precio o la región cambió. Actualiza la página antes de continuar.',409);
  if(method==='wompi') requireThat(cop>=2000,'Importe mínimo de la tienda para Wompi: 2.000 COP');
  await expire(db);
  try{
    await run(db,`INSERT INTO orders(id,customer_id,product_id,name,quantity,unit_amount,cop,currency,rate,rate_source,rate_at,days,warranty,delivery,method,deadline,zeno_order,cart_lines)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,requestId,customer.customer_id,productId||null,basket?'Compra del carrito':product?.name??'Recarga de saldo',quantity,unitAmount,cop,currency,
      validRate(settings)?settings.rate:null,validRate(settings)?settings.rate_source:null,validRate(settings)?settings.rate_at:null,product?.days??0,basket?cartNotes(basket.lines,'warranty'):product?.warranty??'',basket?cartNotes(basket.lines,'delivery'):product?.delivery??'',databaseMethod,now()+(binance?2100:1800),Number(binance),basket?JSON.stringify(basket.lines.map(({id,quantity,days})=>({id,quantity,days}))):null);
  }catch(error){
    if(String(error).includes('too many pending')) requireThat(false,'Tienes cinco pedidos pendientes. Revisa tu historial antes de crear otro.',409);
    if(String(error).includes('insufficient stock')||String(error).includes('account conflict')) requireThat(false,cart?'No hay existencias suficientes para todos los productos del carrito. Revisa las cantidades y los combos.':'Existencias insuficientes',409);
    if(String(error).includes('insufficient balance')) requireThat(false,'Saldo insuficiente',409);
    const simultaneous=await one(db,'SELECT * FROM orders WHERE id=? AND customer_id=? AND method=? AND product_id IS ? AND zeno_order=? AND binance_amount IS NULL',requestId,customer.customer_id,databaseMethod,productId||null,Number(binance));
    if(simultaneous&&matchesCart(simultaneous,input,cart)) return paymentLink(request,env,db,simultaneous);
    throw error;
  }
  return paymentLink(request,env,db,await one(db,'SELECT * FROM orders WHERE id=?',requestId),true);
}

function matchesCart(order,input,cart){
  if(!cart) return order.cart_lines==null;
  return Boolean(order.cart_lines)&&Array.isArray(input.items)&&order.currency===input.currency&&
    order.unit_amount===input.quotedTotal&&
    JSON.stringify(JSON.parse(order.cart_lines).map(({id,quantity})=>[id,quantity]))===
      JSON.stringify(input.items.map(item=>[item?.id,item?.quantity]));
}

function cartNotes(lines,key){
  return lines.filter(line=>line[key]).map(line=>line.name+'\n'+line[key]).join('\n\n');
}

async function paymentLink(request,env,db,order,create=false){
  const result={id:order.id,state:order.state};
  if(order.zeno_order) return zenoLink(request,env,db,order,create);
  if(order.binance_amount){
    return json({...result,binance:{uid:order.binance_uid,amount:order.binance_amount,deadline:order.deadline,reported:Boolean(order.binance_tx)}});
  }
  if(order.method==='wompi'&&order.state==='pending'&&order.deadline>now()){
    const amount=String(order.unit_amount*order.quantity);
    const expiration=new Date(order.deadline*1000).toISOString();
    const signature=await digest(order.id+amount+'COP'+expiration+env.WOMPI_INTEGRITY);
    const fields=new URLSearchParams({'public-key':env.WOMPI_PUBLIC_KEY,currency:'COP','amount-in-cents':amount,reference:order.id,
      'signature:integrity':signature,'expiration-time':expiration,'redirect-url':new URL('/cliente.html#compras',request.url).href});
    result.redirect='https://checkout.wompi.co/p/?'+fields;
  }
  return json(result);
}

async function delivery(db,env,customer,id){
  const order=await one(db,`SELECT * FROM orders WHERE id=? AND customer_id=? AND state='paid'
    AND paid_at>unixepoch()-35*86400`,id,customer.customer_id);
  requireThat(order,'Compra no disponible',404);
  const rows=await all(db,`SELECT i.id,i.expires_at,a.id AS account_id,a.encrypted_credentials,p.name AS product,
    pr.id AS profile_id,pr.name AS profile_name,pr.encrypted_pin
    FROM inventory i JOIN accounts a ON a.id=i.account_id JOIN products p ON p.id=i.product_id
    LEFT JOIN profiles pr ON pr.account_id=i.account_id AND (i.profile_id IS NULL OR pr.id=i.profile_id)
    WHERE i.order_id=? AND i.state='sold' AND i.expires_at>datetime('now')
    ORDER BY i.id,pr.name`,id);
  const grouped=new Map();
  for(const row of rows){
    if(!grouped.has(row.id)) grouped.set(row.id,{row,profiles:[]});
    if(row.profile_id) grouped.get(row.id).profiles.push(row);
  }
  const delivered=await Promise.all([...grouped.values()].map(async ({row,profiles})=>{
    const data=await vault(env,'decrypt',row.encrypted_credentials,row.account_id);
    return {product:row.product,...data,expires:row.expires_at,profiles:await Promise.all(profiles.map(async p=>({
      name:p.profile_name,pin:p.encrypted_pin ? await vault(env,'decrypt',p.encrypted_pin,p.profile_id) : ''
    })))};
  }));
  return json({name:order.name,warranty:order.warranty,message:order.delivery,items:delivered});
}

export const onRequest = context => handle(context, async (request,env,db)=>{
  const customer=await session(request,db,'customer');
  requireThat(customer?.role==='customer','Inicia sesión como cliente',401);
  if(request.method==='GET'){
    await expire(db);
    const query=new URL(request.url).searchParams;
    if(query.has('delivery')) return delivery(db,env,customer,query.get('delivery'));
    const offset=Math.max(0,Math.min(100000,Number.parseInt(query.get('offset'),10)||0));
    const filter=query.get('type')==='topups'?'AND product_id IS NULL':query.get('type')==='purchases'?'AND product_id IS NOT NULL':'';
    const orders=await all(db,`SELECT id,name,quantity,currency,state,created,paid_at,deadline,CASE WHEN zeno_order=1 THEN 'zeno' WHEN binance_amount IS NOT NULL THEN 'binance' ELSE method END AS method,unit_amount,product_id
      FROM orders WHERE customer_id=? ${filter} AND COALESCE(paid_at,created)>unixepoch()-(CASE WHEN product_id IS NULL THEN 90 ELSE 35 END)*86400 ORDER BY created DESC,id LIMIT 30 OFFSET ?`,customer.customer_id,offset);
    return json({balance:customer.balance,orders});
  }
  const input=await body(request);
  if(input.action==='reportBinance'){
    requireThat(typeof input.tx==='string'&&/^[a-zA-Z0-9_-]{6,100}$/.test(input.tx),'Identificador de transacción inválido');
    const result=await run(db,`UPDATE orders SET binance_tx=? WHERE id=? AND customer_id=? AND binance_amount IS NOT NULL
      AND state='pending' AND deadline>unixepoch() AND NOT EXISTS(SELECT 1 FROM receipts WHERE provider='binance' AND tx=?)`,
      input.tx,input.id,customer.customer_id,input.tx);
    requireThat(result.meta.changes,'El pedido no está disponible o este pago ya fue aplicado',409);
    return json({ok:true});
  }
  if(input.action==='resume'){
    const order=await one(db,'SELECT * FROM orders WHERE id=? AND customer_id=?',input.id,customer.customer_id);
    requireThat(order,'Pedido no encontrado',404);
    return paymentLink(request,env,db,order);
  }
  requireThat(['checkout','checkoutCart'].includes(input.action),'Acción desconocida');
  return checkout(request,env,db,customer,input);
});
