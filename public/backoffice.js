import {purchaseHistory} from './purchase-history.js?v=movil';
import {mailboxes,deviceAlerts} from './mailboxes.js?v=perfil-netflix';
import {deliveryDetails,deliveryFields} from './delivery.js?v=movil';
import {$,api,button,dashboard,date,field,form,money,node,pager,stateNames} from './ui.js?v=movil';

const saleDate=new Intl.DateTimeFormat('es-CO',{
  day:'2-digit',month:'2-digit',year:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',timeZone:'America/Bogota'
});

async function customerActivity(root,id,offset=0){
  const {orders,services}=await api('customers',{action:'history',id,offset});
  if(!Array.isArray(orders)||!Array.isArray(services)){
    throw Error('La API no devolvió el historial del cliente.');
  }
  root.replaceChildren(node('h4','Servicios activos'));
  if(!services.length) root.append(node('p','No hay servicios activos en esta página.'));
  for(const item of services){
    const expiration=new Date(item.expires_at.replace(' ','T')+'Z').getTime()/1000;
    root.append(node('p',[item.product,item.profile,'Vence '+date(expiration),'Pedido '+item.order_id].filter(Boolean).join(' · ')));
  }
  purchaseHistory(root,orders,order=>{
    const row=node('section');
    row.className='purchase-order';
    row.append(node('h4',order.name),node('p',[order.quantity+' unidades',stateNames[order.state],
      money(order.unit_amount*order.quantity,order.currency),saleDate.format((order.paid_at||order.created)*1000),order.id].join(' · ')));
    appendSaleRecord(row,order);
    appendSaleDetail(row,order.id);
    return row;
  });
  pager(root,offset,Math.max(orders.length,services.length),next=>customerActivity(root,id,next));
}

const registrationDate=new Intl.DateTimeFormat('es-CO',{
  day:'2-digit',month:'2-digit',year:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Bogota'
});
const registrationAge=new Intl.RelativeTimeFormat('es-CO',{numeric:'always'});
const registrationUnits=[
  ['year',365*86400],['month',30*86400],['day',86400],['hour',3600],['minute',60]
];

function customerRegistration(createdAt,now){
  // SQLite CURRENT_TIMESTAMP stores the registration time in UTC.
  const timestamp=typeof createdAt==='string'?Date.parse(createdAt.replace(' ','T')+'Z'):NaN;
  if(!Number.isFinite(timestamp)) return 'Registro: fecha no disponible';
  const elapsed=Math.max(0,Math.floor((now-timestamp)/1000));
  const age=registrationUnits.find(([,seconds])=>elapsed>=seconds);
  const relative=age?registrationAge.format(-Math.floor(elapsed/age[1]),age[0]):'hace menos de un minuto';
  return 'Registro: '+registrationDate.format(timestamp)+' (hora de Colombia) · '+relative;
}

