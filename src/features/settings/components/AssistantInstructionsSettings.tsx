import { useId } from 'react';
import { Panel } from '../../../shared/ui/Panel';
import { tx } from '../../../i18n/tx';
import { MAX_ASSISTANT_INSTRUCTIONS } from '../../../domain/assistantInstructions';

/** Free-form instructions that the MCP server hands to assistants when they connect. */
export function AssistantInstructionsSettings({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <Panel id="instrucciones-asistente" title={tx('Instrucciones para el asistente')} icon="info">
      <p className="muted section-intro">
        {tx(
          'El servidor MCP se las da a Copilot (o al asistente que uses) al conectarse, junto a las suyas. Por ejemplo, cómo redactar las descripciones de los partes. Si le pides otra cosa en el chat, manda lo que le pidas.',
        )}
      </p>
      <div className="field">
        <label htmlFor={`${id}-text`}>{tx('Instrucciones')}</label>
        <textarea
          id={`${id}-text`}
          rows={8}
          value={value}
          maxLength={MAX_ASSISTANT_INSTRUCTIONS}
          disabled={disabled}
          aria-describedby={`${id}-hint`}
          placeholder={tx(
            'Ejemplo: las descripciones de los partes van en una línea, empiezan por un verbo en infinitivo y terminan con el número de la incidencia.',
          )}
          onChange={(event) => onChange(event.target.value)}
        />
        <span id={`${id}-hint`} className="field__hint">
          {tx(
            'Se aplican al conectar el asistente: tras guardarlas, reinicia el servidor MCP en tu editor. ',
          )}
          {value.length}/{MAX_ASSISTANT_INSTRUCTIONS}
        </span>
      </div>
    </Panel>
  );
}
