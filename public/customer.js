import {purchaseHistory} from './purchase-history.js?v=movil';
import {alertBody} from './mailboxes.js?v=perfil-netflix';
import {codeConsultationLinks,deliveryDetails,deliveryText} from './delivery.js?v=movil';
import {stockIndicator} from './store-visuals.js';
import {addToCart,showCart} from './cart.js';
import {$,api,binanceInstructions,button,dashboard,date,field,form,money,node,pager,paymentForm,stateNames} from './ui.js?v=movil';

const desiredProduct=new URL(location.href).searchParams.get('comprar');
function showAuthForm(focus=false){
  const register=location.hash==='#registro';
  $('login').hidden=register;
  $('register').hidden=!register;
  if(focus && !$('auth').hidden){
    $('status').textContent=register?'Crea tu cuenta para continuar':'Inicia sesión para continuar';
    (register?$('register'):$('login')).querySelector('input').focus();
  }
}
showAuthForm();
window.addEventListener('hashchange',()=>showAuthForm(true));

const prefixGroups={'57':'Colombia','51':'Perú','1':'EE. UU., Canadá y Caribe','34':'España','52':'México','54':'Argentina','55':'Brasil','56':'Chile','58':'Venezuela','593':'Ecuador','591':'Bolivia','595':'Paraguay','598':'Uruguay','507':'Panamá','506':'Costa Rica','502':'Guatemala','503':'El Salvador','504':'Honduras','505':'Nicaragua','53':'Cuba','44':'Reino Unido','33':'Francia','49':'Alemania','39':'Italia','351':'Portugal','61':'Australia','91':'India','81':'Japón','82':'Corea del Sur','86':'China'};
for(const code of ['57',...Object.keys(prefixGroups).filter(x=>x!=='57'),'other']){
  const option=node('option',code==='other'?'Otro prefijo':prefixGroups[code]+' +'+code);
  option.value=code;
  $('prefix').append(option);
}
const extra=field($('register'),'customPrefix','Prefijo internacional',{required:false});
extra.parentElement.hidden=true;
$('prefix').onchange=()=>{
  extra.required=$('prefix').value==='other';
  extra.parentElement.hidden=!extra.required;
};
async function profileAlerts(root,orderId){
  const {profiles}=await api('profile-alerts?order='+encodeURIComponent(orderId));
  const labels={
    available:'Consultar último aviso',
    reading:'Consultando…',
    used:'Botón deshabilitado',
    disabled:'Botón deshabilitado'
  };
  for(const {inventoryId,profile,product,state} of profiles){
    const container=node('section');
    const result=node('div');
    const status=node('p',state==='used'?'Este perfil ya usó su intento y recibio su codigo de inicio de sesion.':'');
    status.setAttribute('role','status');
    const consult=node('button');
    consult.type='button';
    consult.className='profile-alert-button';
    const showState=current=>{
      consult.dataset.alertState=current;
      consult.textContent=labels[current];
      consult.disabled=current!=='available';
      consult.setAttribute('aria-busy',String(current==='reading'));
    };
    showState(state);
    consult.onclick=async()=>{
      if(consult.disabled) return;
      showState('reading');
      status.textContent='';
      let delivered=false;
      try{
        const {message}=await api('profile-alerts',{action:'read',orderId,inventoryId});
        if(!message){
          status.textContent='No se encontró resultado. Solicita en tu dispositivo el codigo de inicio de sesion.';
          return;
        }
        delivered=true;
        status.textContent='Este perfil ya usó su intento y recibio su codigo de inicio de sesion.';
        result.replaceChildren(alertBody(message));
      }catch(error){
        status.textContent=error.message;
      }finally{
        showState(delivered?'used':'available');
      }
    };
    container.append(node('h4',[product,profile].filter(Boolean).join(' · ')),consult,status,result);
    root.append(container);
  }
}
async function orders(root,topups,offset=0){
  const result=await api('store?offset='+offset+'&type='+(topups?'topups':'purchases'));
  root.replaceChildren();
  if(topups&&!result.orders.length) root.append(node('p','Aún no tienes recargas.'));
  const render=order=>{
    const row=node('section');
    if(!topups) row.className='purchase-order';
    row.append(node('h3',order.name),node('p',stateNames[order.state]+' · '+date(order.created)+' · '+money(order.unit_amount*order.quantity,order.currency)),node('small','Referencia '+order.id));
    if(order.state==='pending'&&order.method==='binance'){
      const detail=node('div');
      row.append(button('Ver instrucciones de Binance Pay',async()=>{
        binanceInstructions(detail,await api('store',{action:'resume',id:order.id}));
      }),detail);
    }
    if(order.state==='pending'&&['wompi','zeno'].includes(order.method)) row.append(button('Continuar pago',async()=>{
      const result=await api('store',{action:'resume',id:order.id});
      if(result.redirect) location.assign(result.redirect);
      else await orders(root,topups,offset);
    }));
    if(!topups&&order.state==='paid'){
      const details=node('div');
      details.className='purchase-delivery';
      row.append(button('Ver entrega',async()=>{
        const result=await api('store?delivery='+order.id);
        const text=deliveryText(result);
        details.replaceChildren(node('h4','Datos de entrega'),deliveryDetails(result));
        let copyText=text;
        const links=codeConsultationLinks(result.items);
        for(const {label,url} of links){
          const title='Consulta de códigos'+(links.length>1?' ('+label+')':'')+': ';
          const link=node('a',url);
          link.href=url;
          const consultation=node('p',title);
          consultation.append(link);
          details.append(consultation);
          copyText+='\n'+title+url;
        }
        details.append(button('Copiar entrega',()=>navigator.clipboard.writeText(copyText)));
        await profileAlerts(details,order.id);
      }),details);
    }
    return row;
  };
  if(topups) for(const order of result.orders) root.append(render(order));
  else purchaseHistory(root,result.orders,render);
  pager(root,offset,result.orders.length,next=>orders(root,topups,next));
}
async function formattedBalance(){
  const [store,region]=await Promise.all([api('store'),api('region')]);
  return region.currency==='USD'&&region.rate
    ?money(Math.round(store.balance*10000/Math.round(region.rate*100)),'USD')
    :money(store.balance*100,'COP');
}
async function refreshHeaderBalance(){
  if($('private').hidden) return;
  try{
    const balance=await formattedBalance();
    if(!$('private').hidden) $('balance-amount').textContent='Saldo disponible: '+balance;
  }catch{
    $('balance-amount').textContent='Saldo no disponible';
  }
}
const privatePanel=$('private');
function updateHeaderVisibility(){
  $('account-balance').hidden=privatePanel.hidden;
  $('balance-amount').textContent='Consultando saldo…';
}
new MutationObserver(updateHeaderVisibility).observe(privatePanel,{attributes:true,attributeFilter:['hidden']});
window.addEventListener('focus',refreshHeaderBalance);
window.addEventListener('pageshow',event=>{if(event.persisted) void refreshHeaderBalance()});

