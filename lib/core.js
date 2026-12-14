export const encoder = new TextEncoder();
export const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
export const digest = async value => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
export const now = () => Math.floor(Date.now()/1000);
export const json = (data, status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export function requireThat(condition, message, status=400) {
  if (!condition) throw Object.assign(new Error(message),{status});
}
export const statement = (db, sql, ...values) => db.prepare(sql).bind(...values);
export const one = (db, sql, ...values) => statement(db,sql,...values).first();
export const run = (db, sql, ...values) => statement(db,sql,...values).run();
export const all = async (db, sql, ...values) => (await statement(db,sql,...values).all()).results;
export async function session(request,db,role){
  const cookies=new Map((request.headers.get('Cookie')||'').split(';').map(value=>{
    const [name,...parts]=value.trim().split('=');
    return [name,parts.join('=')];
  }));
  const roles=role?[role]:['customer','admin'];
  const lookup=async (token,expectedRole)=>{
    if(!/^[a-f0-9]{64}$/.test(token||'')) return null;
    return one(db,`SELECT s.token_hash,s.role,s.customer_id,c.balance,c.email,c.name,c.phone FROM sessions s
      LEFT JOIN customers c ON c.id=s.customer_id WHERE token_hash=? AND expires>?
      AND (? IS NULL OR s.role=?) AND (s.role='admin' OR (c.blocked=0 AND c.deleted=0))`,
      await digest(token),now(),expectedRole??null,expectedRole??null);
  };
  for(const candidate of roles){
    const active=await lookup(cookies.get('__Host-gamaz-'+candidate),candidate);
    if(active) return active;
  }
  return lookup(cookies.get('__Host-gamaz'),role);
}
export async function body(request) {
  requireThat(request.method==='POST' && request.headers.get('Origin')===new URL(request.url).origin,'Solicitud no permitida',403);
  const raw=await request.text();
  requireThat(raw.length<=120000,'Solicitud demasiado grande',413);
  try { return JSON.parse(raw); } catch { requireThat(false,'JSON inválido'); }
}
export function countryOf(request) {
  const country=request.cf?.country;
  return typeof country==='string' && /^[A-Z]{2}$/.test(country) && !['XX','ZZ'].includes(country) ? country : null;
}
export const validRate = settings => settings.rate && settings.rate_at<=now()+300 && settings.rate_at>=now()-7*86400;
export const usdCents = (cop,rate) => Math.round(cop*10000/Math.round(rate*100));
export const wompiReady = env => /^(pub_test_|pub_prod_)/.test(env.WOMPI_PUBLIC_KEY||'') && env.WOMPI_INTEGRITY && env.WOMPI_EVENTS;
export async function expire(db) {
  const reusable = `state='sold' AND expires_at<=datetime('now')
    AND product_id IN(SELECT id FROM products WHERE kind IN ('full','profile'))
    AND (order_id IS NULL OR order_id IN(SELECT id FROM orders WHERE state='paid'))`;
  await db.batch([
    statement(db,"UPDATE orders SET state='expired' WHERE state='pending' AND deadline<=unixepoch()"),
    statement(db,`INSERT OR IGNORE INTO expired_sale_items(order_id,inventory_id,name,profile,expires_at)
      SELECT i.order_id,i.id,p.name,pr.name,unixepoch(i.expires_at)
      FROM inventory i JOIN products p ON p.id=i.product_id LEFT JOIN profiles pr ON pr.id=i.profile_id
      WHERE i.order_id IS NOT NULL AND i.${reusable}`),
    statement(db,`UPDATE inventory SET state='available',retired=1,renewal_due=1,order_id=NULL,customer_id=NULL,
      sold_at=NULL,expires_at=NULL,cart_days=NULL WHERE ${reusable}`)
  ]);
}
export async function handle(context, fn) {
  try {
    requireThat(context.env.DB,'Base no configurada',503);
    return await fn(context.request,context.env,context.env.DB);
  } catch (error) {
    return json({error:error.status ? error.message : 'No se pudo completar la operación'},error.status||500);
  }
}
const decoder = new TextDecoder();
const base64 = data => btoa(String.fromCharCode(...data));
const bytes = data => Uint8Array.from(atob(data), char=>char.charCodeAt(0));
export async function vault(env, operation, value, context) {
  requireThat(/^[a-f0-9]{64}$/i.test(env.INVENTORY_KEY||''),'Cifrado de inventario sin configurar',503);
  const raw=Uint8Array.from(env.INVENTORY_KEY.match(/../g), x=>parseInt(x,16));
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,[operation]);
  if(operation==='encrypt'){
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(context)},key,encoder.encode(JSON.stringify(value)));
    return base64(iv)+'.'+base64(new Uint8Array(ciphertext));
  }
  const [iv,ciphertext]=value.split('.').map(bytes);
  return JSON.parse(decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:encoder.encode(context)},key,ciphertext)));
}
