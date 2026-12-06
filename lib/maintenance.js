import {expire,now,statement} from './core.js';

export async function maintenance(db){
  await expire(db);
  const current=now();
  await db.batch([
    statement(db,'DELETE FROM sessions WHERE expires<=?',current),
    statement(db,'DELETE FROM auth_limits WHERE until<=?',current),
    statement(db,'DELETE FROM ledger WHERE created<=?',current-90*86400),
    statement(db,`DELETE FROM orders WHERE id IN (
      SELECT o.id FROM orders o
      WHERE o.state IN ('expired','failed','paid','refunded')
        AND coalesce(o.paid_at,o.created)<=?-(CASE WHEN o.product_id IS NULL THEN 90 ELSE 35 END)*86400
        AND (o.state IN ('paid','refunded') OR NOT EXISTS(
          SELECT 1 FROM receipts r WHERE r.order_id=o.id
            AND (r.status IN ('APPROVED','VOIDED') OR (r.provider='zeno' AND r.gross>0))
        ))
        AND NOT EXISTS(SELECT 1 FROM refunds r WHERE r.order_id=o.id AND r.created>?-90*86400)
        AND NOT EXISTS(SELECT 1 FROM inventory i WHERE i.order_id=o.id
          AND (i.state='reserved' OR (i.state='sold' AND (i.expires_at IS NULL OR i.expires_at>datetime(?,'unixepoch')))))
      ORDER BY coalesce(o.paid_at,o.created),o.id LIMIT 100
    )`,current,current,current)
  ]);
}
