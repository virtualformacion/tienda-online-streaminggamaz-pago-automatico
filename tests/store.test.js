import test from 'node:test';
import assert from 'node:assert/strict';
import {database,dispatch,testEnv} from './local.js';
import {digest} from '../lib/core.js';
import {maintenance} from '../lib/maintenance.js';
import {reconcile,signedEvent} from '../functions/api/wompi.js';

const origin='https://gamaz.example';
const requestId=()=>crypto.randomUUID().replaceAll('-','');
const register={action:'register',name:'Cliente Prueba',email:'test@example.com',phone:'+573001234567',password:'un-password-original'};

function setup(){
  const {sql,db}=database();
  const env=testEnv(db);
  async function call(endpoint,data,cookie,country='CO',site=origin){
    const headers={'CF-Connecting-IP':'192.0.2.1',Origin:site};
    if(cookie) headers.Cookie=cookie;
    if(data) headers['Content-Type']='application/json';
    const response=await dispatch(new Request(origin+'/api/'+endpoint,{headers,body:data?JSON.stringify(data):undefined,method:data?'POST':'GET'}),env,country);
    return {status:response.status,data:await response.json(),cookie:response.headers.get('Set-Cookie')?.split(';')[0]};
  }
  return {sql,db,env,call};
}

test('registro, separación de roles, bloqueo, restablecimiento y revocación',async()=>{
  const {call,sql}=setup();
  const user=await call('auth',register);
  assert.equal(user.status,200);
  assert.equal((await call('inventory',null,user.cookie)).status,403);
  assert.equal((await call('customers',null,user.cookie)).status,403);
  const admin=await call('auth',{action:'admin',password:'demo-only-admin-password'});
  assert.equal((await call('store',null,admin.cookie)).status,401);
  const {id}=sql.prepare('SELECT id FROM customers').get();
  assert.equal((await call('customers',{action:'block',id},admin.cookie,'CO','https://wrong.example')).status,403);
  assert.equal((await call('customers',{action:'block',id},admin.cookie)).status,200);
  assert.equal((await call('auth',null,user.cookie)).status,401);
  assert.equal((await call('auth',{...register,action:'login'})).status,401);
  await call('customers',{action:'unblock',id},admin.cookie);
  const password='nueva-contrasena-larga';
  assert.equal((await call('customers',{action:'reset',id,password},admin.cookie)).status,200);
  const refreshed=await call('auth',{action:'login',email:register.email,password});
  assert.equal(refreshed.status,200);
  assert.equal((await call('customers',{action:'password',current:password,password:'una-contraseña-más-larga'},refreshed.cookie)).status,200);
  assert.equal((await call('auth',null,refreshed.cookie)).status,401);
  assert.equal((await call('customers',{action:'delete',id,confirmed:true},admin.cookie)).status,200);
  assert.equal(sql.prepare('SELECT deleted FROM customers').get().deleted,1);
});

