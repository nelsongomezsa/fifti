# Cambios

Historial de Fifti por fechas. Formato libre, del más reciente al más antiguo.

## 2026-11-30

- **Revisión, cosas que confunden**: una búsqueda o filtros sin resultados lo dicen y ofrecen «Quitar filtros»; el service worker ya no guarda pantallas vacías (al abrir Plan se veía un momento «Configura tu plan» y «Fijos · 0» de una copia antigua); un gasto es un «pago» y «cobro» queda para ingresos; en Ajustes → espacio están «Miembros, porcentajes y enlaces» y borrar o salir, también en los archivados; los campos de las pantallas de servidor recuperan su estilo (Préstamos, Balance, Ajustes y otras); «Objetivo» ya no se corta, el ajuste de saldo no se repite y el aviso de «guardado» se retira al borrar. El contexto de «Nuevo gasto» se pide filtrado por tus espacios, así que ya no crece con los datos de todos.

## 2026-11-29

- **Revisión, fallos**: «Empezar» abre «Cambiar reparto» en los grupos; al añadir o quitar a alguien el porcentaje por defecto se reparte a partes iguales (y se avisa si lo escrito no suma 100); el modo discreto tapa todas las cifras; las partes de grupo cuentan en Salidas y van en su día, y «Últimos movimientos» enseña lo mismo que Movimientos; «Nueva cuenta» se abre vacía; una regla, categoría, cuenta o miembro recién cambiado ya vale en «Nuevo gasto» sin recargar; Pagos registrados con método y fecha legibles y el signo «−» en toda la app; «Avisarme antes» es un interruptor de cada gasto fijo; «Terminar compra» dice la categoría que usa; al editar, «Guardar cambios»; un gasto nuevo empieza en el espacio que se ve; títulos de pestaña y etiquetas accesibles en inglés. Requiere la migración `20261129000035_shares_and_reminders.sql`.
- **El plan continúa solo**: un mes sin plan usa el último, con sus partidas y porcentajes; los ingresos previstos de quien cobra cada cierto tiempo salen de los cobros de ese mes. El mes en curso se guarda al abrirlo o con el cron diario, sin duplicar; los demás solo se enseñan. Aviso «Plan de diciembre copiado de noviembre» con «Cambiar reparto» y «Empezar de cero». «Configura tu plan» queda para cuando no hay ningún plan anterior, y la bienvenida llega rellena con los ingresos que se repiten y los gastos fijos. De paso: guardar el plan ya no pierde el sobrante que pasó del mes anterior. Requiere la migración `20261129000034_plan_continues.sql`.
- **Cabecera en Safari del iPhone**: sin instalar, el contenido pasaba bajo la hora y la batería al desplazarse; ahora una franja fija hace que Safari rellene la barra de estado.

## 2026-11-28

