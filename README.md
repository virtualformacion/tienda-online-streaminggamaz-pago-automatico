# Streaming GAMAZ V9

Tienda y paneles del V9 para Cloudflare Pages y D1. El interruptor general y Wompi empiezan desactivados. El ZIP contiene el código, las imágenes del catálogo, migraciones, pruebas reproducibles y ejemplos de configuración. La guía detalla qué puede configurarse y qué sigue condicionado a los proveedores.

## Estado y alcance

| Función | Estado |
| --- | --- |
| Tienda, catálogo original y paneles | Conectados a API. Se conservan el diseño, el logo y las ocho imágenes del V9. |
| Registro, perfil, clientes y saldo | Registro permanente, teléfono con prefijo independiente, cambio y restablecimiento administrativo, bloqueo con revocación, eliminación tras liquidar saldo y servicios, ajustes auditados e historial. |
| Inventario y compras | Cuenta completa, perfil, otros códigos y combo. Alta, edición, retirada, reserva atómica, liberación, entrega privada y vencimiento. |
| Moneda | País desde Cloudflare. COP para Colombia y USD fuera de Colombia. Tasa publicada y anotada por administración. Saldo contable en COP. |
| Wompi | Checkout y eventos firmados con segunda consulta a Wompi. Pruebas locales con simulación. Pendiente verificar Sandbox, métodos habilitados y liquidación en la cuenta comercial. |
| Binance Pay | Checkout y confirmación automáticos vía Zeno. Consulta directa de abonos opcional para administración. |
| Portal GAMAZ | Enlace existente conservado. El portal adjunto crea usuarios con permisos por defecto y los restringe en otro paso. El alta automática, permisos por tipo de producto y revocación de accesos nuevos siguen bloqueados hasta disponer de una operación privada que aplique los permisos al crear el acceso y de autorización para cada acción del proveedor. |
| Contraseñas de clientes | Se conservan con hash PBKDF2. El panel puede restablecerlas y revoca sesiones. La recuperación es por soporte WhatsApp. SMS requiere contratación y verificación propia. |

La autorización comercial del inventario debe confirmarse con cada proveedor. La venta nunca revela credenciales de clientes ni de administración del portal. La entrega de inventario de streaming sólo debe usarse para servicios cuya comercialización esté autorizada.

## 1. Prueba local

Requisitos: Node.js 24 o posterior, Python 3, Git y una cuenta Cloudflare con Workers & Pages. Los tests locales no requieren instalar dependencias ni credenciales.

```cmd
npm test
node tests/local.js
```

Abre `http://localhost:8788/`. El servidor local de pruebas usa una base en memoria, un país CO simulado y datos de configuración ficticios. El administrador de esa simulación está en `/panel-admin.html` con la contraseña de prueba definida en `tests/local.js`. No publiques el servidor local de pruebas. En Cloudflare, las Functions usan exclusivamente `request.cf.country`.

### Verificación de esta entrega

- `npm test` pasó con las pruebas de API, reglas SQL y comprobación HTTP de páginas, scripts e imágenes. Los eventos Wompi y la respuesta de Binance Pay personal se probaron con respuestas simuladas.
- Wrangler 4.171.0 compiló las Pages Functions, aplicó las cuatro migraciones sobre D1 local y validó el Worker de mantenimiento en modo `--dry-run`.
- En Chromium se comprobaron el catálogo móvil con ocho productos, los enlaces de soporte, el registro y perfil del cliente, el acceso administrativo, y la vista de inventario y la edición del catálogo.
- En D1 local se completó una compra con saldo, desde el alta y cifrado del inventario hasta el débito, la asignación y la lectura de la entrega.

El despliegue remoto y la comprobación con las llaves comerciales y personales quedan para el entorno Cloudflare del comercio. Mantén las ventas desactivadas mientras configuras y verificas Wompi en Sandbox. La consulta personal de Binance se puede comprobar con un abono conocido. El acceso automático al portal GAMAZ sigue sujeto a la interfaz privada y a la autorización descritas arriba.

## 2. Subir a GitHub desde CMD

Extrae el ZIP. Abre CMD en la carpeta donde aparecen `public`, `functions` y `package.json`. Crea un repositorio vacío en GitHub, preferiblemente privado.

```cmd
git init -b main
git add .
git status --short
git commit -m "Streaming GAMAZ V9 Cloudflare"
git remote add origin https://github.com/TU-USUARIO/TU-REPOSITORIO.git
git push -u origin main
```

Sube únicamente el contenido de este ZIP. Conserva fuera de GitHub los ZIP originales, las bases de datos privadas, respaldos, los archivos locales con secretos y cualquier exportación de clientes. Si algún secreto de los originales se publicó antes, rótalo desde su proveedor.

