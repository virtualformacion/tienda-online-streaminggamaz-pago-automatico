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
    try{await action()}catch(error){($('status')||$('checkout-status')).textContent=error.message}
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
  if(options.value!==undefined) input.value=options.value;
  if(options.type==='checkbox') input.checked=Boolean(options.value);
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
  element.onsubmit=async event=>{
    event.preventDefault();
    save.disabled=true;
    try{await handler(Object.fromEntries(new FormData(element)),element)}
    catch(error){($('status')||$('checkout-status')).textContent=error.message}
    finally{save.disabled=false}
  };
  root.append(element);
  return {element,finish:()=>element.append(save)};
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
  let current;
  async function select(name){
    $('view').textContent=name;
    content.replaceChildren();
    current=name;
    await views[name](content);
  }
  async function refresh(){
    let user;
    try{user=await api('auth')}catch(error){if(error.status!==401) throw error}
    const ok=user?.role===role;
    $('private').hidden=!ok;
    $('auth').hidden=ok;
    status.textContent=ok?'Sesión iniciada'+(user.name?' · '+user.name:''):'Inicia sesión para continuar';
    if(ok) await select(current||(location.hash==='#recargas'&&views['Mis recargas']?'Mis recargas':Object.keys(views)[0]));
  }
  for(const [id,action] of [['login',role==='admin'?'admin':'login'],['register','register']]){
    if(!$(id))continue;
    $(id).onsubmit=async event=>{
      event.preventDefault();
      const submit=event.target.querySelector('button');
      submit.disabled=true;
      try{
        const data=Object.fromEntries(new FormData(event.target));
        await api('auth',{action,...(action==='register'&&registration?registration(data):data)});
        event.target.reset();
        await refresh();
      }catch(error){status.textContent=error.message}
      finally{submit.disabled=false}
    };
  }
  $('logout').onclick=async()=>{try{await api('auth',{action:'logout'});await refresh()}catch(error){status.textContent=error.message}};
  document.querySelectorAll('[data-view]').forEach(link=>{
    link.onclick=async event=>{
      event.preventDefault();
      try{await select(link.dataset.view)}catch(error){status.textContent=error.message}
    };
  });
  try{await refresh()}catch(error){status.textContent=error.message}
}

export async function paymentForm(root,region,product=null,status=$('status')){
  const methodOptions=region.methods.filter(method=>product||method!=='balance');
  if(!region.currency||!methodOptions.length){root.append(node('p','El pago no está disponible para tu región en este momento.'));return}
  if(region.currency==='USD'&&!region.rate){root.append(node('p','La tasa USD requiere actualización.'));return}
  const id=crypto.randomUUID().replaceAll('-','');
  const {element,finish}=form(root,'Continuar',async data=>{
    try{
      const request={action:'checkout',requestId:id,method:data.method,productId:product?.id,quantity:Number(data.quantity),amount:Number(data.amount),currency:region.currency,quotedTotal:quote()};
      const result=await api('store',request);
      if(result.redirect){location.assign(result.redirect);return}
      location.assign('cliente.html#compras');
    }catch(error){
      if(error.status===401){location.assign('cliente.html');return}
      status.textContent=error.message;
    }
  });
  const names={balance:'Pagar con saldo',wompi:region.wompiLabel};
  const input=product
    ? field(element,'quantity','Cantidad',{type:'number',min:1,max:product.stock,value:1})
    : field(element,'amount','Importe en COP',{type:'number',min:2000,max:1000000000,step:1});
  const choice=field(element,'method','Método de pago',{choices:methodOptions.map(x=>[x,names[x]])});
  const total=node('p');
  const note=node('p','Serás redirigido a Wompi para completar tu pago de forma segura.');
  const quote=()=>{
    const cop=product?Math.round(product.price*(100-product.discount)/100):Number(input.value);
    const minor=region.currency==='COP'?cop*100:Math.round(cop*10000/Math.round(region.rate*100));
    return minor*(product?Number(input.value):1);
  };
  const update=()=>{
    total.textContent='Total '+money(quote(),region.currency);
    note.hidden=choice.value!=='wompi';
  };
  input.oninput=choice.onchange=update;
  element.append(total,note);
  update();
  finish();
}
