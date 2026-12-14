import {all,vault} from './core.js';

export async function deliveredItems(db,env,id){
  const rows=await all(db,`SELECT i.id,i.expires_at,a.id AS account_id,a.encrypted_credentials,p.name AS product,p.kind,
    pr.id AS profile_id,pr.name AS profile_name,pr.encrypted_pin
    FROM inventory i JOIN accounts a ON a.id=i.account_id JOIN products p ON p.id=i.product_id
    LEFT JOIN profiles pr ON pr.account_id=i.account_id AND (i.profile_id IS NULL OR pr.id=i.profile_id)
    WHERE i.order_id=? AND i.state='sold' AND i.expires_at>datetime('now')
    ORDER BY i.id,pr.name`,id);
  const grouped=new Map();
  for(const row of rows){
    if(!grouped.has(row.id)) grouped.set(row.id,{row,profiles:[]});
    if(row.profile_id) grouped.get(row.id).profiles.push(row);
  }
  return Promise.all([...grouped.values()].map(async ({row,profiles})=>{
    const data=await vault(env,'decrypt',row.encrypted_credentials,row.account_id);
    return {product:row.product,...data,kind:row.kind,expires:row.expires_at,profiles:await Promise.all(profiles.map(async p=>({
      name:p.profile_name,pin:p.encrypted_pin ? await vault(env,'decrypt',p.encrypted_pin,p.profile_id) : ''
    })))};
  }));
}