test('país exclusivo de Cloudflare, ocho productos, roles y tasa congelada',async()=>{
  const {call,sql}=setup();
  assert.equal((await call('catalog')).data.length,8);
  assert.equal((await call('region?country=CO',null,null,null)).data.country,null);
  assert.equal((await call('region',null,null,'T1')).data.currency,null);
  assert.equal((await call('region')).data.currency,'COP');
  assert.equal((await call('region',null,null,'PE')).data.currency,'USD');
  const user=await call('auth',register);
  const admin=await call('auth',{action:'admin',password:'demo-only-admin-password'});
  sql.exec("UPDATE settings SET sales=1,rate=4000,rate_at=unixepoch(),rate_source='https://example.org'; UPDATE products SET approved=1 WHERE id='0'; UPDATE customers SET balance=20000");
  const item={action:'add',productId:'0',service:'netflix',email:'inventory@example.com',password:'private-value',authorized:true,profiles:[{name:'Perfil 1',pin:'0012'}]};
  const added=await call('inventory',item,admin.cookie);
  assert.equal(added.status,200);
  assert.equal((await call('inventory',item,admin.cookie)).status,409);
  assert.doesNotMatch(JSON.stringify((await call('inventory',null,admin.cookie)).data),/private-value/);
  assert.doesNotMatch(sql.prepare('SELECT encrypted_credentials FROM accounts').get().encrypted_credentials,/private-value/);
  assert.equal((await call('inventory?id='+added.data.id,null,admin.cookie)).data.profiles[0].pin,'0012');
  const payment={action:'checkout',requestId:requestId(),method:'balance',productId:'0',quantity:1};
  assert.equal((await call('store',payment,user.cookie,null)).status,409);
  const [first,second]=await Promise.all([call('store',payment,user.cookie,'PE'),call('store',{...payment,requestId:requestId()},user.cookie,'PE')]);
  assert.deepEqual([first.status,second.status].sort(),[200,409]);
  const paid=first.status===200?first:second;
  const row=sql.prepare('SELECT * FROM orders').get();
  assert.equal(row.rate,4000);
  assert.equal(row.unit_amount,275);
  assert.equal(sql.prepare('SELECT balance FROM customers').get().balance,9000);
  assert.equal((await call('store?delivery='+paid.data.id,null,user.cookie)).data.items[0].password,'private-value');
  const other=await call('auth',{...register,email:'other@example.com'});
  assert.equal((await call('store?delivery='+paid.data.id,null,other.cookie)).status,404);
  sql.exec("UPDATE orders SET paid_at=unixepoch()-36*86400");
  assert.equal((await call('store',null,user.cookie)).data.orders.length,0);
  assert.equal((await call('store?delivery='+paid.data.id,null,user.cookie)).status,404);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM inventory WHERE state='sold'").get().n,1);
});

test('reserva vigente, pago duplicado, tardío, declinado y devolución',async()=>{
  const {call,sql,db}=setup();
  const user=await call('auth',register);
  const admin=await call('auth',{action:'admin',password:'demo-only-admin-password'});
  sql.exec('UPDATE settings SET sales=1,wompi=1');
  async function order(){
    const id=requestId();
    const result=await call('store',{action:'checkout',requestId:id,method:'wompi',amount:3210},user.cookie);
    assert.equal(result.status,200);
    assert.match(result.data.redirect,/^https:\/\/checkout\.wompi\.co/);
    return sql.prepare('SELECT * FROM orders WHERE id=?').get(id);
  }
  const paid=await order();
  const tx={id:'pay-1',status:'APPROVED',amount_in_cents:321000,currency:'COP'};
  await reconcile(db,paid,tx);
  await reconcile(db,paid,tx);
  assert.equal(sql.prepare('SELECT balance FROM customers').get().balance,3210);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM ledger').get().n,1);
  const late=await order();
  sql.prepare('UPDATE orders SET deadline=unixepoch()-1 WHERE id=?').run(late.id);
  await maintenance(db);
  await reconcile(db,late,tx);
  assert.equal(sql.prepare('SELECT state FROM orders WHERE id=?').get(late.id).state,'expired');
  await reconcile(db,late,{...tx,id:'pay-2'});
  assert.equal(sql.prepare('SELECT state FROM orders WHERE id=?').get(late.id).state,'review');
  const failed=await order();
  await reconcile(db,failed,{...tx,id:'pay-3',status:'DECLINED'});
  assert.equal(sql.prepare('SELECT state FROM orders WHERE id=?').get(failed.id).state,'failed');
  assert.equal((await call('operations',{action:'refund',id:paid.id,reference:'refund-test-1',confirmed:true},admin.cookie)).status,200);
  assert.equal((await call('operations',{action:'refund',id:paid.id,reference:'refund-test-1',confirmed:true},admin.cookie)).status,409);
  assert.equal(sql.prepare('SELECT balance FROM customers').get().balance,0);
});