async function customers(root,offset=0,term=''){
  const result=await api('customers?offset='+offset+'&q='+encodeURIComponent(term));
  root.replaceChildren();
  const search=form(root,'Buscar clientes',values=>customers(root,0,values.search));
  field(search.element,'search','Buscar por nombre, correo, teléfono o referencia de compra',{value:term,required:false,maxLength:120});
  search.finish();
  if(term) root.append(button('Limpiar búsqueda',()=>customers(root)));
  if(!result.customers.length) root.append(node('p','No se encontraron clientes.'));
  const create=form(root,'Crear cliente',async values=>{
    await api('customers',{action:'create',...values});
    await customers(root);
  });
  for(const [key,label,type] of [['name','Nombre','text'],['email','Correo','email'],['phone','Teléfono con prefijo','tel']]){
    field(create.element,key,label,{type});
  }
  field(create.element,'password','Contraseña inicial',{type:'password',minLength:12,maxLength:128,autocomplete:'new-password'});
  create.finish();
  const now=Date.now();
  for(const customer of result.customers){
    const row=node('section');
    row.append(node('h3',customer.name),node('p',(customer.blocked?'Bloqueado':'Activo')+' · '+money(customer.balance*100,'COP')));
    row.append(node('p',customerRegistration(customer.created_at,now)));
    const activity=node('details');
    const activityContent=node('div');
    activity.className='customer-purchases';
    activity.append(node('summary','Ver compras y servicios activos'),activityContent);
    activity.ontoggle=async()=>{
      if(!activity.open) return;
      activityContent.textContent='Cargando…';
      try{await customerActivity(activityContent,customer.id)}
      catch(error){activityContent.textContent=error.message}
    };
    row.append(activity);
    const edit=form(row,'Guardar datos',async values=>{
      await api('customers',{action:'edit',id:customer.id,...values});await customers(root,offset,term);
    });
    for(const [key,label,type] of [['name','Nombre','text'],['email','Correo','email'],['phone','Teléfono con prefijo','tel']]){
      field(edit.element,key,label,{value:customer[key],type});
    }
    edit.finish();
    const reset=form(row,'Restablecer contraseña',async values=>{
      if(!confirm('¿Restablecer la contraseña y cerrar las sesiones de este cliente?')) return;
      await api('customers',{action:'reset',id:customer.id,...values});
      await customers(root,offset,term);
    });
    field(reset.element,'password','Nueva contraseña',{type:'password',minLength:12,maxLength:128,autocomplete:'new-password'});
    reset.finish();
    const adjustment=form(row,'Registrar ajuste de saldo',async values=>{
      if(!confirm('¿Aplicar este ajuste al saldo del cliente?')) return;
      await api('operations',{action:'adjust',id:customer.id,amount:Number(values.amount),reference:values.reference});
      await customers(root,offset,term);
    });
    field(adjustment.element,'amount','Ajuste en COP (negativo para descontar)',{type:'number',step:1});
    field(adjustment.element,'reference','Referencia única del ajuste',{minLength:4,maxLength:100});
    adjustment.finish();
    row.append(button(customer.blocked?'Desbloquear':'Bloquear',async()=>{
      await api('customers',{action:customer.blocked?'unblock':'block',id:customer.id});
      await customers(root,offset,term);
    }),button('Eliminar cliente',async()=>{
      if(!confirm('¿Eliminar los datos de la cuenta? Verifica antes el saldo, los servicios vigentes y los pedidos abiertos.')) return;
      await api('customers',{action:'delete',id:customer.id,confirmed:true});await customers(root,offset,term);
    }));
    root.append(row);
  }
  pager(root,offset,result.customers.length,next=>customers(root,next,term));
}

