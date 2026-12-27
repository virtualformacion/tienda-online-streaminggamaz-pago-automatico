
import {encoder,json,now,requireThat,run} from './core.js';

const base='https://api.zenobank.io/api/v1';

export const zenoId=value=>
  typeof value==='string'&&/^ch_[A-Za-z0-9_-]{4,100}$/.test(value);

export const zenoReady=env=>
  env.ZENO_BINANCE_READY==='true'&&
  /^sk_.+/.test(env.ZENO_API_KEY||'')&&
  /^whsec_.+/.test(env.ZENO_WEBHOOK_SECRET||'');

// Conversión tradicional a centavos.
export function zenoCents(amount){
  if(typeof amount!=='string') return null;

  const match=/^(\d{1,12})(?:\.(\d{1,2})0*)?$/.exec(amount);

  return match
    ? Number(match[1])*100+
      Number((match[2]||'').padEnd(2,'0'))
    : null;
}

// Conversión a milésimas para admitir hasta 3 decimales de Zeno.
export function zenoMillis(amount){
  if(typeof amount!=='string') return null;

  const match=/^(\d{1,12})(?:\.(\d{1,3})0*)?$/.exec(amount);

  if(!match) return null;

  const result=
    Number(match[1])*1000+
    Number((match[2]||'').padEnd(3,'0'));

  return Number.isSafeInteger(result)?result:null;
}

async function call(path,options){
  let response;

  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),9000);

  try{
    response=await fetch(base+path,{
      ...options,
      redirect:'manual',
      signal:controller.signal
    });
  }catch(error){
    const timeout=
      controller.signal.aborted||
      ['TimeoutError','AbortError'].includes(error?.name);

    console.error('Zeno fetch failed',{
      name:error?.name||'Error',
      timeout
    });

    requireThat(
      false,
      timeout
        ? 'Zeno tardó demasiado en responder.'
        : 'Cloudflare no pudo conectar con la API de Zeno.',
      502
    );
  }finally{
    clearTimeout(timer);
  }

  requireThat(
    response.status<300||response.status>=400,
    'Zeno devolvió una redirección inesperada. No se reenviaron las credenciales.',
    502
  );

  const reason={
    400:'Zeno rechazó los datos del checkout.',
    401:'Zeno rechazó la clave API.',
    403:'Zeno denegó el acceso. Revisa los permisos y las restricciones de IP de la clave.',
    404:'Zeno no encontró la ruta o el checkout.',
    422:'Zeno no aceptó los datos del checkout.',
    429:'Zeno limitó temporalmente las solicitudes.'
  }[response.status]||'Zeno no pudo completar la solicitud.';

  requireThat(
    response.ok,
    reason+' (HTTP '+response.status+').',
    502
  );

  try{
    return await response.json();
  }catch{
    requireThat(false,'Zeno devolvió una respuesta que no es JSON.',502);
  }
}

export const getZenoCheckout=id=>
  call('/public/checkouts/'+encodeURIComponent(id),{
    cache:'no-store'
  });

const hostedUrl=id=>'https://pay.zenobank.io/'+id;

export async function zenoLink(request,env,db,order,create=false){

  const result={
    id:order.id,
    state:order.state
  };

  if(order.state!=='pending'||order.deadline<=now()){
    return json(result);
  }

  if(order.zeno_checkout_id){
    if(order.deadline-300>now()){
      result.redirect=hostedUrl(order.zeno_checkout_id);
    }

    return json(result);
  }

  requireThat(
    create&&zenoReady(env),
    'El checkout aún no está disponible. Si no se generó el enlace, inicia un pedido nuevo.',
    409
  );

  const expected=order.unit_amount*order.quantity;
  const expectedMillis=expected*10;

  const response=await call('/checkouts',{
    method:'POST',

    headers:{
      'Content-Type':'application/json',
      'X-API-Key':env.ZENO_API_KEY
    },

    body:JSON.stringify({

      orderId:order.id,

      priceCurrency:order.currency,

      priceAmount:(expected/100).toFixed(2),

      items:[{
        description:order.name.slice(0,256),
        quantity:order.quantity,
        unitPrice:(order.unit_amount/100).toFixed(2)
      }],

      expiresAt:new Date(
        (order.deadline-300)*1000
      ).toISOString(),

      successRedirectUrl:new URL(
        '/cliente.html'+
        (order.product_id?'#compras':'#recargas'),
        request.url
      ).href

    })
  });

  const returnedPrice=zenoMillis(response.priceAmount);

  requireThat(
    zenoId(response.id)&&
    response.orderId===order.id&&
    response.checkoutUrl===hostedUrl(response.id)&&
    response.status==='OPEN'&&
    response.priceCurrency===order.currency&&
    [expectedMillis,expectedMillis+1].includes(returnedPrice)&&
    Number.isFinite(Date.parse(response.expiresAt))&&
    Date.parse(response.expiresAt)<=((order.deadline-300)*1000)&&
    Date.parse(response.expiresAt)>Date.now(),

    'Zeno devolvió un checkout incompatible',
    502
  );

  await run(
    db,
    'UPDATE orders SET zeno_checkout_id=? WHERE id=? AND zeno_order=1',
    response.id,
    order.id
  );

  return json({
    ...result,
    redirect:response.checkoutUrl
  });
}

export async function validZenoSignature(headers,raw,secret){

  const id=headers.get('svix-id');
  const timestamp=headers.get('svix-timestamp');
  const signatures=headers.get('svix-signature');

  if(
    !/^msg_[A-Za-z0-9_-]{4,128}$/.test(id||'')||
    !/^\d{1,12}$/.test(timestamp||'')||
    Math.abs(now()-Number(timestamp))>300||
    !signatures||
    signatures.length>2048||
    !secret?.startsWith('whsec_')
  ){
    return false;
  }

  try{

    const decode=s=>
      Uint8Array.from(atob(s),c=>c.charCodeAt(0));

    const key=await crypto.subtle.importKey(
      'raw',
      decode(secret.slice(6)),
      {name:'HMAC',hash:'SHA-256'},
      false,
      ['verify']
    );

    const prefix=encoder.encode(id+'.'+timestamp+'.');

    const signed=new Uint8Array(
      prefix.length+raw.byteLength
    );

    signed.set(prefix);
    signed.set(raw,prefix.length);

    for(const value of signatures.split(' ')){

      if(
        /^v1,[A-Za-z0-9+/]{43}=$/.test(value)&&
        await crypto.subtle.verify(
          'HMAC',
          key,
          decode(value.slice(3)),
          signed
        )
      ){
        return true;
      }
    }

  }catch{
    return false;
  }

  return false;
}
