import {node} from './ui.js';

export function deliveryFields(fields){
  const list=node('dl');
  list.className='delivery-fields';
  for(const [label,value] of fields){
    if(value===undefined||value===null||value==='') continue;
    const field=node('div');
    field.append(node('dt',label),node('dd',value));
    list.append(field);
  }
  return list;
}

export function deliveryDetails(result){
  const details=node('div');
  details.className='delivery-details';
  if(result.message) details.append(node('p',result.message));
  for(const item of result.items){
    const card=node('div');
    card.className='delivery-card';
    card.append(node('h5',item.product),deliveryFields([
      ['Correo',item.email],
      ['Contraseña',item.password],
      ['Código del producto',item.code],
      ...item.profiles.flatMap(profile=>[['Perfil',profile.name],['PIN',profile.pin]]),
      ['Vencimiento',item.expires+' UTC']
    ]));
    details.append(card);
  }
  if(!result.items.length) details.append(node('p','La vigencia de la entrega terminó.'));
  if(result.warranty) details.append(node('p',result.warranty));
  return details;
}

export function deliveryText(result){
  const lines=[result.message];
  for(const item of result.items){
    lines.push(item.product,item.email?'Correo: '+item.email:'',item.password?'Contraseña: '+item.password:'',
      item.code?'Código del producto: '+item.code:'',...item.profiles.map(p=>'Perfil '+p.name+(p.pin?' · PIN '+p.pin:'')),
      'Vence '+item.expires+' UTC');
  }
  if(!result.items.length) lines.push('La vigencia de la entrega terminó.');
  lines.push(result.warranty);
  return lines.filter(Boolean).join('\n');
}

export function codeConsultationLinks(items){
  const links=[];
  const profiles=items.some(item=>item.kind==='profile');
  const other=items.some(item=>item.kind!=='profile'&&item.kind!=='full');
  if(profiles||other){
    const label=profiles?(other?'perfiles y otros servicios':'perfiles'):'otros servicios';
    links.push({label,url:'https://streaming-gamaz-hogar.pages.dev/'});
  }
  if(items.some(item=>item.kind==='full')){
    links.push({label:'cuentas completas',url:'https://gamaz.pages.dev/'});
  }
  return links;
}