test('firma Wompi y webhook consulta origen antes de acreditar',async(t)=>{
  const {call,sql}=setup();
  const user=await call('auth',register);
  sql.exec('UPDATE settings SET sales=1,wompi=1');
  const id=requestId(), timestamp=1700000000;
  await call('store',{action:'checkout',requestId:id,method:'wompi',amount:4000},user.cookie);
  const tx={id:'provider-001',reference:id,status:'APPROVED',amount_in_cents:400000,currency:'COP'};
  const event={event:'transaction.updated',timestamp,data:{transaction:tx},signature:{
    properties:['transaction.id','transaction.status','transaction.amount_in_cents'],
    checksum:await digest(tx.id+tx.status+tx.amount_in_cents+timestamp+'local-only-events')
  }};
  assert.equal(await signedEvent(event,'local-only-events'),true);
  assert.equal(await signedEvent(event,'wrong'),false);
  const mock=t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,'https://sandbox.wompi.co/v1/transactions/provider-001');
    return Response.json({data:tx});
  });
  assert.equal((await call('wompi',{...event,signature:{...event.signature,checksum:'f'.repeat(64)}})).status,401);
  assert.equal(mock.mock.callCount(),0);
  assert.equal((await call('wompi',event)).status,200);
  assert.equal(mock.mock.callCount(),1);
  assert.equal(sql.prepare('SELECT balance FROM customers').get().balance,4000);
});

test('combo reserva los tres componentes o revierte todo y deja existencias intactas',async()=>{
  const {call,sql,db}=setup();
  const user=await call('auth',register);
  const admin=await call('auth',{action:'admin',password:'demo-only-admin-password'});
  sql.exec("UPDATE settings SET sales=1,wompi=1; UPDATE products SET price_cop=25000,approved=1 WHERE id='6'");
  const order={action:'checkout',requestId:requestId(),method:'wompi',productId:'6',quantity:1};
  for(const id of ['1','3']){
    const result=await call('inventory',{action:'add',productId:id,email:'bundle-'+id+'@example.com',password:'private-'+id,profiles:[{name:'P1',pin:'01'}],authorized:true},admin.cookie);
    assert.equal(result.status,200);
  }
  assert.equal((await call('store',order,user.cookie)).status,409);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM inventory WHERE state='available'").get().n,2);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM orders').get().n,0);
  assert.equal((await call('inventory',{action:'add',productId:'5',email:'bundle-5@example.com',password:'private-5',profiles:[{name:'P1',pin:'01'}],authorized:true},admin.cookie)).status,200);
  assert.equal((await call('catalog')).data.find(p=>p.id==='6').stock,1);
  assert.equal((await call('store',order,user.cookie)).status,200);
  assert.equal((await call('store',order,user.cookie)).status,200);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM inventory WHERE state='reserved'").get().n,3);
  sql.exec("UPDATE orders SET deadline=unixepoch()-1");
  await maintenance(db);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM inventory WHERE state='available'").get().n,3);
});

test('Binance personal sólo consulta como administrador y filtra por receptor',async(t)=>{
  const {call,env}=setup();
  Object.assign(env,{BINANCE_API_KEY:'local-api-key',BINANCE_API_SECRET:'local-secret',BINANCE_RECEIVER_UID:'123456'});
  const user=await call('auth',register);
  const admin=await call('auth',{action:'admin',password:'demo-only-admin-password'});
  const mock=t.mock.method(globalThis,'fetch',async(url,options)=>{
    const request=new URL(url);
    assert.equal(request.origin,'https://api.binance.com');
    assert.equal(request.pathname,'/sapi/v1/pay/transactions');
    assert.equal(options.headers['X-MBX-APIKEY'],'local-api-key');
    const signature=request.searchParams.get('signature');
    request.searchParams.delete('signature');
    const {createHmac}=await import('node:crypto');
    assert.equal(signature,createHmac('sha256','local-secret').update(request.searchParams.toString()).digest('hex'));
    const row={orderType:'C2C',transactionId:'incoming',transactionTime:1720000000000,amount:'2.500',currency:'USDT'};
    return Response.json({code:'000000',data:[
      {...row,receiverInfo:{binanceId:'123456',email:'private@example.com'}},
      {...row,transactionId:'outgoing',receiverInfo:{binanceId:'99999'}},
      {...row,transactionId:'refund',orderType:'PAY_REFUND',receiverInfo:{binanceId:'123456'}}
    ]});
  });
  assert.equal((await call('binance-history',{},user.cookie)).status,403);
  const result=await call('binance-history',{},admin.cookie);
  assert.equal(result.status,200);
  assert.deepEqual(result.data.payments,[{id:'incoming',time:1720000000000,amount:'2.500',currency:'USDT',type:'C2C'}]);
  assert.equal((await call('binance-history',{},admin.cookie)).status,429);
  assert.equal(mock.mock.callCount(),1);
});

