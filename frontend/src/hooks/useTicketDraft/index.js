import { useCallback, useEffect, useRef, useState } from "react";

const validId = id => Number.isSafeInteger(Number(id)) && Number(id) > 0;
// A request can outlive the composer. A return to this ticket must wait for
// the same result, while another ticket can be used immediately.
const pending = new Map();
// Keep only the context of unacknowledged submissions in this tab. A failed
// edit must not become a new message when the operator opens the ticket again.
const attempts = new Map();
const read = id =>
  validId(id) ? sessionStorage.getItem(`messageDraft-${id}`) || "" : "";

// Zap Komunick: bind each stored draft to its owner, including during a route
// transition. Assistant output reaches this existing storage only after accept.
export default function useTicketDraft(ticketId, actor = "") {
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

  const setInputMessage = useCallback(
    value => {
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
    },
    [ticketId]
  );
  const id = Number(ticketId);
  const key = `${actor}:${id}`;
  const [request, setRequest] = useState(() => pending.get(key));
  const [restored, setRestored] = useState(() => {
    const attempt = attempts.get(key);
    return attempt && attempt.text === draft.text ? attempt.context : null;
  });
  const forgetAttempt = useCallback(() => {
    attempts.delete(key);
    setRestored(null);
  }, [key]);
  useEffect(() => {
    if (!request) return;
    let active = true;
    request.then(sentText => {
      if (!active) return;
      setRequest(null);
      if (sentText != null) {
        setRestored(null);
        setInputMessage(text => (text === sentText ? "" : text));
      }
    });
    return () => {
      active = false;
    };
  }, [request, setInputMessage]);

  const sendDraft = async (post, context) => {
    if (!validId(id) || pending.has(key)) return false;
    const text = draft.text;
    if (context) attempts.set(key, { text, context });
    else attempts.delete(key);
    const result = post()
      .then(() => {
        attempts.delete(key);
        if (read(id) === text) sessionStorage.removeItem(`messageDraft-${id}`);
        return text;
      })
      .finally(() => pending.delete(key));
    const settled = result.catch(() => null);
    pending.set(key, settled);
    setRequest(settled);
    await result;
    return true;
  };
  return [
    draft.ticketId === ticketId ? draft.text : "",
    setInputMessage,
    !!request,
    sendDraft,
    restored,
    forgetAttempt
  ];
}
