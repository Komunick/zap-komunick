// Zap Komunick: filter panel of the ticket list (docs/PRD.md, RF-012). The
// filters add to the view, the queue chips and the search, in every view.

export const EMPTY_FILTERS = {
  whatsappIds: [],
  userIds: [],
  tagIds: [],
  createdFrom: "",
  createdTo: "",
  unread: false,
  slaBreached: false,
  wallet: ""
};

export const countFilters = filters =>
  (filters.whatsappIds.length ? 1 : 0) +
  (filters.userIds.length ? 1 : 0) +
  (filters.tagIds.length ? 1 : 0) +
  (filters.createdFrom || filters.createdTo ? 1 : 0) +
  (filters.unread ? 1 : 0) +
  (filters.slaBreached ? 1 : 0) +
  (filters.wallet ? 1 : 0);

// Zap Komunick (KOM-630): the view decides who holds the tickets it lists,
// "only" for "Com o robô". "Aguardando" asks for no view since KOM-635 and
// lists the tickets of the robot too; "exclude" stays for a list that must
// leave them out. It is not a filter of the panel, so it does not count in
// the badge.
export const withRobotView = (filters, robot) => ({
  ...(filters || EMPTY_FILTERS),
  robot
});

export const hasFilterCriteria = filters =>
  !!filters && (countFilters(filters) > 0 || !!filters.robot);

// query parameters of GET /tickets; empty filters send nothing
export const filtersToParams = filters => {
  if (!hasFilterCriteria(filters)) return {};
  const params = {};
  if (filters.robot) params.robot = filters.robot;
  if (filters.whatsappIds.length) {
    params.whatsappIds = JSON.stringify(filters.whatsappIds);
  }
  if (filters.userIds.length) params.userIds = JSON.stringify(filters.userIds);
  if (filters.tagIds.length) params.filterTags = JSON.stringify(filters.tagIds);
  if (filters.createdFrom) params.createdFrom = filters.createdFrom;
  if (filters.createdTo) params.createdTo = filters.createdTo;
  if (filters.unread) params.unread = "true";
  if (filters.slaBreached) params.slaBreached = "true";
  if (filters.wallet) params.wallet = filters.wallet;
  return params;
};

/**
 * Same rules as the backend, for the tickets that arrive by the socket: a
 * ticket that stops matching leaves the list. Fields the event does not carry
 * do not exclude the ticket.
 */
export const ticketMatchesFilters = (ticket, filters, ctx) => {
  if (!hasFilterCriteria(filters)) return true;
  if (filters.robot === "only" && !ticket.externalBot) return false;
  if (filters.robot === "exclude" && ticket.externalBot) return false;
  if (
    filters.whatsappIds.length &&
    ticket.whatsappId !== undefined &&
    !filters.whatsappIds.includes(ticket.whatsappId)
  ) {
    return false;
  }
  if (
    filters.userIds.length &&
    ctx.isAdmin &&
    !filters.userIds.includes(ticket.userId)
  ) {
    return false;
  }
  if (filters.tagIds.length) {
    const ids = [
      ...(ticket.tags || []).map(t => t.id),
      ...(ticket.contact?.tags || []).map(t => t.id)
    ];
    if (!filters.tagIds.every(id => ids.includes(id))) return false;
  }
  const created = ticket.createdAt ? ticket.createdAt.slice(0, 10) : null;
  if (filters.createdFrom && created && created < filters.createdFrom) {
    return false;
  }
  if (filters.createdTo && created && created > filters.createdTo) return false;
  if (filters.unread && !(Number(ticket.unreadMessages) > 0)) return false;
  if (filters.slaBreached) {
    const since = ticket.unansweredSince
      ? new Date(ticket.unansweredSince).getTime()
      : null;
    const breached =
      ctx.slaMinutes > 0 &&
      ["open", "pending"].includes(ticket.status) &&
      !ticket.chatbot &&
      since !== null &&
      Date.now() - since >= ctx.slaMinutes * 60000;
    if (!breached) return false;
  }
  const walletUserId = ticket.contact?.walletUserId;
  if (filters.wallet && walletUserId !== undefined) {
    if (filters.wallet === "mine" && walletUserId !== ctx.userId) return false;
    if (filters.wallet === "none" && walletUserId) return false;
  }
  return true;
};