test('separar medios y tasa mantiene Wompi en Colombia y permite eliminar sólo productos sin dependencias',async()=>{
  const {call}=setup();
  const admin=(await call('auth',{action:'admin',password:'demo-only-admin-password'})).cookie;
  assert.equal((await call('operations',{action:'paymentSettings',sales:true,wompi:true},admin)).status,200);
  assert.equal((await call('operations',{action:'exchangeSettings',rate:''},admin)).status,200);
  assert.deepEqual((await call('region')).data.methods,['wompi']);
  assert.deepEqual((await call('region',null,null,'PE')).data.methods,[]);
  const products=(await call('catalog?admin=1',null,admin)).data;
  const seed=products.find(product=>product.id==='0');
  const id=crypto.randomUUID();
  assert.equal((await call('catalog',{...seed,id,active:true,approved:true},admin)).status,200);
  assert.equal((await call('catalog',{action:'delete',id},admin)).status,200);
  assert.equal((await call('catalog',{action:'delete',id:'6'},admin)).status,409);
});


test('Zeno crea un checkout único por pedido y acredita solo con confirmación firmada',async t=>{
  const {call,env,sql}=setup();
  const {createHmac}=await import('node:crypto');
  const secret=Buffer.alloc(32,17);
  Object.assign(env,{ZENO_API_KEY:'sk_local',ZENO_WEBHOOK_SECRET:'whsec_'+secret.toString('base64'),ZENO_BINANCE_READY:'true'});
  const admin=(await call('auth',{action:'admin',password:'demo-only-admin-password'})).cookie;
  const customer=(await call('auth',register)).cookie;
  assert.equal((await call('operations',{action:'paymentSettings',sales:true,wompi:false},admin)).status,200);
  assert.deepEqual((await call('region',null,null,'CO')).data.methods,['wompi','binance']);
  assert.deepEqual((await call('region',null,null,'PE')).data.methods,['binance']);
  const checkouts=new Map();
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(new URL(url).origin,'https://api.zenobank.io');
    if(options.method==='POST'){
      const data=JSON.parse(options.body);
      assert.equal(options.headers['X-API-Key'],'sk_local');
      assert.equal(data.priceCurrency,'COP');
      assert.equal(data.priceAmount,'8000.00');
      const id='ch_mock'+(checkouts.size+1);
      const result={...data,id,checkoutUrl:'https://pay.zenobank.io/'+id,status:'OPEN',paidAmount:'0'};
      checkouts.set(id,result);
      return Response.json(result);
    }
    return Response.json(checkouts.get(url.split('/').pop()));
  });
  const id=requestId();
  const purchase={action:'checkout',method:'binance',requestId:id,amount:8000};
  const first=await call('store',purchase,customer);
  assert.equal(first.status,200);
  assert.equal((await call('store',purchase,customer)).data.redirect,first.data.redirect);
  assert.equal(checkouts.size,1);
  const other=await call('store',{...purchase,requestId:requestId()},customer);
  assert.notEqual(other.data.redirect,first.data.redirect);
  const firstCheckout=checkouts.get('ch_mock1');
  assert.equal(firstCheckout.orderId,id);
  firstCheckout.status='COMPLETED';
  firstCheckout.paidAmount='8000.00';
  async function notify(data,valid=true){
    const raw=JSON.stringify({type:'checkout.completed',data});
    const id='msg_testwebhook',timestamp=String(Math.floor(Date.now()/1000));
    const signature=createHmac('sha256',valid?secret:Buffer.alloc(32)).update(id+'.'+timestamp+'.'+raw).digest('base64');
    return dispatch(new Request(origin+'/api/zeno',{method:'POST',body:raw,headers:{
      'svix-id':id,'svix-timestamp':timestamp,'svix-signature':'v1,'+signature
    }}),env,'CO');
  }
  assert.equal((await notify(firstCheckout,false)).status,401);
  assert.equal((await notify({...firstCheckout,id:'ch_mock2'})).status,409);
  assert.equal((await call('store',null,customer)).data.balance,0);
  assert.equal((await notify(firstCheckout)).status,200);
  assert.equal((await notify(firstCheckout)).status,200);
  assert.equal((await call('store',null,customer)).data.balance,8000);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM receipts WHERE provider='zeno'").get().n,1);
  assert.equal(sql.prepare("SELECT state FROM orders WHERE zeno_checkout_id='ch_mock2'").get().state,'pending');
  sql.exec("UPDATE products SET price_cop=8000,active=1,approved=1 WHERE id='0'");
  const inventory=await call('inventory',{action:'add',productId:'0',email:'zeno-delivery@example.com',password:'test-password',
    profiles:[{name:'Cliente',pin:'0134'}],authorized:true},admin);
  assert.equal(inventory.status,200);
  const productOrder=await call('store',{...purchase,requestId:requestId(),productId:'0',quantity:1},customer);
  assert.equal(productOrder.status,200);
  const productCheckout=checkouts.get('ch_mock3');
  assert.equal(productCheckout.items[0].quantity,1);
  productCheckout.status='PARTIALLY_PAID';
  productCheckout.paidAmount='1000.00';
  assert.equal((await notify(productCheckout)).status,200);
  assert.equal((await call('store?delivery='+productOrder.data.id,null,customer)).status,404);
  assert.equal((await call('store',null,customer)).data.balance,8000);

  const repurchase=await call('store',{...purchase,requestId:requestId(),productId:'0',quantity:1},customer);
  assert.equal(repurchase.status,200);
  const paidCheckout=checkouts.get('ch_mock4');
  paidCheckout.status='COMPLETED';
  paidCheckout.paidAmount='8000.00';
  assert.equal((await notify(paidCheckout)).status,200);
  const delivered=await call('store?delivery='+repurchase.data.id,null,customer);
  assert.equal(delivered.status,200);
  assert.equal(delivered.data.items[0].profiles[0].pin,'0134');
  await stockCart(call,sql,admin);
  const cartId=requestId();
  const cart=await call('store',{action:'checkoutCart',method:'binance',requestId:cartId,
    currency:'COP',quotedTotal:800000,items:[{id:'6',quantity:1},{id:'1',quantity:1}]},customer);
  assert.equal(cart.status,200,JSON.stringify(cart.data));
  const cartCheckout=checkouts.get('ch_mock5');
  assert.equal(cartCheckout.orderId,cartId);
  assert.equal(cartCheckout.items.length,1);
  assert.equal(cartCheckout.items[0].unitPrice,'8000.00');
  assert.equal((await call('store?delivery='+cartId,null,customer)).status,404);
  cartCheckout.status='COMPLETED';
  cartCheckout.paidAmount='8000.00';
  assert.equal((await notify(cartCheckout)).status,200);
  assert.equal((await notify(cartCheckout)).status,200);
  assert.equal((await call('store?delivery='+cartId,null,customer)).data.items.length,4);
  assert.equal((await call('store',null,customer)).data.balance,8000);


});

