# Extensión de navegador

La extensión de Chambapp (Chrome, Edge y Firefox 140 o superior; Manifest V3) añade tres funciones:

1. **Importar tareas de Odoo.** En la ficha de una tarea de tu Odoo el icono muestra `+`; el popup permite añadirla a Chambapp con su título, ID `T…`, enlace, proyecto y horas planificadas (como estimación). Todo es editable, y si Odoo no deja leer algún dato el popup lo avisa y se escribe a mano: la importación nunca se bloquea por un campo que falte.
2. **Enviar partes a Odoo** desde **Parte semanal** («Enviar seleccionados» / «Enviar todos»). La extensión abre la tarea en Odoo, crea la línea en «Partes de horas» usando la propia web (sin API), recarga y comprueba que la línea quedó guardada, y solo entonces marca los partes como imputados. Escribe primero la descripción, espera a que Odoo termine sus cálculos (algunos Odoo generan una propuesta con IA y tardan segundos) y vuelve a comprobar cada campo antes de guardar. Si la línea pide elegir entre la propuesta de la IA y la tuya («Respuesta Seleccionada»), elige la tuya; si Odoo pide otro dato obligatorio que Chambapp no conoce, el envío falla diciendo cuál.
3. **Gestor de contraseñas** conectado a la bóveda de Chambapp: desbloqueo con la clave maestra, autobloqueo, búsqueda, sugerencias para la web actual, rellenar usuario y contraseña, copiar, generar, crear y editar.

El código está en `extension/`. Reutiliza módulos de la app (cifrado, modelo de credenciales, validaciones, redondeo) y su estética (`src/styles/tokens.css`, iconos).

## Descargarla desde la web

En la app, el menú lateral tiene **Descargar extensión** (debajo de la zona horaria). Descarga `chambapp-extension.zip` y abre un tutorial interactivo paso a paso que detecta la extensión en cuanto se carga. El tutorial se puede volver a ver en **Ajustes → Extensión** (también se abre pulsando el indicador «Extensión» de la cabecera, verde si está instalada y roja si no).

