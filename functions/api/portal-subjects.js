import {handle,json,requireThat,session} from '../../lib/core.js';

export const onRequest = context => handle(context,async(request,env,db) => {
  requireThat(request.method==='GET','Usa GET',405);
  requireThat((await session(request,db,'admin'))?.role==='admin','Sin autorización',403);
  requireThat(env.GAMAZ_SUBJECTS_TOKEN&&env.GAMAZ_PORTAL_URL,'Conexión al portal sin configurar',503);
  const portal = new URL('/api/sales-subjects',env.GAMAZ_PORTAL_URL);
  requireThat(portal.protocol==='https:','La conexión al portal requiere HTTPS',503);
  const response = await fetch(portal,{
    headers:{Authorization:'Bearer '+env.GAMAZ_SUBJECTS_TOKEN},
    redirect:'error'
  });
  requireThat(response.ok,'No se pudo consultar el portal de códigos',502);
  const {subjects} = await response.json();
  requireThat(Array.isArray(subjects)&&subjects.every(subject=>typeof subject==='string'),
    'El portal devolvió un listado inválido',502);
  return json({subjects});
});