test('reactivar inventario retirado permite corregir credenciales y no duplica el perfil',async()=>{
  const {call,sql}=setup();
  const admin=(await call('auth',{action:'admin',password:'demo-only-admin-password'})).cookie;
  const input={action:'add',productId:'1',email:'recovery@example.com',password:'primera-clave',
    profiles:[{name:'1',pin:'1111'}],authorized:true};
  const initial=await call('inventory',{...input,portalSubjectPreferences:['Aviso de prueba','Aviso de prueba']},admin);
  const original=await call('inventory?id='+initial.data.id,null,admin);
  assert.deepEqual(original.data.portalSubjectPreferences,['Aviso de prueba']);
  assert.equal(initial.status,200);
  assert.equal((await call('inventory',{...input,password:'otra-clave'},admin)).status,409);
  assert.equal((await call('inventory',{action:'delete',id:initial.data.id},admin)).status,200);
  const restored=await call('inventory',{...input,password:'clave-corregida',profiles:[{name:'1',pin:'2222'}]},admin);
  assert.equal(restored.status,200);
  assert.equal(restored.data.id,initial.data.id);
  const saved=await call('inventory?id='+restored.data.id,null,admin);
  assert.equal(saved.data.password,'clave-corregida');
  assert.equal(saved.data.portalSubjectPreferences,null);
  assert.equal(saved.data.profiles[0].pin,'2222');
  assert.equal(sql.prepare('SELECT count(*) AS n FROM inventory').get().n,1);
});

