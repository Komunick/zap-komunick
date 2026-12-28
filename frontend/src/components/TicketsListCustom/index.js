import React, {
  useState,
  useEffect,
  useReducer,
  useContext,
  useRef
} from "react";

import { makeStyles } from "@material-ui/core/styles";
import List from "@material-ui/core/List";
import Paper from "@material-ui/core/Paper";

import TicketListItem from "../TicketListItemCustom";
import TicketsListSkeleton from "../TicketsListSkeleton";
import { BulkSelectionContext } from "../TicketsBulk";
import { hasFilterCriteria, ticketMatchesFilters } from "../TicketsFilters";

import useTickets from "../../hooks/useTickets";
import { i18n } from "../../translate/i18n";
import { AuthContext } from "../../context/Auth/AuthContext";
import { SocketContext } from "../../context/Socket/SocketContext";
import toastError from "../../errors/toastError";
import useSettings from "../../hooks/useSettings";
import {
  isWaitingForSector,
  outsideSelectedQueues as outsideQueues
} from "../../helpers/generalTriage";

const useStyles = makeStyles(theme => ({
  ticketsListWrapper: {
    position: "relative",
    display: "flex",
    height: "100%",
    flexDirection: "column",
    overflow: "hidden",
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0
  },

  ticketsList: {
    flex: 1,
    maxHeight: "100%",
    overflowY: "scroll",
    ...theme.scrollbarStyles,
    borderTop: "2px solid rgba(0, 0, 0, 0.12)"
  },

  ticketsListHeader: {
    color: "rgb(67, 83, 105)",
    zIndex: 2,
    backgroundColor: "white",
    borderBottom: "1px solid rgba(0, 0, 0, 0.12)",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between"
  },

  ticketsCount: {
    fontWeight: "normal",
    color: "rgb(104, 121, 146)",
    marginLeft: "8px",
    fontSize: "14px"
  },

  noTicketsText: {
    textAlign: "center",
    color: "rgb(104, 121, 146)",
    fontSize: "14px",
    lineHeight: "1.4"
  },

  noTicketsTitle: {
    textAlign: "center",
    fontSize: "16px",
    fontWeight: "600",
    margin: "0px"
  },

  noTicketsDiv: {
    display: "flex",
    height: "100px",
    margin: 40,
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center"
  }
}));

const reducer = (state, action) => {
  if (action.type === "LOAD_TICKETS") {
    const newTickets = action.payload;

    newTickets.forEach(ticket => {
      const ticketIndex = state.findIndex(t => t.id === ticket.id);
      if (ticketIndex !== -1) {
        state[ticketIndex] = ticket;
        if (ticket.unreadMessages > 0) {
          state.unshift(state.splice(ticketIndex, 1)[0]);
        }
      } else {
        state.push(ticket);
      }
    });

    return [...state];
  }

  if (action.type === "RESET_UNREAD") {
    const ticketId = action.payload;

    const ticketIndex = state.findIndex(t => t.id === ticketId);
    if (ticketIndex !== -1) {
      state[ticketIndex].unreadMessages = 0;
    }

    return [...state];
  }

  if (action.type === "UPDATE_TICKET") {
    const ticket = action.payload;

    const ticketIndex = state.findIndex(t => t.id === ticket.id);
    if (ticketIndex !== -1) {
      state.splice(ticketIndex, 1);
    }

    const idx = state.findIndex(
      t =>
        new Date(t.updatedAt) < new Date(ticket.updatedAt) ||
        (t.updatedAt === ticket.updatedAt && t.id < ticket.id)
    );
    state.splice(idx < 0 ? state.length : idx, 0, ticket);

    return [...state];
  }

  if (action.type === "UPDATE_TICKET_UNREAD_MESSAGES") {
    const ticket = action.payload;

    const ticketIndex = state.findIndex(t => t.id === ticket.id);
    if (ticketIndex !== -1) {
      state[ticketIndex] = ticket;
      state.unshift(state.splice(ticketIndex, 1)[0]);
    } else {
      state.unshift(ticket);
    }

    return [...state];
  }

  if (action.type === "UPDATE_TICKET_CONTACT") {
    const contact = action.payload;
    state.forEach(ticket => {
      if (ticket.contactId === contact.id) {
        ticket.contact = { ...ticket.contact, ...contact };
      }
    });
    return [...state];
  }

  if (action.type === "UPDATE_TICKET_PRESENCE") {
    const data = action.payload;
    const ticketIndex = state.findIndex(t => t.id === data.ticketId);
    if (ticketIndex !== -1) {
      state[ticketIndex].presence = data.presence;
    }
    return [...state];
  }

  if (action.type === "DELETE_TICKET") {
    const ticketId = action.payload;
    const ticketIndex = state.findIndex(t => t.id === ticketId);
    if (ticketIndex !== -1) {
      state.splice(ticketIndex, 1);
    }

    return [...state];
  }

  if (action.type === "RESET") {
    return [];
  }
};

