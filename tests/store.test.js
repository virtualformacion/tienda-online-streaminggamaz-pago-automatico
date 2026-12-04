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
