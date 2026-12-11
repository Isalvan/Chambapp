import { useState } from 'react';
import type { FormEvent } from 'react';
import { DateTime } from 'luxon';
import { useLocation, useNavigate } from 'react-router-dom';
import { formatDuration } from '../../domain/time';
import { validHolidayPreference } from '../../domain/holidayPreference';
import { validImputationThresholds } from '../../domain/imputationThresholds';
import { Icon } from '../../shared/ui/Icon';
import type { IconName } from '../../shared/ui/Icon';
import { PageHeader } from '../../shared/ui/PageHeader';
import { Button } from '../../shared/ui/Button';
import { Panel, Notice } from '../../shared/ui/Panel';
import { InputField } from '../../shared/ui/FormField';
import { useWorkspace } from '../workspace/useWorkspace';
import { useCommand } from '../workspace/useCommand';
import { WorkdaySettings } from './components/WorkdaySettings';
import { RoundingSettings } from './components/RoundingSettings';
import { ReminderSettings } from './components/ReminderSettings';
import { RegionalSettings } from './components/RegionalSettings';
import { SecuritySettings } from './components/SecuritySettings';
import { VaultSettings } from './components/VaultSettings';
import { ExtensionSettings } from './components/ExtensionSettings';
import { CopilotSettings } from './components/CopilotSettings';
import { CloudCopilotSettings } from './components/CloudCopilotSettings';
import { AssistantInstructionsSettings } from './components/AssistantInstructionsSettings';
import { StorageSettings } from './components/StorageSettings';
import { ServerBackupSettings } from './components/ServerBackupSettings';
import { isLocalEdition } from '../../lib/edition';
import { APP_VERSION } from '../../lib/appVersion';
import { REPOSITORY_URL } from '../../lib/project';
import { useExtension } from '../extension/useExtension';
import { useTutorial } from '../tutorial/useTutorial';
import '../vault/vault.css';
import {
  initialSchedule,
  minimumScheduleMonday,
  parseAllowance,
  profileDraft,
} from './settingsDraft';
import type { Profile, WorkspaceData } from '../../domain/models';
import { tx } from '../../i18n/tx';
import { setLanguage } from '../../i18n';

type SectionId =
  | 'perfil'
  | 'jornada'
  | 'redondeo'
  | 'recordatorios'
  | 'datos'
  | 'extension'
  | 'copilot'
  | 'seguridad';
const SECTION_IDS: readonly SectionId[] = [
  'perfil',
  'jornada',
  'redondeo',
  'recordatorios',
  'datos',
  'extension',
  'copilot',
  'seguridad',
];

/**
 * `#regional` (old link) is an alias of Perfil; unknown or empty hashes open Perfil.
 */
