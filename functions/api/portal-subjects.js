import {handle,json,requireThat,session} from '../../lib/core.js';

export const onRequest = context => handle(context,async(request,env,db) => {
  requireThat(request.method==='GET','Usa GET',405);
  requireThat((await session(request,db,'admin'))?.role==='admin','Sin autorización',403);

  const token=env.GAMAZ_SUBJECTS_TOKEN?.trim();
  requireThat(/^[a-f0-9]{64}$/.test(token||''),
    'Revisa GAMAZ_SUBJECTS_TOKEN en ventas: debe tener 64 caracteres hexadecimales.',503);

  let portal;
  try{
    portal=new URL(env.GAMAZ_PORTAL_URL?.trim());
  }catch{
    requireThat(false,'Revisa GAMAZ_PORTAL_URL en ventas. Usa https://gamaz.pages.dev sin comillas.',503);
  }
  requireThat(portal.protocol==='https:'&&!portal.username&&!portal.password,
    'GAMAZ_PORTAL_URL debe ser una dirección HTTPS del portal.',503);
  const endpoint=new URL('/api/sales-subjects',portal);

  let response;
  try{
    response=await fetch(endpoint,{
      headers:{Authorization:'Bearer '+token},
      redirect:'manual',
      signal:AbortSignal.timeout(8000)
    });
  }catch{
    requireThat(false,'Ventas no pudo conectar con el portal de códigos. Revisa GAMAZ_PORTAL_URL y que el portal esté publicado.',502);
  }

  requireThat(response.status!==401&&response.status!==403,
    'El portal rechazó la clave. Revisa que GAMAZ_SUBJECTS_TOKEN tenga el mismo valor en los dos proyectos de producción.',502);
  requireThat(response.status<300||response.status>=400,
    'La API del portal redirigió la solicitud. Revisa que GAMAZ_PORTAL_URL sea el dominio directo del portal.',502);
  requireThat(response.status!==404,
    'La API del portal no aparece publicada. Revisa el despliegue de functions/api/sales-subjects.js.',502);
  requireThat(response.ok,
    'La API del portal respondió con HTTP '+response.status+' al consultar los asuntos. Revisa el despliegue del portal y su conexión con GitHub.',502);

  let result;
  try{result=await response.json()}catch{
    requireThat(false,'La dirección del portal devolvió una página en lugar del listado. Revisa la publicación de functions/api/sales-subjects.js.',502);
  }
  requireThat(Array.isArray(result?.subjects)&&result.subjects.every(subject=>typeof subject==='string'),
    'El portal devolvió un listado inválido',502);
  return json({subjects:result.subjects});
});