function inventoryForm(root,products,save,prior=null,record=null){
  const {element,finish}=form(root,prior?'Guardar inventario':'Agregar inventario',async(values)=>{
    const kind=productKind();
    const profiles=(kind==='other'?[]:kind==='profile'?profileRows.slice(0,1):profileRows)
      .map(({id,name,pin})=>({id,name:name.value.trim(),pin:pin.value.trim()}))
      .filter(profile=>profile.name||profile.pin);
    if(profiles.some(profile=>!profile.name)) throw Error('Escribe el nombre de cada perfil que tenga PIN.');
    await save({
      action:prior?'edit':'add',id:prior?.id,productId:values.productId,service:values.service,
      email:values.email,password:values.password,code:values.code,profiles,authorized:values.authorized==='on',
      reuseAccount:values.reuseAccount==='on',
      portalSubjectPreferences:portalToggle.checked?[...selectedSubjects]:null
    });
  });
  if(!prior) field(element,'productId','Servicio',{choices:products.map(p=>[p.id,p.name])});
  const platform=field(element,'service','Plataforma de un servicio personalizado',{value:record?.service,maxLength:80,required:false});
  const selection=element.elements.namedItem('productId');
  function displayPlatform(){
    const custom=!/^(0|1|2|3|4|5|7)$/.test(prior?.product_id||selection?.value);
    platform.parentElement.hidden=!custom;
    platform.required=custom;
  }
  field(element,'email','Correo',{type:'email',required:false,value:record?.email});
  const password=field(element,'password','Contraseña de la cuenta',{type:'password',required:false,value:record?.password,autocomplete:'off'});
  const code=field(element,'code','Código de producto',{required:false,value:record?.code,autocomplete:'off'});
  const reuse=!prior&&field(element,'reuseAccount','Usar los datos guardados de esta cuenta', {type:'checkbox',required:false});
  function showAccountFields(){
    if(!reuse) return;
    const canReuse=productKind()==='profile';
    reuse.parentElement.hidden=!canReuse;
    reuse.disabled=!canReuse;
    if(!canReuse) reuse.checked=false;
    for(const input of [password,code]){
      input.disabled=reuse.checked;
      input.parentElement.hidden=reuse.checked;
    }
  }
  if(reuse) reuse.onchange=showAccountFields;
  const profileFields=node('fieldset');
  profileFields.append(node('legend','Perfiles'));
  const profileRows=[];
  const addProfile=button('Agregar otro perfil',()=>appendProfile());
  function productKind(){
    return products.find(product=>product.id===(prior?.product_id||selection?.value))?.kind;
  }
  function showProfiles(){
    const kind=productKind();
    profileFields.hidden=kind==='other';
    addProfile.hidden=kind!=='full'||profileRows.length>=20;
    for(const [index,row] of profileRows.entries()){
      row.wrapper.hidden=kind==='profile'&&index>0;
      row.name.required=kind==='profile'&&index===0;
    }
  }
  function appendProfile(profile={}){
    const wrapper=node('div');
    const name=field(wrapper,'profileName','Nombre del perfil',{value:profile.name,required:false,maxLength:80});
    const pin=field(wrapper,'profilePin','PIN',{value:profile.pin,required:false,maxLength:32,autocomplete:'off'});
    profileRows.push({id:profile.id,wrapper,name,pin});
    profileFields.insertBefore(wrapper,addProfile);
    showProfiles();
  }
  profileFields.append(addProfile);
  element.append(profileFields);
  for(const profile of record?.profiles?.length?record.profiles:[{}]) appendProfile(profile);
  if(selection) selection.onchange=()=>{displayPlatform();showProfiles();showAccountFields()};
  displayPlatform();
  showAccountFields();
  const selectedSubjects=new Set(record?.portalSubjectPreferences||[]);
  const portalToggle=field(element,'portalPreferences','Configurar asuntos para el acceso al portal de códigos',{type:'checkbox',required:false});
  const subjectPicker=node('details');
  const subjectList=node('div');
  portalToggle.checked=Boolean(record?.portalSubjectPreferences);
  subjectPicker.hidden=!portalToggle.checked;
  portalToggle.onchange=()=>{subjectPicker.hidden=!portalToggle.checked};
  subjectPicker.append(node('summary','Seleccionar asuntos'),
    node('small','La selección se guarda en inventario. El alta automática de usuarios está pendiente.'),subjectList);
  subjectPicker.ontoggle=async()=>{
    if(!subjectPicker.open) return;
    subjectList.textContent='Consultando el portal…';
    try{
      const {subjects}=await api('portal-subjects');
      subjectList.replaceChildren();
      for(const subject of new Set([...subjects,...selectedSubjects])){
        const label=node('label');
        const checkbox=node('input');
        checkbox.type='checkbox';
        checkbox.checked=selectedSubjects.has(subject);
        checkbox.onchange=()=>{if(checkbox.checked) selectedSubjects.add(subject);else selectedSubjects.delete(subject)};
        label.append(checkbox,document.createTextNode(' '+subject+(subjects.includes(subject)?'':' (ya no figura en el portal)')));
        subjectList.append(label);
      }
      if(!subjectList.childNodes.length) subjectList.textContent='El portal no tiene asuntos registrados.';
    }catch(error){subjectList.textContent=error.message}
  };
  element.append(subjectPicker);
  field(element,'authorized','Confirmo que puedo comercializar este servicio',{type:'checkbox'});
  finish();
}
function inventoryRow(item,result,refresh){
    const row=node('section');
    const items=[item.profile,{available:'Disponible',reserved:'Reservado',sold:'Vendido',expired:'Vencido'}[item.state],item.buyer,item.order_id,item.sold_at,item.expires_at];
    row.className='inventory-entry';
    row.append(node('h4',item.email||item.profile||item.product),node('p',items.filter(Boolean).join(' · ')));
    if(item.edited_at||item.added_at) row.append(node('small',(item.edited_at?'Editado: ':'Agregado: ')+date(item.edited_at||item.added_at))); else row.append(node('small','Fecha no registrada'));
    if(item.state==='sold'&&item.order_id) appendSaleDetail(row,item.order_id,'Ver entrega de la venta');
    if(item.state==='available'){
      const preview=node('div');
      const reveal=button('Ver correo y PIN',async()=>{
        if(!preview.hidden){
          preview.replaceChildren();
          preview.hidden=true;
          reveal.textContent='Ver correo y PIN';
          return;
        }
        const record=await api('inventory?id='+encodeURIComponent(item.id));
        preview.replaceChildren(node('p',record.email?'Correo: '+record.email:'Sin correo registrado'));
        for(const profile of record.profiles){
          preview.append(node('p',profile.name+(profile.pin?' · PIN: '+profile.pin:' · Sin PIN')));
        }
        if(!record.profiles.length) preview.append(node('p','Sin perfiles registrados'));
        preview.hidden=false;
        reveal.textContent='Ocultar correo y PIN';
      });
      preview.hidden=true;
      row.append(reveal,preview);
      const details=node('div');
      row.append(button('Editar',async()=>{
        const record=await api('inventory?id='+encodeURIComponent(item.id));
        details.replaceChildren();
        inventoryForm(details,result.products,async values=>{await api('inventory',values);await refresh()},item,record);
      }),button('Retirar',async()=>{
        if(!confirm('¿Retirar este registro disponible?'))return;
        await api('inventory',{action:'delete',id:item.id});await refresh();
      }),details);
    }
  return row;
}