function sectionFromHash(hash: string): SectionId {
  const id = hash.replace(/^#/, '');
  if (id === 'regional') return 'perfil';
  return (SECTION_IDS as readonly string[]).includes(id) ? (id as SectionId) : 'perfil';
}

function SettingsEditor({ data }: { data: WorkspaceData }) {
  const { run } = useCommand();
  const [profile, setProfile] = useState(() => profileDraft(data));
  const [baseline, setBaseline] = useState(() => profileDraft(data));
  const [version, setVersion] = useState(data.profile.version);
  const [schedule, setSchedule] = useState(() => initialSchedule(data));
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const profileDirty = JSON.stringify(profile) !== JSON.stringify(baseline);
  const thresholdsDirty =
    JSON.stringify(profile.imputationThresholds) !==
      JSON.stringify(baseline.imputationThresholds) ||
    profile.personalAllowance !== baseline.personalAllowance;
  const dirty = profileDirty || scheduleDirty;
  const changedElsewhere = data.profile.version !== version;
  const minimumDate = minimumScheduleMonday(data);
  const { hash } = useLocation();
  const extension = useExtension();
  const navigate = useNavigate();
  const tutorial = useTutorial();
  const active = sectionFromHash(hash);
  const roundingDirty = profile.intervaloRedondeo !== baseline.intervaloRedondeo;
  const remindersDirty = JSON.stringify(profile.reminders) !== JSON.stringify(baseline.reminders);
  const profileFieldsDirty =
    profile.nombre !== baseline.nombre ||
    profile.workspace !== baseline.workspace ||
    profile.especialidad !== baseline.especialidad ||
    profile.zonaHoraria !== baseline.zonaHoraria ||
    profile.idioma !== baseline.idioma ||
    profile.holidays.pais !== baseline.holidays.pais ||
    profile.holidays.region !== baseline.holidays.region;
  const assistantDirty = profile.assistantInstructions !== baseline.assistantInstructions;
  const storageDirty =
    profile.almacenamiento !== baseline.almacenamiento ||
    profile.avisoCopiaDias !== baseline.avisoCopiaDias;
  const weeklyMinutesDraft = schedule.minutes.reduce((sum, value) => sum + value, 0);
  const sections: {
    id: SectionId;
    label: string;
    icon: IconName;
    summary: string;
    dirty: boolean;
  }[] = [
    {
      id: 'perfil',
      label: tx('Perfil y zona horaria'),
      icon: 'user',
      summary: `${profile.nombre.trim() || tx('Sin nombre')} · ${profile.zonaHoraria.replaceAll('_', ' ')}`,
      dirty: profileFieldsDirty,
    },
    {
      id: 'jornada',
      label: tx('Jornada semanal'),
      icon: 'calendar',
      summary: tx('{{0}} por semana', { 0: formatDuration(weeklyMinutesDraft * 60) }),
      dirty: scheduleDirty || thresholdsDirty,
    },
    {
      id: 'redondeo',
      label: tx('Redondeo'),
      icon: 'timer',
      summary:
        profile.intervaloRedondeo === 0
          ? tx('Tiempo exacto')
          : tx('Bloques de {{0}} min', { 0: profile.intervaloRedondeo }),
      dirty: roundingDirty,
    },
    {
      id: 'recordatorios',
      label: tx('Recordatorios'),
      icon: 'bell',
      summary: profile.reminders.activos ? tx('Avisos activados') : tx('Desactivados'),
      dirty: remindersDirty,
    },
    {
      id: 'datos',
      label: tx('Datos'),
      icon: 'hardDrive',
      summary: isLocalEdition
        ? tx('Copias de seguridad')
        : profile.almacenamiento === 'local'
          ? tx('Proyectos nuevos en este navegador')
          : tx('Proyectos nuevos en la nube'),
      dirty: storageDirty,
    },
    {
      id: 'extension',
      label: tx('Extensión'),
      icon: 'zap',
      summary: extension.available ? `Instalada · v${extension.version}` : tx('No instalada'),
      dirty: false,
    },
    {
      id: 'copilot',
      label: tx('Copilot'),
      icon: 'code',
      summary: isLocalEdition
        ? tx('Servidor MCP para asistentes')
        : tx('Servidor MCP con token personal'),
      dirty: assistantDirty,
    },
    {
      id: 'seguridad',
      label: tx('Seguridad'),
      icon: 'lock',
      summary: isLocalEdition ? tx('Clave maestra') : tx('Contraseña y sesión'),
      dirty: false,
    },
  ];
  const dirtyLabels = sections.filter((section) => section.dirty).map((section) => section.label);

  function reset() {
    const current = profileDraft(data);
    setProfile(current);
    setBaseline(current);
    setVersion(data.profile.version);
    setSchedule(initialSchedule(data));
    setScheduleDirty(false);
    setError(null);
    setMessage(
      tx('Se han cargado los valores guardados. Los cambios pendientes se han descartado.'),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !dirty) return;
    setError(null);
    setMessage(null);
    if (!validImputationThresholds(profile.imputationThresholds)) {
      setError(tx('Los umbrales deben cumplir 0 < ámbar < verde ≤ máximo ≤ 200.'));
      return;
    }
    if (!profile.nombre.trim() || !profile.workspace.trim()) {
      setError(tx('Completa tu nombre y el nombre del Workspace.'));
      return;
    }
    const allowance = parseAllowance(profile.personalAllowance);
    if (allowance === undefined) {
      setError(tx('Indica la bolsa de asuntos propios en horas (por ejemplo 20 o 22:30).'));
      return;
    }
    const holidays = profile.holidays.pais || profile.holidays.region ? profile.holidays : null;
    if (holidays && !validHolidayPreference(holidays)) {
      setError(tx('Introduce un código de país de dos letras. La región es opcional.'));
      return;
    }

    const weeklyMinutes = schedule.minutes.reduce((sum, value) => sum + value, 0);
    const existing = data.configurations.find(
      (configuration) => configuration.vigente_desde === schedule.effectiveDate,
    );
    const sameSchedule =
      !!existing &&
      existing.minutos_semanales === weeklyMinutes &&
      schedule.minutes.every(
        (minutes, index) =>
          minutes ===
          (data.days.find(
            (day) => day.configuracion_id === existing.id && day.dia_semana === index + 1,
          )?.minutos_objetivo ?? 0),
      );
    if (scheduleDirty) {
      const date = DateTime.fromISO(schedule.effectiveDate, { zone: 'UTC' });
      if (!date.isValid || date.weekday !== 1) {
        setError(tx('La jornada debe entrar en vigor un lunes.'));
        return;
      }
      if (!sameSchedule && schedule.effectiveDate < minimumDate) {
        setError(
          tx('La semana actual ya tiene una jornada configurada. Selecciona un lunes futuro.'),
        );
        return;
      }
      if (
        schedule.minutes.length !== 7 ||
        schedule.minutes.some(
          (minutes) => !Number.isInteger(minutes) || minutes < 0 || minutes > 1440,
        ) ||
        weeklyMinutes < 1
      ) {
        setError(tx('Define al menos un día laborable. Cada día puede tener entre 0 y 24 horas.'));
        return;
      }
      if (existing && !sameSchedule) {
        setError(
          tx(
            'Ese lunes ya tiene una configuración. Elige otra fecha para conservar el reparto guardado.',
          ),
        );
        return;
      }
    }

    let savedProfile = false;
    setSaving(true);
    try {
      if (profileDirty) {
        const result = await run<Profile>('editar_perfil', {
          version,
          nombre: profile.nombre.trim(),
          zona_horaria: profile.zonaHoraria,
          intervalo_redondeo_minutos: profile.intervaloRedondeo,
          preferencias: {
            ...data.profile.preferencias,
            workspace: profile.workspace.trim(),
            especialidad: profile.especialidad.trim(),
            almacenamiento: profile.almacenamiento,
            aviso_copia_dias: profile.avisoCopiaDias,
            umbrales_imputacion: profile.imputationThresholds,
            festivos: holidays,
            asuntos_propios_minutos_anuales: allowance,
            ...(profile.idioma ? { idioma: profile.idioma } : {}),
            recordatorios: profile.reminders,
            instrucciones_asistente: profile.assistantInstructions.trim(),
          },
        });
        const saved = {
          ...profile,
          nombre: profile.nombre.trim(),
          workspace: profile.workspace.trim(),
          especialidad: profile.especialidad.trim(),
          assistantInstructions: profile.assistantInstructions.trim(),
        };
        setProfile(saved);
        setBaseline(saved);
        setVersion(result.version);
        savedProfile = true;
        // The new language re-renders the app (LanguageRoot) once the data is saved.
        if (profile.idioma && profile.idioma !== baseline.idioma) void setLanguage(profile.idioma);
      }
      if (scheduleDirty && !sameSchedule) {
        const days = schedule.minutes.flatMap((minutes, index) => (minutes > 0 ? [index + 1] : []));
        const allocation = Object.fromEntries(
          days.map((day) => [String(day), schedule.minutes[day - 1]!]),
        );
        await run('crear_configuracion_semanal', {
          minutos_semanales: weeklyMinutes,
          vigente_desde: schedule.effectiveDate,
          dias: days,
          reparto: allocation,
        });
      }
      setScheduleDirty(false);
      setMessage(
        scheduleDirty
          ? tx('Ajustes guardados. El reparto semanal entrará en vigor el {{0}}.', {
              0: schedule.effectiveDate,
            })
          : tx('Perfil y preferencias guardados.'),
      );
    } catch (cause) {
      const details =
        cause instanceof Error ? cause.message : tx('No se pudo guardar. Inténtalo de nuevo.');
      setError(
        savedProfile
          ? tx('El perfil se ha guardado, pero la jornada sigue pendiente: {{0}}', { 0: details })
          : details,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="page-stack settings-page"
      // Hidden sections stay mounted: submit() validates every field and shows the error.
      noValidate
      onSubmit={submit}
      aria-busy={saving}
    >
      <PageHeader
        eyebrow={tx('{{0}} · Chambapp {{1}}', { 0: tx('Sistema & cuenta'), 1: APP_VERSION })}
        title={tx('Ajustes')}
        description={tx('Elige una sección para ver y cambiar sus preferencias.')}
      />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={tx('Secciones de ajustes')}>
          {sections.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className="settings-nav__item"
              aria-current={active === section.id ? 'page' : undefined}
              onClick={(event) => {
                event.preventDefault();
                navigate({ hash: section.id }, { replace: true });
              }}
            >
              <Icon name={section.icon} size={18} />
              <span className="settings-nav__text">
                <strong>
                  {tx(section.label)}
                  {section.dirty ? (
                    <span className="settings-nav__dot" title={tx('Cambios sin guardar')}>
                      <span className="sr-only"> {tx('(cambios sin guardar)')}</span>
                    </span>
                  ) : null}
                </strong>
                <span className="dim">{tx(section.summary)}</span>
              </span>
            </a>
          ))}
        </nav>
        <div className="settings-content">
          {changedElsewhere ? (
            <Notice title={tx('El perfil ha cambiado en otra sesión')}>
              {tx('Carga los valores actuales antes de guardar para revisar esos cambios.')}
            </Notice>
          ) : null}
          {error ? (
            <div role="alert">
              <Notice title={tx('No se han guardado todos los cambios')}>{error}</Notice>
            </div>
          ) : null}
          {message ? (
            <div role="status">
              <Notice title={tx('Configuración')} icon="check">
                {message}
              </Notice>
            </div>
          ) : null}
          {/* Every section stays mounted (drafts and pending requests survive);
              only the chosen one is visible. */}
          <div hidden={active !== 'jornada'}>
            <WorkdaySettings
              value={schedule}
              thresholds={profile.imputationThresholds}
              onThresholdsChange={(imputationThresholds) => {
                setProfile((current) => ({ ...current, imputationThresholds }));
                setMessage(null);
              }}
              onChange={(next) => {
                setSchedule(next);
                setScheduleDirty(true);
                setMessage(null);
              }}
              minimumDate={minimumDate}
              dirty={scheduleDirty || thresholdsDirty}
              disabled={saving}
              data={data}
            />
            <Panel title={tx('Asuntos propios')} icon="clock" className="settings-personal-hours">
              <p className="muted section-intro">
                {tx(
                  'Horas al año para asuntos personales. Tú eliges cuándo aplicarlas desde Calendario: se restan del objetivo de ese día y de la semana.',
                )}
              </p>
              <InputField
                label={tx('Bolsa anual (horas)')}
                inputMode="decimal"
                placeholder="20:00"
                hint={tx('Vacío si no tienes una bolsa fija. Formato h:mm o decimal.')}
                value={profile.personalAllowance}
                disabled={saving}
                onChange={(event) => {
                  const personalAllowance = event.target.value;
                  setProfile((current) => ({ ...current, personalAllowance }));
                  setMessage(null);
                }}
              />
            </Panel>
          </div>
          <div hidden={active !== 'redondeo'}>
            <RoundingSettings
              interval={profile.intervaloRedondeo}
              onChange={(intervaloRedondeo) => {
                setProfile((current) => ({ ...current, intervaloRedondeo }));
                setMessage(null);
              }}
              disabled={saving}
            />
          </div>
          <div hidden={active !== 'recordatorios'}>
            <ReminderSettings
              value={profile.reminders}
              onChange={(reminders) => {
                setProfile((current) => ({ ...current, reminders }));
                setMessage(null);
              }}
              disabled={saving}
            />
          </div>
          <div hidden={active !== 'perfil'}>
            <RegionalSettings
              active={active === 'perfil'}
              value={profile}
              onChange={(next) => {
                setProfile(next);
                setMessage(null);
              }}
              disabled={saving}
            />
            {tutorial ? (
              <Panel title={tx('Tutorial')} icon="info" className="settings-tutorial">
                <p className="muted section-intro">
                  {tx('Un recorrido visual de un minuto por lo principal de Chambapp.')}
                </p>
                <Button icon="play" onClick={tutorial.open}>
                  {tx('Ver el tutorial')}
                </Button>
              </Panel>
            ) : null}
          </div>
          <div hidden={active !== 'datos'}>
            {isLocalEdition ? (
              <ServerBackupSettings data={data} />
            ) : (
              <StorageSettings
                value={{
                  almacenamiento: profile.almacenamiento,
                  avisoCopiaDias: profile.avisoCopiaDias,
                }}
                onChange={(next) => {
                  setProfile((current) => ({ ...current, ...next }));
                  setMessage(null);
                }}
                data={data}
                disabled={saving}
                onLocalSaved={(saved) => {
                  // Saved by the dialog itself: keep the rest of the draft, not this field.
                  setVersion(saved.version);
                  setBaseline((current) => ({ ...current, almacenamiento: 'local' }));
                  setProfile((current) => ({ ...current, almacenamiento: 'local' }));
                }}
              />
            )}
          </div>
          <div hidden={active !== 'extension'}>
            <ExtensionSettings />
          </div>
          <div hidden={active !== 'copilot'}>
            <AssistantInstructionsSettings
              value={profile.assistantInstructions}
              onChange={(assistantInstructions) => {
                setProfile((current) => ({ ...current, assistantInstructions }));
                setMessage(null);
              }}
              disabled={saving}
            />
            {isLocalEdition ? (
              <CopilotSettings visible={active === 'copilot'} />
            ) : (
              <CloudCopilotSettings visible={active === 'copilot'} />
            )}
          </div>
          <div hidden={active !== 'seguridad'}>
            {isLocalEdition ? null : <SecuritySettings disabled={saving} />}
            <VaultSettings disabled={saving} />
          </div>
          {dirty || changedElsewhere ? (
            <div className="settings-savebar" role="region" aria-label={tx('Guardar cambios')}>
              <span>
                {dirty ? (
                  <>
                    <strong>{tx('Cambios sin guardar')}</strong>
                    <span className="dim"> {tx('en {{0}}', { 0: dirtyLabels.join(', ') })}</span>
                  </>
                ) : (
                  <strong>{tx('Hay una versión más reciente de tu perfil')}</strong>
                )}
              </span>
              <div className="actions">
                <Button
                  icon="left"
                  variant="ghost"
                  disabled={saving || (!dirty && !changedElsewhere)}
                  onClick={reset}
                >
                  {changedElsewhere ? tx('Cargar valores actuales') : tx('Descartar')}
                </Button>
                <Button type="submit" variant="primary" icon="check" disabled={saving || !dirty}>
                  {saving ? tx('Guardando…') : tx('Guardar cambios')}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <p className="settings-license dim">
        {tx('Chambapp es software libre con licencia')}{' '}
        <a href={`${REPOSITORY_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
          {'AGPL-3.0'}
        </a>
        .{' '}
        <a href={REPOSITORY_URL} target="_blank" rel="noreferrer">
          {tx('Código fuente')}
        </a>
      </p>
    </form>
  );
}

export default function SettingsPage() {
  const { data, isLoading, error, reload } = useWorkspace();
  if (isLoading)
    return (
      <div className="route-loading" role="status">
        {tx('Cargando tus preferencias…')}
      </div>
    );
  if (!data)
    return (
      <Panel title={tx('No se pudo cargar la configuración')}>
        <p role="alert">{error?.message ?? tx('Tus preferencias todavía no están disponibles.')}</p>
        <Button onClick={() => void reload()}>{tx('Volver a intentar')}</Button>
      </Panel>
    );
  return <SettingsEditor key={data.profile.id} data={data} />;
}
