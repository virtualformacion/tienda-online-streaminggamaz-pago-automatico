import {all,body,expire,handle,json,requireThat,run,session} from '../../lib/core.js';
import {inventoryDetail,inventoryInput} from '../../lib/inventory.js';

export const onRequest=context=>handle(context,async(request,env,db)=>{
  requireThat((await session(request,db,'admin'))?.role==='admin','Sin autorización',403);
  await expire(db);
  if(request.method==='GET'){
    const query=new URL(request.url).searchParams;
    if(query.has('id')) return json(await inventoryDetail(db,env,query.get('id')));
    const offset=Math.max(0,Math.min(100000,Number.parseInt(query.get('offset'),10)||0));
    const [inventory,products,counts]=await Promise.all([
      all(db,`SELECT i.id,i.product_id,i.state,i.sold_at,i.expires_at,i.order_id,p.name AS product,a.service,pr.name AS profile,c.name AS buyer
        FROM inventory i JOIN products p ON p.id=i.product_id JOIN accounts a ON a.id=i.account_id
        LEFT JOIN profiles pr ON pr.id=i.profile_id LEFT JOIN customers c ON c.id=i.customer_id
        WHERE i.retired=0 AND (i.sold_at IS NULL OR i.sold_at>datetime('now','-35 days')) ORDER BY i.id LIMIT 30 OFFSET ?`,offset),
      all(db,'SELECT id,name,kind FROM products WHERE id NOT IN (SELECT bundle FROM bundle_lines) ORDER BY position,name'),
      all(db,`SELECT product_id,state,count(*) AS quantity FROM (
        SELECT product_id,state FROM buyable_inventory UNION ALL SELECT product_id,state FROM inventory WHERE retired=0 AND state!='available'
      ) GROUP BY product_id,state`)
    ]);
    return json({inventory,products,counts});
  }
  const input=await body(request);
  if(['add','edit'].includes(input.action)) return json(await inventoryInput(db,env,input));
  requireThat(input.action==='delete','Acción inválida');
  const result=await run(db,"UPDATE inventory SET retired=1 WHERE id=? AND state='available' AND retired=0",input.id);
  requireThat(result.meta.changes,'Solo se retira inventario disponible',409);
  await run(db,"INSERT INTO audit(action,subject) VALUES('inventory.retire',?)",input.id);
  return json({ok:true});
});
