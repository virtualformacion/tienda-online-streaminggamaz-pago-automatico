import {spawnSync} from 'node:child_process';

const python = process.platform==='win32' ? ['py','-3'] : ['python3'];
for(const script of ['tests/schema.py','tests/smoke.py']){
  let result=spawnSync(python[0],[...python.slice(1),script],{stdio:'inherit'});
  if(result.error?.code==='ENOENT') result=spawnSync('python',[script],{stdio:'inherit'});
  if(result.error) throw result.error;
  if(result.status!==0) process.exit(result.status??1);
}
