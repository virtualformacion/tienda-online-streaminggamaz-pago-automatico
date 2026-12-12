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
