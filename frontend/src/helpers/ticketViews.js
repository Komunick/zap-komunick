// Zap Komunick (KOM-630): the first tab of the ticket screen holds three lists
// at once, so their counts stay live: the tickets of the attendant, the ones
// waiting for a person and the ones the external robot holds.
const VIEW_OF_OPEN_TAB = { open: "mine", pending: "waiting", robot: "robot" };

/** The view shown for the list selected inside the first tab. */
export const openView = tabOpen => VIEW_OF_OPEN_TAB[tabOpen] || "mine";

/** The list of the first tab a view opens; null for the other tabs. */
export const openViewTab = view =>
  Object.keys(VIEW_OF_OPEN_TAB).find(key => VIEW_OF_OPEN_TAB[key] === view) ||
  null;