- **Dos veces al mes** en ingresos y gastos fijos, eligiendo los dos días (por ejemplo 1 y 15; si el mes no tiene el segundo, su último día). El primero llega como mucho al 27, para que siempre haya dos fechas. Requiere la migración `20261128000033_semimonthly.sql`.
- **Ingresos que se repiten**: cada semana, cada dos semanas, cada mes o cada año, apuntados solos por el cron en la cuenta elegida y sin duplicados; se puede saltar, pausar o borrar la serie. Inicio y Plan dicen cuántas veces cobras este mes y las partidas por % salen de lo que de verdad entra; los cobros se ven en el Calendario y el aviso de día de cobro llega en cada uno. Ingresos y préstamos eligen moneda. «Cada dos semanas» sirve también para gastos fijos. Lo marcado como «Se repite cada mes» pasa a serie mensual (en pausa si llevaba más de tres meses sin cobros). Requiere la migración `20261128000032_income_rules.sql`.
- **Borrar en todas las listas**: ingresos, traspasos, ajustes, metas y aportaciones, préstamos (con «Pagado») y devoluciones, categorías (preguntando adónde van sus gastos; las de Fifti se ocultan), partidas propias, etiquetas, reglas, compra, liquidaciones, comentarios y favoritos. «Borrar este espacio» para quien lo creó (las cuentas de otros miembros no se borran: pasan a su Personal, y se les avisa) y «Salir del espacio» para los demás. Borrar un ingreso del que salieron aportaciones automáticas pide confirmación. Un gasto privado ya solo lo borra su autor y una liquidación, quien la apuntó. Todo borrado deja rastro en `audit_log` (sin textos ni importes en lo nuevo).
- **Un solo patrón para borrar**: deslizar con el dedo (izquierda «Borrar», derecha la acción de esa lista; hasta el final actúa al soltar) y botón «⋯» para ratón, teclado y lector de pantalla. El «Borrar…» de las pantallas de detalle va abajo del todo y pista de la primera vez. Deshacer: durante 5 s no se envía nada; si se cierra la app antes, el borrado se cancela. Requiere la migración `20261128000031_delete_everywhere.sql`.
- **Cuentas, lo que faltaba**: apartado «Archivadas» (ver, recuperar y borrar); la confirmación de borrado dice qué saldos cambiarán; vaciar un hogar ya no toca los traspasos propios ni los ajustes de otros miembros, y el aviso a los demás dice si se borraron cuentas. Requiere la migración `20261128000030_clear_space_others.sql`.
- Al abrir un gasto desde Movimientos, los filtros de la lista reescribían la URL del detalle; al borrarlo, a veces se perdía el aviso.
- **Borrar cuentas**: en Mis cuentas las filas se deslizan (Borrar a la izquierda, Archivar a la derecha) y el detalle tiene «Borrar cuenta», siempre con confirmación. Se van sus traspasos y ajustes; los gastos, ingresos, gastos fijos y partidas se quedan sin cuenta. «Vaciar este espacio» puede borrar también tus cuentas de ese espacio (marcado por defecto). Requiere la migración `20261128000029_delete_accounts.sql`.
- **Escribir seguido en las hojas**: tras la primera letra el foco saltaba al panel, porque el efecto que lo ponía dependía de `onClose`, una función nueva en cada render. Ahora el foco se pone solo al abrir (`useSheetFocus`) y el bloqueo del scroll no se reinicia. `e2e/typing.spec.ts` teclea letra a letra en seis hojas.
- **Fotos que dejan de usarse**: al cambiar o quitar la foto (botón nuevo «Quitar foto»), borrar el gasto, vaciar el espacio o borrar la cuenta, se eliminan del bucket, comprobando antes el permiso. Editar un gasto privado ya no pierde su foto, y al pasarlo a privado la ruta deja de estar en la fila que ven los demás.
- **La foto del ticket vuelve a funcionar**: se sube por `/api/ticket`, la única función que incluye `sharp`; el resto siguen igual de pequeñas. Las fotos grandes se reducen en el móvil (máximo 4 MB), y si la foto falla al apuntar un gasto ahora se avisa en vez de ignorarlo. `check:runtime` comprueba qué función lleva `sharp` y procesa una imagen; `smoke` lo comprueba en producción.
- **Incidente de producción**: todas las server actions respondían 500 (ningún botón guardaba). `receipts.ts` importaba `sharp` en la cabecera y `sharp` está excluido de las funciones, así que fallaba la carga del módulo que comparten todas las actions. Las pantallas cargaban, y por eso no lo vieron ni `check:runtime` ni `smoke`. Ahora `sharp` se importa solo al subir una foto y `check:runtime` ejecuta además una server action en varias pantallas. La subida de la foto del ticket sigue sin funcionar en producción mientras `sharp` esté excluido.
- **Varias monedas**: moneda elegible y modificable en cada espacio (también Personal), con un desplegable en vez de texto libre; cuentas y préstamos con su propia moneda y traspasos entre monedas; «Ver en otra moneda» en Inicio y Plan; el reflejo en Personal y las aportaciones funcionan aunque las monedas sean distintas. Corregidos de paso: las sumas de Movimientos mezclaban importes de distintas monedas, editar un gasto en otra moneda lo reconvertía y la compensación entre grupos podía mezclar monedas. Requiere la migración `20261128000028_currencies.sql`. Detalle en `docs/monedas.md`.
- Un id de gasto que no es válido responde 404 (antes 200).
- **Cabecera en el iPhone instalado**: respeta el margen seguro de arriba en todas las pantallas, hojas y avisos; franja oscura bajo la hora para que se lea en los dos temas; más aire entre los botones y acceso a Ajustes también en el menú del +.
- **404 al borrar un gasto**: la hoja del detalle seguía viva en el router después de volver a Movimientos y, al refrescar, pedía un gasto que ya no existía. Ahora el borrado redirige desde el servidor (con aviso «Gasto borrado»), la hoja se cierra al cambiar de ruta y un gasto que ya no existe muestra una pantalla propia en vez de un 404. Lo mismo para gastos fijos; metas y cuentas que ya no existen llevan a su lista.

## 2026-11-26

- **Incidente de producción**: durante un rato todas las rutas devolvieron 500. La causa era que la exclusión de `@swc` en `outputFileTracingExcludes` también quitaba `@swc/helpers`, que Next necesita al arrancar cada función. Se restauró el despliegue anterior y se corrigió excluyendo solo `@swc/core*`, `@swc/counter` y `@swc/types`. Para que no se repita: `npm run check:runtime` arranca la app compilada sin los paquetes excluidos (lista en `scripts/trace-excludes.json`) y exige 200 en las pantallas clave; corre en `npm run check`, en el CI y antes de cada despliegue. Además, `npm run smoke` comprueba producción con GET a `/`, `/login`, `/registro`, `/api/ping` y `/inicio`, y se ejecuta al terminar `npm run deploy`.
- **Arranque en frío**: cada función dejaba de pesar 32 MB (28 MB eran de `sharp`, que no usamos) y ahora pesa 3,5 MB; el calentado con pg_cron pide cada 5 min el proxy y las pantallas de la barra; el proxy informa en `Server-Timing` si la instancia era nueva.
- **Navegación**: pestañas internas y cambio de mes instantáneos (de ~420 ms a ~18 ms), sesión verificada en local sin viaje a Auth, service worker que abre al instante la última copia de las pantallas de la barra.
- **Movimientos** con ingresos, traspasos y aportaciones, «Tipo» y filtros en una hoja; gastos fijos editables y deslizables; hoja de gasto más clara; Ajustes agrupado; texto mínimo de 13 px.
- **Despliegue seguro**: `npm run deploy` pasa antes el barrido de todas las pantallas con sesión real.