test('cliente y administración mantienen sesiones independientes en el mismo navegador',async()=>{
  const {call}=setup();
  const client=(await call('auth?role=customer',register)).cookie;
  const admin=(await call('auth?role=admin',{action:'admin',password:'demo-only-admin-password'},client)).cookie;
  assert.match(client,/^__Host-gamaz-customer=/);
  assert.match(admin,/^__Host-gamaz-admin=/);
  const cookies=admin+'; '+client;
  assert.equal((await call('auth?role=customer',null,cookies)).data.role,'customer');
  assert.equal((await call('auth?role=admin',null,cookies)).data.role,'admin');
  assert.equal((await call('store',null,cookies)).status,200);
  assert.equal((await call('inventory',null,cookies)).status,200);
  assert.equal((await call('auth?role=admin',{action:'logout'},cookies)).status,200);
  assert.equal((await call('auth?role=admin',null,cookies)).status,401);
  assert.equal((await call('auth?role=customer',null,cookies)).status,200);
});

test('el catálogo distingue reservas pendientes y recupera existencias vencidas al consultarlo',async()=>{
  const {call,sql}=setup();
  const admin=(await call('auth',{action:'admin',password:'demo-only-admin-password'})).cookie;
  const customer=(await call('auth',register)).cookie;
  await call('operations',{action:'paymentSettings',sales:true,wompi:true},admin);
  sql.exec("UPDATE products SET price_cop=8000,approved=1 WHERE id='1'");
  assert.equal((await call('inventory',{action:'add',productId:'1',email:'reservation@example.com',
    password:'test-password',profiles:[{name:'Uno',pin:'1234'}],authorized:true},admin)).status,200);
  async function counts(){
    const {data}=await call('catalog');
    const product=data.find(p=>p.id==='1');
    return [product.stock,product.reserved];
  }
  assert.deepEqual(await counts(),[1,0]);
  const id=requestId();
  assert.equal((await call('store',{action:'checkout',method:'wompi',productId:'1',quantity:1,requestId:id},customer)).status,200);
  assert.deepEqual(await counts(),[0,1]);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM inventory WHERE state='sold'").get().n,0);
  sql.prepare('UPDATE orders SET deadline=unixepoch()-1 WHERE id=?').run(id);
  assert.deepEqual(await counts(),[1,0]);
  assert.equal(sql.prepare('SELECT state FROM orders WHERE id=?').get(id).state,'expired');
});

