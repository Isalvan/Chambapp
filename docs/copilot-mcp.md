# Copilot y Chambapp (MCP)

Chambapp incluye un servidor MCP para que GitHub Copilot en modo agente, u otro asistente compatible, consulte y cambie tus datos igual que lo haces desde la app: fichajes, cronómetro, partes, descansos, proyectos, tareas, calendario y jornada. Está en las dos ediciones:

- **Chambapp local**: en tu PC, sin token ([abajo](#conectarlo-a-vs-code-chambapp-local)).
- **Chambapp en la nube**: con un token personal ([más abajo](#chambapp-en-la-nube)).

## Conectarlo a VS Code (Chambapp local)

1. Ten Chambapp local en marcha y actualizada: `docker compose pull` y luego `docker compose up -d`. Necesitas el `docker-compose.yml` actual, que incluye el servicio `mcp`.
2. Abre Chambapp, ve a **Ajustes → Copilot** y pulsa **Añadir a VS Code**. VS Code te pide confirmación y añade el servidor `chambapp`.
3. En el chat de Copilot, elige el modo **Agente** y comprueba en el icono de herramientas que **chambapp** está activado.

Si prefieres hacerlo a mano, ejecuta el comando **MCP: Open User Configuration** y añade esto (con tu puerto, si lo cambiaste):

```json
{
  "servers": {
    "chambapp": { "type": "http", "url": "http://127.0.0.1:47800/mcp" }
  }
}
```

Cualquier otro cliente MCP que hable Streamable HTTP usa esa misma dirección, pero cada uno con su propio archivo y formato (ver [Otros clientes](#otros-clientes-copilot-cli-jetbrains)).

## El asistente de Ajustes → Copilot

La pestaña **Ajustes → Copilot** explica todo esto sin tener que leer este documento:

- **Un tutorial visual** que sale la primera vez que se abre la pestaña (se guarda en el perfil como `tutorial_mcp_visto`) y se puede volver a ver con **Ver cómo funciona**.
- **Un asistente paso a paso**: eliges dónde usas Copilot (VS Code, VS Code Insiders, Copilot CLI, JetBrains u otro), dónde se ejecuta (en este equipo o dentro de un contenedor; en la nube, el token) y te da el texto exacto para ese programa. Si tu archivo ya tiene otros servidores, te enseña cómo queda y copia solo la entrada de Chambapp. Termina con cómo comprobar que funciona y ejemplos para copiar.
- **Qué puedes pedirle**, **Si algo no funciona** (los problemas más habituales) y **Datos técnicos**.

## Otros clientes (Copilot CLI, JetBrains)

Cada programa guarda los servidores en su propio archivo y con su propio formato. **No se pega el texto de VS Code tal cual**: si el archivo ya tiene otros servidores, se añade solo la entrada `chambapp` dentro de la llave que use ese programa, separada por una coma.

**Copilot CLI** usa `~/.copilot/mcp-config.json` (en Windows `%USERPROFILE%\.copilot\mcp-config.json`) y la llave `mcpServers`. Si ya tenías otro servidor:

```json
{
  "mcpServers": {
    "otro-servidor": { "type": "http", "url": "http://127.0.0.1:64522/stream" },
    "chambapp": { "type": "http", "url": "http://127.0.0.1:47800/mcp" }
  }
}
```

Si Copilot CLI se ejecuta dentro de un contenedor, el archivo es el del contenedor y la dirección `http://host.docker.internal:47800/mcp`. Después de guardarlo, vuelve a abrir `copilot` y escribe `/mcp` para ver la lista de servidores.

**JetBrains** (IntelliJ, RustRover, PyCharm… con el plugin de GitHub Copilot): en el chat de Copilot, modo **Agente** → icono de herramientas → **Add More Tools…** abre su `mcp.json`, con la llave `servers` como VS Code.

En la nube, estos clientes no saben pedir el token como VS Code, así que va escrito en el archivo: `"headers": { "Authorization": "Bearer <token>" }`. Crea un token solo para ese programa y no subas el archivo a ningún repositorio.

### Si programas dentro de contenedores (Dev Containers)

**VS Code en un dev container:** los servidores de tu perfil de usuario (los que añade el botón y **MCP: Open User Configuration**) VS Code los ejecuta en tu PC aunque la ventana esté dentro del contenedor, así que la dirección buena es la normal, `127.0.0.1`. Por eso en **Ajustes → Copilot** el botón **Añadir a VS Code** añade siempre `chambapp` con `127.0.0.1`, también si eliges «Dentro de un contenedor»: confirmas en VS Code y listo. Desde tu PC, `host.docker.internal` no llega a Chambapp (el puerto solo está publicado en `127.0.0.1`), y por eso una entrada que solo tuviera esa dirección se quedaba sin conectar.

Lo que sí se ejecuta dentro del contenedor (la configuración remota, **MCP: Open Remote User Configuration**, el `.vscode/mcp.json` del proyecto, `customizations.vscode.mcp` del `devcontainer.json` o Copilot CLI dentro del contenedor) tiene que usar `host.docker.internal`, el nombre con el que todos los contenedores de Docker Desktop (y Podman, como `host.containers.internal`) llegan a tu PC. Si configuras a mano, el asistente te da las dos entradas para que valga en cualquier sitio:

```json
{
  "servers": {
    "chambapp": { "type": "http", "url": "http://127.0.0.1:47800/mcp" },
    "chambapp-contenedores": { "type": "http", "url": "http://host.docker.internal:47800/mcp" }
  }
}
```

Funciona la que corresponde a donde se ejecute el servidor (en tu PC la primera, dentro del contenedor la segunda); la otra puede salir con error y se ignora. Para Copilot CLI dentro de un contenedor, usa `http://host.docker.internal:47800/mcp`.

nginx acepta los nombres `host.docker.internal`, `gateway.docker.internal`, `host.containers.internal`, `host.lima.internal` y `172.17.0.1` **solo en `/mcp`**: la app y su API siguen respondiendo únicamente en `127.0.0.1` y `localhost`. Docker Desktop no expone el puerto a tu red local: sigue publicado solo en `127.0.0.1`.

En Docker Engine nativo de Linux (sin Docker Desktop), un puerto publicado en `127.0.0.1` no es accesible desde otros contenedores. Ahí publica Chambapp también en el puente de Docker con un `docker-compose.override.yml` junto al tuyo (`ports: ["172.17.0.1:47800:8080"]` en el servicio `web`) y usa `http://172.17.0.1:47800/mcp` en la entrada de contenedores.

En una cuenta de Copilot de empresa, el administrador tiene que tener activada la política **MCP servers in Copilot**. Si no, VS Code no carga ningún servidor MCP.

## Chambapp en la nube

1. Ve a **Ajustes → Copilot**, escribe un nombre (por ejemplo «VS Code del portátil») y pulsa **Crear token**. Cópialo: solo se muestra esa vez.
2. Pulsa **Añadir a VS Code**. VS Code añade el servidor `chambapp` y, la primera vez que lo use, te pide el token. Lo guarda en su almacén de secretos, no en `mcp.json`.
3. En el chat de Copilot, elige el modo **Agente** y activa las herramientas de **chambapp**.

A mano (**MCP: Open User Configuration**):

```json
{
  "inputs": [
    {
      "type": "promptString",
      "id": "chambapp-token",
      "description": "Token personal de Chambapp (Ajustes → Copilot)",
      "password": true
    }
  ],
  "servers": {
    "chambapp": {
      "type": "http",
      "url": "https://chambapp-tracker.vercel.app/api/mcp",
      "headers": { "Authorization": "Bearer ${input:chambapp-token}" }
    }
  }
}
```

- **Un token por equipo o cliente.** Puedes tener hasta 10 activos y revocar cualquiera desde Ajustes: deja de funcionar al momento. Ves cuándo se usó por última vez.
- **Solo se guarda su huella.** La base de datos guarda el SHA-256 del token y sus primeros caracteres (`chb_1a2b3c4d…`) para reconocerlo; nadie, ni tú, puede volver a leerlo.
- **Actúa como tú, con tus permisos.** El servidor (`api/mcp.js`, una función de Vercel) comprueba el token, firma un acceso de 5 minutos a tu nombre y llama a Supabase igual que la app, así que las políticas de seguridad (RLS) y las validaciones son las mismas. Las notas cifradas y las contraseñas quedan fuera.
- **Límites.** 120 peticiones por minuto y token, peticiones de hasta 1 MB y sin datos en los registros.

Para desplegarlo, el proyecto de Vercel necesita dos variables secretas, además de las `VITE_SUPABASE_*` de siempre: `SUPABASE_SERVICE_ROLE_KEY` (o la clave secreta `sb_secret_…`) y `SUPABASE_JWT_SECRET` (el secreto JWT del proyecto, HS256, en Supabase → Project Settings → JWT Keys → Legacy JWT Secret). Sin ellas `/api/mcp` responde 503.

## Cómo funciona (Chambapp local)

```
Copilot (VS Code) ──HTTP──> 127.0.0.1:47800/mcp (nginx, contenedor web)
                                  │ red interna de Docker
                                  ▼
                           contenedor mcp ──> PostgREST ──> PostgreSQL
```

- **Todo en tu PC.** El servidor es el contenedor `chambapp-local-mcp` y no publica ningún puerto propio. nginx lo sirve en `/mcp` por el mismo puerto de la app, solo en `127.0.0.1`.
- **Las páginas web no pueden usarlo.** nginx exige el Host `127.0.0.1:<puerto>` o `localhost:<puerto>`, lo que protege frente a DNS rebinding, y rechaza cualquier petición con un Origin web (`http(s)://` o `null`). Los clientes como VS Code no envían ninguno. Solo acepta `POST`.
- **Las mismas reglas que la app.** Escribe a través de las mismas funciones de la base de datos, que validan versiones y que los partes no se solapen. Reutiliza el código de la app para las cifras (fichado, imputado, % y semáforo), el redondeo y el planificador de solapes y descansos.
- **Lo que no puede tocar.** Las notas cifradas y las contraseñas necesitan tu clave maestra. El envío real a Odoo y la lectura de Hera los hace la extensión del navegador. Las copias de seguridad se hacen desde **Ajustes → Datos**.
- **Sin estado.** Cada petición crea su propio servidor, que lee los datos actuales y responde en JSON. Usa unos 25 MB de memoria, con un límite de 96 MB.

Lo que Copilot lee con estas herramientas entra en su conversación. Esa conversación se envía al servicio de Copilot según la política de tu cuenta, igual que el código que le enseñas.

## Herramientas

| Grupo                | Herramientas                                                                                                                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ayudas               | `cuadrar_dia` (huecos fichados sin parte, con la tarea probable), `preparar_envio_semana` (qué falta antes de enviar a Odoo), `resumen_para_standup` (texto para la daily)                     |
| Consultar            | `estado_actual`, `resumen_dia`, `resumen_semana`, `listar_proyectos`, `listar_tareas`, `ver_tarea`, `listar_partes`, `listar_fichajes`, `listar_descansos`, `listar_calendario`, `ver_ajustes` |
| Cronómetro           | `iniciar_cronometro` (también con una hora pasada), `detener_cronometro` (recorta los descansos por los que pasó)                                                                              |
| Partes               | `crear_parte`, `editar_parte`, `eliminar_parte`, `marcar_imputado_odoo`, `deshacer_imputacion_odoo`                                                                                            |
| Fichajes             | `fichar_entrada`, `fichar_salida`, `crear_fichaje`, `editar_fichaje`, `eliminar_fichaje`                                                                                                       |
| Descansos            | `crear_descanso`, `editar_descanso`, `eliminar_descanso`                                                                                                                                       |
| Proyectos y tareas   | `crear_proyecto`, `editar_proyecto`, `eliminar_proyecto`, `crear_tarea`, `editar_tarea`, `eliminar_tarea`, `nota_temporal`                                                                     |
| Calendario y jornada | `guardar_ausencia`, `eliminar_ausencia`, `editar_jornada`, `configurar_jornada_semanal`, `editar_perfil`                                                                                       |

- Las horas se interpretan en la zona horaria de tu perfil: `"09:15"` (hoy, o el día indicado en `fecha`), `"2026-12-04 09:15"` o ISO 8601.
- Las tareas y los proyectos se indican por id o por nombre. Si el nombre es ambiguo, la herramienta devuelve las coincidencias y pide el id.
- **Solapes**: si un parte o un descanso recorta, divide o elimina otros partes, la herramienta no guarda nada y devuelve qué cambiaría. Copilot debe enseñártelo y repetir la llamada con `confirmar: true`. Nunca se tocan partes imputados en Odoo ni en curso.
- VS Code pide permiso antes de ejecutar cada herramienta, salvo las que apruebes para siempre. Las que borran van marcadas como destructivas.

Ejemplos de lo que puedes pedir:

- «¿Cómo voy hoy? ¿Cuánto me falta para cuadrar el día?»
- «Empieza el cronómetro en la tarea de facturación desde las 9:10.»
- «Ayer de 15:00 a 16:30 estuve en la T4521, apúntalo.»
- «Pon un descanso de 14:00 a 14:45.»
- «¿Qué días de esta semana no cuadran y por qué?»
- «Cuadra el día de ayer: propónme partes para los huecos.»
- «Prepárame el resumen para la daily.»
- «¿Qué me falta para poder enviar la semana a Odoo?»
- «Crea la tarea "Migrar informes" en el proyecto Acme con 6 h de estimación.»

## Para desarrollo

| Archivo                 | Qué es                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `tools/mcp/tools.ts`    | Las herramientas (una función `createServer()`).                                                             |
| `tools/mcp/api.ts`      | Cliente de la API: PostgREST directo dentro de Docker (`CHAMBAPP_API_URL`) o `127.0.0.1:<puerto>/rest/v1`.   |
| `tools/mcp/http.ts`     | Servidor Streamable HTTP del contenedor. `node tools/mcp/build.mjs` lo empaqueta en `dist-mcp/http.mjs`.     |
| `tools/mcp/cloud.ts`    | Servidor de la nube: token → usuario, JWT de 5 min y PostgREST de Supabase. Lo sirve `api/mcp.js` (Vercel).  |
| `tools/mcp/insights.ts` | Cálculos de las ayudas (huecos del día, tiempo por tarea, último día trabajado).                             |
| `tools/mcp/server.ts`   | El mismo servidor por stdio, ejecutado desde un clon (`npm run mcp`); es el que registra `.vscode/mcp.json`. |
| `docker/mcp/Dockerfile` | La imagen `chambapp-local-mcp`, que se publica con las demás en cada subida a `main`.                        |

El servidor stdio necesita Node 24 o superior y `npm ci`. Se configura en VS Code con `"type": "stdio"`, `"command": "node"` y `"args": ["--experimental-strip-types", "--no-warnings", "<clon>/tools/mcp/server.ts"]`, y usa `CHAMBAPP_PORT` o `CHAMBAPP_URL` si el puerto no es el 47800.

## Pruebas

`tools/mcp/smoke.mjs` ejecuta todas las herramientas contra una instalación de prueba, por stdio o, con `--http`, a través de `/mcp`. Crea y borra datos, así que no acepta el puerto 47800:

```bash
export CHAMBAPP_PORT=47899 CHAMBAPP_VOLUME=chambapp-mcp-test CHAMBAPP_TAG=dev
docker compose -p chambapp-mcp -f docker/docker-compose.yml -f docker/docker-compose.build.yml up -d --build
CHAMBAPP_URL=http://127.0.0.1:47899 npm run mcp:smoke -- --http
CHAMBAPP_URL=http://127.0.0.1:47899 npm run mcp:smoke
docker compose -p chambapp-mcp -f docker/docker-compose.yml down -v
```

`tools/mcp/smoke-cloud.mjs` prueba el servidor de la nube (el paquete `dist-mcp/cloud.mjs` que sirve Vercel) contra un Supabase local real con todas las migraciones: crea dos usuarios con su token y comprueba las herramientas, que un token no ve los datos de otra cuenta, que la búsqueda de tokens no es accesible con la clave pública ni como usuario y que un token revocado deja de funcionar:

```bash
npx supabase start
node tools/mcp/build.mjs
node tools/mcp/smoke-cloud.mjs
npx supabase stop --no-backup
```

### Prueba manual con Copilot real

Antes de publicar cambios en las herramientas, en VS Code con Copilot en modo **Agente** y el servidor añadido (local o nube), pide:

1. «¿Cómo voy hoy?» → usa `estado_actual` y responde con fichado, imputado y %.
2. «Empieza el cronómetro en <tarea> desde las 9:10» → lo inicia a esa hora; «párralo».
3. «Ayer de 15:00 a 16:30 estuve en <tarea>» → si solapa, te enseña los cambios antes de guardar.
4. «Cuadra el día de ayer» → `cuadrar_dia` propone huecos y, si aceptas, crea los partes.
5. «Prepárame la daily» → `resumen_para_standup` devuelve el texto.
6. «¿Qué me falta para enviar la semana?» → `preparar_envio_semana`.
7. «Borra ese parte» → VS Code pide confirmación (herramienta destructiva).
8. En la nube, revoca el token en Ajustes y repite 1 → Copilot recibe «Falta un token de Chambapp válido».
