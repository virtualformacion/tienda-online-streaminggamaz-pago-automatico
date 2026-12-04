import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const pagesConfig='wrangler.gamaz-local.toml';
const workerConfig='wrangler.gamaz-maintenance-local.toml';
const databaseName='streaming-gamaz';
const npm=process.env.npm_execpath;

function wrangler(args,{capture=false}={}){
  const result=spawnSync(process.execPath,[npm,'exec','--yes','--package=wrangler@4.171.0','--','wrangler',...args],{
    cwd:root,encoding:'utf8',stdio:['inherit',capture?'pipe':'inherit','inherit']
  });
  if(result.error) throw result.error;
  if(result.status!==0) throw new Error('Cloudflare no completó el comando. Revisa el mensaje anterior y vuelve a ejecutar el asistente.');
  return result.stdout;
}

function findDatabase(){
  const databases=JSON.parse(wrangler(['d1','list','--json'],{capture:true}));
  const matches=databases.filter(database=>database.name===databaseName);
  if(matches.length>1) throw new Error('Hay más de una base con el mismo nombre. Revisa la cuenta antes de continuar.');
  return matches[0];
}

try{
  if(!npm) throw new Error('Ejecuta npm run preparar:cloudflare desde la carpeta del proyecto.');
  let database=findDatabase();
  if(!database){
    wrangler(['d1','create',databaseName,'--update-config=false']);
    database=findDatabase();
  }
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(database?.uuid||'')){
    throw new Error('No se encontró un ID válido de D1 para '+databaseName);
  }
  for(const [template,target] of [['wrangler.toml.example',pagesConfig],['wrangler.maintenance.toml.example',workerConfig]]){
    const config=readFileSync(new URL('../'+template,import.meta.url),'utf8');
    writeFileSync(new URL('../'+target,import.meta.url),config.replace('REEMPLAZAR_UUID_D1',database.uuid));
  }
  console.log('\nBase de datos seleccionada: '+databaseName+' ('+database.uuid+')');
  wrangler(['d1','migrations','apply',databaseName,'--remote','--config',pagesConfig]);
  if(process.argv.includes('--mantenimiento')){
    wrangler(['deploy','--config',workerConfig]);
  }
  console.log('\nD1 preparada. En Cloudflare Pages agrega un binding D1 llamado DB y selecciona '+databaseName+'.');
}catch(error){
  console.error(error.message);
  process.exitCode=1;
}
