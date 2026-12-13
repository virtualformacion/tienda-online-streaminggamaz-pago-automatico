import {api,button,field,form,node} from './ui.js';

function mailboxForm(root,providers,record,refresh){
  const {element,finish}=form(root,record?'Guardar cambios':'Agregar buzón',async(values,element)=>{
    await api('mailboxes',{...values,id:record?.id,action:'save'});
    await refresh();
  });
  field(element,'name','Nombre del buzón',{value:record?.name,maxLength:100});
  const email=field(element,'email','Correo',{type:'email',value:record?.email});
  const provider=field(element,'provider','Proveedor',{value:record?.provider||'auto',
    choices:[['auto','Detectar por el correo'],...providers.map(p=>[p.id,p.name])]});
  const advanced=node('details');
  advanced.append(node('summary','Servidor y carpeta IMAP'));
  field(advanced,'folder','Carpeta (INBOX por defecto)',{value:record?.folder,required:false,maxLength:150});
  const host=field(advanced,'host','Servidor IMAP',{value:record?.host,required:false});
  const port=field(advanced,'port','Puerto',{type:'number',min:1,max:65535,value:record?.port,required:false});
  const security=field(advanced,'security','Cifrado',{value:record?.security||'tls',
    choices:[['tls','SSL/TLS'],['starttls','STARTTLS']]});
  const username=field(advanced,'username','Usuario IMAP (opcional)',{value:record?.username,required:false});
  const password=field(element,'password','Clave de aplicación o contraseña IMAP',{
    type:'password',autocomplete:'new-password',required:false,maxLength:4096});
  element.append(advanced);
  finish();
  const microsoftPanel=node('div');
  const accepted=field(microsoftPanel,'confirmed','Autorizo mi propio buzón con el cliente público mostrado por Microsoft (Thunderbird por defecto)',{type:'checkbox',required:false});
  const flowView=node('div');
  const connect=button('Conectar con código de Microsoft',async()=>{
    if(!element.reportValidity()) return;
    if(!accepted.checked) throw Error('Marca la confirmación para continuar.');
    const values=Object.fromEntries(new FormData(element));
    const flow=await api('mailboxes',{...values,id:record?.id,action:'deviceStart',confirmed:true});
    const link=node('a','Abrir Microsoft para autorizar');
    link.href=flow.verificationUri;
    link.target='_blank';
    link.rel='noopener noreferrer';
    const status=node('p','Esperando autorización…');
    let active=true,timer;
    const cancel=button('Cancelar',async()=>{
      active=false;
      clearTimeout(timer);
      await api('mailboxes',{action:'deviceCancel',flowId:flow.flowId});
      flowView.replaceChildren();
      connect.hidden=false;
    });
    const poll=async()=>{
      if(!active||!flowView.isConnected) return;
      try{
        const result=await api('mailboxes',{action:'devicePoll',flowId:flow.flowId});
        if(!active||!flowView.isConnected) return;
        if(result.pending) timer=setTimeout(poll,result.interval*1000);
        else{
          await refresh();
          root.closest('#content')?.prepend(node('p','Buzón Microsoft autorizado y conexión IMAP comprobada.'));
        }
      }catch(error){
        status.textContent=error.message;
        connect.hidden=false;
      }
    };
    connect.hidden=true;
    flowView.replaceChildren(node('p','Código de Microsoft: '+flow.userCode),link,status,cancel);
    timer=setTimeout(poll,flow.interval*1000);
  });
  microsoftPanel.append(connect,flowView);
  element.append(microsoftPanel);
  const showMode=()=>{
    const domain=email.value.trim().toLowerCase().split('@')[1];
    const microsoft=provider.value==='microsoft'||provider.value==='auto'&&providers.find(p=>p.id==='microsoft')?.domains.includes(domain);
    password.parentElement.hidden=microsoft;
    password.disabled=microsoft;
    microsoftPanel.hidden=!microsoft;
    for(const input of [host,port,security,username]) input.disabled=microsoft;
    if(provider.value==='custom') advanced.open=true;
  };
  provider.onchange=()=>{
    host.value='';
    port.value='';
    security.value='tls';
    username.value='';
    showMode();
  };
  email.oninput=showMode;
  showMode();
}

