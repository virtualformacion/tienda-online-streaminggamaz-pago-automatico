import {readDeviceAlerts} from './device-alerts.js';
import {publicClient,publicRequest,publicToken,publicError} from './microsoft-public-client.js';
import {all,body,digest,handle,json,one,requireThat,run,session,vault} from './core.js';
import {connectionConfig,mailboxPassword,PROVIDERS} from './mail-providers.js';
import {ImapClient} from './imap-protocol.js';

const authority='https://login.microsoftonline.com/common/oauth2/v2.0/';
const scope='https://outlook.office.com/IMAP.AccessAsUser.All offline_access';
const fields='id,email,config,active';
const tokenId=()=>crypto.randomUUID().replaceAll('-','');
function microsoft(env,url){
  const redirect=env.MICROSOFT_REDIRECT_URI;
  requireThat(env.MICROSOFT_CLIENT_ID&&env.MICROSOFT_CLIENT_SECRET&&redirect===url.origin+'/api/mailboxes'&&url.protocol==='https:',
    'Configura las tres variables de Microsoft y abre el panel desde el dominio registrado.',503);
  return {client_id:env.MICROSOFT_CLIENT_ID,client_secret:env.MICROSOFT_CLIENT_SECRET,redirect_uri:redirect};
}
async function exchange(settings,data){
  let result;
  try{
    const response=await fetch(authority+'token',{method:'POST',body:new URLSearchParams({...settings,...data,scope}),signal:AbortSignal.timeout(12000)});
    if(response.ok) result=await response.json();
  }catch{}
  requireThat(typeof result?.access_token==='string','Microsoft no autorizó el acceso. Revisa la aplicación o vuelve a conectar el buzón.',400);
  return {accessToken:result.access_token,refreshToken:result.refresh_token,expires:Date.now()+1000*(Number(result.expires_in)||3600)};
}
function configuration(input){
  const email=String(input.email||'').trim().toLowerCase();
  const name=String(input.name||'').trim();
  const folder=String(input.folder||'').trim()||'INBOX';
  requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=254,'Correo inválido');
  requireThat(name.length>=1&&name.length<=100,'Escribe un nombre de hasta 100 caracteres');
  requireThat(folder.length<=150&&!/[\r\n\0]/.test(folder),'Carpeta inválida');
  return {email,name,folder,...connectionConfig({...input,email})};
}
async function probe(connect,config,credential){
  const client=new ImapClient(connect,{sessionTimeout:12000,timeout:8000});
  try{
    await client.open(config.email,credential,config);
    await client.select(config.folder);
  }catch{
    requireThat(false,'No se pudo abrir el buzón. Revisa acceso IMAP, servidor, carpeta y credenciales.',422);
  }finally{await client.close();}
}
async function save(db,env,id,config,credential,active,previous){
  const encrypted=await vault(env,'encrypt',credential,id);
  try{
    if(!previous){
      await run(db,'INSERT INTO store_mailboxes (id,email,config,secret,active) VALUES (?,?,?,?,?)',
        id,config.email,JSON.stringify(config),encrypted,active);
      return;
    }
    const result=await run(db,'UPDATE store_mailboxes SET email=?,config=?,secret=?,active=? WHERE id=? AND secret=?',
      config.email,JSON.stringify(config),encrypted,active,id,previous.secret);
    requireThat(result.meta.changes,'El buzón cambió. Recarga e intenta nuevamente.',409);
  }catch(error){
    if(error.status) throw error;
    if(/unique/i.test(error.message)) requireThat(false,'Ese correo ya está registrado.',409);
    throw error;
  }
}
const returnToPanel=(message,error=false)=>new Response(null,{status:303,headers:{
  Location:'/panel-admin.html#buzones?'+new URLSearchParams({[error?'error':'ok']:message}),
  'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
  'Set-Cookie':'__Host-gamaz-mailbox=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax'
}});
async function device(request,env,db,admin,input,connect){
  const owner='device:'+admin.token_hash;
  if(input.action==='deviceCancel'){
    await run(db,'DELETE FROM store_mailbox_oauth WHERE state=? AND session_hash=?',input.flowId,owner);
    return json({ok:true});
  }
  if(input.action==='deviceStart'){
    requireThat(input.confirmed===true,'Confirma la autorización de tu propio buzón con el cliente indicado.');
    const config=configuration(input);
    requireThat(config.auth==='oauth2','Elige Hotmail / Outlook.');
    const old=input.id?await one(db,'SELECT * FROM store_mailboxes WHERE id=?',input.id):null;
    requireThat(!input.id||old,'Buzón no encontrado',404);
    const client=publicClient(env);
    const {response,data}=await publicRequest(client,'devicecode',{scope});
    if(!response.ok) throw publicError(data);
    let verification;
    try{verification=new URL(data.verification_uri);}catch{}
    requireThat(verification?.protocol==='https:'&&['microsoft.com','www.microsoft.com','login.microsoftonline.com','login.live.com'].includes(verification.hostname)
      &&!verification.username&&!verification.password&&typeof data.device_code==='string'&&typeof data.user_code==='string',
      'Microsoft devolvió una solicitud inválida.',502);
    const interval=Math.max(5,Number(data.interval)||5);
    const lifetime=Math.min(900,Math.max(1,Number(data.expires_in)||900));
    const flowId=tokenId();
    const payload={client,config,id:old?.id||tokenId(),previous:old?{secret:old.secret}:null,
      active:old?.active??1,deviceCode:data.device_code,interval};
    const encrypted=await vault(env,'encrypt',payload,flowId);
    await db.batch([
      db.prepare('DELETE FROM store_mailbox_oauth WHERE expires<=unixepoch() OR session_hash=?').bind(owner),
      db.prepare('INSERT INTO store_mailbox_oauth VALUES (?,?,?,unixepoch()+?)').bind(
        flowId,owner,JSON.stringify({encrypted,next:Date.now()+interval*1000}),lifetime)
    ]);
    return json({flowId,userCode:data.user_code,verificationUri:verification.href,interval});
  }
  const flow=await one(db,'SELECT payload FROM store_mailbox_oauth WHERE state=? AND session_hash=? AND expires>unixepoch()',input.flowId,owner);
  requireThat(flow,'La autorización venció. Genera un nuevo código.',410);
  const {encrypted,next}=JSON.parse(flow.payload);
  if(next>Date.now()) return json({pending:true,interval:Math.ceil((next-Date.now())/1000)},202);
  const pending=await vault(env,'decrypt',encrypted,input.flowId);
  const reserved=JSON.stringify({encrypted,next:Date.now()+Math.max(35,pending.interval)*1000});
  const claim=await run(db,'UPDATE store_mailbox_oauth SET payload=? WHERE state=? AND session_hash=? AND payload=?',
    reserved,input.flowId,owner,flow.payload);
  if(!claim.meta.changes) return json({pending:true,interval:pending.interval},202);
  const {response,data}=await publicRequest(pending.client,'token',{
    grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:pending.deviceCode
  });
  if(!response.ok&&['authorization_pending','slow_down'].includes(data.error)){
    if(data.error==='slow_down') pending.interval+=5;
    const updated=await vault(env,'encrypt',pending,input.flowId);
    await run(db,'UPDATE store_mailbox_oauth SET payload=? WHERE state=? AND session_hash=? AND payload=?',
      JSON.stringify({encrypted:updated,next:Date.now()+pending.interval*1000}),input.flowId,owner,reserved);
    return json({pending:true,interval:pending.interval},202);
  }
  if(!response.ok){
    await run(db,'DELETE FROM store_mailbox_oauth WHERE state=? AND session_hash=?',input.flowId,owner);
    throw publicError(data);
  }
  const credential=publicToken(data,pending.client);
  requireThat(credential.refreshToken,'Microsoft no concedió acceso renovable.');
  await probe(connect,pending.config,credential);
  const finished=await run(db,'DELETE FROM store_mailbox_oauth WHERE state=? AND session_hash=? AND payload=?',input.flowId,owner,reserved);
  requireThat(finished.meta.changes,'La autorización fue cancelada o reemplazada.',409);
  await save(db,env,pending.id,pending.config,credential,pending.active,pending.previous);
  return json({ok:true});
}

