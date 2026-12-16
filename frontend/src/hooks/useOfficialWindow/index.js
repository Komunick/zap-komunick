import { useEffect, useState } from "react";
import api from "../../services/api";

// Zap Komunick: the 24-hour window of the official channel (docs/PRD.md,
// RF-036). Outside it the reply field closes; the backend refuses the send
// anyway, so an error here leaves the field open. QR code channels are not
// asked.

const ALWAYS_OPEN = { official: false, open: true, closesAt: null };

export default function useOfficialWindow(ticketId, official, refreshKey) {
  const [state, setState] = useState(ALWAYS_OPEN);

  useEffect(() => {
    if (!ticketId || !official) {
      setState(ALWAYS_OPEN);
      return undefined;
    }
    let alive = true;
    let timer;
    api
      .get(`/tickets/${ticketId}/official-window`)
      .then(({ data }) => {
        if (!alive) return;
        setState(data);
        if (data.official && data.open && data.closesAt) {
          // closes by itself when the 24 hours end with the ticket open
          const wait = new Date(data.closesAt).getTime() - Date.now();
          timer = setTimeout(
            () => {
              if (alive) setState({ ...data, open: false });
            },
            Math.max(wait, 0)
          );
        }
      })
      .catch(() => {
        if (alive) setState(ALWAYS_OPEN);
      });
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [ticketId, official, refreshKey]);

  return state;
}