El zip lo genera `npm run ext:pack` en `public/downloads/` (ignorado por git); `npm run build` lo ejecuta antes de compilar la app, así que cada despliegue sirve la última versión. En desarrollo, ejecuta `npm run ext:pack` una vez para que la descarga funcione en `npm run dev`. Si el servidor no tiene el paquete, el botón descarga el de la release [`extension-latest`](https://github.com/HERRERA99/Chambapp/releases/tag/extension-latest), que publica `.github/workflows/release.yml` cada vez que el CI pasa en `main`.

Sin `VITE_SUPABASE_URL`/`VITE_SUPABASE_PUBLISHABLE_KEY`, `npm run ext:pack:local` compila una extensión **solo local** (la opción «Nube» aparece desactivada y arranca conectada a `http://127.0.0.1:47800`). Es la que lleva la imagen Docker si no se le pasan esos valores. Con `VITE_EXTENSION_DEFAULT_BACKEND=local` una extensión con nube arranca también en modo local.

Firefox: `npm run ext:pack` descarga la copia firmada por Mozilla de la versión actual de la release [`extension-firmadas`](https://github.com/HERRERA99/Chambapp/releases/tag/extension-firmadas) y comprueba su SHA-256 con `extension/signed-xpi.json` (la guarda en `extension/.signed-cache/`). Si no existe, en desarrollo y en los pull requests sirve un paquete sin firmar con un aviso; en producción (Vercel) y en la publicación (`CHAMBAPP_REQUIRE_SIGNED=1`) el build **falla**. Firma la nueva versión con `npm run ext:sign:firefox`.

### Volver a una versión anterior

Si una versión nueva falla (por ejemplo, el viernes al enviar los partes de la semana), se puede volver a una anterior sin perder nada. Cada versión publicada tiene su release inmutable [`extension-vX.Y.Z`](https://github.com/HERRERA99/Chambapp/releases?q=extension-v&expanded=true) con `chambapp-extension-X.Y.Z.zip` (Chrome/Edge, desde la 0.9.0) y `chambapp-firefox-X.Y.Z.xpi` (firmado por Mozilla). En la app, **Ajustes → Extensión → Versiones anteriores** las lista con su fecha y su descarga; consulta GitHub solo al abrir esa sección y, si la red no deja llegar a GitHub, muestra el enlace a la lista de releases.

- **Chrome/Edge**: descarga el `.zip` de la versión, vacía la carpeta donde tienes la extensión (por ejemplo `Documentos/chambapp-extension`), descomprime ahí el zip y pulsa **Recargar** en la tarjeta de Chambapp de `chrome://extensions` (o `edge://extensions`). Como el manifiesto lleva una clave fija, el ID no cambia y la extensión conserva sus datos aunque cargues otra carpeta.
- **Firefox**: descarga el `.xpi` de la versión y ábrelo en Firefox, o `about:addons` → rueda dentada → **Instalar complemento desde archivo**. Firefox acepta instalar una versión más antigua del mismo complemento y conserva sus datos.
- Después recarga las pestañas de Chambapp y de Odoo. Para volver a la última, actualiza como siempre.

**No pulses «Quitar»** (ni desinstales): eso sí borra `chrome.storage.local`, con la cola de partes pendientes, los ajustes, las apps de tareas y las recetas de imputación.

Qué pasa con los datos guardados al volver atrás (comprobado de la 0.9.0 a la 0.14.0):

- **Cola de partes** (`chambapp_odoo_queue_v1`): misma clave y mismos estados en todas las versiones, y cada versión modifica los elementos sin quitarles campos, así que los partes pendientes, con error o «Revisa Odoo» siguen ahí. Un envío que estaba en curso al cambiar de versión queda como error (no llegó a escribir) o «Revisa Odoo» (pudo escribir), igual que tras cerrar el navegador.
- **Ajustes** (`chambapp_settings_v1`): una versión vieja ignora los ajustes que no conoce.
- **Apps de tareas y recetas** (`chambapp_task_sites_v1`, desde la 0.11.0): una versión anterior a la 0.11.0 no las usa pero tampoco las toca. Hasta la 0.14.0, al **guardar** una app de tareas o una receta, la versión vieja reescribe la lista con lo que entiende: se pierden la huella de los elementos de las recetas (0.14.0; la receta sigue funcionando por su selector) y las recetas que no sabe leer. Si no guardas nada mientras usas la versión vieja, no se pierde nada.
- Desde la versión siguiente a la 0.14.0, la extensión conserva al guardar lo que una versión más nueva dejó y ella no entiende (ajustes, apps de tareas y recetas desconocidas), así que volver a ella y luego actualizar de nuevo no pierde datos (`taskSitesToStore` en `extension/src/shared/taskSites.ts`).
- La app web siempre es la última y detecta lo que sabe hacer la extensión por sus `capabilities`: con una extensión antigua solo dejan de estar las funciones nuevas.

La publicación (`.github/workflows/release.yml`) nunca sobrescribe ni borra los ficheros de una release `extension-vX.Y.Z`; si una ejecución se cortó a medias, la siguiente sube solo el fichero que falte y la saca de borrador. Para blindarlas también frente a borrados manuales, conviene activar en el repositorio las releases inmutables (Settings → General → Releases) o una regla que proteja los tags `extension-v*`. Las releases 0.1.0 a 0.8.0 solo conservan el `.xpi`.

## Firefox

`npm run ext:build` genera también `extension/dist-firefox`. Es el mismo código con un manifest propio:

- El fondo se declara con `background.scripts`, porque Firefox no tiene service worker de extensión y ejecuta el mismo módulo como página de fondo.
- El ID es `extension@chambapp-tracker.vercel.app`.
- La declaración de datos que pide Mozilla para extensiones nuevas: datos de acceso, correo de la cuenta y contenido de las tareas de Odoo, todo enviado a la cuenta de Chambapp del usuario.
- Los patrones de URL van sin puerto, porque Firefox ignora los que lo llevan. La extensión sigue comprobando el origen exacto.

`npm run ext:pack` crea `public/downloads/chambapp-extension-firefox.xpi` y `extension.json`.

### Firmarla con Mozilla

Firefox normal solo instala extensiones firmadas por Mozilla. Sin firma, el `.xpi` solo sirve como complemento temporal (`about:debugging` → «Cargar complemento temporal…»), que desaparece al cerrar Firefox. El tutorial de la web explica ese camino mientras no haya versión firmada.

1. Crea una cuenta de desarrollador en [addons.mozilla.org](https://addons.mozilla.org/developers/) y genera las credenciales de API en [Manage API Keys](https://addons.mozilla.org/developers/addon/api/key/).
2. Añádelas a `.env.local` (nunca a variables `VITE_`):
   ```
   AMO_API_KEY=user:12345:67
   AMO_API_SECRET=...
   ```
3. `npm run ext:sign:firefox`. Compila, sube la extensión al canal «no listado» (no aparece en la tienda; se distribuye desde Chambapp) junto con el código fuente y las instrucciones de compilación (Mozilla las pide porque el código está empaquetado con Vite), sube el `.xpi` firmado a la release `extension-firmadas` (necesita la CLI `gh` con permiso de escritura en el repositorio) y apunta su SHA-256 en `extension/signed-xpi.json`.
4. Haz commit de `extension/signed-xpi.json` junto con el cambio de versión **antes de hacer push**. `npm run ext:pack` (y por tanto `npm run build`) usa el firmado en lugar del paquete sin firmar, y el tutorial cambia solo al flujo de instalación con un clic. Al publicarse en `main`, cada versión tiene su release `extension-vX.Y.Z` con el `.xpi` firmado y el zip.

Mozilla solo firma una vez cada versión. Para publicar cambios, sube `version` en `extension/manifest.json` y vuelve a firmar. `vercel.json` sirve los `.xpi` con `Content-Type: application/x-xpinstall`, que es lo que hace que Firefox ofrezca instalarlos directamente.

## Compilar y cargar

```bash
npm install
npm run ext:build        # genera extension/dist (usa VITE_SUPABASE_* de .env.local)
npm run ext:watch        # recompila al guardar
```

1. Abre `chrome://extensions` (o `edge://extensions`) y activa **Modo de desarrollador**.
2. **Cargar descomprimida** → elige la carpeta `extension/dist`.
3. Fija el icono de Chambapp en la barra.

El manifiesto lleva una clave fija, así que el ID es siempre `bpaahhebkaiaihnkjhgnkojhagpaepoc`. Tras recompilar, pulsa **Recargar** en la tarjeta de la extensión y recarga las pestañas de Chambapp y de Odoo.

## Configuración

### Fichaje (Hera)

La pestaña **Fichaje** del popup añade tu último fichaje de Hera (`https://netkia.heraempleados.es/`) a Chambapp, en la conexión activa (nube o local). Al pulsar «Añadir mi último fichaje», la extensión lee el texto `Última acción: ENTRADA|SALIDA dd/mm/aaaa hh:mm` (elemento `#ultima_accion_flexible`). Lo toma de una pestaña de Hera abierta o, si no hay ninguna, de una pestaña en segundo plano que cierra al terminar. Hay que tener la sesión iniciada en Hera.

- Una **ENTRADA** abre un fichaje a esa hora (en tu zona horaria).
- Una **SALIDA** cierra el fichaje abierto a esa hora.

**Recuperar fichajes de la semana** compara los accesos de Hera con Chambapp y añade todos los fichajes disponibles de la semana que elijas con las flechas (de lunes a domingo, nunca días futuros; por defecto, esta semana). En el día de hoy, una última entrada sin salida abre (o mantiene) un fichaje abierto. Si un día anterior está incompleto en Hera (falta una salida, hay dos entradas seguidas…), se recuperan los tramos completos anteriores al problema y el resto de ese día no se toca.

Si ya está registrado, no lo duplica. Si no encaja (por ejemplo, una salida sin entrada abierta, una entrada con otra abierta o anterior a fichajes ya guardados), lo explica y no cambia nada. Necesita el permiso de host para Hera, incluido en el manifiesto; en Firefox, si falta, la sección ofrece «Conceder permiso».

### Conexión: nube o Chambapp local

En **Opciones → Conexión** se elige dónde están los datos. **Nube** es tu cuenta de Chambapp (con inicio de sesión). **Local** es una instalación de [Chambapp local](../docker/README.md), sin cuentas: indica su dirección (por defecto `http://127.0.0.1:47800`) y concede el permiso que pide el navegador para ella. En modo local:

- El popup no pide iniciar sesión. Si la instalación no responde, explica que Docker no está en marcha o que la dirección no es correcta.
- La extensión reconoce las pestañas de la app local (el puente se registra para esa dirección) y la app la muestra como conectada.
- Todas las instalaciones locales comparten el mismo usuario. Por eso la extensión distingue la cuenta por conexión, dirección, instalación y generación de datos (cambia al restaurar una copia). Los envíos a Odoo, la bóveda y las contraseñas en caché son de esa cuenta: al cambiar de conexión se bloquea la bóveda, los intentos en curso se detienen como al cerrar sesión (conservando su estado según lo que llegó a Odoo) y los envíos de otra cuenta quedan apartados hasta volver a ella.
- Cada escritura lleva la generación de datos: si se restauró una copia, el servidor la rechaza.

Prueba en navegador del modo local contra una instalación de prueba: `node tools/docker-smoke/smoke.mjs --build --keep` y después `node tools/ext-smoke/run-local.mjs`.

### Supabase (solo para entrar con Google u otros proveedores)

En **Authentication → URL Configuration → Redirect URLs** añade:

```
https://bpaahhebkaiaihnkjhgnkojhagpaepoc.chromiumapp.org/**
https://b84d062fe84471ab416dc8de220d143c6097ad44.extensions.allizom.org/**
```

La primera es la de Chrome y Edge; la segunda, la de Firefox. Las dos dependen solo del ID de la extensión, así que no cambian.

El acceso con correo y contraseña no necesita nada más. La extensión tiene su propia sesión: no comparte la de la pestaña de la app (Supabase rota los tokens y compartirla cerraría la sesión en ambos sitios).

### Odoo

Icono → menú → **Ajustes** → «Dirección de Odoo» (por ejemplo `https://empresa.odoo.com`) → **Guardar y conceder permiso**. La extensión solo pide permiso para ese origen. Elige también el **formato de fecha** con el que tu Odoo muestra los partes (por defecto `dd/mm/aaaa`): se usa para escribir la fecha y comprobar la línea guardada. Para que Parte semanal pueda enviar, el enlace de Odoo de la tarea debe ser de ese mismo origen.

### Otras apps de tareas (Jira, Odoo o cualquier web)

La extensión puede importar tareas de cualquier web, no solo de Odoo. Abre una tarea en esa web, pulsa el icono de Chambapp → pestaña **Tareas** → **Enseñar a Chambapp a leer esta página**. El navegador pide permiso solo para esa web y aparece un recuadro guiado: en cada paso haces clic en un dato de la tarea (nombre, proyecto, código, horas planificadas y descripción), ves lo que leerá Chambapp y pulsas **Sí, es esto** (o **Coger más** / **Coger menos** para ajustar lo resaltado, o **No aparece en esta página**). Al final pones nombre a la app y **Guardar**. Desde entonces, en las tareas de esa web el icono muestra `+`.

- Qué se guarda (`extension/src/shared/taskSites.ts`, en `chrome.storage.local`): por web, un selector CSS de cada dato hecho con sus atributos más estables (`id`, `name`, `data-testid`, `aria-label`…) y la etiqueta que tiene al lado («Proyecto», «Assignee»…), más la forma de la dirección de una tarea (`/browse/*`, `?selectedIssue=*`). Si la web cambia su HTML y el selector deja de encontrar el dato, se busca junto a su etiqueta. Si aun así algo deja de leerse, basta con repetir el proceso: no hace falta una versión nueva de la extensión.
- En **tu Odoo** el mismo botón aparece como «¿Algún dato sale mal? Elegirlos en la página»: los datos elegidos tienen prioridad sobre la detección automática y, si Odoo cambia tanto que el formulario no se reconoce, se usan solos en las direcciones de tareas.
- Un código que no es un ID de Odoo (`ABC-123`) se guarda al principio del nombre: «[ABC-123] Título». Las horas admiten `2:30`, `2,5`, `2 h`, `150 min` y `3h 30m`.
- Las webs configuradas se ven, y se pueden olvidar (se retira su permiso), en Ajustes → **Tus apps de tareas**.

### Enseñar a imputar horas en cualquier app

Igual que con los datos de la tarea, se le puede enseñar a Chambapp **cómo se apuntan horas** en una web (Jira, Redmine, un Odoo que la automatización ya no entiende…). Abre una tarea de esa web, pulsa el icono → **Enseñar a Chambapp a imputar en …** (en Odoo: «¿Falla la imputación? Enséñale a imputar aquí»). Aparece un recuadro guiado y haces lo mismo que harías a mano, diciendo en cada paso qué vas a hacer:

1. **Hacer clic** en algo (la pestaña «Work log», el botón «Log work»…): Chambapp lo pulsa de verdad para que veas el siguiente paso.
2. **Escribir la fecha**, **la descripción** o **las horas**: haces clic en el campo y eliges el formato que usa la app (fecha `dd/mm/aaaa`, `mm/dd/aaaa` o `aaaa-mm-dd`; horas `02:30`, `2.5`, `2,5`, `150` o `2h 30m`). Se escribe un valor de ejemplo.
3. **Elegir una opción** de una lista (tipo de trabajo, actividad…), siempre la misma.
4. **Guardar**: haces clic en el botón que guarda. Chambapp **no lo pulsa** mientras graba, así que no se crea nada.

Con **Deshacer** se quita el último paso. Al final, **Guardar la receta**. Para cambiarla basta con volver a enseñarla, y con **Olvidar los pasos de imputación** se borra (Odoo vuelve a su automatización de siempre).

- Qué se guarda (`extension/src/shared/imputeRecipe.ts`, dentro de la web en `chrome.storage.local`): la lista de pasos (máximo 20), cada uno con un selector CSS del elemento, su texto («Log work»), la etiqueta del campo («Time spent») y una huella de su HTML (`shared/elementFingerprint.ts`: etiqueta, atributos estables, clases, ancestros, diálogo o sección en que está y su posición entre los elementos con el mismo texto), más los formatos de fecha y horas. Si al grabar hay varios elementos con el mismo texto (dos «Guardar»), el recuadro avisa de cuál usará. Una receta válida escribe al menos la descripción y las horas y termina en un único **Guardar**.
- Al enviar desde Semana, la cola usa la receta si la tarea es de una web que la tiene (incluido Odoo: la receta tiene prioridad). Si no, Odoo usa la automatización de siempre, y otras webs dan el error «Chambapp aún no sabe imputar horas en …».
- `content/impute-runner.ts` repite los pasos en una ventana de la extensión. Reúne los candidatos de cada paso (los del selector, los que tienen su texto o etiqueta y los de la misma etiqueta HTML) y puntúa cada uno contra la huella: gana el que más se parece, y con un diálogo abierto solo cuentan los de ese diálogo. Así dos botones que se llaman igual no se confunden. Espera a que la página deje de cambiar y a que desaparezcan los indicadores de carga (los de Odoo, `aria-busy`, spinners) tras cada paso, y vuelve a escribir los valores que la app haya reiniciado. Antes de Guardar espera a que la app esté ociosa (hasta 2 min) y repite el clic si la app lo ignoró, solo cuando sigue ociosa con el formulario abierto (hasta 5 clics en 3 min). En Odoo, si tras cerrar el diálogo la tarea queda con cambios sin guardar, pulsa también su «Guardar». Pide la misma confirmación al worker antes de pulsar Guardar, y da por guardado el parte cuando el formulario se cierra o se vacía. Un mensaje de error de la app (`role="alert"`, campo `aria-invalid`) hace fallar el envío con ese mensaje.
- **Verificación**: antes de rellenar se cuenta cuántas veces aparece la descripción en la página, incluido el texto oculto en pestañas no visibles. Tras guardar se recarga la tarea y se vuelve a contar. Si hay exactamente una más, el parte queda como imputado. Si la línea no se ve en la página de la tarea (por ejemplo, porque la app solo la muestra en otra pantalla), el envío queda en «Revisa Odoo» («Revisa la línea» en la extensión), para que lo compruebes en la app antes de decidir.

## Cómo probarla

### Pruebas automáticas

```bash
npm run typecheck && npm run lint && npm test && npm run ext:build
```

Los tests `tests/extension*.test.ts` cubren el protocolo app↔extensión, la cola (deduplicación, estados, recuperación tras interrupciones, revalidación), la detección de tareas de Odoo, la coincidencia de webs para rellenar, la importación sin duplicados y el redondeo del tiempo enviado.

### Prueba en navegador con un Odoo falso

`tools/ext-smoke/odoo-task.html` imita la ficha de una tarea de Odoo (modos normal, lento, rechazado, campo inválido, paginado y con propuesta IA). `tools/ext-smoke/generic-task.html` imita una app de incidencias con la pestaña «Work log» oculta y un diálogo «Log work», para reproducir una receta de imputación (normal, lenta y rechazada) y abrir el grabador. `tools/ext-smoke/run.mjs` carga la extensión en Edge, ejecuta el envío contra cada modo, compara los clics con la extensión de referencia (`tools/ext-smoke/reference-extension`), comprueba la detección, el recuento paginado y el autocompletado:

```bash
npm i --no-save playwright-core
npm run ext:build
node tools/ext-smoke/run.mjs            # opcional: ruta del navegador
```

Chrome estable ya no acepta `--load-extension`; Edge sí. El script deja capturas en una carpeta temporal.

### Prueba en Firefox

`tools/ext-smoke/run-firefox.mjs` instala la versión de Firefox en Firefox real y prueba lo siguiente: la página de fondo, los permisos, los ajustes de Odoo, el popup, la detección y la insignia, la inyección de scripts, el autocompletado, la automatización de Odoo (normal, paginada y rechazada) y el indicador verde de la web con el tutorial de Firefox.

```bash
npm i --no-save selenium-webdriver
npm run ext:build
npx vite tools/ui-smoke --config tools/ui-smoke/vite.config.ts      # en otra terminal
MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 node tools/ext-smoke/run-firefox.mjs
```

### Prueba manual con tu cuenta

1. **Acceso.** Abre el popup e inicia sesión con tu cuenta de Chambapp. La sesión de la web no se cierra.
2. **Importar tarea.** Configura tu Odoo, abre una tarea: el icono muestra `+`. Abre el popup → pestaña Odoo → revisa nombre y proyecto → **Añadir a Chambapp**. La tarea aparece en Chambapp (recarga si no la ves). Volver a abrir el popup en esa tarea muestra «Ya está en Chambapp».
3. **Enviar a Odoo.** Con `npm run dev` (http://127.0.0.1:5173) o en producción, ve a **Parte semanal**, despliega una tarea con enlace de Odoo y pulsa **Enviar seleccionados** o **Enviar todos**. Se abre una ventana de Odoo en primer plano: Odoo no termina de cargar en una ventana de fondo, así que la extensión la mantiene delante mientras dura el envío (como mucho 5 min, si Odoo va lento): un clic en «Guardar» en una ventana de fondo no hace nada. Cuando termina puedes volver a lo que estabas haciendo. Al terminar se cierra y los partes quedan como imputados. En la tarea de Odoo verás una sola línea nueva con la fecha, la descripción y el tiempo redondeado. Mientras se envía, esos partes no se pueden editar ni marcar.
   - Si Odoo muestra un error o el resultado no se puede comprobar, el grupo muestra **Revisa Odoo** con «No se creó: reintentar» / «Sí se creó: marcar». Nunca se reenvía solo.
   - Si los partes tienen descripciones distintas, o ninguno tiene descripción, se abre un diálogo para elegir una o escribirla (también se puede modificar la elegida). Odoo recibe una sola descripción.
   - Más de 5 horas pide confirmación.
4. **Contraseñas.** Pestaña Contraseñas → clave maestra de Chambapp → **Desbloquear**. En una web de login con entrada guardada aparece en «Esta web»: pulsa la flecha para rellenar. Prueba también copiar, mostrar, crear una entrada nueva (se ve después en Chambapp → Contraseñas) y el bloqueo automático (Ajustes). Al cerrar el navegador se vuelve a pedir la clave.

### Datos guardados en el navegador

Con proyectos locales (ver [datos-locales.md](datos-locales.md)) la extensión pide los datos a una pestaña abierta de Chambapp de la misma cuenta, con la clave maestra desbloqueada: para listar proyectos al importar una tarea de Odoo, crearla en un proyecto local y revalidar y marcar los partes locales que envía. Sin esa pestaña lo avisa y no toca Odoo.

### Recordatorios

Desde la 0.9.0 la extensión muestra los recordatorios (ver la [guía de uso](guia-de-uso.md)) como notificaciones del sistema (permiso `notifications`). Si hay una pestaña de Chambapp abierta, la app calcula los avisos con todos sus datos y se los pasa cada minuto; si no, la extensión los calcula cada minuto con los datos de la nube o de Chambapp local de los últimos 14 días. Con proyectos guardados solo en el navegador no puede leer los partes, así que sin pestaña abierta solo avisa de la jornada abierta. «Posponer» y «Hecho» se sincronizan con la app; el estado se guarda por cuenta, servidor y copia de datos, y se olvida al cambiar de cuenta.

## Seguridad

- Permisos de host: solo Chambapp (`chambapp-tracker.vercel.app`, `127.0.0.1:5173`), Supabase, el Odoo configurado y las webs de tareas que el usuario enseñó (pedido al pulsar el botón, retirado al olvidarlas). El recuadro de elegir datos vive en un shadow root cerrado y solo escribe textos con `textContent`; la web y la forma de sus direcciones las calcula el service worker a partir de la pestaña, nunca de lo que envía la página. Rellenar contraseñas usa `activeTab` (solo tras pulsar en el popup) y solo en el marco principal.
- Solo se rellena sin preguntar en el mismo host de la entrada (ignorando `www.`) y con HTTPS. Subdominios, otras webs y cualquier página sin HTTPS piden confirmación, ligada al origen exacto de la pestaña.
- Al bloquear la bóveda (a mano, por tiempo, al cerrar sesión o cambiar de cuenta) se borran las entradas descifradas y se cierran las vistas abiertas del popup.
- La clave de la bóveda se guarda únicamente en `chrome.storage.session` (memoria del navegador, inaccesible para los scripts de las páginas) y se borra al bloquear, cerrar sesión, cambiar de cuenta, caducar o cerrar el navegador.
- La página de Chambapp y la extensión se comunican con `postMessage` restringido a su propio origen; cada mensaje se valida en ambos lados. Ningún secreto pasa por ese canal.
- Antes de escribir en Odoo se vuelven a leer los partes y la tarea; si algo cambió no se toca Odoo. Antes del primer clic de guardado el service worker registra que la línea puede haberse escrito: tras una interrupción a partir de ese punto el envío queda «a revisar».

## Límites conocidos

- La automatización depende del HTML de Odoo (textos en español/inglés, ids de campos). La detección (`extension/src/shared/odooForm.ts`) lee solo el formulario principal, fuera de diálogos, listas de partes y chatter (que repiten nombres de campo), con una lista explícita por dato: título `name` (o el breadcrumb), proyecto `display_project_id` o `project_id`, código `T…` en `code` o al principio del título (`[T457973] …`) y horas planificadas `planned_hours` o `allocated_hours` (`float_time`, `1:30` → 90 min). Basta con que la URL sea de una tarea, o que el formulario tenga un campo propio de tarea, para que el icono muestre `+` aunque falten datos. El envío espera hasta 60 s a que Odoo muestre la tarea. Otras versiones pueden necesitar ajustar `extension/src/content/odoo-timesheet.ts`.
- El bloqueo de edición durante un envío solo afecta a las pestañas de Chambapp de este navegador. Importar la misma tarea a la vez desde dos navegadores podría duplicarla.
- Los tiempos con segundos (redondeo 0) se envían a Odoo redondeados al minuto superior.
- No hay captura automática de contraseñas al iniciar sesión en webs ni menú dentro de los campos.
- `tools/ext-smoke/reference-extension/` (antes `Extension_App/`) se conserva como referencia; sus archivos tienen los nombres cambiados (por ejemplo, `popup.css` contiene el manifest) y no carga tal cual.
