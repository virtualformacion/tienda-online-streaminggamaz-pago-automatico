import {$,api,button,money,node,paymentForm} from './ui.js';
const dialog=$('payment');
const checkout=$('checkout');
checkout.removeAttribute('id');
const content=node('div');
checkout.replaceWith(content);
const status=$('checkout-status');
let region={methods:[]};
async function open(product){
  $('heading').textContent=product?.name||'Recargar saldo';
  status.textContent='';
  content.replaceChildren();
  await paymentForm(content,region,product,status);
  dialog.showModal();
}
$('topup').onclick=()=>open(null);
$('shop').onclick=()=>$('catalog').scrollIntoView({behavior:'smooth'});
$('purchases').onclick=()=>location.assign('cliente.html#compras');
$('transactions').onclick=()=>location.assign('cliente.html#recargas');
$('close-payment').onclick=()=>dialog.close();
$('support').onclick=()=>$('menu').hidden=!$('menu').hidden;
for(const message of ['Tengo problemas para pagar','Tengo problemas con mi cuenta','¿Dónde puedo ver mi cuenta?','Otra consulta']){
  const link=node('a',message);
  link.href='https://wa.me/573206199480?text='+encodeURIComponent('Hola, '+message);
  link.target='_blank';
  link.rel='noopener noreferrer';
  $('links').append(link);
}
async function load(){
  const [detected,products,account]=await Promise.all([api('region'),api('catalog'),api('store').catch(()=>null)]);
  region=detected;
  $('country').textContent=region.country?'País detectado · '+new Intl.DisplayNames(['es'],{type:'region'}).of(region.country):'País no identificado. Los pagos requieren conocer tu región.';
  $('balance').textContent=account&&region.currency==='COP'?money(account.balance*100,'COP'):
    account&&region.rate&&region.currency==='USD'?money(Math.round(account.balance*10000/Math.round(region.rate*100)),'USD'):'—';
  for(const product of products){
    const card=node('article');
    card.className='product';
    const image=node('img');
    image.src=product.image||'logo.jpg';
    image.alt=product.name;
    const body=node('div');
    const price=Math.round(product.price*(100-product.discount)/100);
    const minor=region.currency==='COP'?price*100:region.rate?Math.round(price*10000/Math.round(region.rate*100)):0;
    const buy=button('Comprar',()=>open(product));
    buy.disabled=!region.sales||!region.currency||!product.approved||!product.stock||!minor;
    body.append(node('h3',product.name),node('small',product.category+' · '+product.days+' días'));
    if(product.description) body.append(node('p',product.description));
    body.append(node('p',product.approved&&minor?money(minor,region.currency):'Precio pendiente'));
    if(product.approved) body.append(node('small',product.stock?product.stock+' disponibles':'Agotado'));
    body.append(buy);
    card.append(image,body);
    $('catalog').append(card);
  }
}
load().catch(error=>{$('country').textContent=error.message;$('catalog').textContent='Catálogo no disponible'});