## 2026-11-25

- **Cuentas bancarias**: nombre, banco (texto), color, tipo y saldo inicial; saldo calculado, detalle por cuenta, «Ajustar saldo» con ajuste visible, filtro por cuenta en Movimientos y cuenta en gastos, ingresos y gastos fijos. Sin IBAN ni credenciales.
- **Traspasos** entre cuentas (no cuentan como gasto ni ingreso) y **Reparte tu nómina** con traspasos sugeridos según el reparto del plan; aviso opcional el día de cobro.
- **Importar extracto por cuenta**, con duplicados contra lo apuntado a mano (importe, ±2 días, concepto parecido) y ajuste de saldo si el CSV lo trae.
- **Aportar al hogar** desde el + y desde la partida; **Vaciar espacio** (solo su creador, escribiendo el nombre, 10 s para deshacer, aviso a los demás).
- **Rendimiento**: caché de navegación en el cliente, consultas de cada página en una sola tanda, precarga de detalles y respuesta optimista (abrir un detalle con 300 ms de latencia: de 338 a 27 ms).
- **Captcha de Turnstile hasta Supabase Auth** (registro, acceso, recuperación, invitados, cambio de contraseña y borrado de cuenta); el token se pasa como `captchaToken` y lo valida Supabase.
- «Deshacer» espera al id real si se pulsa antes de que termine el guardado; respuesta optimista en formularios y en el borrado; hoja del + en cuadrícula 2×3.
- Límites de tasa en las escrituras del plan y las cuentas; validación del cambio de divisa; estado de la checklist de seguridad en SECURITY.md.
- Documentación: README completo, capturas nuevas y este historial.

## 2026-11-24

- **Rediseño de navegación**: barra Inicio · Movimientos · + · Calendario · Plan; Plan con pestañas Presupuesto, Fijos y Ahorro; Ajustes en el engranaje; nuevos tokens de color y radios; «Espacios» y «partidas» como nombres (es y en).
- **Inicio** rediseñado: previsión de fin de mes, semana y ahorro, próximos cobros, presupuesto, últimos movimientos y la invitación a la pareja en tarjeta pequeña.
- **Calendario** de gastos fijos (mensual, semanal, trimestral, anual) con día seleccionado, «Editar» y «Saltar este mes»; pantalla propia de **Nuevo gasto fijo**.
- **Fase 1–6 de la v2**: atajo de Siri y `/nuevo`; frase rápida con analizador local; reglas de categoría con aprendizaje; importación de extractos (Santander, BBVA, CaixaBank, ING, Revolut, N26); invitación a la pareja, lista de la compra en directo, préstamos y turnos en gastos fijos; presupuesto semanal, tendencias, informe mensual en PDF y recordatorio diario.
- **Fase de interfaz**: sistema visual con profundidad, tema oscuro por defecto, hojas inferiores con arrastre, filtros y filas deslizables en Movimientos, estados vacíos con acción, cifras animadas.
- **Demo unificada**: monta las mismas páginas que la app real con un proveedor de datos en memoria; test de paridad.
- **Calidad**: pruebas de punta a punta con Playwright (móvil y escritorio) y job en CI; barridos de desbordes y de textos rotos.
- Corrección de datos en producción: previsión realista única, tasa de ahorro prevista, categorías sugeridas, enlaces con ancla, esqueletos de carga y streaming en Inicio.
- Token de Realtime renovable, solo `access_token` y en memoria (excepción documentada).
- El + abre al instante con guardado optimista y «Deshacer».

## 2026-11-23

- **Base**: proyecto Next.js, Supabase con RLS forzada, autenticación, marca y contraseñas comprobadas con HIBP.
- **Espacios y miembros**, invitaciones e **invitados sin cuenta**.
- **Gastos**: reparto por mayor resto, gastos privados, ingresos y comentarios.
- **Offline**: cola idempotente en IndexedDB y service worker.
- **Balance**: saldar, modo a cero, compensación entre espacios y resumen.
- **Plan mensual**: partidas por %, bote común, aportaciones y gastos fijos; reflejo en Personal, previsión y cierre de mes.
- **Ahorro**: metas con hitos, retos y reglas de redondeo.
- **Grupos espontáneos** completos: cambio de moneda, QR y cierre de plan.
- **Extras**: tickets con OCR, CSV, notificaciones push, detector de gastos fijos, calendario y «Tu año».
- **Ajustes**: español e inglés, tema claro y oscuro, modo discreto, bloqueo y borrado de cuenta.
- **Landing pública y demo**; Turnstile en la entrada de invitados; funciones en la región `fra1`.
- Licencia MIT y primera documentación.
