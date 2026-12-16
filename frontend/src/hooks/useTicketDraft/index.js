import { useEffect, useRef, useState } from "react";

const validId = id => Number.isSafeInteger(Number(id)) && Number(id) > 0;
// A request can outlive the composer. A return to this ticket must wait for
// the same result, while another ticket can be used immediately.
const pending = new Map();
const read = id =>
  validId(id) ? sessionStorage.getItem(`messageDraft-${id}`) || "" : "";

// Zap Komunick: bind each stored draft to its owner, including during a route
// transition. Assistant output reaches this existing storage only after accept.
export default function useTicketDraft(ticketId) {
  const activeTicket = useRef(ticketId);
  activeTicket.current = ticketId;
  const [draft, setDraft] = useState(() => ({
    ticketId,
    text: read(ticketId)
  }));

  useEffect(() => {
    if (!validId(draft.ticketId)) return;
    const key = `messageDraft-${draft.ticketId}`;
    if (draft.text) sessionStorage.setItem(key, draft.text);
    else sessionStorage.removeItem(key);
  }, [draft]);

  useEffect(() => {
    setDraft(previous =>
      previous.ticketId === ticketId
        ? previous
        : { ticketId, text: read(ticketId) }
    );
  }, [ticketId]);

  const setInputMessage = value => {
    if (!validId(ticketId) || activeTicket.current !== ticketId) return;
    setDraft(previous => {
      if (activeTicket.current !== ticketId) return previous;
      const text =
        previous.ticketId === ticketId ? previous.text : read(ticketId);
      return {
        ticketId,
        text: typeof value === "function" ? value(text) : value
      };
    });
  };
  const id = Number(ticketId);
  const [request, setRequest] = useState(() => pending.get(id));
  useEffect(() => {
    if (!request) return;
    let active = true;
    request.then(sentText => {
      if (!active) return;
      setRequest(null);
      if (sentText != null) {
        setInputMessage(text => (text === sentText ? "" : text));
      }
    });
    return () => {
      active = false;
    };
  }, [request]);

  const sendDraft = async post => {
    if (!validId(id) || pending.has(id)) return false;
    const text = draft.text;
    const result = post()
      .then(() => {
        if (read(id) === text) sessionStorage.removeItem(`messageDraft-${id}`);
        return text;
      })
      .finally(() => pending.delete(id));
    const settled = result.catch(() => null);
    pending.set(id, settled);
    setRequest(settled);
    await result;
    return true;
  };
  return [
    draft.ticketId === ticketId ? draft.text : "",
    setInputMessage,
    !!request,
    sendDraft
  ];
}