export async function mailboxes(root){
  const result=await api('mailboxes');
  const refresh=()=>mailboxes(root);
  root.replaceChildren();
  const query=new URLSearchParams(location.hash.split('?')[1]);
  const message=query.get('ok')||query.get('error');
  if(message){
    root.append(node('p',message));
    history.replaceState(null,'','#buzones');
  }
  const add=node('details');
  add.open=!result.mailboxes.length;
  add.append(node('summary','Agregar buzón'));
  mailboxForm(add,result.providers,null,refresh);
  root.append(add);
  for(const record of result.mailboxes){
    const row=node('section');
    const status=node('p');
    const editor=node('details');
    editor.append(node('summary','Editar buzón'));
    mailboxForm(editor,result.providers,record,refresh);
    row.append(node('h3',record.name),node('p',[record.email,result.providers.find(p=>p.id===record.provider)?.name,
      record.active?'Activo':'Inactivo'].filter(Boolean).join(' · ')),
      button('Probar conexión',async()=>{
        status.textContent='';
        await api('mailboxes',{action:'test',id:record.id});
        status.textContent='Conexión IMAP correcta.';
      }),
      button(record.active?'Desactivar':'Activar',async()=>{
        await api('mailboxes',{action:'toggle',id:record.id});
        await refresh();
      }),
      button('Eliminar',async()=>{
        if(!confirm('¿Eliminar este buzón del panel?')) return;
        await api('mailboxes',{action:'delete',id:record.id});
        await refresh();
      }),editor,status);
    root.append(row);
  }
}

export function alertBody(message){
  if(!message.html?.trim()) return node('pre',message.text||'Mensaje sin texto.');

  const template=node('template');
  template.innerHTML=message.html;
  template.content.querySelectorAll('script, iframe, frame, object, embed, form, base, meta, link')
    .forEach(element=>element.remove());
  template.content.querySelectorAll('a, area').forEach(element=>element.removeAttribute('href'));

  const preview=node('iframe');
  preview.title='Cuerpo del correo: '+message.subject;
  preview.setAttribute('sandbox','');
  preview.referrerPolicy='no-referrer';
  preview.loading='lazy';
  preview.style.cssText='display:block;width:100%;height:75vh;min-height:320px;border:0;border-radius:8px;background:white';
  preview.srcdoc=`<!doctype html><html lang="es"><head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
    <style>body{margin:0;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>
    </head><body>${template.innerHTML}</body></html>`;
  return preview;
}

export function deviceAlerts(root){
  const results=node('div');
  const progress=node('p');
  progress.setAttribute('role','status');
  const search=button('Consultar avisos',async()=>{
    results.replaceChildren();
    progress.textContent='Cargando buzones activos…';
    try{
      const {mailboxes}=await api('mailboxes');
      const active=mailboxes.filter(mailbox=>mailbox.active);
      if(!active.length){
        progress.textContent='No hay buzones activos.';
        return;
      }
      let latest,failed=0,unreadable=0;
      for(const [index,mailbox] of active.entries()){
        if(!results.isConnected) return;
        progress.textContent=`Consultando buzón ${index+1} de ${active.length}…`;
        try{
          const result=await api('mailboxes',{action:'deviceAlerts',id:mailbox.id});
          unreadable+=result.unreadable;
          for(const message of result.messages){
            const timestamp=message.receivedAt??Date.parse(message.date);
            const receivedAt=Number.isFinite(timestamp)?timestamp:-Infinity;
            if(!latest||receivedAt>latest.receivedAt) latest={message,email:mailbox.email,receivedAt};
          }
        }catch(error){
          failed++;
          results.append(node('p',mailbox.email+' · '+error.message));
        }
      }
      if(latest){
        const {message,email,receivedAt}=latest;
        const card=node('section');
        const received=Number.isFinite(receivedAt)?new Date(receivedAt).toLocaleString('es-CO',{timeZone:'America/Bogota'}):'';
        card.append(node('h3',message.subject),
          node('p',[email,message.from,received].filter(Boolean).join(' · ')),
          alertBody(message));
        results.prepend(card);
      }
      const summary=[latest?'Mostrando el aviso más reciente.':'No se encontraron mensajes en los buzones consultados.'];
      if(failed) summary.push(`Buzones que no se pudieron consultar: ${failed}.`);
      if(unreadable) summary.push(`Coincidencias que no se pudieron leer: ${unreadable}.`);
      progress.textContent=summary.join(' ');
    }catch(error){
      progress.textContent='';
      throw error;
    }
  });
  root.append(node('p','Busca «Un nuevo dispositivo está usando tu cuenta» entre los 10 correos más recientes de la carpeta configurada en cada buzón activo y muestra solo la coincidencia más reciente.'),search,progress,results);
}
