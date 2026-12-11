import type { Profile } from './models';

/**
 * Free-form instructions the user writes in Settings → Copilot for the assistants that use the
 * MCP server (how to word time entries, what to check first…). The server sends them with its
 * own instructions when a client connects. Stored in preferencias.instrucciones_asistente.
 */
export const MAX_ASSISTANT_INSTRUCTIONS = 8000;

export function readAssistantInstructions(preferences: Profile['preferencias']): string {
  const value = preferences.instrucciones_asistente;
  return typeof value === 'string' ? value.trim().slice(0, MAX_ASSISTANT_INSTRUCTIONS) : '';
}
