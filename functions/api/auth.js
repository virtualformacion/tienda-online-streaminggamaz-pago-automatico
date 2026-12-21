import {session as findSession} from '../../lib/core.js';
const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
async function hash(p,s){const k=await crypto.subtle.importKey('raw',enc.encode(p),'PBKDF2',false,['deriveBits']);return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(s),iterations:100000,hash:'SHA-256'},k,256));}
const eq=(a,b)=>{if(a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0};
const json=(v,status=200,cookie)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...(cookie?{'Set-Cookie':cookie}:{})}});
const cookie=(role,t,age)=>`__Host-gamaz-${role}=${t}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
export {hash,random,eq};
export async function onRequest({request:r,env:e}){try{const db=e.DB;if(!db)return json({error:'Base no configurada'},503);const now=Math.floor(Date.now()/1000);const roleParam=new URL(r.url).searchParams.get('role');
const requestedRole=['admin','customer'].includes(roleParam)?roleParam:undefined;
if(r.method==='GET'){
  const session=await findSession(r,db,requestedRole);
  return session?json({role:session.role,name:session.name,email:session.email,phone:session.phone}):json({error:'Sin sesión'},401);
}
if(r.method!=='POST'||r.headers.get('Origin')!==new URL(r.url).origin)return json({error:'Solicitud no permitida'},403);const b=await r.json();if(b.action==='logout'){
  const active=await findSession(r,db,requestedRole);
  if(active) await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(active.token_hash).run();
  return json({ok:true},200,cookie(requestedRole||active?.role||'customer','',0));
}
const ip=r.headers.get('CF-Connecting-IP')||'unknown';const key=await digest(ip);const limit=await db.prepare('INSERT INTO auth_limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN until<=? THEN 1 ELSE attempts+1 END, until=CASE WHEN until<=? THEN excluded.until ELSE until END RETURNING attempts').bind(key,now+900,now,now).first();if(limit.attempts>15)return json({error:'Demasiados intentos. Espera 15 minutos.'},429);const p=typeof b.password==='string'?b.password:'';if(p.length<12||p.length>128)return json({error:'Contraseña de 12 a 128 caracteres'},400);let id=null,role='customer';const email=String(b.email||'').trim().toLowerCase();if(b.action==='register'){const name=String(b.name||'').trim(),phone=String(b.phone||'').trim();if(!name||name.length>120||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||!/^\+[1-9]\d{7,14}$/.test(phone))return json({error:'Datos inválidos'},400);id=crypto.randomUUID();const salt=random();try{const inserted=await db.prepare(`INSERT INTO customers(id,name,email,phone,password_hash)
SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM customers WHERE deleted=0 AND phone=?)
ON CONFLICT(email) DO NOTHING`).bind(id,name,email,phone,salt+':'+await hash(p,salt),phone).run();
if(!inserted.meta.changes)return json({error:'El correo o teléfono ya está registrado. Inicia sesión con tu cuenta.'},409);}catch{return json({error:'No se pudo registrar'},409)}}else if(b.action==='admin'){if(!e.ADMIN_PASSWORD||e.ADMIN_PASSWORD.length<12||!eq(await digest(p),await digest(e.ADMIN_PASSWORD)))return json({error:'Credenciales inválidas'},401);role='admin'}else if(b.action==='login'){const c=await db.prepare('SELECT * FROM customers WHERE email=?').bind(email).first();const [salt,h]=(c?.password_hash||random()+':'+random()).split(':');if(!eq(await hash(p,salt),h)||!c||c.blocked)return json({error:'Credenciales inválidas'},401);id=c.id}else return json({error:'Acción inválida'},400);const t=random();const prior=await findSession(r,db,role);if(prior)await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(prior.token_hash).run();await db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').bind(await digest(t),role,id,now+28800).run();return json({ok:true,role},200,cookie(role,t,28800));}catch{return json({error:'Error del servidor'},500)}}