const TicketsListCustom = props => {
  const {
    status,
    groups,
    isSearch,
    searchParam,
    contactId,
    tags,
    users,
    showAll,
    selectedQueueIds,
    updateCount,
    style,
    setTabOpen,
    showTabGroups,
    filters,
    listKey
  } = props;
  const filtersKey = JSON.stringify(filters || {});
  const classes = useStyles();
  const [paginationCursor, setPaginationCursor] = useState({
    nextUpdatedAt: null,
    nextTicketId: null
  });
  const [update, setUpdate] = useState(0);
  const [ticketsList, dispatch] = useReducer(reducer, []);
  const ticketsListRef = useRef(ticketsList);
  useEffect(() => {
    ticketsListRef.current = ticketsList;
  }, [ticketsList]);
  const [ticketsListUpdated, setTicketsListUpdated] = useState([]);
  const { user } = useContext(AuthContext);
  const { profile, queues } = user;

  const socketManager = useContext(SocketContext);

  // Zap Komunick: SLA highlight (docs/PRD.md, RF-002)
  const { getSetting } = useSettings();
  const [slaMinutes, setSlaMinutes] = useState("0");
  // Zap Komunick: close reason (docs/PRD.md, RF-007)
  const [closeReasonRequired, setCloseReasonRequired] = useState("disabled");
  const [, setSlaTick] = useState(0);
  // Zap Komunick (RF-033): the general queue of the triage. A conversation
  // waiting for a sector follows the chip of that queue, like the server does.
  const [generalQueueId, setGeneralQueueId] = useState(0);

  useEffect(() => {
    getSetting("slaMinutes", "0")
      .then(value => setSlaMinutes(value || "0"))
      .catch(() => {});
    getSetting("closeReasonRequired", "disabled")
      .then(value => setCloseReasonRequired(value || "disabled"))
      .catch(() => {});
    getSetting("generalTriageQueueId", "")
      .then(value => setGeneralQueueId(Number(value) || 0))
      .catch(() => {});
    // re-render once a minute so tickets cross the deadline without events
    const timer = setInterval(() => setSlaTick(tick => tick + 1), 60000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const socket = socketManager.GetSocket(localStorage.getItem("companyId"));
    const onSettings = data => {
      if (data?.key === "slaMinutes") {
        setSlaMinutes(data.value || "0");
      }
      if (data?.key === "closeReasonRequired") {
        setCloseReasonRequired(data.value || "disabled");
      }
      if (data?.key === "generalTriageQueueId") {
        setGeneralQueueId(Number(data.value) || 0);
      }
    };
    socket.on("settings", onSettings);
    return () => {
      socket.disconnect();
    };
  }, [socketManager]);

  useEffect(() => {
    dispatch({ type: "RESET" });
    setPaginationCursor({ nextUpdatedAt: null, nextTicketId: null });
  }, [
    status,
    searchParam,
    dispatch,
    showAll,
    contactId,
    tags,
    users,
    selectedQueueIds,
    filtersKey
  ]);

  const {
    tickets,
    hasMore,
    loading,
    nextUpdatedAt,
    nextTicketId,
    refetch: refetchTickets,
    fetchSince
  } = useTickets({
    nextUpdatedAt: paginationCursor.nextUpdatedAt,
    nextTicketId: paginationCursor.nextTicketId,
    isSearch,
    searchParam,
    status,
    groups,
    showAll,
    contactId,
    tags: JSON.stringify(tags),
    users: JSON.stringify(users),
    queueIds: JSON.stringify(selectedQueueIds),
    filters
  });

  useEffect(() => {
    const queueIds = queues.map(q => q.id);
    // Zap Komunick (RF-033): a conversation waiting for the customer to pick a
    // sector has no queue; the server only sends it to who may see it.
    const filteredTickets = tickets.filter(
      t => queueIds.indexOf(t.queueId) > -1 || isWaitingForSector(t)
    );

    if (profile === "user") {
      dispatch({ type: "LOAD_TICKETS", payload: filteredTickets });
    } else {
      dispatch({ type: "LOAD_TICKETS", payload: tickets });
    }
  }, [tickets, queues, profile]);

  useEffect(() => {
    const companyId = localStorage.getItem("companyId");
    const socket = socketManager.GetSocket(companyId);

    // Zap Komunick: the filter panel also applies to realtime updates (RF-012)
    const filterContext = {
      isAdmin: profile === "admin",
      userId: user?.id,
      slaMinutes: Number(slaMinutes) || 0
    };
    const filtersActive = hasFilterCriteria(filters);
    const matchesPanel = ticket =>
      ticketMatchesFilters(ticket, filters, filterContext);

    const shouldUpdateTicket = ticket => {
      return (
        matchesPanel(ticket) &&
        (!isSearch || !searchParam) &&
        (!contactId || ticket.contactId === contactId) &&
        (!tags?.length ||
          tags.some(
            tag =>
              ticket.tags.some(t => t.id === tag) ||
              ticket.contact.tags.some(t => t.id === tag)
          )) &&
        (!users?.length || users.some(u => u === ticket.userId)) &&
        (!ticket.userId || ticket.userId === user?.id || showAll) &&
        !outsideSelectedQueues(ticket)
      );
    };

    // A conversation waiting for a sector follows the chip of the general
    // queue (helpers/generalTriage.js).
    const outsideSelectedQueues = ticket =>
      outsideQueues(ticket, selectedQueueIds, { profile, generalQueueId });

    const notBelongsToUserQueues = outsideSelectedQueues;

    const onConnectTicketList = () => {
      if (status) {
        socket.emit("joinTickets", status);
      } else {
        socket.emit("joinNotification");
      }
    };

    const onCompanyTicket = data => {
      if (
        data.action === "update" &&
        filtersActive &&
        !matchesPanel(data.ticket)
      ) {
        dispatch({ type: "DELETE_TICKET", payload: data.ticket?.id });
        return;
      }

      if (data.action === "updateUnread") {
        dispatch({
          type: "RESET_UNREAD",
          payload: data.ticketId
        });
      }

      if (
        data.action === "update" &&
        data.ticket.status === status &&
        shouldUpdateTicket(data.ticket)
      ) {
        dispatch({
          type: "UPDATE_TICKET",
          payload: data.ticket
        });
      }

      if (
        groups &&
        data.action === "update" &&
        data.ticket.isGroup &&
        shouldUpdateTicket(data.ticket)
      ) {
        dispatch({
          type: "UPDATE_TICKET",
          payload: data.ticket
        });
      }

      if (data.action === "update" && notBelongsToUserQueues(data.ticket)) {
        dispatch({ type: "DELETE_TICKET", payload: data.ticket?.id });
      }

      if (data.action === "delete") {
        dispatch({ type: "DELETE_TICKET", payload: data?.ticketId });
      }

      if (data.action === "removeFromList") {
        dispatch({ type: "DELETE_TICKET", payload: data.ticketId });
      }
    };

    const onCompanyAppMessage = data => {
      console.debug("appMessage event received", data);
      if (showTabGroups && !!data.ticket?.isGroup !== !!groups) {
        return;
      }

      const queueIds = queues.map(q => q.id);
      if (
        profile === "user" &&
        !isWaitingForSector(data.ticket) &&
        (queueIds.indexOf(data.ticket?.queue?.id) === -1 ||
          data.ticket.queue === null)
      ) {
        return;
      }

      if (
        data.action === "create" &&
        (!showTabGroups || !!data.ticket?.isGroup === !!groups) &&
        shouldUpdateTicket(data.ticket) &&
        (status === undefined || data.ticket.status === status)
      ) {
        dispatch({
          type: "UPDATE_TICKET_UNREAD_MESSAGES",
          payload: data.ticket
        });
      }
    };

    const onCompanyContact = data => {
      if (data.action === "update") {
        dispatch({
          type: "UPDATE_TICKET_CONTACT",
          payload: data.contact
        });
      }
    };

    socketManager.onConnect(onConnectTicketList);

    socket.on(`company-${companyId}-ticket`, onCompanyTicket);
    socket.on(`company-${companyId}-appMessage`, onCompanyAppMessage);
    socket.on(`company-${companyId}-contact`, onCompanyContact);
    socket.on("wsRefreshRequired", refreshRequired => {
      if (refreshRequired) {
        const currentList = ticketsListRef.current;
        if (currentList.length > 0) {
          const maxUpdatedAt = currentList.reduce(
            (max, ticket) => (ticket.updatedAt > max ? ticket.updatedAt : max),
            currentList[0].updatedAt
          );

          fetchSince(maxUpdatedAt)
            .then(newTickets => {
              newTickets.forEach(ticket => {
                dispatch({ type: "UPDATE_TICKET", payload: ticket });
              });
            })
            .catch(err => {
              toastError(err);
            });
        } else {
          dispatch({ type: "RESET" });
          setPaginationCursor({ nextUpdatedAt: null, nextTicketId: null });
          refetchTickets();
        }
      }
    });

    socket.on(`company-${companyId}-presence`, data => {
      dispatch({
        type: "UPDATE_TICKET_PRESENCE",
        payload: data
      });
    });

    return () => {
      if (status) {
        socket.emit("leaveTickets", status);
      } else {
        socket.emit("leaveNotification");
      }
      socket.disconnect();
    };
  }, [
    status,
    isSearch,
    searchParam,
    showAll,
    groups,
    showTabGroups,
    user,
    selectedQueueIds,
    contactId,
    tags,
    users,
    profile,
    queues,
    socketManager,
    refetchTickets,
    filtersKey,
    slaMinutes,
    generalQueueId
  ]);

  useEffect(() => {
    if (typeof updateCount === "function") {
      updateCount(ticketsList.length);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketsList]);

  // Zap Komunick: tell the bulk selection what this list shows (RF-011)
  const bulk = useContext(BulkSelectionContext);
  // the robot view has its own key: it shares the status with "Aguardando"
  const bulkKey = listKey || (isSearch ? "search" : groups ? "groups" : status);
  const bulkRegister = bulk?.register;
  useEffect(() => {
    if (bulkRegister) bulkRegister(bulkKey, ticketsList);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketsList, bulkKey]);

  const loadMore = () => {
    const lastTicket = ticketsList[ticketsList.length - 1];
    if (!lastTicket) return;
    if (
      paginationCursor.nextUpdatedAt === lastTicket.updatedAt &&
      paginationCursor.nextTicketId === lastTicket.id
    ) {
      return;
    }
    setPaginationCursor({
      nextUpdatedAt: lastTicket.updatedAt,
      nextTicketId: lastTicket.id
    });
  };

  const handleScroll = e => {
    if (loading) return;

    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;

    if (scrollHeight - (scrollTop + 100) < clientHeight) {
      loadMore();
    }
  };

  return (
    <Paper className={classes.ticketsListWrapper} style={style}>
      <Paper
        square
        name="closed"
        elevation={0}
        className={classes.ticketsList}
        onScroll={handleScroll}
      >
        <List style={{ paddingTop: 0 }}>
          {ticketsList.length === 0 && !loading ? (
            <div className={classes.noTicketsDiv}>
              <span className={classes.noTicketsTitle}>
                {i18n.t("ticketsList.noTicketsTitle")}
              </span>
              <p className={classes.noTicketsText}>
                {i18n.t("ticketsList.noTicketsMessage")}
              </p>
            </div>
          ) : (
            <>
              {ticketsList.map(ticket => (
                <TicketListItem
                  ticket={ticket}
                  setTabOpen={setTabOpen}
                  key={ticket.id}
                  groupActionButtons={!groups && !showTabGroups}
                  slaMinutes={slaMinutes}
                  closeReasonRequired={closeReasonRequired === "enabled"}
                />
              ))}
            </>
          )}
          {loading && <TicketsListSkeleton />}
        </List>
      </Paper>
    </Paper>
  );
};

export default TicketsListCustom;