test('administración puede buscar clientes y ver compras y servicios activos sin exponer credenciales',async()=>{
  const {call,sql}=setup();
  const admin=(await call('auth',{action:'admin',password:'demo-only-admin-password'})).cookie;
  const client=(await call('auth',{...register,name:'Ángela Muñoz',email:'angela@example.com',phone:'+573201001234'})).cookie;
  for(const term of ['angela munoz','angela@example.com','320 100-1234']){
    const result=await call('customers?q='+encodeURIComponent(term),null,admin);
    assert.equal(result.status,200);
    assert.equal(result.data.customers.length,1);
  }
  assert.equal((await call('customers?q=otro',null,admin)).data.customers.length,0);
  const id=sql.prepare('SELECT id FROM customers').get().id;
  await call('operations',{action:'paymentSettings',sales:true,wompi:false},admin);
  sql.exec("UPDATE products SET price_cop=8000,approved=1 WHERE id='1'; UPDATE customers SET balance=10000");
  const item=await call('inventory',{action:'add',productId:'1',email:'stock-admin@example.com',password:'hidden-inventory-secret',
    profiles:[{name:'Perfil 1',pin:'1234'}],authorized:true},admin);
  assert.equal(item.status,200);
  const paid=await call('store',{action:'checkout',method:'balance',productId:'1',quantity:1,requestId:requestId()},client);
  assert.equal(paid.status,200);
  assert.equal((await call('customers?id='+id,null,client)).status,403);
  const history=await call('customers?id='+id,null,admin);
  const request={action:'history',id,offset:0};
  assert.deepEqual((await call('customers',request,admin)).data,history.data);
  assert.equal((await call('customers',request,client)).status,403);
  assert.deepEqual((await call('customers',{...request,offset:30},admin)).data,{orders:[],services:[]});

  assert.equal(history.data.orders[0].id,paid.data.id);
  assert.equal(history.data.services[0].profile,'Perfil 1');
  assert.doesNotMatch(JSON.stringify(history.data),/hidden-inventory-secret|password_hash|stock-admin@example/);
  const salePath='operations?sale='+paid.data.id;
  assert.equal((await call(salePath,null,client)).status,403);
  const detail=await call(salePath,null,admin);
  assert.equal(detail.status,200);
  assert.equal(detail.data.sale.email,'angela@example.com');
  assert.equal(detail.data.items[0].profile,'Perfil 1');
  assert.equal(detail.data.items[0].active,1);
  assert.doesNotMatch(JSON.stringify(detail.data),/hidden-inventory-secret|password_hash|stock-admin@example/);
});

test('mantenimiento elimina compras cerradas, conserva pagos duplicados y respeta 90 días de saldo',async()=>{
  const {db,sql,call}=setup();
  await call('auth',register);
  const buyer=sql.prepare('SELECT id FROM customers').get().id;
  const insert=sql.prepare(`INSERT INTO orders(id,customer_id,product_id,name,quantity,unit_amount,cop,currency,days,warranty,delivery,method,state,created,deadline,paid_at)
    VALUES(?,?,?,'Prueba',1,1,1,'COP',0,'','','wompi',?,unixepoch()-?*86400,unixepoch()-1,CASE WHEN ?='paid' THEN unixepoch()-?*86400 END)`);
  for(const [id,product,state,days] of [['expired','1','expired',36],['sale','1','paid',36],
      ['recent','1','paid',34],['review','1','review',95],['topup',null,'paid',89],['old-topup',null,'paid',91]]){
    insert.run(id,buyer,null,state,days,state,days);
    sql.prepare('UPDATE orders SET product_id=? WHERE id=?').run(product,id);
  }
  sql.exec(`INSERT INTO receipts VALUES('wompi','paid-reference','sale',1,'COP','APPROVED');
    UPDATE customers SET balance=5000;
    INSERT INTO ledger(customer_id,order_id,cop,reason,created) SELECT id,'sale',-1,'compra',unixepoch()-36*86400 FROM customers;
    INSERT INTO ledger(customer_id,order_id,cop,reason,created) SELECT id,'old-topup',1,'recarga',unixepoch()-91*86400 FROM customers;`);
  await maintenance(db);
  await maintenance(db);
  assert.deepEqual(sql.prepare('SELECT id FROM orders ORDER BY id').all().map(row=>row.id),['recent','review','topup']);
  assert.equal(sql.prepare('SELECT balance FROM customers').get().balance,5000);
  assert.equal(sql.prepare('SELECT archived_order_id FROM ledger').get().archived_order_id,'sale');
  assert.throws(()=>sql.exec("INSERT INTO receipts VALUES('wompi','paid-reference','recent',1,'COP','APPROVED')"),/already processed/);
  assert.throws(()=>insert.run('sale',buyer,'1','paid',36,'paid',36),/already processed/);
});

