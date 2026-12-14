import {all,body,expire,handle,json,requireThat,run,session,vault} from '../../lib/core.js';
import {inventoryDetail,inventoryInput} from '../../lib/inventory.js';

const listed="(i.retired=0 OR i.renewal_due=1) AND (i.sold_at IS NULL OR i.sold_at>datetime('now','-35 days'))";
const displayState="CASE WHEN i.renewal_due=1 THEN 'expired' ELSE i.state END AS state";

async function rowsWithDates(db,product,offset,limit){
  return all(db,`WITH dates AS (
    SELECT subject,min(CASE WHEN action='inventory.add' THEN created END) AS added_at,
      max(CASE WHEN action='inventory.edit' THEN created END) AS edited_at,max(id) AS last_change
    FROM audit WHERE action IN ('inventory.add','inventory.edit') GROUP BY subject
  )
  SELECT i.id,i.product_id,i.account_id,i.profile_id,${displayState},i.sold_at,i.expires_at,i.order_id,p.name AS product,
    a.service,a.encrypted_credentials,pr.name AS profile,c.name AS buyer,d.added_at,d.edited_at
  FROM inventory i JOIN products p ON p.id=i.product_id JOIN accounts a ON a.id=i.account_id
  LEFT JOIN profiles pr ON pr.id=i.profile_id LEFT JOIN customers c ON c.id=i.customer_id
  LEFT JOIN dates d ON d.subject=i.id
  WHERE ${listed} AND (? IS NULL OR i.product_id=?)
  ORDER BY max(coalesce(d.edited_at,0),coalesce(d.added_at,0)) DESC,d.last_change DESC,i.id LIMIT ? OFFSET ?`,
  product,product,limit,offset);
}

async function inventoryPage(db,env,product,offset,search){
  const limit=search?40:30;
  const rows=await rowsWithDates(db,product,offset,limit+1);
  const accounts=new Map(),profileCache=new Map();
  const inventory=[];
  for(const {encrypted_credentials,account_id,profile_id,...item} of rows.slice(0,limit)){
    if(!accounts.has(account_id)) accounts.set(account_id,await vault(env,'decrypt',encrypted_credentials,account_id));
    const account=accounts.get(account_id);
    if(search&&!(account.email||'').toLowerCase().includes(search.toLowerCase())&&account.password!==search){
      const key=profile_id||account_id;
      if(!profileCache.has(key)){
        const profiles=await all(db,'SELECT id,name,encrypted_pin FROM profiles WHERE account_id=? AND (? IS NULL OR id=?)',account_id,profile_id,profile_id);
        profileCache.set(key,await Promise.all(profiles.map(async p=>({
          name:p.name,
          pin:p.encrypted_pin?await vault(env,'decrypt',p.encrypted_pin,p.id):null
        }))));
      }
      if(!profileCache.get(key).some(p=>p.name.toLowerCase().includes(search.toLowerCase())||p.pin===search)) continue;
    }
    inventory.push({...item,email:account.email||''});
  }
  return {inventory,nextOffset:rows.length>limit?offset+limit:null};
}

export const onRequest=context=>handle(context,async(request,env,db)=>{
  requireThat((await session(request,db,'admin'))?.role==='admin','Sin autorización',403);
  await expire(db);
  if(request.method==='GET'){
    const query=new URL(request.url).searchParams;
    if(query.has('id')) return json(await inventoryDetail(db,env,query.get('id')));
    const offset=Math.max(0,Math.min(100000,Number.parseInt(query.get('offset'),10)||0));
    if(query.has('productId')) return json(await inventoryPage(db,env,query.get('productId'),offset));
    const [inventory,products,counts]=await Promise.all([
      all(db,`SELECT i.id,i.product_id,${displayState},i.sold_at,i.expires_at,i.order_id,p.name AS product,a.service,pr.name AS profile,c.name AS buyer
        FROM inventory i JOIN products p ON p.id=i.product_id JOIN accounts a ON a.id=i.account_id
        LEFT JOIN profiles pr ON pr.id=i.profile_id LEFT JOIN customers c ON c.id=i.customer_id
        WHERE ${listed} ORDER BY i.id LIMIT 30 OFFSET ?`,offset),
      all(db,`SELECT p.id,p.name,p.kind,(SELECT count(*) FROM inventory i WHERE i.product_id=p.id AND ${listed}) AS listed
        FROM products p WHERE p.id NOT IN (SELECT bundle FROM bundle_lines) ORDER BY p.position,p.name`),
      all(db,`SELECT product_id,state,count(*) AS quantity FROM (
        SELECT product_id,state FROM buyable_inventory UNION ALL SELECT product_id,state FROM inventory WHERE retired=0 AND state!='available'
      ) GROUP BY product_id,state`)
    ]);
    return json({inventory,products,counts});
  }
  const input=await body(request);
  if(input.action==='search'){
    requireThat(typeof input.query==='string'&&input.query.length<=256&&input.query.trim(),'Escribe un dato para buscar');
    const offset=Number.isSafeInteger(input.offset)&&input.offset>=0?input.offset:0;
    return json(await inventoryPage(db,env,null,offset,input.query));
  }
  if(['add','edit'].includes(input.action)) return json(await inventoryInput(db,env,input));
  requireThat(input.action==='delete','Acción inválida');
  const result=await run(db,"UPDATE inventory SET retired=1 WHERE id=? AND state='available' AND retired=0",input.id);
  requireThat(result.meta.changes,'Solo se retira inventario disponible',409);
  await run(db,"INSERT INTO audit(action,subject) VALUES('inventory.retire',?)",input.id);
  return json({ok:true});
});
