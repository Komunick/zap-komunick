// Zap Komunick: what every user of the company may know about its WhatsApp
// connections, so the screen can tell when one of them dropped (docs/PRD.md,
// RF-045). The full list (session, token, QR code) stays with the
// administrator.

export type ConnectionState = "connected" | "connecting" | "disconnected";

// The system is working on it by itself: a session being opened, the next
// attempt after a network failure, a session being imported.
const CONNECTING_STATUSES = new Set(["OPENING", "PENDING", "IMPORTING"]);

/**
 * Anything that is neither connected nor being connected by the system needs
 * someone: disconnected, waiting for the QR code or the passkey, or a status
 * this rule does not know.
 */
export function connectionState(status?: string | null): ConnectionState {
  if (status === "CONNECTED") return "connected";
  if (status && CONNECTING_STATUSES.has(status)) return "connecting";
  return "disconnected";
}

export interface ConnectionSource {
  id: number;
  name: string;
  status?: string | null;
  channel?: string | null;
  official?: boolean | null;
}

export interface ConnectionSummary {
  id: number;
  name: string;
  official: boolean;
  state: ConnectionState;
}

/** Only WhatsApp channels, and only what the notice shows. */
export function summarizeConnections(
  whatsapps: ConnectionSource[]
): ConnectionSummary[] {
  return whatsapps
    .filter(whatsapp => (whatsapp.channel || "whatsapp") === "whatsapp")
    .map(whatsapp => ({
      id: whatsapp.id,
      name: whatsapp.name,
      official: whatsapp.official === true,
      state: connectionState(whatsapp.status)
    }));
}

// A change in one of these fields changes what the notice shows.
const NOTICE_FIELDS = ["status", "name"];

/**
 * Whether a saved change matters to the notice. Without the list of saved
 * fields there is no way to tell, so it counts.
 */
export function changesConnectionNotice(fields?: readonly string[]): boolean {
  if (!fields) return true;
  return fields.some(field => NOTICE_FIELDS.includes(field));
}
