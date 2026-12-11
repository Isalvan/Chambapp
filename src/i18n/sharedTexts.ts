// Spanish texts produced by modules shared with the extension and the MCP server
// (navigation, week and dashboard models), which the interface shows translated with
// tx(value). Listed here so `npm run i18n:extract` includes them.
import { msg } from './tx';

export const SHARED_TEXTS = [
  // src/app/navigation.ts
  msg('Hoy'),
  msg('Semana'),
  msg('Registros'),
  msg('Partes'),
  msg('Fichajes'),
  msg('Tareas'),
  msg('Proyectos y clientes'),
  msg('Calendario'),
  msg('Notas'),
  msg('Contraseñas'),
  msg('Herramientas'),
  msg('Porcentajes'),
  msg('Calculadora de horas'),
  msg('Datos ficticios'),
  msg('Utilidades de desarrollo'),
  msg('Ajustes'),
  msg('Mi espacio'),
  // Day names of the week models.
  msg('Lunes'),
  msg('Martes'),
  msg('Miércoles'),
  msg('Jueves'),
  msg('Viernes'),
  msg('Sábado'),
  msg('Domingo'),
  msg('lunes'),
  msg('martes'),
  msg('miércoles'),
  msg('jueves'),
  msg('viernes'),
  msg('sábado'),
  msg('domingo'),
  // Odoo sync errors from the extension, shown in Tasks.
  msg(
    'Enseña primero a Chambapp a sincronizar tus tareas (icono de la extensión en Odoo → Tareas).',
  ),
  msg('Inicia sesión en Odoo y vuelve a intentarlo.'),
  msg('Ya hay una sincronización de tareas en marcha.'),
  msg('El acceso a Odoo ha cambiado. Revisa los ajustes de la extensión.'),
  msg('No se pudo leer el estado de la tarea en Odoo.'),
  msg('El enlace o el ID de la tarea de Odoo no es válido.'),
  msg('El enlace de la tarea pertenece a otro Odoo.'),
];