test('carrito reserva varios servicios, cobra una vez y respeta moneda y vigencia',async()=>{
  const {call,sql}=setup();
  const user=(await call('auth',register)).cookie;
  const admin=(await call('auth',{action:'admin',password:'demo-only-admin-password'})).cookie;
  sql.exec("UPDATE settings SET sales=1,rate=4000,rate_at=unixepoch(); UPDATE products SET active=1,approved=1,price_cop=4000,days=30 WHERE id IN ('1','3'); UPDATE products SET days=14 WHERE id='3'; UPDATE customers SET balance=20000");
  for(const id of ['1','3']){
    const item=await call('inventory',{action:'add',productId:id,email:id+'@example.com',password:'clave-prueba',profiles:[{name:'Perfil 1',pin:'1234'}],authorized:true},admin);
    assert.equal(item.status,200);
  }
  const input={action:'checkoutCart',method:'balance',requestId:requestId(),currency:'USD',
    quotedTotal:200,items:[{id:'1',quantity:1},{id:'3',quantity:1}]};
  const unavailable=await call('store',{...input,quotedTotal:300,items:[{id:'1',quantity:2},{id:'3',quantity:1}]},user,'US');
  assert.equal(unavailable.status,409);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM inventory WHERE state='available'").get().n,2);
  assert.equal((await call('store',input,user,'CO')).status,409);
  const paid=await call('store',input,user,'US');
  assert.equal(paid.status,200,JSON.stringify(paid.data));
  assert.equal(paid.data.state,'paid');
  assert.equal((await call('store',input,user,'US')).status,200);
  assert.equal(sql.prepare('SELECT balance FROM customers').get().balance,12000);
  const order=sql.prepare('SELECT currency,unit_amount,quantity FROM orders WHERE id=?').get(input.requestId);
  assert.deepEqual({...order},{currency:'USD',unit_amount:200,quantity:1});
  assert.deepEqual(sql.prepare("SELECT cart_days FROM inventory ORDER BY product_id").all().map(row=>row.cart_days),[30,14]);
  assert.equal((await call('store?delivery='+input.requestId,null,user)).data.items.length,2);
});

async function stockCart(call,sql,admin){
  sql.exec("UPDATE products SET active=1,approved=1,price_cop=4000 WHERE id IN ('1','3','5','6')");
  for(const [id,count] of [['1',2],['3',1],['5',1]]){
    for(let item=0;item<count;item++){
      const added=await call('inventory',{action:'add',productId:id,email:id+'-'+item+'@example.com',
        password:'clave-prueba',profiles:[{name:'Perfil 1',pin:'1234'}],authorized:true},admin);
      assert.equal(added.status,200);
    }
  }
}

test('Wompi recibe un único total por carrito y entrega el combo y el perfil tras aprobar',async()=>{
  const {call,sql,db}=setup();
  const customer=(await call('auth',register)).cookie;
  const admin=(await call('auth',{action:'admin',password:'demo-only-admin-password'})).cookie;
  sql.exec('UPDATE settings SET sales=1,wompi=1');
  await stockCart(call,sql,admin);
  const id=requestId();
  const input={action:'checkoutCart',method:'wompi',requestId:id,currency:'COP',
    quotedTotal:800000,items:[{id:'6',quantity:1},{id:'1',quantity:1}]};
  const checkout=await call('store',input,customer);
  assert.equal(checkout.status,200,JSON.stringify(checkout.data));
  const redirect=new URL(checkout.data.redirect);
  assert.equal(redirect.searchParams.get('amount-in-cents'),'800000');
  assert.equal(redirect.searchParams.get('reference'),id);
  assert.equal((await call('store?delivery='+id,null,customer)).status,404);
  const order=sql.prepare('SELECT * FROM orders WHERE id=?').get(id);
  const payment={id:'cart-wompi',status:'APPROVED',amount_in_cents:800000,currency:'COP'};
  await reconcile(db,order,payment);
  await reconcile(db,order,payment);
  assert.equal((await call('store?delivery='+id,null,customer)).data.items.length,4);
  assert.equal((await call('store',null,customer)).data.balance,0);
});