async function inventory(root){
  const result=await api('inventory');
  root.replaceChildren();
  const refresh=()=>inventory(root);
  const add=node('details');
  add.append(node('summary','Agregar inventario'));
  if(result.products.length) inventoryForm(add,result.products,async values=>{
    await api('inventory',values);
    await refresh();
    root.prepend(node('p','Inventario agregado correctamente.'));
  });
  root.append(add,node('h3','Inventario agregado'));
  const results=node('div');
  let searchVersion=0;

  function groups(groupRoot,products,matching=null){
    groupRoot.replaceChildren();
    for(const product of products){
      const group=node('details');
      group.className='inventory-group';
      const count=state=>result.counts.find(x=>x.product_id===product.id&&x.state===state)?.quantity||0;
      const matches=matching?.filter(item=>item.product_id===product.id);
      group.append(node('summary',product.name+' ('+(matching?matches.length:product.listed)+')'));
      const contents=node('div');
      if(!matching) contents.append(node('small',count('available')+' disponibles · '+count('reserved')+' reservados · '+count('sold')+' vendidos'));
      group.append(contents);
      if(matching){
        group.open=true;
        contents.append(...matches.map(item=>inventoryRow(item,result,refresh)));
      }else{
        const rows=node('div');
        contents.append(rows);
        const read=async(offset)=>{
          const page=await api('inventory?productId='+encodeURIComponent(product.id)+'&offset='+offset);
          if(offset===0) rows.replaceChildren();
          rows.append(...page.inventory.map(item=>inventoryRow(item,result,refresh)));
          if(!page.inventory.length&&offset===0) rows.append(node('p','No hay inventario registrado.'));
          if(page.nextOffset!==null){
            const more=button('Cargar más',async()=>{await read(page.nextOffset);more.remove()});
            rows.append(more);
          }
        };
        let loaded=false;
        group.ontoggle=async()=>{
          if(!group.open||loaded) return;
          loaded=true;
          rows.textContent='Cargando…';
          try{await read(0)}catch(error){rows.textContent=error.message;loaded=false}
        };
      }
      groupRoot.append(group);
    }
  }

  const search=form(root,'Buscar',async values=>{
    const version=++searchVersion;
    const query=values.inventorySearch;
    let matches=[],offset=0;
    const read=async()=>{
      do{
        const page=await api('inventory',{action:'search',query,offset});
        if(version!==searchVersion) return;
        matches=matches.concat(page.inventory);
        offset=page.nextOffset;
      }while(!matches.length&&offset!==null);
      const ids=new Set(matches.map(item=>item.product_id));
      groups(results,result.products.filter(product=>ids.has(product.id)),matches);
      if(!matches.length) results.append(node('p','No se encontraron coincidencias.'));
      if(offset!==null) results.append(button('Buscar más coincidencias',read));
    };
    await read();
  });
  field(search.element,'inventorySearch','Buscar por correo, contraseña, perfil o PIN',{type:'search',maxLength:256,autocomplete:'off'});
  search.finish();
  search.element.append(button('Limpiar búsqueda',()=>{
    searchVersion++;
    search.element.reset();
    groups(results,result.products);
  }));
  root.append(results);
  groups(results,result.products);
}
async function manageProfileAlerts(root,orderId){
  const {profiles}=await api('profile-alerts?admin=1&order='+encodeURIComponent(orderId));
  if(!profiles.length) return;
  const panel=node('section');
  panel.append(node('h4','Avisos por perfil'));
  for(const {inventoryId,profile,product,state} of profiles){
    const row=node('div');
    const status=node('p');
    let current=state;
    const labels={available:'Disponible',used:'Usado',disabled:'Deshabilitado',reading:'En consulta'};
    const canDisable=()=>current==='available'||current==='reading';
    const control=button('',async()=>{
      ({state:current}=await api('profile-alerts?admin=1',{action:'set',orderId,inventoryId,enabled:!canDisable()}));
      update();
    });
    const update=()=>{
      status.textContent=[product,profile,labels[current]].filter(Boolean).join(' · ');
      control.textContent=canDisable()?'Deshabilitar consulta':'Habilitar un uso';
    };
    update();
    row.append(status,control);
    panel.append(row);
  }
  root.append(panel);
}
function appendSaleDetail(row,id,label='Ver detalle de venta'){
  const details=node('div');
  details.className='purchase-delivery';
  const toggle=button(label,async()=>{
    if(details.childNodes.length){
      details.replaceChildren();
      toggle.textContent=label;
      return;
    }
    const {sale,items,delivery}=await api('operations?sale='+encodeURIComponent(id));
    details.replaceChildren(node('h4','Contacto del comprador'),deliveryFields([
      ['Correo',sale.email],['Teléfono',sale.phone],['Pago confirmado',sale.paid_at?date(sale.paid_at):null]
    ]));
    for(const item of items){
      details.append(deliveryFields([
        ['Servicio',item.name],['Perfil',item.profile],['Estado',item.active?'Activo':'Inactivo'],
        ['Vencimiento',item.expires_at?date(item.expires_at):null]
      ]));
    }
    if(!items.length) details.append(node('p','Sin unidades entregadas registradas.'));
    if(delivery){
      details.append(node('h4','Entrega al cliente'),deliveryDetails(delivery));
      await manageProfileAlerts(details,id);
    }
    toggle.textContent='Ocultar detalle de venta';
  });
  row.append(toggle,details);
}
function appendSaleRecord(row,order){
  if(order.state!=='paid') return;
  const status=node('p');
  let recorded=Boolean(order.sale_recorded);
  const toggle=button('',async()=>{
    await api('operations',{action:'recordSale',id:order.id,recorded:!recorded});
    recorded=!recorded;
    render();
  });
  function render(){
    row.dataset.saleRecord=recorded?'added':'pending';
    status.textContent=recorded?'Agregada a mi base de datos':'Pendiente de registrar';
    toggle.textContent=recorded?'Volver a pendiente':'Marcar como agregada';
  }
  status.className='sale-record-status';
  status.setAttribute('role','status');
  render();
  row.append(status,toggle);
}

