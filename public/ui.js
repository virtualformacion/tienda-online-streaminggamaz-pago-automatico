export const $=id=>document.getElementById(id);
export async function api(path,data){
  const response=await fetch('/api/'+path,data===undefined?{}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  });
  const result=await response.json();
  if(!response.ok) throw Object.assign(new Error(result.error||'Error de conexión'),{status:response.status});
  return result;
}
export function node(tag,text){
  const element=document.createElement(tag);
  if(text!==undefined) element.textContent=text;
  return element;
}
export function button(text,action){
  const element=node('button',text);
  element.type='button';
  element.onclick=async()=>{
    element.disabled=true;
    const feedback=element.nextElementSibling?.classList.contains('action-error')?element.nextElementSibling:node('p');
    feedback.className='action-error';
    feedback.setAttribute('role','status');
    feedback.textContent='';
    element.after(feedback);
    try{await action()}catch(error){feedback.textContent=error.message}
    finally{element.disabled=false}
  };
  return element;
}
export function field(form,name,label,options={}){
  const wrapper=node('label',label);
  const input=node(options.multiline?'textarea':options.choices?'select':'input');
  if(options.choices) for(const [value,title] of options.choices){
    const option=node('option',title);
    option.value=value;
    input.append(option);
  }
  if(!options.multiline&&!options.choices) input.type=options.type||'text';
  input.name=name;
  input.required=options.required??true;
  if(options.type==='checkbox') input.checked=Boolean(options.value);
  else if(options.value!==undefined) input.value=options.value;
  for(const key of ['min','max','step','minLength','maxLength','autocomplete']){
    if(options[key]!==undefined) input[key]=options[key];
  }
  wrapper.append(input);
  form.append(wrapper);
  return input;
}
export function form(root,submit,handler){
  const element=node('form');
  const save=node('button',submit);
  const feedback=node('p');
  feedback.setAttribute('role','status');
  element.addEventListener('invalid',event=>{
    feedback.textContent=event.target.closest('label')?.firstChild?.textContent+': '+event.target.validationMessage;
  },true);
  element.onsubmit=async event=>{
    event.preventDefault();
    save.disabled=true;
    feedback.textContent='Guardando…';
    try{await handler(Object.fromEntries(new FormData(element)),element)}
    catch(error){feedback.textContent=error.message}
    finally{save.disabled=false;if(feedback.textContent==='Guardando…') feedback.textContent=''}
  };
  root.append(element);
  return {element,finish:()=>element.append(save,feedback)};
}
export const money=(minor,currency)=>new Intl.NumberFormat('es-CO',{
  style:'currency',currency,currencyDisplay:'code',maximumFractionDigits:currency==='COP'?0:2
}).format(minor/100);
export const date=seconds=>new Date(seconds*1000).toLocaleString('es-CO');
export const stateNames={pending:'Pendiente',paid:'Pagado',expired:'Vencido',failed:'Fallido',review:'En revisión',refunded:'Devuelto'};
export function pager(root,offset,length,read){
  if(offset>0) root.append(button('Anterior',()=>read(Math.max(0,offset-30))));
  if(length===30) root.append(button('Siguiente',()=>read(offset+30)));
}
export async function dashboard(role,views,registration){
  const status=$('status'),content=$('content');
  const authEndpoint='auth?role='+role;
  let current;
  const heading=$('view'),viewStatus=$('view-status');
  let selection=0;
  async function select(name,fromMenu=false){
    const selected=++selection;
    heading.textContent=name;
    content.replaceChildren();
    current=name;
    const mobileNavigation=fromMenu&&matchMedia('(max-width: 650px)').matches;
    viewStatus.hidden=!mobileNavigation;
    let scrollPosition;
    if(mobileNavigation){
      viewStatus.textContent='Cargando…';
      const stickyHeader=document.querySelector('header.cart-bar');
      const offset=stickyHeader?.getBoundingClientRect().height||0;
      heading.style.scrollMarginTop=(offset+12)+'px';
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:'start'});
      scrollPosition=window.scrollY;
    }
    try{
      await views[name](content);
    }catch(error){
      if(selected===selection&&mobileNavigation) viewStatus.textContent=error.message;
      throw error;
    }finally{
      if(selected===selection&&mobileNavigation){
        if(viewStatus.textContent==='Cargando…') viewStatus.hidden=true;
        if(document.activeElement===heading&&window.scrollY===scrollPosition){
          heading.scrollIntoView({block:'start'});
        }
      }
    }
  }
  async function refresh(){
    let user;
    try{user=await api(authEndpoint)}catch(error){if(error.status!==401) throw error}
    const ok=user?.role===role;
    $('private').hidden=!ok;
    $('auth').hidden=ok;
    status.textContent=ok?'Sesión iniciada'+(user.name?' · '+user.name:''):role==='customer'&&location.hash==='#registro'?'Crea tu cuenta para continuar':'Inicia sesión para continuar';
    if(ok) await select(current||(location.hash.split('?')[0]==='#buzones'&&views.Buzones?'Buzones':location.hash==='#recargas'&&views['Mis recargas']?'Mis recargas':location.hash==='#compras'&&views['Mis compras']?'Mis compras':location.hash==='#carrito'&&views['Carrito']?'Carrito':Object.keys(views)[0]));
  }
  for(const [id,action] of [['login',role==='admin'?'admin':'login'],['register','register']]){
    if(!$(id))continue;
    $(id).onsubmit=async event=>{
      event.preventDefault();
      const submit=event.target.querySelector('button');
      submit.disabled=true;
      try{
        const data=Object.fromEntries(new FormData(event.target));
        await api(authEndpoint,{action,...(action==='register'&&registration?registration(data):data)});
        event.target.reset();
        await refresh();
      }catch(error){status.textContent=error.message}
      finally{submit.disabled=false}
    };
  }
  $('logout').onclick=async()=>{try{await api(authEndpoint,{action:'logout'});await refresh()}catch(error){status.textContent=error.message}};
  document.querySelectorAll('[data-view]').forEach(link=>{
    link.onclick=async event=>{
      event.preventDefault();
      try{await select(link.dataset.view,true)}catch(error){status.textContent=error.message}
    };
  });
  try{await refresh()}catch(error){status.textContent=error.message}
}

