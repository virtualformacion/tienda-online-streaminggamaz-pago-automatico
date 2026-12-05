import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {resolve,extname} from 'node:path';

export function database(path=':memory:'){
  const sql=new DatabaseSync(path);
  for(const file of readdirSync(new URL('../migrations/',import.meta.url)).sort()){
    sql.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
  }
  const db={
    prepare(query){
      return {bind(...values){
        return {
          async first(){return sql.prepare(query).get(...values)||null},
          async all(){return {results:sql.prepare(query).all(...values)}},
          async run(){return {meta:sql.prepare(query).run(...values)}}
        };
      }};
    },
    async batch(statements){
      sql.exec('BEGIN IMMEDIATE');
      try{
        const results=[];
        for(const stmt of statements) results.push(await stmt.run());
        sql.exec('COMMIT');
        return results;
      }catch(error){sql.exec('ROLLBACK');throw error}
    }
  };
  return {sql,db};
}
export const testEnv=db=>({
  DB:db,INVENTORY_KEY:'7e'.repeat(32),ADMIN_PASSWORD:'demo-only-admin-password',
  WOMPI_PUBLIC_KEY:'pub_test_local',WOMPI_INTEGRITY:'local-only-integrity',WOMPI_EVENTS:'local-only-events'
});
export async function dispatch(request,env,country){
  request.cf=country?{country}:undefined;
  const {pathname}=new URL(request.url);
  const endpoint=pathname.match(/^\/api\/(auth|catalog|customers|inventory|operations|region|store|wompi|binance-history|zeno)$/)?.[1];
  if(!endpoint) return new Response('Not found',{status:404});
  const module=await import('../functions/api/'+endpoint+'.js');
  const handler=module.onRequest||module['onRequest'+request.method[0]+request.method.slice(1).toLowerCase()];
  return handler?handler({request,env}):new Response('Method not allowed',{status:405});
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const env=testEnv(database().db);
  const types={'.js':'text/javascript','.html':'text/html','.jpg':'image/jpeg'};
  const server=createServer(async (incoming,outgoing)=>{
    try{
      const host='http://localhost:'+server.address().port;
      const url=new URL(incoming.url,host);
      let response;
      if(url.pathname.startsWith('/api/')){
        const chunks=[];
        for await(const chunk of incoming) chunks.push(chunk);
        const data=Buffer.concat(chunks);
        response=await dispatch(new Request(url,{method:incoming.method,headers:incoming.headers,body:data.length?data:undefined}),env,'CO');
      }else{
        const path=url.pathname==='/'?'/index.html':url.pathname;
        if(!/^\/[a-z_-]+[a-z0-9_-]*\.(html|js|jpg)$/.test(path)){outgoing.writeHead(404).end();return}
        response=new Response(readFileSync(new URL('../public'+path,import.meta.url)),{headers:{'Content-Type':types[extname(path)]}});
      }
      outgoing.writeHead(response.status,Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    }catch{outgoing.writeHead(404).end()}
  });
  server.listen(Number(process.env.GAMAZ_TEST_PORT||8788),'localhost',()=>console.log('http://localhost:'+server.address().port));
}