const views={
  'Comprar servicios':async root=>{
    const [region,products]=await Promise.all([api('region'),api('catalog')]);
    const available=products.filter(product=>product.approved&&product.price>0);
    if(!available.length){root.append(node('p','Por ahora no hay servicios disponibles.'));return}
    const selected=available.find(p=>p.id===desiredProduct&&p.stock>0);
    const checkout=node('div');
    const catalog=node('div');
    catalog.className='account-catalog';
    for(const product of available){
      const entry=node('article');
      entry.className='service-card';
      const image=node('img');
      image.src=product.image||'logo.jpg';
      image.alt='';
      image.loading='lazy';
      const summary=node('div');
      const price=Math.round(product.price*(100-product.discount)/100);
      const minor=region.currency==='COP'?price*100:region.currency==='USD'&&region.rate
        ?Math.round(price*10000/Math.round(region.rate*100)):0;
      const priceLine=node('strong',minor?money(minor,region.currency):'Precio pendiente');
      priceLine.className='service-price';
      summary.append(node('h3',product.name),priceLine);
      if(product.reserved) summary.append(node('p',product.reserved+' en espera de pago'));
      const buy=button('Comprar',async()=>{
        checkout.replaceChildren(node('h3',product.name));
        await paymentForm(checkout,region,product);
        checkout.scrollIntoView({block:'nearest'});
      });
      buy.disabled=!product.stock||!minor;
      summary.append(buy);
      const add=addToCart(product);
      add.disabled=!product.stock;
      summary.append(add);
      entry.append(stockIndicator(product.stock),image,summary);
      catalog.append(entry);
    }
    root.append(catalog,checkout);
    if(selected) await paymentForm(checkout,region,selected);
  },
  'Carrito':showCart,
  'Mis compras':root=>orders(root,false),
  'Mi saldo':async root=>{
    const balance=await formattedBalance();
    if(!privatePanel.hidden) $('balance-amount').textContent='Saldo disponible: '+balance;
    root.append(node('p',balance));
  },
  'Recargar saldo':async root=>paymentForm(root,await api('region')),
  'Mis recargas':root=>orders(root,true),
  'Mi perfil':async root=>{
    const account=await api('auth?role=customer');
    root.append(node('p',account.name),node('p',account.email),node('p',account.phone));
    const {element,finish}=form(root,'Cambiar contraseña',async values=>{
      await api('customers',{action:'password',...values});
      location.reload();
    });
    field(element,'current','Contraseña actual',{type:'password',autocomplete:'current-password'});
    field(element,'password','Nueva contraseña',{type:'password',minLength:12,maxLength:128,autocomplete:'new-password'});
    finish();
  }
};
const accountViews=Object.fromEntries(Object.entries(views).map(([name,render])=>[name,root=>{
  if(name==='Mi saldo') return render(root);
  return Promise.all([render(root),refreshHeaderBalance()]);
}]));
dashboard('customer',accountViews,data=>{
  const code=$('prefix').value==='other'?data.customPrefix.replace(/^\+/,''):$('prefix').value;
  if(!/^[1-9]\d{0,2}$/.test(code)) throw Error('Prefijo internacional inválido');
  return {...data,phone:'+'+code+data.phone};
});
