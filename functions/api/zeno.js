
import {
  handle,
  json,
  one,
  requireThat,
  statement
} from '../../lib/core.js';

import {
  getZenoCheckout,
  validZenoSignature,
  zenoMillis,
  zenoId
} from '../../lib/zeno.js';

export const onRequestGet=()=>json({ok:true});

export const onRequestPost=context=>
  handle(context,async(request,env,db)=>{

    requireThat(
      env.ZENO_WEBHOOK_SECRET,
      'Webhook de Zeno sin configurar',
      503
    );

    const raw=new Uint8Array(
      await request.arrayBuffer()
    );

    requireThat(
      raw.length<=65536,
      'Evento demasiado grande',
      413
    );

    requireThat(
      await validZenoSignature(
        request.headers,
        raw,
        env.ZENO_WEBHOOK_SECRET
      ),
      'Firma inválida',
      401
    );

    let event;

    try{
      event=JSON.parse(
        new TextDecoder('utf-8',{fatal:true}).decode(raw)
      );
    }catch{
      requireThat(false,'Evento inválido');
    }

    if(
      ![
        'checkout.completed',
        'checkout.expired',
        'checkout.partially_paid'
      ].includes(event?.type)
    ){
      return json({ok:true});
    }

    requireThat(
      zenoId(event.data?.id)&&
      /^[a-f0-9]{32}$/.test(event.data?.orderId||''),
      'Referencia inválida'
    );

    const order=await one(
      db,
      'SELECT * FROM orders WHERE id=? AND zeno_order=1',
      event.data.orderId
    );

    if(!order){
      return json({ok:true});
    }

    requireThat(
      order.zeno_checkout_id,
      'Checkout pendiente de registrar',
      503
    );

    requireThat(
      order.zeno_checkout_id===event.data.id,
      'Checkout no corresponde al pedido',
      409
    );

    if(['paid','refunded'].includes(order.state)){
      return json({ok:true});
    }

    const checkout=await getZenoCheckout(
      order.zeno_checkout_id
    );

    const expected=order.unit_amount*order.quantity;

    // Importe esperado expresado en milésimas.
    const expectedMillis=expected*10;

    const price=zenoMillis(checkout.priceAmount);
    const paid=zenoMillis(checkout.paidAmount);

    // Se admite el importe original o una diferencia
    // adicional exacta de 0.001 en la moneda del checkout.
    const validPrice=[
      expectedMillis,
      expectedMillis+1
    ].includes(price);

    requireThat(
      checkout.id===order.zeno_checkout_id&&
      checkout.orderId===order.id&&
      checkout.priceCurrency===order.currency&&
      validPrice&&
      paid!==null,
      'Datos de Zeno no coinciden con el pedido',
      409
    );

    requireThat(
      checkout.status!=='OPEN',
      'Estado pendiente de sincronizar',
      503
    );

    // Solo se aprueba si Zeno confirma COMPLETED
    // y el importe recibido cubre el importe completo.
    const complete=
      checkout.status==='COMPLETED'&&
      paid>=price;

    if(
      !complete&&
      ![
        'EXPIRED',
        'CANCELLED',
        'PARTIALLY_PAID',
        'COMPLETED'
      ].includes(checkout.status)
    ){
      return json({ok:true});
    }

    // La base de datos continúa trabajando en centavos.
    const paidCents=Math.floor(paid/10);

    await db.batch([

      statement(
        db,
        `INSERT INTO receipts(
          provider,
          tx,
          order_id,
          gross,
          currency,
          status
        )
        VALUES('zeno',?,?,?,?,?)
        ON CONFLICT(provider,tx)
        DO UPDATE SET
          gross=excluded.gross,
          status=excluded.status
        WHERE receipts.order_id=excluded.order_id
          AND receipts.status!='APPROVED'`,

        checkout.id,
        order.id,
        paidCents,
        order.currency,
        complete?'APPROVED':checkout.status
      ),

      statement(
        db,
        `UPDATE orders SET

          paid_at=CASE
            WHEN ?
              AND state='pending'
              AND deadline>unixepoch()
              AND EXISTS(
                SELECT 1
                FROM customers
                WHERE id=orders.customer_id
                  AND deleted=0
                  AND blocked=0
              )
            THEN unixepoch()
            ELSE paid_at
          END,

          state=CASE
            WHEN ?
              AND state='pending'
              AND deadline>unixepoch()
              AND EXISTS(
                SELECT 1
                FROM customers
                WHERE id=orders.customer_id
                  AND deleted=0
                  AND blocked=0
              )
            THEN 'paid'

            WHEN ?>0 OR ?
            THEN 'review'

            ELSE 'expired'
          END

        WHERE id=?
          AND zeno_checkout_id=?
          AND state IN ('pending','expired','review')`,

        Number(complete),
        Number(complete),
        paidCents,
        Number(complete),
        order.id,
        checkout.id
      )

    ]);

    return json({ok:true});

  });
