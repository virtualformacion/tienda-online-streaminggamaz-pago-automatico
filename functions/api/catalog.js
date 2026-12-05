import {all,handle,json,requireThat,session,run} from '../../lib/core.js';

export const onRequest=context=>handle(context,async(request,env,db)=>{
  const admin=new URL(request.url).searchParams.get('admin')==='1'||request.method!=='GET';
  if(admin) requireThat((await session(request,db,'admin'))?.role==='admin','Inicia sesión como administrador',403);
  if(request.method==='GET'){
    return json(await all(db,`SELECT p.id,name,category,kind,price_cop AS price,days,image,description,active,position,discount,warranty,delivery,approved,
      CASE WHEN EXISTS(SELECT 1 FROM bundle_lines WHERE bundle=p.id) THEN
        (SELECT min((SELECT count(*) FROM buyable_inventory i WHERE i.product_id=b.component)) FROM bundle_lines b WHERE b.bundle=p.id)
      ELSE (SELECT count(*) FROM buyable_inventory i WHERE i.product_id=p.id) END AS stock
      FROM products p ${admin?'':'WHERE active=1'} ORDER BY position,name,id`));
  }
  requireThat(request.method==='POST'&&request.headers.get('Origin')===new URL(request.url).origin,'Solicitud no permitida',403);
  const raw=await request.text();
  requireThat(raw.length<=720000,'Imagen demasiado grande',413);
  const b=JSON.parse(raw);
  requireThat(typeof b.id==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(b.id),'ID inválido');
  if(b.action==='delete'){
    const deleted=await run(db,`DELETE FROM products WHERE id=?
      AND NOT EXISTS(SELECT 1 FROM inventory WHERE product_id=products.id)
      AND NOT EXISTS(SELECT 1 FROM orders WHERE product_id=products.id)
      AND NOT EXISTS(SELECT 1 FROM bundle_lines WHERE bundle=products.id OR component=products.id)`,b.id);
    requireThat(deleted.meta.changes,'Este producto tiene inventario, pedidos o pertenece a un combo. Puedes ocultarlo.',409);
    return json({ok:true});
  }
  if(b.action==='hide'){
    await run(db,'UPDATE products SET active=0 WHERE id=?',b.id);
    return json({ok:true});
  }
  const text=(v,n)=>typeof v==='string'&&v.length<=n;
  const num=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
  requireThat(['full','profile','other'].includes(b.kind)&&text(b.name,120)&&b.name.trim()&&text(b.category,100)&&b.category.trim()&&
    text(b.description,4000)&&text(b.delivery,4000)&&text(b.warranty,4000)&&num(b.price,0,1000000000)&&num(b.position,0,100000)&&
    num(b.discount,0,99)&&num(b.days,1,3650)&&typeof b.active==='boolean'&&typeof b.approved==='boolean'&&typeof b.image==='string'&&
    (/^[a-z0-9_-]+\.jpg$/i.test(b.image)||/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.image)),'Revisa los datos del servicio');
  requireThat(!b.approved||b.price>0,'Ingresa el precio antes de habilitar la compra');
  const result=await run(db,`INSERT INTO products(id,name,category,kind,price_cop,days,image,description,active,position,discount,warranty,delivery,approved)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,category=excluded.category,kind=excluded.kind,
    price_cop=excluded.price_cop,days=excluded.days,image=excluded.image,description=excluded.description,active=excluded.active,position=excluded.position,
    discount=excluded.discount,warranty=excluded.warranty,delivery=excluded.delivery,approved=excluded.approved
    WHERE products.kind=excluded.kind OR NOT EXISTS(SELECT 1 FROM inventory WHERE product_id=products.id
      UNION ALL SELECT 1 FROM bundle_lines WHERE bundle=products.id OR component=products.id)`,
    b.id,b.name.trim(),b.category.trim(),b.kind,b.price,b.days,b.image,b.description,Number(b.active),b.position,b.discount,b.warranty,b.delivery,Number(b.approved));
  requireThat(result.meta.changes,'El tipo ya está asociado a inventario o a un combo',409);
  return json({ok:true});
});
