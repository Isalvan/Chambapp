# Guía de uso

Qué hace cada pantalla de Chambapp, cómo se cuenta el tiempo y qué ofrece la extensión. Para instalar la edición local, ver [Chambapp local](../docker/README.md); para el código, [Desarrollo](desarrollo.md).

## Índice

1. [Qué puedes hacer](#qué-puedes-hacer)
2. [Cómo se cuenta el tiempo](#cómo-se-cuenta-el-tiempo)
3. [Extensión de navegador](#extensión-de-navegador)
4. [Seguridad y privacidad](#seguridad-y-privacidad)

---

## Qué puedes hacer

El menú lateral tiene ocho entradas. **Ajustes** está al pie, junto al perfil, y el logo lleva a **Hoy**.

La primera vez que entras (después de la configuración inicial) se abre un **tutorial** visual de un minuto: cronómetro, proyectos y tareas, semana, fichajes, extensión y `Ctrl K`. Se puede saltar, y se vuelve a ver desde **Ajustes → Perfil → Ver el tutorial** o buscando «tutorial» con `Ctrl K`. Se recuerda en tu perfil, así que no vuelve a salir en otro navegador.

### Hoy (`/resumen`)

- Fichar entrada y salida con la hora del servidor, o a mano.
- Iniciar, pausar y detener el cronómetro de una tarea, también «a otra hora» (inicio retroactivo).
- Métricas del día: **fichado**, **imputado**, **% del día** con semáforo (cuenta también la tarea que está en marcha) y **salida estimada**: la hora a la que acabarás hoy según el objetivo de ese día de la semana (Ajustes → Jornada laboral) y lo que ya llevas fichado. Es una estimación: si no estás fichando, supone que vuelves a fichar ahora.
- Avisos de la semana (días sin cuadrar, partes pendientes de enviar a Odoo).
- Botones **Nuevo registro**, **Descanso** y **Ver semana**. Las flechas y el selector de fecha muestran cualquier otro día.

### Semana (`/semana`)

- Cabecera con la semana, navegación (anterior, **Hoy**, siguiente) y métricas: % imputado, fichado frente al objetivo (descontando asuntos propios), imputado y descansos.
- **Gráfico de barras** de fichado frente a imputado. Al pulsar un día se abre su detalle.
- Una fila por día con fichado, imputado, **%** (verde 90–100 %, ámbar 85–90 %, rojo por debajo o por encima de 100 %; umbrales configurables) y estado en Odoo.
- **Detalle del día**:
  - Línea de tiempo con los fichajes, cada parte con el nombre de su tarea y un color según su estado (**imputado**, **sin imputar**, **en curso**), los descansos y el tiempo fichado sin parte.
  - Al pasar el ratón por una barra se resalta su tarjeta y al revés; pulsar una barra abre la tarjeta de la tarea.
  - Jornada con sus fichajes y descansos (añadir, editar).
  - Partes agrupados por tarea y día, con su imputación y el envío a Odoo.
- **Enviar a Odoo** la semana, **Nuevo parte**, **Imprimir / PDF** y **Descargar CSV** (con la columna «Imputado Odoo», que suma lo mismo que la pantalla).

### Registros

- **Partes** (`/partes-de-horas`): buscar, filtrar por proyecto, estado en Odoo y fechas, editar y exportar a CSV.
- **Fichajes** (`/fichajes`): entrada manual, salida manual, tramo completo, correcciones y solicitudes de Hera.

### Tareas

- **Tareas** (`/tareas`): estados (pendiente, en curso, completada), estimación y consumo, ID y enlace de Odoo, cronómetro, partes por jornada, notas asociadas y **notas temporales**: apuntes en texto plano dentro de la propia tarea (sin cifrar), que se pueden tachar y borrar.
  - **Sincronizar tareas asignadas** importa las tareas nuevas de tu lista de Odoo. Primero enseña la lista, el filtro y, si la hay, la paginación desde la pestaña **Tareas** del icono de la extensión.
  - **Cerrar tareas cerradas en Odoo** revisa las tareas de Chambapp enlazadas al Odoo configurado y las marca como completadas si Odoo muestra un estado de cierre. Puedes enseñarle otros estados a la extensión desde una ficha cerrada.
  - Ambas acciones requieren la extensión conectada y una sesión abierta en Odoo. El resumen muestra qué cambió y qué fichas dieron error. [Configuración de Odoo en la extensión](extension.md#odoo)
- **Proyectos y clientes** (`/proyectos`): presupuesto, archivo y, con datos en el navegador, mover un proyecto entre la nube y el navegador.

### Calendario (`/calendario`)

- Festivos y vacaciones: el día queda con objetivo cero.
- Sincronización de festivos nacionales y regionales (Nager.Date).
- **Asuntos propios**: eliges un día y unas horas, que se restan del objetivo de ese día y de la semana. Si configuras una bolsa anual en **Ajustes → Jornada**, muestra las horas usadas y las disponibles.

### Notas (`/notas`)

Notas en Markdown con vista de edición, vista previa y vista dividida, importación y descarga de `.md` y asociación con proyectos y tareas. Se guardan **cifradas** con tu clave maestra.

### Contraseñas (`/contrasenas`)

Bóveda de credenciales cifrada en el navegador, ligada a proyectos. La extensión puede rellenarlas en las webs.

### Herramientas

- **Porcentajes**: el 80 %, el 90 % o el porcentaje que quieras de un tiempo.
- **Calculadora de horas**: tiempo transcurrido entre dos horas (también pasada la medianoche) y **lo que queda de un tiempo** al restarle otros (por ejemplo, 8 h − 1 h 45 min = 6 h 15 min). Si lo restado supera el tiempo de partida, te dice cuánto te pasas.
- **Datos ficticios**: genera datos de prueba.
- **Utilidades de desarrollo (JSON)**:
  - Editor con números de línea, plegado y errores en línea.
  - Vista en **árbol** (tipos, búsqueda, copiar la ruta JSON Pointer) o en **grafo**.
  - **Formatear** (sangría, ordenar claves, copiar y descargar).
  - **Comparar** dos JSON con un resumen de lo añadido, eliminado y modificado.

### Ajustes (`/ajustes`)

- **Perfil**: nombre, espacio, zona horaria y región de festivos.
- **Jornada**: modelos de 35, 37,5 y 40 h, horas semanales repartidas por igual o día a día; umbrales del % imputado; bolsa anual de asuntos propios.
- **Redondeo**: 0, 5, 10, 15, 30 o 60 minutos.
- **Recordatorios**: avisos para fichar la salida (jornada abierta demasiadas horas o pasado el objetivo del día), tiempo sin imputar a partir de una hora, semana sin enviar a Odoo y cronómetro olvidado. No avisan en festivos, vacaciones ni días sin jornada (salvo una jornada que sigue abierta). Se ven en «Hoy» con **Posponer 30 min** y **Hecho**; con la extensión llegan como notificaciones del sistema aunque Chambapp esté cerrada y, sin ella, como notificaciones del navegador mientras Chambapp esté abierta (una sola pestaña avisa).
- **Datos**: dónde se crean los proyectos (nube o navegador), copias de seguridad y aviso de copia pendiente.
- **Extensión**, **Seguridad** (clave maestra y bóveda) y **Copilot**: un tutorial visual y un asistente paso a paso para conectar GitHub Copilot u otro asistente (VS Code, Copilot CLI, JetBrains…) al servidor MCP de Chambapp, en local o en la nube (ver [copilot-mcp.md](copilot-mcp.md)).

Las direcciones antiguas siguen funcionando: `/mi-semana`, `/parte-semanal` y `/tablero` llevan a Semana; `/registros` abre Partes y `/herramientas` abre Porcentajes.

---

## Cómo se cuenta el tiempo

| Concepto            | Regla                                                                                                                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fichaje**         | Entrada y salida exactas, sin redondeo. Varias sesiones al día, una abierta como máximo y tramos que cruzan la medianoche. No se solapan entre sí.                                                                      |
| **Parte**           | Tiempo de una tarea con inicio y fin exactos (con segundos). Cada parte guarda el redondeo vigente al crearlo.                                                                                                          |
| **Imputado**        | Los partes de una misma tarea y día se suman y se redondean **una sola vez** hacia arriba, igual que se envían a Odoo. Cada imputación ya enviada se redondea por separado.                                             |
| **% del día**       | Imputado ÷ fichado. Puede superar el 100 %. Un fichaje abierto aporta tiempo provisional y, en el panel de Hoy, la tarea en marcha suma su tiempo aunque no se haya detenido.                                           |
| **Solapes**         | Si un parte pisa a otro, **la tarea más larga se recorta o se divide en dos y la más corta queda en medio**. Antes de guardar se muestra qué cambiará. Nunca se tocan partes imputados en Odoo, en curso ni enviándose. |
| **Descansos**       | Tienen prioridad sobre cualquier tarea: cortan los partes que pisan, los partes nuevos se parten a su alrededor y un cronómetro que pasó por encima se corta al detenerlo. No cuentan como tiempo sin parte.            |
| **Asuntos propios** | Se restan del objetivo del día elegido. Festivos y vacaciones anulan el día entero.                                                                                                                                     |
| **Objetivo**        | Sale del reparto semanal de **Ajustes → Jornada**. Cambiarlo crea una configuración nueva desde el lunes que elijas; las semanas ya generadas conservan su objetivo.                                                    |

El cronómetro guarda cada operación (iniciar, detener) antes de enviarla. Si falla la red, **Reintentar** repite la misma operación y el servidor evita duplicarla. Las pestañas se coordinan con Web Locks.

---

## Extensión de navegador

Funciona en Chrome, Edge y Firefox (140 o superior), con la nube o con Chambapp local (**Opciones → Conexión**).

- **Tareas de cualquier web**: en Jira o cualquier otra app, pulsa **Enseñar a Chambapp a leer esta página**, haz clic en cada dato de la tarea y acepta; desde entonces el icono muestra «+» en sus tareas. Si un día la web cambia, se repite igual (ver [extension.md](extension.md#otras-apps-de-tareas-jira-odoo-o-cualquier-web)).
- **Odoo**: importa la tarea que tienes abierta en Odoo y envía los partes desde Semana. Crea la línea de horas en la propia web de Odoo, con tu sesión y sin API, comprueba que se guardó y la marca como imputada.
- **Imputar en cualquier app**: en una tarea de Jira u otra web, pulsa **Enseñar a Chambapp a imputar en …** y haz una vez lo que harías a mano para apuntar horas (clics, fecha, descripción, horas y Guardar, que no se pulsa mientras grabas). Desde entonces los partes de esas tareas se envían desde Semana como los de Odoo (ver [extension.md](extension.md#enseñar-a-imputar-horas-en-cualquier-app)).
- **Hera**: añade tu último fichaje con un clic o **recupera los fichajes de una semana**: eliges la semana con las flechas y añade todos sus fichajes disponibles sin duplicar los que ya tienes. Lee también las solicitudes de cambio pendientes.
- **Contraseñas**: desbloquea la bóveda, sugiere las de la web actual y las rellena.

**Descargarla**: el botón del menú lateral ofrece **Descargar extensión** si no está instalada, **Actualizar extensión** si hay una versión nueva y **Conectar extensión** si falta iniciar sesión. Cuando está al día solo muestra «Extensión conectada». En Firefox se descarga la versión **firmada por Mozilla** y se instala con un clic. En Chrome y Edge es un zip que se carga como «descomprimida».

Desarrollo y firma: [docs/extension.md](extension.md).

---

## Seguridad y privacidad

- **Nube**: todas las tablas tienen RLS y cada cuenta solo ve lo suyo. Las escrituras pasan por funciones RPC que validan la propiedad y las versiones. El cliente solo usa la clave publicable.
- **Bóveda**: notas y contraseñas se cifran en el navegador (AES-GCM, clave envuelta con PBKDF2-SHA-256 de 600 000 iteraciones). El servidor nunca ve la clave maestra.
- **Notas temporales**: van sin cifrar (por diseño, para apuntes rápidos); para algo privado usa **Notas**.
- **Chambapp local**: un solo puerto en `127.0.0.1`, protegido frente a DNS rebinding y CSRF; la base de datos y la API no publican puertos.
- **Datos en el navegador** <a id="datos-en-el-navegador"></a>: en **Ajustes → Datos → En este navegador**, los proyectos, tareas y partes nuevos se guardan cifrados en IndexedDB y no en Supabase. Más en [datos-locales.md](datos-locales.md).

Detalles: [docs/seguridad.md](seguridad.md).
