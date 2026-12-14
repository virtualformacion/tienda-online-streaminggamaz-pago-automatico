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