## 3. Crear D1 y desplegar Cloudflare Pages

1. Si es tu primera vez con Wrangler, ejecuta `npx wrangler login` en CMD y autoriza tu cuenta en el navegador. Ejecuta `Preparar-Cloudflare.cmd` con doble clic, o `npm run preparar:cloudflare` desde CMD. El asistente selecciona la base `streaming-gamaz` de la cuenta autenticada, la crea si hace falta y aplica las migraciones tras la confirmación de Wrangler. Guarda las configuraciones generadas en archivos locales ignorados por Git. En una D1 existente con migraciones aplicadas manualmente, revisa primero la sección de migración de este documento.
2. En Cloudflare, abre **Workers & Pages → Create → Pages → Connect to Git**. Selecciona tu repositorio, rama `main`, framework **None**, deja el comando de compilación y la raíz vacíos y usa `public` como salida.
3. En el proyecto Pages, abre **Settings → Bindings → Add → D1 database**. Escribe `DB` como nombre del binding y selecciona la base `streaming-gamaz`. Para Preview o Sandbox utiliza una base o proyecto separado. Para eso puedes usar las configuraciones de ejemplo con un nombre distinto.
4. En **Settings → Variables and Secrets** agrega los valores de la tabla. Guarda y vuelve a desplegar desde **Deployments**. La tienda abre en `/`, la cuenta de cliente en `/cliente.html` y el panel administrativo en `/panel-admin.html`.
5. Para activar la limpieza automática de reservas y sesiones, ejecuta `npm run preparar:cloudflare -- --mantenimiento`. El asistente comprueba D1 y despliega el Worker con el cron de cinco minutos. En Cloudflare puedes verificar las ejecuciones del cron.
6. Si vas a usar inventario, genera `INVENTORY_KEY` una sola vez con el comando de la tabla y agrégala como secreto antes de cargar existencias. Configura los pagos en la sección siguiente.

| Variable o binding | Valor |
| --- | --- |
| `DB` | Binding D1 correspondiente a cada entorno. |
| `ADMIN_PASSWORD` | Secreto largo y único de al menos 12 caracteres para el panel. |
| `INVENTORY_KEY` | Secreto AES de 32 bytes representado por 64 caracteres hexadecimales. Genera una vez con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Guarda una copia protegida. Cambiar la clave sin migrar el inventario vuelve ilegibles las entregas y rompe el reconocimiento de cuentas existentes. |
| `WOMPI_PUBLIC_KEY` | Llave pública del ambiente Wompi correspondiente. Empieza con `pub_test_` o `pub_prod_`. |
| `WOMPI_INTEGRITY` | Secreto para firmar la referencia, importe, moneda y vencimiento del Checkout. |
| `WOMPI_EVENTS` | Secreto que valida la firma de eventos del mismo ambiente. |
| `WOMPI_ALL_METHODS` | Opcional. Deja `false` hasta que el Checkout real del comercio muestre Nequi, DaviPlata y tarjetas. Con `true` se muestra el botón con los tres nombres. |

Con el archivo generado por el asistente, prueba localmente con `npx wrangler d1 migrations apply streaming-gamaz --local --config wrangler.gamaz-local.toml` y `npx wrangler pages dev public --config wrangler.gamaz-local.toml`. Con `wrangler pages dev` el dato de país puede faltar. El servidor de pruebas tiene su propio simulador local y una prueba de región sin país. En el proyecto real no hay selector ni cabecera de región aportada por el cliente.

## 4. Preparar la tienda y verificar cobros