export async function mailboxAccess(db,env,url,record){
  const config=JSON.parse(record.config);
  let credential=await vault(env,'decrypt',record.secret,record.id);
  if(config.auth==='oauth2'&&(credential.expiresAt??credential.expires)<Date.now()+120000){
    const parameters={grant_type:'refresh_token',refresh_token:credential.refreshToken};
    let renewed;
    if(credential.kind==='device'){
      const {response,data}=await publicRequest(credential,'token',{...parameters,scope});
      if(!response.ok) throw publicError(data);
      renewed=publicToken(data,credential);
    }else renewed=await exchange(microsoft(env,url),parameters);
    credential={...renewed,refreshToken:renewed.refreshToken||credential.refreshToken};
    const encrypted=await vault(env,'encrypt',credential,record.id);
    await run(db,'UPDATE store_mailboxes SET secret=? WHERE id=? AND secret=?',encrypted,record.id,record.secret);
  }
  return {config,credential};
}

export const mailboxes=(context,connect)=>handle(context,async(request,env,db)=>{
  const admin=await session(request,db,'admin');
  const url=new URL(request.url);
  if(request.method==='GET'&&(url.searchParams.has('code')||url.searchParams.has('error')||url.searchParams.has('state'))){
    try{
      const browserToken=/(?:^|;\s*)__Host-gamaz-mailbox=([a-f0-9]{32})(?:;|$)/.exec(request.headers.get('Cookie')||'')?.[1];
      requireThat(browserToken,'La autorización venció. Vuelve a pulsar Conectar con Microsoft.');
      const pending=await one(db,`DELETE FROM store_mailbox_oauth
        WHERE state=? AND expires>unixepoch() AND json_extract(payload,'$.browserHash')=?
        AND EXISTS (SELECT 1 FROM sessions WHERE token_hash=session_hash AND role='admin' AND expires>unixepoch())
        RETURNING payload`,url.searchParams.get('state'),await digest(browserToken));
      requireThat(pending,'La autorización venció. Vuelve a pulsar Conectar con Microsoft.');
      requireThat(url.searchParams.has('code')&&!url.searchParams.has('error'),'Se canceló o denegó la autorización de Microsoft.');
      const {id,config,verifier,previous,active}=JSON.parse(pending.payload);
      const credential=await exchange(microsoft(env,url),{grant_type:'authorization_code',code:url.searchParams.get('code'),code_verifier:verifier});
      requireThat(credential.refreshToken,'Microsoft no concedió acceso renovable. Vuelve a conectar el buzón.');
      await probe(connect,config,credential);
      await save(db,env,id,config,credential,active,previous);
      return returnToPanel('Buzón Microsoft conectado.');
    }catch(error){return returnToPanel(error.status?error.message:'No se pudo conectar el buzón Microsoft.',true);}
  }
  requireThat(admin?.role==='admin','Sin autorización',403);
  if(request.method==='GET'){
    const rows=await all(db,'SELECT '+fields+' FROM store_mailboxes ORDER BY email');
    return json({mailboxes:rows.map(row=>({...JSON.parse(row.config),id:row.id,active:Boolean(row.active)})),
      providers:Object.entries(PROVIDERS).map(([id,provider])=>({id,name:provider.name,domains:provider.domains}))});
  }
  const input=await body(request);
  if(['deviceStart','devicePoll','deviceCancel'].includes(input.action)) return device(request,env,db,admin,input,connect);
  const previous=input.id?await one(db,'SELECT * FROM store_mailboxes WHERE id=?',input.id):null;
  requireThat(!input.id||previous,'Buzón no encontrado',404);
  if(input.action==='deviceAlerts'){
    requireThat(previous?.active,'El buzón ya no está activo.',404);
    const {config,credential}=await mailboxAccess(db,env,url,previous);
    try{
      return json(await readDeviceAlerts(connect,config,credential));
    }catch{
      return json({error:'No se pudieron leer los mensajes de este buzón.'},422);
    }
  }
  if(input.action==='delete'||input.action==='toggle'||input.action==='test'){
    requireThat(previous,'Buzón no encontrado',404);
    if(input.action==='delete') await run(db,'DELETE FROM store_mailboxes WHERE id=?',previous.id);
    if(input.action==='toggle') await run(db,'UPDATE store_mailboxes SET active=1-active WHERE id=?',previous.id);
    if(input.action==='test'){
      const {config,credential}=await mailboxAccess(db,env,url,previous);
      await probe(connect,config,credential);
    }
    return json({ok:true});
  }
  requireThat(['save','microsoft'].includes(input.action),'Acción no válida');
  const config=configuration(input);
  const id=previous?.id||tokenId();
  const active=previous?.active??1;
  const old=previous?JSON.parse(previous.config):null;
  const sameConnection=old&&['email','provider','host','port','security','username'].every(key=>old[key]===config[key]);
  if(input.action==='microsoft'){
    requireThat(config.auth==='oauth2','Elige Hotmail / Outlook / Microsoft 365.');
    const {client_id,redirect_uri}=microsoft(env,url);
    const state=tokenId(),verifier=tokenId()+tokenId();
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));
    const challenge=btoa(String.fromCharCode(...hash)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    const browserToken=tokenId();
    const payload={id,config,verifier,active,browserHash:await digest(browserToken),previous:previous?{secret:previous.secret}:null};
    await db.batch([
      db.prepare('DELETE FROM store_mailbox_oauth WHERE expires<=unixepoch() OR session_hash=?').bind(admin.token_hash),
      db.prepare('INSERT INTO store_mailbox_oauth VALUES (?,?,?,unixepoch()+600)').bind(state,admin.token_hash,JSON.stringify(payload))
    ]);
    const query=new URLSearchParams({client_id,redirect_uri,scope,state,response_type:'code',code_challenge:challenge,code_challenge_method:'S256',prompt:'select_account',login_hint:config.email});
    const response=json({authorize:authority+'authorize?'+query});
    response.headers.set('Set-Cookie','__Host-gamaz-mailbox='+browserToken+'; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax');
    return response;
  }
  let credential;
  if(config.auth==='oauth2'){
    requireThat(sameConnection,'Pulsa Conectar con Microsoft para autorizar el buzón.');
  }else if(input.password){
    credential=mailboxPassword(input.password,config.provider);
  }else requireThat(sameConnection,'Introduce la contraseña IMAP o clave de aplicación.');
  if(credential===undefined) credential=await vault(env,'decrypt',previous.secret,id);
  if(config.auth!=='oauth2') await probe(connect,config,credential);
  await save(db,env,id,config,credential,active,previous);
  return json({ok:true});
});
