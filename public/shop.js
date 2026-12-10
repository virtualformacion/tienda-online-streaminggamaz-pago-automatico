import {stockIndicator} from './store-visuals.js';
import {addToCart} from './cart.js';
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
  const available=products.filter(product=>product.approved&&product.price>0);
  if(!available.length) $('catalog').append(node('p','Por ahora no hay servicios disponibles.'));
  for(const product of available){
    const card=node('article');
    card.className='product';
    const image=node('img');
    image.src=product.image||'logo.jpg';
    image.alt=product.name;
    const body=node('div');
    const price=Math.round(product.price*(100-product.discount)/100);
    const minor=region.currency==='COP'?price*100:region.rate?Math.round(price*10000/Math.round(region.rate*100)):0;
    const buy=button('Comprar',()=>account?open(product):location.assign('cliente.html?comprar='+encodeURIComponent(product.id)));
    buy.disabled=!product.stock||Boolean(account)&&(!region.sales||!region.currency||!minor);
    body.append(node('h3',product.name),node('small',product.category+' · '+product.days+' días'));
    if(product.description) body.append(node('p',product.description));
    body.append(node('p',product.approved&&minor?money(minor,region.currency):'Precio pendiente'));
    body.append(buy);
    const add=addToCart(product);
    add.disabled=!product.stock;
    body.append(add);
    card.append(stockIndicator(product.stock),image,body);
    $('catalog').append(card);
  }
}
load().catch(error=>{$('catalog').textContent='Catálogo no disponible'});
