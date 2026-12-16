import {node} from './ui.js';

const platforms=[
  [/\bnetflix\b/i,'Netflix'],
  [/\bdisney\b/i,'Disney Plus'],
  [/\b(?:prime(?:\s+video)?|amazon)\b/i,'Prime Video'],
  [/\b(?:hbo(?:\s*max)?|max)\b/i,'HBO Max']
];

function category(order){
  if(order.bundle||/\bcombo\b|^compra del carrito$/i.test(order.name)) return 'Combos y carritos';
  const match=platforms.find(([pattern])=>pattern.test(order.name));
  return match?.[1]||order.category?.trim()||'Otros servicios';
}

export function purchaseHistory(root,orders,render){
  const paid=orders.filter(order=>order.state==='paid');
  const expired=orders.filter(order=>order.state==='expired');
  const others=orders.filter(order=>order.state!=='paid'&&order.state!=='expired');
  for(const [title,list] of [['Compras pagadas',paid],['Pedidos vencidos',expired],['Otros pedidos',others]]){
    if(list===others&&!list.length) continue;
    const section=node('section');
    section.className='purchase-group';
    section.append(node('h3',title));
    if(!list.length) section.append(node('p','No hay pedidos en esta sección.'));
    const groups=new Map();
    for(const order of list){
      const label=category(order);
      if(!groups.has(label)) groups.set(label,[]);
      groups.get(label).push(order);
    }
    for(const [label,items] of [...groups].sort(([a],[b])=>a.localeCompare(b,'es'))){
      const group=node('details');
      group.className='purchase-platform';
      group.open=groups.size===1&&list!==expired;
      group.append(node('summary',label+' ('+items.length+')'));
      for(const order of items) group.append(render(order));
      section.append(group);
    }
    root.append(section);
  }
}
