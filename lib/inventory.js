import {all,encoder,hex,one,requireThat,run,statement,vault} from './core.js';
const field=(value,limit)=>typeof value==='string'&&value.length<=limit;

async function accountKey(env,service,identity){
  requireThat(/^[a-f0-9]{64}$/i.test(env.INVENTORY_KEY||''),'Cifrado de inventario sin configurar',503);
  const raw=Uint8Array.from(env.INVENTORY_KEY.match(/../g),value=>parseInt(value,16));
  const key=await crypto.subtle.importKey('raw',raw,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return hex(await crypto.subtle.sign('HMAC',key,encoder.encode(JSON.stringify([service,identity]))));
}

export async function inventoryInput(db,env,input){
  const prior=input.action==='edit'?await one(db,`SELECT i.*,a.service,a.account_key FROM inventory i JOIN accounts a ON a.id=i.account_id
    WHERE i.id=? AND i.state='available' AND i.retired=0`,input.id):null;
  requireThat(input.action!=='edit'||prior,'Registro disponible no encontrado',409);
  const product=await one(db,'SELECT id,kind FROM products WHERE id=?',prior?.product_id||input.productId);
  requireThat(product,'Servicio no encontrado',404);
  requireThat(!await one(db,'SELECT 1 FROM bundle_lines WHERE bundle=?',product.id),'Carga las existencias de cada servicio del combo');
  const preferences=input.portalSubjectPreferences;
  requireThat(preferences===undefined||preferences===null||
    (Array.isArray(preferences)&&preferences.length>0&&preferences.length<=1000&&
      preferences.every(subject=>typeof subject==='string'&&subject.trim()&&subject.length<=500)),
    'Selecciona al menos un asunto válido del portal');
  const {email='',password='',code='',profiles=[]}=input;
  const reuseAccount=input.reuseAccount===true;
  requireThat(!reuseAccount||(input.action==='add'&&product.kind==='profile'),
    'Solo puedes usar los datos guardados al agregar un perfil');
  const platforms={'0':'netflix','1':'netflix','2':'disney','3':'disney','4':'prime','5':'prime','7':'netflix-giftcard'};
  const service=platforms[product.id]||String(input.service||'').trim().normalize('NFKC').toLowerCase();
  requireThat(service&&service.length<=80&&field(email,254)&&field(password,256)&&field(code,250)
    && Array.isArray(profiles)&&profiles.length<=20&&profiles.every(p=>p&&field(p.name,80)&&p.name.trim()&&field(p.pin,32)),'Datos de inventario inválidos');
  requireThat(input.authorized===true,'Debes confirmar la autorización comercial');
  requireThat(product.kind==='other' ? Boolean(code.trim()||email.trim()) : /^\S+@\S+\.\S+$/.test(email)&&(reuseAccount||password.length>0),'Completa los datos del servicio');
  requireThat(product.kind==='profile'?profiles.length===1:product.kind==='other'?profiles.length===0:true,'Perfiles inválidos para este servicio');
  const names=profiles.map(p=>p.name.trim().normalize('NFKC').toLowerCase());
  requireThat(new Set(names).size===names.length,'Perfil duplicado');
  const fingerprint=await accountKey(env,service,email.trim().toLowerCase()||code.trim());
  requireThat(!prior||prior.service===service,'La plataforma del registro no se puede cambiar desde esta edición.',409);
  const matching=await one(db,'SELECT * FROM accounts WHERE service=? AND account_key=?',service,fingerprint);
  requireThat(!prior||!matching||matching.id===prior.account_id,'Ese correo ya pertenece a otra cuenta de la misma plataforma.',409);
  const existing=prior?await one(db,'SELECT * FROM accounts WHERE id=?',prior.account_id):matching;
  requireThat(!reuseAccount||existing,'No hay una cuenta guardada para ese correo y plataforma.',409);
  const id=existing?.id||crypto.randomUUID();
  const record={email:email.trim(),password,code:code.trim()};
  const queries=[];
  if(reuseAccount){
    queries.push(statement(db,`INSERT INTO operation_guard(ok) SELECT CASE WHEN EXISTS(
      SELECT 1 FROM accounts WHERE id=? AND service=? AND account_key=?
    ) THEN 1 ELSE 0 END`,id,service,fingerprint));
  }else if(existing){
    const previous=await vault(env,'decrypt',existing.encrypted_credentials,id);
    if(!prior&&!record.code&&previous.code) record.code=previous.code;
    const changed=existing.account_key!==fingerprint||previous.email?.trim()!==record.email
      ||previous.password!==record.password||(previous.code||'')!==record.code;
    const editable=prior? "state!='available'" : "(retired=0 OR state!='available')";
    if(changed){
      requireThat(!await one(db,`SELECT 1 FROM inventory WHERE account_id=? AND ${editable}`,id),
        prior?'Hay un registro reservado o vendido que usa esta cuenta. Sus credenciales se conservan.':
          'Este correo ya está asociado a la plataforma con otros datos. Para un perfil nuevo, puedes usar los datos de la cuenta existente o revisar los datos ingresados.',409);
      const encrypted=await vault(env,'encrypt',record,id);
      queries.push(statement(db,`UPDATE accounts SET encrypted_credentials=?,account_key=? WHERE id=? AND encrypted_credentials=? AND account_key=?
        AND NOT EXISTS(SELECT 1 FROM inventory WHERE account_id=? AND ${editable})`,encrypted,fingerprint,id,existing.encrypted_credentials,existing.account_key,id));
      queries.push(statement(db,'INSERT INTO operation_guard(ok) SELECT CASE WHEN changes()=1 THEN 1 ELSE 0 END'));
    }
  }else{
    const encrypted=await vault(env,'encrypt',record,id);
    queries.push(statement(db,'INSERT INTO accounts VALUES(?,?,?,?)',id,service,fingerprint,encrypted));
  }
  let profileId=null;
  const profileIds=new Set();
  for(const [index,profile] of profiles.entries()){
    const requestedId=prior&&(prior.profile_id||profile.id);
    const previous=requestedId
      ?await one(db,'SELECT id FROM profiles WHERE account_id=? AND id=?',id,requestedId)
      :await one(db,'SELECT id FROM profiles WHERE account_id=? AND canonical=?',id,names[index]);
    requireThat(!requestedId||previous,'Perfil inválido para esta cuenta',409);
    const pid=previous?.id||crypto.randomUUID();
    requireThat(!profileIds.has(pid),'Perfil duplicado');
    profileIds.add(pid);
    if(product.kind==='profile') profileId=pid;
    const pin=profile.pin?await vault(env,'encrypt',profile.pin,pid):null;
    if(!previous) queries.push(statement(db,`INSERT INTO profiles(id,account_id,name,encrypted_pin,canonical)
      SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM inventory WHERE account_id=? AND profile_id IS NULL AND state!='available')`,
      pid,id,profile.name.trim(),pin,names[index],id));
    else if(prior||await one(db,`SELECT 1 FROM inventory WHERE account_id=?
      AND profile_id IS ? AND retired=1 AND state='available'`,id,product.kind==='full'?null:pid)) queries.push(statement(db,`UPDATE profiles SET encrypted_pin=?,name=?,canonical=? WHERE id=? AND NOT EXISTS(
      SELECT 1 FROM inventory WHERE account_id=? AND (profile_id IS NULL OR profile_id=?) AND state!='available')`,
      pin,profile.name.trim(),names[index],pid,id,pid));
  }
  requireThat(!prior||prior.profile_id===profileId,'No se puede cambiar la identidad del perfil',409);
  const retired=!prior&&existing?await one(db,`SELECT id FROM inventory WHERE account_id=? AND profile_id IS ?
    AND retired=1 AND state='available'
    AND (product_id=? OR (renewal_due=1 AND ? IN ('full','profile')))`,id,profileId,product.id,product.kind):null;
  const item=prior?.id||retired?.id||crypto.randomUUID();
  if(retired){
    queries.push(statement(db,"UPDATE inventory SET retired=0,renewal_due=0,product_id=? WHERE id=? AND retired=1 AND state='available'",product.id,item));
    queries.push(statement(db,'INSERT INTO operation_guard(ok) SELECT CASE WHEN changes()=1 THEN 1 ELSE 0 END'));
  }else if(!prior){
    queries.push(statement(db,"INSERT INTO inventory(id,product_id,account_id,profile_id) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",item,product.id,id,profileId));
  }
  if(preferences!==undefined||retired){
    queries.push(statement(db,`UPDATE inventory SET portal_subject_preferences=? WHERE id=? AND state='available'`,
      preferences?JSON.stringify([...new Set(preferences)]):null,item));
  }
  queries.push(statement(db,'INSERT INTO audit(action,subject) VALUES(?,?)',prior?'inventory.edit':'inventory.add',item));
  // The guard makes conditional writes fail atomically if a reservation wins the race.
  queries.push(statement(db,`INSERT INTO operation_guard(ok) SELECT CASE WHEN changes()=1
    AND EXISTS(SELECT 1 FROM inventory WHERE id=? AND state='available' AND retired=0)
    AND (?=0 OR NOT EXISTS(SELECT 1 FROM inventory WHERE account_id=? AND state!='available'))
    THEN 1 ELSE 0 END`,item,prior?1:0,id));
  queries.push(statement(db,'DELETE FROM operation_guard'));
  try{await db.batch(queries)}catch{requireThat(false,'El inventario ya existe, está reservado o cambió. Actualiza el listado.',409)}
  return {id:item};
}

export async function inventoryDetail(db,env,id){
  const item=await one(db,`SELECT i.*,a.service,a.encrypted_credentials FROM inventory i JOIN accounts a ON a.id=i.account_id
    WHERE i.id=? AND i.state='available' AND i.retired=0`,id);
  requireThat(item,'Registro disponible no encontrado',404);
  const data=await vault(env,'decrypt',item.encrypted_credentials,item.account_id);
  const profiles=await all(db,'SELECT id,name,encrypted_pin FROM profiles WHERE account_id=? AND (? IS NULL OR id=?)',item.account_id,item.profile_id,item.profile_id);
  await run(db,"INSERT INTO audit(action,subject) VALUES('inventory.read',?)",id);
  return {...data,service:item.service,portalSubjectPreferences:JSON.parse(item.portal_subject_preferences??'null'),profiles:await Promise.all(profiles.map(async p=>({id:p.id,name:p.name,pin:p.encrypted_pin?await vault(env,'decrypt',p.encrypted_pin,p.id):''})))};
}
