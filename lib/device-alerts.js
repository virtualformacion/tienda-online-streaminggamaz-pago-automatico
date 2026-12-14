import PostalMime,{addressParser} from 'postal-mime';
import {ImapClient} from './imap-protocol.js';

const subjects = [
  'Urgente: Tu código de un solo uso de HBO Max',
  'Tu código de acceso único para Disney+',
  'Your one-time passcode for Disney+',
  'amazon.com: Sign-in attempt',
  'amazon.com: Intento de inicio de sesión',
  'Netflix: Tu código de inicio de sesión',
  'Netflix: Your sign-in code'
];
const subjectKey=value=>value?.normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase();

const deliveryHeaders=new Set(['delivered-to','x-original-to','envelope-to']);
function addressedTo(mail,recipient){
  const original=(mail.headers||[]).filter(({key})=>deliveryHeaders.has(key))
    .flatMap(({value})=>addressParser(value,{flatten:true}));
  return [...(mail.to||[]),...original].some(({address})=>address?.trim().toLowerCase()===recipient);
}

export async function readDeviceAlerts(connect,config,credential,{recipient}={}){
  const client=new ImapClient(connect,{sessionTimeout:25000,timeout:8000});
  try{
    await client.open(config.email,credential,config);
    const count=await client.select(config.folder);
    const messages=[];
    let unreadable=0;
    if(!count) return {messages,unreadable};
    const start=Math.max(1,count-9);
    const fields=recipient?'SUBJECT TO DELIVERED-TO X-ORIGINAL-TO ENVELOPE-TO':'SUBJECT';
    const headers=await client.command(`FETCH ${start}:${count} (UID INTERNALDATE RFC822.SIZE BODY.PEEK[HEADER.FIELDS (${fields})])`);
    const candidates=headers.filter(frame=>frame.data&&/^\* \d+ FETCH\b/i.test(frame.line));
    for(const frame of candidates.reverse()){
      const uid=/\bUID (\d+)\b/i.exec(frame.line)?.[1];
      const header=await PostalMime.parse(frame.data);
      if (!uid || !subjects.some(subject => subjectKey(header.subject) === subjectKey(subject))) continue;
      if(recipient&&!addressedTo(header,recipient)) continue;
      const size=Number(/\bRFC822\.SIZE (\d+)\b/i.exec(frame.line)?.[1]);
      if(size>4*1024*1024){
        unreadable++;
        continue;
      }
      const frames=await client.command(`UID FETCH ${uid} (BODY.PEEK[])`);
      const raw=frames.find(frame=>frame.data&&/\bBODY\[\]/i.test(frame.line))?.data;
      if(!raw){
        unreadable++;
        continue;
      }
      try{
        const mail=await PostalMime.parse(raw);
        if(recipient&&!addressedTo(mail,recipient)) continue;
        const internalDate=/\bINTERNALDATE "([^"]+)"/i.exec(frame.line)?.[1];
        const receivedAt=Date.parse(internalDate?.replace(/(\d+)-(\w+)-(\d+)/,'$1 $2 $3')||'');
        messages.push({subject:mail.subject,from:mail.from?.address,date:mail.date,
          receivedAt:Number.isFinite(receivedAt)?receivedAt:null,text:mail.text,html:mail.html});
      }catch{
        unreadable++;
      }
    }
    return {messages,unreadable};
  }finally{
    await client.close();
  }
}