export function binanceInstructions(root,result){
  const payment=result.binance;
  root.replaceChildren(node('h3','Pagar con Binance Pay'));
  if(result.state!=='pending'||payment.deadline*1000<=Date.now()){
    root.append(node('p','Este pedido ya no acepta pagos.'));
    return;
  }
  root.append(node('p','Envía '+(payment.amount/100).toFixed(2)+' USDT por Binance Pay al UID '+payment.uid+'.'),
    node('p','Referencia del pedido '+result.id+' · Paga antes de '+date(payment.deadline)+'.'),
    node('p','Después del envío, registra el identificador de la transacción. El comercio debe verificar el abono.'));
  if(payment.reported) root.append(node('p','Ya enviaste un identificador. El pago está pendiente de revisión.'));
  const {element,finish}=form(root,'Enviar identificador',async values=>{
    await api('store',{action:'reportBinance',id:result.id,tx:values.tx.trim()});
    element.replaceWith(node('p','Identificador recibido. El pago está pendiente de revisión.'));
  });
  field(element,'tx','Identificador de la transacción Binance Pay',{minLength:6,maxLength:100});
  finish();
}

export async function paymentForm(root,region,product=null,status=$('status'),cart=null){
  const methodOptions=region.methods;
  const balanceAvailable=Boolean((product||cart)&&region.balanceEnabled);
  if(!methodOptions.length&&!balanceAvailable){
    const message=!region.country?'No pudimos identificar tu país.':
      !region.sales?'Las compras y recargas están desactivadas temporalmente.':
      region.country==='CO'?'Wompi todavía no está habilitado para recargas.':'Por ahora no hay un medio de recarga habilitado en tu país.';
    root.append(node('p',message));
    return;
  }
  if(region.currency==='USD'&&!region.rate){root.append(node('p','La tasa USD requiere actualización.'));return}
  const references=new Map();
  async function submitPayment(data){
    try{
      const quantity=Number(data.quantity),amount=Number(data.amount),total=quote();
      const key=JSON.stringify([data.method,product?.id,quantity,amount,region.currency,total]);
      if(!references.has(key)) references.set(key,crypto.randomUUID().replaceAll('-',''));
      const request={action:cart?'checkoutCart':'checkout',items:cart?.items,requestId:references.get(key),method:data.method,
        productId:product?.id,quantity,amount,currency:region.currency,quotedTotal:total};
      const result=await api('store',request);
      if(cart&&(result.redirect||result.state==='paid')) cart.onSuccess();
      if(result.binance){binanceInstructions(root,result);return}
      if(result.redirect){location.assign(result.redirect);return}
      location.assign('cliente.html#compras');
    }catch(error){
      if(error.status===401){
        location.assign(cart?'cliente.html#carrito':product?'cliente.html?comprar='+encodeURIComponent(product.id):'cliente.html');
        return;
      }
      throw error;
    }
  }
  const {element,finish}=form(root,'Continuar',submitPayment);
  const names={balance:'Pagar con saldo',wompi:region.wompiLabel,binance:'Pagar con Binance Pay'};
  const input=cart?null:product
    ? field(element,'quantity','Cantidad',{type:'number',min:1,max:product.stock,value:1})
    : field(element,'amount','Importe en COP',{type:'number',min:2000,max:1000000000,step:1});
  const choice=methodOptions.length?field(element,'method','Método de pago',{choices:methodOptions.map(x=>[x,names[x]])}):null;
  const total=node('p');
  const note=node('p','Serás redirigido a Wompi para completar tu pago de forma segura.');
  const quote=()=>{
    if(cart) return cart.total;
    const cop=product?Math.round(product.price*(100-product.discount)/100):Number(input.value);
    const minor=region.currency==='COP'?cop*100:Math.round(cop*10000/Math.round(region.rate*100));
    return minor*(product?Number(input.value):1);
  };
  const update=()=>{
    total.textContent='Total '+money(quote(),region.currency);
    note.hidden=choice?.value!=='wompi';
  };
  if(input) input.oninput=update;
  if(choice) choice.onchange=update;
  element.append(total,note);
  update();
  if(balanceAvailable) element.append(button('Usar saldo de mi cuenta',async()=>{
    if(input&&!input.reportValidity()) return;
    await submitPayment({method:'balance',quantity:input?.value});
  }));
  if(choice) finish();
}