- En administración, revisa cada producto, precio COP, duración, garantía, mensaje y autorización comercial. Se conservaron los precios iniciales que aparecían en el archivo fuente. Algunos son 0, 3, 4, 5, 9 o 16 COP. El catálogo puede mostrarlos como pendientes y el servidor impide la compra hasta marcar cada producto como revisado. La garantía original de Netflix completo y perfiles indica 27 a 28 días. Se usa inicialmente 28 días para esos servicios. Los PIN se toman del inventario de cada compra. Mantén los precios y textos comerciales confirmados en el panel.
- Carga existencias autorizadas desde **Inventario**. Para el combo, carga los perfiles de Netflix, Disney+ y Prime Video. Se consume uno de cada componente por unidad comprada. Para cuentas completas puedes agregar varios perfiles en filas `Nombre | PIN`. Usa el mismo identificador de plataforma para servicios personalizados que compartan una cuenta. Los productos originales de una misma plataforma se agrupan automáticamente. Las imágenes adicionales se limitan a 500 KB y se almacenan en D1.
- En **Configuración**, carga la tasa COP por USD, fecha de vigencia y enlace a la publicación de la TRM. La tasa admite dos decimales y vence transcurridos siete días. Se redondea el precio unitario a centavos de USD y se multiplica por cantidad. Cada orden conserva la tasa y el precio. El saldo se contabiliza en COP, así que cambiar de IP sólo afecta su presentación. [TRM de la Superintendencia Financiera](https://www.superfinanciera.gov.co/CargaDriver/)
- En el Dashboard de Wompi configura la URL de eventos del ambiente en `https://TU-DOMINIO/api/wompi`. Para el entorno de prueba usa sus tres valores de Sandbox y una D1 separada. Activa las compras y el proveedor en el panel.
- Prueba una compra y una recarga de al menos 2.000 COP, un rechazo y un pedido con reserva vencida. Verifica el campo **Referencia** del pedido contra la transacción Wompi, los importes, el historial y la entrega. La redirección del usuario nunca acredita un pedido. Un pago aprobado tarde, con importe distinto o de cliente bloqueado queda en revisión y no entrega inventario automáticamente.
- Concilia el primer pago en cada medio realmente habilitado con el reporte de Wompi. El saldo de una recarga usa el importe bruto que se cobró y está firmado. La liquidación neta y comisiones requieren verificar el contrato comercial y los abonos. Antes de cobros reales acuerda esa política y comprueba los reportes de conciliación. [Checkout Wompi](https://docs.wompi.co/docs/colombia/widget-checkout-web/) · [Eventos Wompi](https://docs.wompi.co/docs/colombia/eventos/) · [Métodos de pago](https://docs.wompi.co/docs/colombia/metodos-de-pago/)
- Para devoluciones externas, procesa primero la devolución en el proveedor y registra la referencia en el panel. La tienda admite devoluciones completas registradas por pedido. Si se gastó una parte de la recarga, un saldo insuficiente impide el débito completo y exige conciliación. Los recibos conservan cada identificador del proveedor. Si un proveedor confirma dos transacciones distintas para el mismo pedido, se acredita una sola vez y el duplicado debe conciliarse en el proveedor. Un `VOIDED` posterior queda visible en los recibos para revisión. Las entregas devueltas se ocultan y el stock vendido nunca se vuelve a ofrecer automáticamente.

## 5. Migración y reversión

Para una tienda nueva, aplica las migraciones a D1 vacía. Para D1 V9, confirma con `npx wrangler d1 migrations list streaming-gamaz --remote --config wrangler.gamaz-local.toml` cómo se aplicaron 0001 a 0003. Si las ejecutaste manualmente, no vuelvas a ejecutarlas sobre tablas creadas. En una copia separada comprueba el esquema y aplica únicamente 0004 una vez antes de repetir en producción. Guarda el comprobante y mantén el historial de migraciones coherente en ese entorno.

Mantén el proyecto anterior activo hasta completar las pruebas. Exporta D1 a un archivo cifrado o guárdalo en un directorio privado y conserva la clave anterior de inventario. El JSON original de Netlify puede contener clientes, contraseñas, compras e inventario. Esa migración requiere conciliar saldos previos y normalizar registros. En este ZIP sólo se trasladan catálogo, imágenes y formatos revisados. Antes de migrar clientes históricos, utiliza un alta con restablecimiento seguro y una conciliación de saldos basada en el origen. No importes contraseñas en texto claro ni habilites simultáneamente la venta del mismo inventario en dos tiendas.

Si falla el cambio, apaga las ventas en el panel, conserva accesible el webhook mientras existan pedidos abiertos y concilia Wompi. Exporta el estado de D1 y los recibos antes de volver al despliegue anterior. No restaures una base anterior por encima de pagos nuevos sin conciliar esos movimientos. Cloudflare Pages permite restaurar el despliegue estático y de Functions por separado del estado de D1.

La visualización operativa de compras termina 35 días después del pago. El pedido, la referencia, el importe y su relación contable se conservan para evitar cobros duplicados, resolver reembolsos y mantener trazabilidad. Las cuentas de clientes y su saldo permanecen hasta una eliminación manual. Los registros antiguos se gestionan conforme al periodo de retención que defina el comercio. El portal existente sigue operando con sus usuarios actuales y su vencimiento previo. Los 30 días de acceso por unidad nueva dependen de la integración autorizada aún pendiente.

En el plan gratuito, revisa las cuotas diarias de filas y el tamaño de D1 antes de aumentar el catálogo o la frecuencia de cobros. La documentación de tarifas debe revisarse junto con los costes del proveedor de pagos. [Cloudflare D1 precios](https://developers.cloudflare.com/d1/platform/pricing/) · [Límites](https://developers.cloudflare.com/d1/platform/limits/) · [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) · [Binance Pay Merchant](https://developers.binance.com/en/docs/products/binance-pay-merchant/api-order-query)

## Consulta de Binance Pay personal

En **Panel administrativo → Métodos de pago**, usa **Consultar Binance Pay**. En las variables de Cloudflare configura `BINANCE_API_KEY` y `BINANCE_API_SECRET` como secretos, y `BINANCE_RECEIVER_UID` con el UID numérico de la cuenta receptora. Usa la API personal HMAC con permiso de lectura. La consulta firma un GET a Binance, revisa hasta 100 movimientos de los últimos siete días y muestra sólo abonos Pay o C2C que identifiquen tu UID como receptor. La consulta tiene un intervalo global de cinco minutos. No acredita pedidos, no cambia saldos y no envía dinero. Los depósitos por red y los movimientos sin UID receptor visible no se muestran. Verifica una transferencia conocida con tus credenciales para confirmar acceso y compatibilidad de red antes de utilizar la consulta operativamente. [Binance Pay REST API](https://developers.binance.info/en/docs/catalog/investment-and-services-pay/api/rest-api/)

## Actualizar una instalación V9 existente

Extrae la revisión en una carpeta aparte y copia el contenido sobre la carpeta local donde ya hiciste `git init`. Confirma el reemplazo de los archivos existentes. Desde esa carpeta ejecuta `git add .`, `git commit -m "Corregir catálogo y paneles GAMAZ"` y `git push` por separado. El despliegue Git de Pages toma el nuevo commit. Esta revisión amplía la base D1 sin reemplazarla. Sigue el orden de migración indicado abajo antes de subir los cambios.

En **Métodos de pago**, los controles de compra/recarga y Wompi para Colombia se guardan juntos y por separado de la TRM en **Configuración**. Activa ventas reales después de verificar el flujo de Wompi. Para publicar un servicio en el catálogo de visitantes, márcalo como revisado, visible y carga inventario. Puedes eliminar un producto creado por error mientras no tenga inventario, pedidos ni relación con combos. Para productos con referencias usa **Ocultar**. La contraseña de un cliente se puede restablecer desde administración. El hash de la contraseña anterior no se puede recuperar.

### Binance Pay automático mediante Zeno

1. Vincula la cuenta personal de Binance en **Zeno → Settings → Payments**, con una clave exclusiva de solo lectura. En Zeno usa una tienda dedicada si también ofreces otros medios. La API pública de creación de Zeno no documenta un filtro de método por checkout. Verifica que tu checkout muestre Binance Pay y solo los métodos que aceptas antes de habilitarlo en GAMAZ.
2. Desde la carpeta local actualizada ejecuta `npm run preparar:cloudflare` para aplicar las migraciones 0005 y 0006 pendientes en la D1 existente. Después actualiza el repositorio y deja que Cloudflare publique el nuevo código.
3. En **Zeno → Developer → Webhooks**, registra `https://tienda-online-streaming.pages.dev/api/zeno` para los eventos `checkout.completed`, `checkout.expired` y `checkout.partially_paid`. Copia su secreto de firma `whsec_` al secreto **ZENO_WEBHOOK_SECRET** de Cloudflare. En **Zeno → Developer → API keys** copia la clave de la misma tienda a **ZENO_API_KEY**, también como secreto.
4. Confirma el método y los importes en el checkout de Zeno y agrega **ZENO_BINANCE_READY** como texto `true` en Cloudflare. Vuelve a desplegar. Con ventas habilitadas, Colombia conserva Wompi y añade Binance Pay por Zeno. Los demás países ven Binance Pay como medio externo y requieren una TRM vigente para precios en USD.
5. Haz una compra y una recarga pequeñas de prueba. Comprueba la recepción en Binance, el evento en Zeno y la entrega o el saldo en GAMAZ. Una entrega que ya se acreditó no se repite aunque llegue un evento duplicado. Los cobros parciales y los pagos que lleguen después de liberar una reserva pasan a revisión.

La clave de Binance que se pega en Zeno es distinta de la clave de tienda Zeno que se pega en Cloudflare. Las variables Binance de Cloudflare son opcionales para consultar el historial directamente o gestionar pedidos antiguos de la modalidad manual. No se necesita `BINANCE_COP_PER_USDT` para los nuevos cobros. No reutilices enlaces de cobro para varios pedidos.

Documentación técnica: [Crear checkout](https://docs.zenobank.io/api-reference/checkouts/create-a-new-checkout) · [Consultar checkout](https://docs.zenobank.io/api-reference/checkouts/get-checkout-by-id) · [Webhooks](https://docs.zenobank.io/api-reference/webhooks).
