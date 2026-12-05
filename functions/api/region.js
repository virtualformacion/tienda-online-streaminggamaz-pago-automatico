import {zenoReady} from '../../lib/zeno.js';
import {handle,countryOf,one,json,validRate,wompiReady} from '../../lib/core.js';
export const onRequestGet = context => handle(context, async (request,env,db)=>{
  const country=countryOf(request);
  const settings=await one(db,'SELECT * FROM settings WHERE id=1');
  return json({
    country,currency:country ? country==='CO'?'COP':'USD':null,
    rate:validRate(settings)?settings.rate:null,
    sales:Boolean(settings.sales),
    wompiLabel:env.WOMPI_ALL_METHODS==='true'?'Pagar con Nequi, DaviPlata o tarjetas':'Pagar con Wompi',
    balanceEnabled:Boolean(country&&settings.sales),
    methods:country&&settings.sales ? [...(country==='CO'&&wompiReady(env)?['wompi']:[]),...(zenoReady(env)?['binance']:[])] : []
  });
});