async function orderList(root,kind,offset=0,{reference='',day=''}={}){
  const query=new URLSearchParams({offset,type:kind});
  if(reference) query.set('reference',reference);
  if(day) query.set('day',day);
  const data=await api('operations?'+query);
  root.replaceChildren();
  if(kind==='purchases'){
    const search=form(root,'Buscar venta',values=>orderList(root,kind,0,{reference:values.reference.trim(),day:values.day}));
    field(search.element,'reference','Referencia de compra',{value:reference,maxLength:80,required:false});
    field(search.element,'day','Fecha de venta (hora de Colombia)',{type:'date',value:day,required:false});
    search.finish();
    if(reference||day) root.append(button('Limpiar búsqueda',()=>orderList(root,kind)));
  }
  if(kind==='topups') root.append(node('p','Saldo total · '+money(data.balances.cop*100,'COP')));
  if(!data.orders.length) root.append(node('p',reference||day?'No se encontraron ventas con esos filtros.':'No hay movimientos en este período.'));
  for(const order of data.orders){
    const row=node('section');
    row.append(node('h3',order.name),node('p',[order.buyer,kind==='purchases'?saleDate.format((order.paid_at||order.created)*1000):date(order.created),stateNames[order.state],money(order.unit_amount*order.quantity,order.currency)].join(' · ')),
      node('small','Referencia '+order.id),node('p',order.receipts||''));
    if(kind==='purchases'){
      row.className='purchase-order';
      appendSaleRecord(row,order);
      appendSaleDetail(row,order.id);
    }
    if(order.method==='binance'&&order.state==='pending'&&order.binance_tx){
      row.append(node('p','Binance Pay · '+(order.binance_amount/100).toFixed(2)+' USDT · '+order.binance_tx),
        button('Confirmar abono Binance',async()=>{
          if(!confirm('¿Comprobaste que este identificador corresponde al pago de este cliente? GAMAZ también comprobará el abono en Binance.'))return;
          await api('operations',{action:'approveBinance',id:order.id,confirmed:true});
          await orderList(root,kind,offset,{reference,day});
        }));
    }
    if(['paid','review'].includes(order.state)){
      const panel=node('details');
      panel.append(node('summary','Registrar devolución'));
      const {element,finish}=form(panel,'Registrar devolución',async values=>{
        await api('operations',{action:'refund',id:order.id,reference:values.reference,confirmed:values.confirmed==='on'});
        await orderList(root,kind,offset,{reference,day});
      });
      field(element,'reference','Referencia única');
      field(element,'confirmed',order.method==='balance'?'Confirmo la devolución al saldo':'Confirmo que la devolución ya se procesó en el proveedor',{type:'checkbox'});
      finish();
      row.append(panel);
    }
    root.append(row);
  }
  pager(root,offset,data.orders.length,next=>orderList(root,kind,next,{reference,day}));
}
function binancePayments(root){
  const payments=node('div');
  root.append(node('p','Consulta de pagos Binance Pay recibidos en el UID configurado. Período: últimos siete días.'),
    button('Consultar Binance Pay',async()=>{
      const result=await api('binance-history',{});
      payments.replaceChildren();
      if(!result.payments.length) payments.append(node('p','No se encontraron pagos recibidos con el UID configurado.'));
      for(const payment of result.payments){
        payments.append(node('p',[date(payment.time/1000),payment.amount+' '+payment.currency,payment.id].join(' · ')));
      }
      if(result.scanned===100) payments.append(node('small','Binance devolvió el máximo de 100 registros para esta consulta.'));
    }),payments);
}
async function renderSettings(root,section){
  const {settings,wompiReady,binanceReady,zenoReady}=await api('operations');
  root.replaceChildren();
  const payments=section==='payments';
  const {element,finish}=form(root,payments?'Guardar métodos de pago':'Guardar tasa de cambio',async values=>{
    await api('operations',payments?{action:'paymentSettings',sales:values.sales==='on',wompi:wompiReady}:
      {action:'exchangeSettings',rate:values.rate,rateSource:values.rateSource,rateDate:values.rateDate});
    await renderSettings(root,section);
    root.prepend(node('p',payments?'Configuración de pagos guardada.':'Tasa de cambio guardada.'));
  });
  if(payments){
    field(element,'sales','Habilitar compras y recargas',{type:'checkbox',value:settings.sales});

    element.append(node('p',wompiReady?'Wompi configurado. Verifica un pago y su notificación antes de abrir ventas.':'Completa la llave pública y los secretos de integridad y eventos en Cloudflare.'));
    element.append(node('p',zenoReady?'Binance Pay mediante Zeno disponible.':'Configura Zeno para habilitar el checkout automático de Binance Pay.'));
  }else{
    field(element,'rate','Tasa COP por USD',{type:'number',min:100,max:100000,step:0.01,value:settings.rate??'',required:false});
    field(element,'rateSource','Enlace de la fuente',{type:'url',value:settings.rate_source??'',required:false});
    field(element,'rateDate','Fecha de la tasa',{type:'date',value:settings.rate_at?new Date(settings.rate_at*1000).toISOString().slice(0,10):'',required:false});
  }
  finish();
  if(payments){
    const reconciliation=node('details');
    reconciliation.append(node('summary','Consulta administrativa de abonos Binance Pay'));
    if(binanceReady) binancePayments(reconciliation);
    else reconciliation.append(node('p','Completa las variables de Binance en Cloudflare para consultar transferencias.'));
    root.append(reconciliation);
  }
}
dashboard('admin',{
  'Resumen de ventas':async root=>{
    const data=await api('operations');
    root.append(node('p',data.totals.quantity+' pedidos pagados · '+money(data.totals.sales*100,'COP')));
  },
  'Administrar clientes':customers,
  'Inventario':inventory,
  'Buzones':mailboxes,
  'Avisos de nuevo dispositivo':deviceAlerts,
  'Historial de ventas':root=>orderList(root,'purchases'),
  'Saldos y recargas':root=>orderList(root,'topups'),
  'Métodos de pago':root=>renderSettings(root,'payments'),
  'Configuración':root=>renderSettings(root,'exchange')
});
