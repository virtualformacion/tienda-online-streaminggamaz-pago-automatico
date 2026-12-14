import {all,body,handle,json,one,requireThat,run,session,vault} from './core.js';
import {readDeviceAlerts} from './device-alerts.js';
import {mailboxAccess} from './mailboxes.js';

const alertMaxAgeMs=10*60*1000;

const eligible=`SELECT i.id AS inventoryId,pr.name AS profile,p.name AS product,a.id AS accountId,a.encrypted_credentials AS credentials,
  CASE WHEN u.state='reading' AND u.until<=unixepoch() THEN 'available'
       ELSE coalesce(u.state,'available') END AS state
  FROM inventory i JOIN orders o ON o.id=i.order_id
  JOIN accounts a ON a.id=i.account_id JOIN products p ON p.id=i.product_id
  JOIN profiles pr ON pr.id=i.profile_id AND pr.account_id=a.id
  LEFT JOIN netflix_profile_alert_uses u ON u.order_id=o.id AND u.inventory_id=i.id
  WHERE o.id=? AND (? IS NULL OR o.customer_id=?) AND i.customer_id=o.customer_id
    AND o.state='paid' AND i.state='sold' AND i.expires_at>datetime('now')
    AND p.kind='profile'`;

export const profileAlerts=(context,connect)=>handle(context,async(request,env,db)=>{
  const url=new URL(request.url);
  const admin=url.searchParams.get('admin')==='1';
  const user=await session(request,db,admin?'admin':'customer');
  requireThat(user,'Sin autorización',403);
  const customer=admin?null:user.customer_id;
  if(request.method==='GET'){
    const profiles=await all(db,eligible+' ORDER BY pr.name,i.id',url.searchParams.get('order'),customer,customer);
    return json({profiles:profiles.map(({inventoryId,profile,product,state})=>({inventoryId,profile,product,state}))});
  }
  const input=await body(request);
  requireThat(input&&typeof input.orderId==='string'&&typeof input.inventoryId==='string','Perfil inválido');
  const {orderId,inventoryId}=input;
  const find=()=>one(db,eligible+' AND i.id=?',orderId,customer,customer,inventoryId);
  const profile=await find();
  requireThat(profile,'Perfil no disponible',404);
  if(admin){
    requireThat(input.action==='set'&&typeof input.enabled==='boolean','Acción no válida');
    const state=input.enabled?'available':'disabled';
    await run(db,`INSERT INTO netflix_profile_alert_uses(order_id,inventory_id,state) VALUES (?,?,?)
      ON CONFLICT(order_id,inventory_id) DO UPDATE SET state=excluded.state,claim=NULL,until=NULL`,orderId,inventoryId,state);
    return json({state});
  }
  requireThat(input.action==='read','Acción no válida');
  requireThat(profile.state==='available','La consulta de este perfil no está disponible.',409);
  const {email}=await vault(env,'decrypt',profile.credentials,profile.accountId);
  requireThat(typeof email==='string'&&email.trim(),'El perfil no tiene correo asociado.',422);
  const recipient=email.trim().toLowerCase();
  const mailboxes=await all(db,'SELECT * FROM store_mailboxes WHERE active=1 ORDER BY id');
  requireThat(mailboxes.length,'No hay buzones activos para consultar.',503);
  const claim=crypto.randomUUID();
  const reserved=await run(db,`INSERT INTO netflix_profile_alert_uses(order_id,inventory_id,state,claim,until)
    VALUES (?,?,'reading',?,unixepoch()+180)
    ON CONFLICT(order_id,inventory_id) DO UPDATE SET state='reading',claim=excluded.claim,until=excluded.until
    WHERE state='available' OR (state='reading' AND until<=unixepoch())`,orderId,inventoryId,claim);
  requireThat(reserved.meta.changes,'La consulta está en curso o ya se usó.',409);
  try{
    const startedAt=Date.now();
    const cutoff=startedAt-alertMaxAgeMs;
    let message=null;
    for(let offset=0;offset<mailboxes.length;offset+=3){
      const results=await Promise.allSettled(mailboxes.slice(offset,offset+3).map(async mailbox=>{
        const {config,credential}=await mailboxAccess(db,env,url,mailbox);
        return readDeviceAlerts(connect,{...config,folder:'INBOX'},credential,{recipient});
      }));
      requireThat(results.every(result=>result.status==='fulfilled'&&!result.value.unreadable),
        'No se pudieron revisar todos los buzones activos. Tu intento sigue disponible.',422);
      for(const {value:{messages}} of results){
        for(const current of messages){
          const time=current.receivedAt;
          if(!Number.isFinite(time)||time<cutoff||time>Date.now()) continue;
          if(!message||time>message.receivedAt) message=current;
        }
      }
    }
    if(!message) return json({message:null});
    requireThat(await find(),'Perfil no disponible',404);
    const consumed=await run(db,`UPDATE netflix_profile_alert_uses SET state='used',claim=NULL,until=NULL
      WHERE order_id=? AND inventory_id=? AND claim=? AND state='reading' AND until>unixepoch()`,orderId,inventoryId,claim);
    requireThat(consumed.meta.changes,'La consulta cambió. Actualiza tu historial.',409);
    return json({message});
  }finally{
    await run(db,`UPDATE netflix_profile_alert_uses SET state='available',claim=NULL,until=NULL
      WHERE order_id=? AND inventory_id=? AND claim=? AND state='reading'`,orderId,inventoryId,claim);
  }
});
