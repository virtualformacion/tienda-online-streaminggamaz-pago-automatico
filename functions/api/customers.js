import {all,body,handle,json,one,requireThat,session,statement} from '../../lib/core.js';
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
  if(request.method==='GET'){
    const offset=Math.max(0,Math.min(100000,Number.parseInt(new URL(request.url).searchParams.get('offset'),10)||0));
    return json({customers:await all(db,'SELECT id,name,email,phone,blocked,created_at,balance FROM customers WHERE deleted=0 ORDER BY created_at DESC,id LIMIT 30 OFFSET ?',offset)});
  }
  const b=input;
  const id=b.action==='create'?crypto.randomUUID():b.id;
  let change;
  if(b.action==='create') change=statement(db,'INSERT INTO customers(id,name,email,phone,password_hash) VALUES(?,?,?,?,?)',id,...details(b),await password(b.password));
  else{
    requireThat(typeof id==='string'&&await one(db,'SELECT 1 FROM customers WHERE id=? AND deleted=0',id),'Cliente no encontrado',404);
    switch(b.action){
      case 'edit': change=statement(db,'UPDATE customers SET name=?,email=?,phone=? WHERE id=? AND deleted=0',...details(b),id);break;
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
    requireThat(result.meta.changes,'Resuelve saldo, pedidos abiertos y servicios vigentes antes de eliminar',409);
  }catch(error){
    requireThat(false,error.status?error.message:'No se pudo guardar. Comprueba que el correo esté disponible.',409);
  }
  return json({ok:true});
});
