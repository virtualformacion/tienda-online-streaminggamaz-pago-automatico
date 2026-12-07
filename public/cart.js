import {$,api,button,field,money,node,paymentForm} from './ui.js';

const key='gamaz-cart-v1';
const cartLink=$('cart-link');

function readCart(){
  try{
    const items=JSON.parse(localStorage.getItem(key)||'[]');
    return Array.isArray(items)?items:[];
  }catch{return []}
}

function updateCount(){
  if(cartLink) cartLink.textContent='🛒 Carrito ('+readCart().reduce((sum,item)=>sum+item.quantity,0)+')';
}

function saveCart(items){
  localStorage.setItem(key,JSON.stringify(items));
  updateCount();
}

export function addToCart(product){
  return button('Añadir al carrito',()=>{
    const items=readCart();
    const entry=items.find(item=>item.id===product.id);
    if(entry){
      if(entry.quantity>=Math.min(product.stock,50)) throw Error('No hay más unidades disponibles para este producto.');
      entry.quantity++;
    }else{
      if(items.length>=20) throw Error('El carrito admite hasta 20 productos distintos.');
      items.push({id:product.id,quantity:1});
    }
    saveCart(items);
  });
}

export async function showCart(root){
  const [region,products]=await Promise.all([api('region'),api('catalog')]);
  function render(){
    root.replaceChildren();
    const items=readCart();
    if(!items.length){root.append(node('p','Tu carrito está vacío.'));return}
    let total=0,ready=Boolean(region.currency&&(region.currency!=='USD'||region.rate));
    for(const entry of items){
      const product=products.find(item=>item.id===entry.id);
      const row=node('article');
      row.append(node('h3',product?.name||'Servicio no disponible'));
      if(product?.approved&&product.price>0){
        const price=Math.round(product.price*(100-product.discount)/100);
        const unit=region.currency==='COP'?price*100:region.rate?Math.round(price*10000/Math.round(region.rate*100)):0;
        if(unit>0){
          total+=unit*entry.quantity;
          row.append(node('p',money(unit,region.currency)+' por unidad · Subtotal '+money(unit*entry.quantity,region.currency)));
        }else ready=false;
        const input=field(row,'quantity','Cantidad',{type:'number',min:1,max:Math.min(50,product.stock),value:entry.quantity});
        input.onchange=()=>{
          if(!input.reportValidity()) return;
          entry.quantity=Number(input.value);
          saveCart(items);
          render();
        };
        if(entry.quantity>product.stock){ready=false;row.append(node('p','Disponibles: '+product.stock));}
      }else ready=false;
      row.append(button('Quitar del carrito',()=>{saveCart(items.filter(item=>item.id!==entry.id));render()}));
      root.append(row);
    }
    if(region.currency&&(region.currency!=='USD'||region.rate)) root.append(node('strong','Total '+money(total,region.currency)));
    if(!ready){root.append(node('p','Ajusta las cantidades o retira los servicios que no estén disponibles antes de pagar.'));return}
    const checkout=node('div');
    const pay=button('Pagar carrito',async()=>{
      checkout.replaceChildren();
      await paymentForm(checkout,region,null,undefined,{items,total,onSuccess:()=>saveCart([])});
      pay.hidden=true;
    });
    root.append(pay,checkout);
  }
  render();
}

updateCount();
window.addEventListener('storage',updateCount);
