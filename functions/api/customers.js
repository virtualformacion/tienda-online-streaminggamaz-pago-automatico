import {all,body,expire,handle,json,one,requireThat,session,statement} from '../../lib/core.js';
import {hash,random,eq} from './auth.js';

function details(input){
  const name=String(input.name||'').trim(), email=String(input.email||'').trim().toLowerCase(), phone=String(input.phone||'').trim();
  requireThat(name&&name.length<=120&&email.length<=254&&/^\S+@\S+\.\S+$/.test(email)&&/^\+[1-9]\d{7,14}$/.test(phone),'Datos de cliente inválidos');
  return [name,email,phone];
}

async function password(value){
  requireThat(typeof value==='string'&&value.length>=12&&value.length<=128,'Usa entre 12 y 128 caracteres');
  const salt=random();
  return salt+':'+await hash(value,salt);
}

export const onRequest=context=>handle(context,async(request,env,db)=>{
  const input=request.method==='GET'?null:await body(request);
  const passwordChange=input?.action==='password';
  const user=await session(request,db,passwordChange?'customer':'admin');
  requireThat(user,passwordChange?'Inicia sesión como cliente':'Sin autorización',passwordChange?401:403);
  if(user.role==='customer'){
    const record=await one(db,'SELECT password_hash FROM customers WHERE id=?',user.customer_id);
    const [salt,expected]=record.password_hash.split(':');
    requireThat(typeof input.current==='string'&&input.current.length<=128&&eq(await hash(input.current,salt),expected),'La contraseña actual no coincide',403);
    const [result]=await db.batch([
      statement(db,'UPDATE customers SET password_hash=? WHERE id=? AND password_hash=? AND blocked=0',await password(input.password),user.customer_id,record.password_hash),
      statement(db,'DELETE FROM sessions WHERE customer_id=? AND changes()=1',user.customer_id)
    ]);
    requireThat(result.meta.changes,'Tu sesión cambió. Vuelve a iniciar sesión.',409);
    return json({ok:true});
  }
  const query=new URL(request.url).searchParams;
  const historyRequest=input?.action==='history';
  const offset=Math.max(0,Math.min(100000,Number.parseInt(historyRequest?input.offset:query.get('offset'),10)||0));
  const customerId=historyRequest?input.id:query.get('id');
  if(historyRequest||(request.method==='GET'&&customerId)){
    requireThat(typeof customerId==='string'&&customerId.length>0,'Identificador de cliente inválido');
    requireThat(await one(db,'SELECT 1 FROM customers WHERE id=? AND deleted=0',customerId),'Cliente no encontrado',404);
    await expire(db);
    const [orders,services]=await Promise.all([
      all(db,`SELECT id,name,quantity,state,currency,unit_amount,created,paid_at,
        (SELECT action='sale.recorded' FROM audit WHERE subject=orders.id
          AND action IN ('sale.recorded','sale.unrecorded') ORDER BY id DESC LIMIT 1) AS sale_recorded,
        (SELECT category FROM products WHERE id=orders.product_id) AS category,
        EXISTS(SELECT 1 FROM bundle_lines WHERE bundle=orders.product_id) AS bundle
        FROM orders
        WHERE customer_id=? AND product_id IS NOT NULL AND coalesce(paid_at,created)>unixepoch()-35*86400
          AND (state<>'expired' OR deadline>unixepoch()-900)
        ORDER BY coalesce(paid_at,created) DESC,id LIMIT 30 OFFSET ?`,customerId,offset),
      all(db,`SELECT o.id AS order_id,p.name AS product,pr.name AS profile,i.sold_at,i.expires_at
        FROM inventory i JOIN orders o ON o.id=i.order_id JOIN products p ON p.id=i.product_id
        LEFT JOIN profiles pr ON pr.id=i.profile_id
        WHERE o.customer_id=? AND o.state='paid' AND i.state='sold' AND i.expires_at>datetime('now')
        ORDER BY i.expires_at,i.id LIMIT 30 OFFSET ?`,customerId,offset)
    ]);
    return json({orders,services});
  }
  if(request.method==='GET'){
    const search=(query.get('q')||'').trim().slice(0,120).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
    let filter='',values=[];
    if(search){
      const column=`replace(replace(replace(replace(replace(replace(replace(
        replace(replace(replace(replace(replace(replace(replace(lower(name),'á','a'),'é','e'),'í','i'),'ó','o'),'ú','u'),'ü','u'),'ñ','n'),
        'Á','a'),'É','e'),'Í','i'),'Ó','o'),'Ú','u'),'Ü','u'),'Ñ','n')`;
      filter=` AND (instr(${column},?)>0 OR instr(lower(email),?)>0
        OR (?<>'' AND instr(replace(replace(phone,'+',''),' ',''),?)>0)
        OR EXISTS (SELECT 1 FROM orders o WHERE o.id=? AND o.customer_id=customers.id AND o.product_id IS NOT NULL))`;
      const digits=/^[+\d(). -]+$/.test(search)?search.replace(/\D/g,''):'';
      values=[search,search,digits,digits,search];
    }
    return json({customers:await all(db,`SELECT id,name,email,phone,blocked,created_at,balance FROM customers
      WHERE deleted=0 ${filter} ORDER BY created_at DESC,id LIMIT 30 OFFSET ?`,...values,offset)});
  }
  const b=input;
  const id=b.action==='create'?crypto.randomUUID():b.id;
  let change;
  if(b.action==='create'){
    const [name,email,phone]=details(b);
    change=statement(db,`INSERT INTO customers(id,name,email,phone,password_hash)
      SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM customers WHERE deleted=0 AND phone=?)`,
      id,name,email,phone,await password(b.password),phone);
  }
  else{
    requireThat(typeof id==='string'&&await one(db,'SELECT 1 FROM customers WHERE id=? AND deleted=0',id),'Cliente no encontrado',404);
    switch(b.action){
      case 'edit': {
        const [name,email,phone]=details(b);
        change=statement(db,`UPDATE customers SET name=?,email=?,phone=? WHERE id=? AND deleted=0
          AND (phone=? OR NOT EXISTS(SELECT 1 FROM customers WHERE deleted=0 AND phone=? AND id<>?))`,
          name,email,phone,id,phone,phone,id);
        break;
      }
      case 'block':
      case 'unblock': change=statement(db,'UPDATE customers SET blocked=? WHERE id=? AND deleted=0',Number(b.action==='block'),id);break;
      case 'reset': change=statement(db,'UPDATE customers SET password_hash=? WHERE id=? AND deleted=0',await password(b.password),id);break;
      case 'delete':
        requireThat(b.confirmed===true,'Confirma la eliminación');
        change=statement(db,`UPDATE customers SET deleted=1,blocked=1,name='Cliente eliminado',email=id||'@deleted.invalid',phone='',password_hash=''
          WHERE id=? AND balance=0 AND deleted=0 AND NOT EXISTS(SELECT 1 FROM orders WHERE customer_id=? AND state IN ('pending','review'))
          AND NOT EXISTS(SELECT 1 FROM inventory WHERE customer_id=? AND state='sold' AND expires_at>datetime('now'))`,id,id,id);
        break;
      default: requireThat(false,'Acción inválida');
    }
  }
  try{
    const changes=[change,statement(db,'INSERT INTO audit(action,subject) SELECT ?,? WHERE changes()=1','customer.'+b.action,id)];
    if(b.action!=='create') changes.push(statement(db,'DELETE FROM sessions WHERE customer_id=? AND changes()=1',id));
    const [result]=await db.batch(changes);
    requireThat(result.meta.changes,b.action==='create'||b.action==='edit'?'El teléfono ya está registrado en otra cuenta.':
      'Resuelve saldo, pedidos abiertos y servicios vigentes antes de eliminar',409);
  }catch(error){
    requireThat(false,error.status?error.message:'No se pudo guardar. Comprueba que el correo esté disponible.',409);
  }
  return json({ok:true});
});
