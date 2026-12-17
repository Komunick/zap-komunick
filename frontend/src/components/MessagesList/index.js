import React, {
  useState,
  useEffect,
  useReducer,
  useRef,
  useContext,
  useMemo
} from "react";

import { isSameDay, parseISO, format } from "date-fns";
import clsx from "clsx";

import { green, blue } from "@material-ui/core/colors";
import {
  Avatar,
  Button,
  CircularProgress,
  Divider,
  IconButton,
  makeStyles,
  Tooltip,
  Typography
} from "@material-ui/core";

import {
  AccessTime,
  Block,
  ErrorOutline,
  Warning,
  Done,
  DoneAll,
  ExpandMore,
  Facebook,
  Instagram,
  Forward,
  Launch,
  Reply,
  LocationOn
} from "@material-ui/icons";

import WhatsMarked from "react-whatsmarked";
import AttachmentViewer from "../AttachmentViewer";
import MessageAttachment from "../MessageAttachment";
import {
  attachmentIdentity,
  buildMessageAttachments,
  validTicketId
} from "../../helpers/attachments";
import MessageOptionsMenu from "../MessageOptionsMenu";
import {
  messageIdentity,
  messageListReducer,
  newMessagesForRefresh
} from "../../helpers/messageListState";
import { visibleReactions } from "../../helpers/messageReactions";

import api from "../../services/api";
import toastError from "../../errors/toastError";
import { SocketContext } from "../../context/Socket/SocketContext";
import { i18n } from "../../translate/i18n";
import vCard from "vcard-parser";
import { generateColor } from "../../helpers/colorGenerator";
import { getInitials } from "../../helpers/getInitials";
import { Mutex } from "async-mutex";
import {
  historyDividerKey,
  isReplyOnlyHistoryMessage
} from "../../helpers/historyDivider";

const loadPageMutex = new Mutex();

const useStyles = makeStyles(theme => ({
  messageContainer: {
    "& a": {
      color: theme.palette.primary.main,
      fontWeight: "bold",
      textDecoration: "none"
    },
    "& span.ticketzMention": {
      color: theme.palette.primary.main,
      fontWeight: "bold",
      cursor: "pointer"
    },
    marginBottom: 5
  },

  // Zap Komunick: chat colors come from the theme tokens (theme/komunick.js)
  stickedMessages: {
    backgroundColor: theme.komunick.chatBackground,
    flexDirection: "column",
    flexGrow: 1,
    padding: "5px 20px 20px 20px",
    overflowY: "scroll",
    ...theme.scrollbarStyles,
    position: "absolute",
    bottom: 0,
    left: 0,
    width: "100%",
    maxHeight: "250px",
    zIndex: 10,
    borderTop: `1px solid ${theme.palette.divider}`
  },

  messagesListWrapper: {
    overflow: "hidden",
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    width: "100%",
    minWidth: 300,
    minHeight: 150
  },

  messagesList: {
    backgroundColor: theme.komunick.chatBackground,
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    padding: "20px 20px 20px 20px",
    overflowY: "scroll",
    ...theme.scrollbarStyles
  },

  // Zap Komunick (RF-041): leaves an old stretch of the conversation
  backToPresent: {
    position: "absolute",
    bottom: theme.spacing(1.5),
    left: "50%",
    transform: "translateX(-50%)",
    whiteSpace: "nowrap",
    zIndex: 11
  },

  circleLoading: {
    color: green[500],
    position: "absolute",
    opacity: "70%",
    top: 0,
    left: "50%",
    marginTop: 12
  },

  messageLeft: {
    marginRight: 20,
    marginTop: 2,
    minWidth: 100,
    maxWidth: "min(600px, 100%)",
    height: "auto",
    display: "block",
    position: "relative",
    "&:hover [id^='messageActionsButton']": {
      display: "flex",
      position: "absolute",
      top: 0,
      right: 0
    },

    whiteSpace: "pre-wrap",
    backgroundColor: theme.komunick.bubbleTheirs,
    color: theme.komunick.text,
    alignSelf: "flex-start",
    borderTopLeftRadius: 0,
    borderTopRightRadius: 8,
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
    paddingLeft: 5,
    paddingRight: 5,
    paddingTop: 5,
    paddingBottom: 0,
    boxShadow:
      theme.mode === "light" ? "0 1px 1px #b3b3b3" : "0 1px 1px #000000",
    transition: "background-color 0.5s ease-in-out"
  },

  quotedContainerLeft: {
    margin: "-3px -80px 6px -6px",
    overflow: "hidden",
    backgroundColor: theme.komunick.bubbleTheirsQuoted,
    borderRadius: "7.5px",
    display: "flex",
    position: "relative",
    cursor: "pointer"
  },

  quotedMsg: {
    padding: 10,
    // maxWidth: 300,
    width: "100%",
    height: "auto",
    display: "block",
    whiteSpace: "pre-wrap",
    overflow: "hidden"
  },

  quotedSideColorLeft: {
    flex: "none",
    width: "4px",
    backgroundColor: "#6bcbef"
  },

  quotedThumbnail: {
    maxWidth: "180px",
    height: "90px"
  },

  messageRight: {
    marginLeft: 20,
    marginTop: 2,
    minWidth: 100,
    maxWidth: "min(600px, 100%)",
    height: "auto",
    display: "block",
    position: "relative",
    "&:hover [id^='messageActionsButton']": {
      display: "flex",
      position: "absolute",
      top: 0,
      right: 0
    },
    whiteSpace: "pre-wrap",
    backgroundColor: theme.komunick.bubbleMine,
    color: theme.komunick.text,
    alignSelf: "flex-end",
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 0,
    paddingLeft: 5,
    paddingRight: 5,
    paddingTop: 5,
    paddingBottom: 0,
    boxShadow:
      theme.mode === "light" ? "0 1px 1px #b3b3b3" : "0 1px 1px #000000",
    transition: "background-color 0.5s ease-in-out"
  },

  quotedContainerRight: {
    margin: "-3px -80px 6px -6px",
    overflowY: "hidden",
    backgroundColor: theme.komunick.bubbleMineQuoted,
    borderRadius: "7.5px",
    display: "flex",
    position: "relative"
  },

  quotedMsgRight: {
    padding: 10,
    // maxWidth: 300,
    height: "auto",
    whiteSpace: "pre-wrap"
  },

  quotedSideColorRight: {
    flex: "none",
    width: "4px",
    backgroundColor: "#35cd96"
  },

  messageActionsButton: {
    display: "none",
    position: "relative",
    color: "#999",
    zIndex: 1,
    backgroundColor: "inherit",
    opacity: "90%",
    "&:hover, &.Mui-focusVisible": { backgroundColor: "inherit" }
  },

  messageContactName: {
    display: "flex",
    color: "#6bcbef",
    fontWeight: 500,
    cursor: "pointer"
  },

  forwardedMessage: {
    display: "flex",
    color: theme.mode === "light" ? "#999" : "#d0d0d0",
    fontSize: 11,
    fontWeight: "bold"
  },

  forwardedIcon: {
    color: theme.mode === "light" ? "#999" : "#d0d0d0",
    fontSize: 15,
    verticalAlign: "middle",
    marginLeft: 4
  },

  textContentItem: {
    overflowWrap: "break-word",
    padding: "3px 80px 6px 6px"
  },

  messageLocation: {
    display: "flex",
    padding: 5,
    cursor: "pointer"
  },

  messageLocationText: {
    verticalAlign: "middle",
    paddingLeft: 5,
    minWidth: 200,
    marginTop: "auto",
    marginBottom: "auto"
  },

  textContentItemDeleted: {
    fontStyle: "italic",
    color: "rgba(0, 0, 0, 0.36)",
    overflowWrap: "break-word",
    padding: "3px 80px 6px 6px"
  },

  textContentItemEdited: {
    overflowWrap: "break-word",
    padding: "3px 120px 6px 6px"
  },
  messageMediaDeleted: {
    filter: "grayscale(1)",
    opacity: 0.4
  },

  messageVideo: {
    width: 250,
    maxHeight: 445,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8
  },
  videoPreviewMedia: {
    width: "100%",
    maxHeight: 445,
    display: "block"
  },
  messageMedia: {
    objectFit: "cover",
    width: "100%",
    height: 200,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8
  },

  messageMediaSticker: {
    backgroundColor: "unset",
    boxShadow: "unset"
  },

  timestamp: {
    fontSize: 11,
    position: "absolute",
    bottom: 0,
    right: 5,
    color: theme.mode === "light" ? "#999" : "#d0d0d0"
  },

  timestampStickerLeft: {
    backgroundColor: theme.komunick.bubbleTheirs,
    borderRadius: 8,
    padding: 5,
    boxShadow:
      theme.mode === "light" ? "0 1px 1px #b3b3b3" : "0 1px 1px #000000"
  },

  timestampStickerRight: {
    backgroundColor: theme.komunick.bubbleMine,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 0,
    paddingLeft: 5,
    paddingRight: 5,
    paddingTop: 5,
    paddingBottom: 0,
    boxShadow:
      theme.mode === "light" ? "0 1px 1px #b3b3b3" : "0 1px 1px #000000"
  },

  // Zap Komunick: history of the client and transfer notes (RF-017)
  ticketDivider: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    margin: "18px 16px 6px",
    fontSize: 12,
    fontWeight: 700,
    color: theme.palette.text.secondary,
    "&::before, &::after": {
      content: '""',
      flex: 1,
      height: 1,
      backgroundColor: theme.palette.divider
    }
  },
  ticketDividerDetails: {
    fontWeight: 500,
    whiteSpace: "normal",
    textAlign: "center"
  },
  transferNote: {
    alignSelf: "center",
    width: "min(560px, calc(100% - 32px))",
    margin: "10px 16px",
    padding: "10px 14px",
    borderRadius: 12,
    border: "1px dashed #D98A00",
    backgroundColor:
      theme.mode === "light" ? "#FFF7E6" : "rgba(217, 138, 0, 0.12)",
    color: theme.palette.text.primary,
    fontSize: 13
  },
  transferNoteHead: {
    display: "flex",
    flexWrap: "wrap",
    gap: 6,
    fontSize: 12,
    fontWeight: 700,
    color: "#A86A00",
    marginBottom: 6
  },
  transferNoteText: { whiteSpace: "pre-wrap", marginBottom: 6 },
  transferNoteQuote: {
    margin: "4px 0",
    padding: "4px 8px",
    borderLeft: "3px solid #D98A00",
    fontSize: 12,
    whiteSpace: "pre-wrap"
  },
  transferNoteMeta: { fontSize: 11, color: theme.palette.text.secondary },

  dailyTimestamp: {
    alignItems: "center",
    textAlign: "center",
    alignSelf: "center",
    width: "110px",
    backgroundColor: theme.palette.backgroundContrast.paper,
    margin: "10px",
    borderRadius: "10px",
    boxShadow: `0 1px 1px ${theme.palette.backgroundContrast.border}`
  },

  dailyTimestampText: {
    color: theme.palette.textCommon.main,
    padding: 8,
    alignSelf: "center",
    marginLeft: "0px"
  },

  ackIcons: {
    fontSize: 18,
    verticalAlign: "middle",
    marginLeft: 4
  },

  deletedIcon: {
    fontSize: 18,
    verticalAlign: "middle",
    marginRight: 4
  },

  ackDoneReadIcon: {
    color: blue[500],
    fontSize: 18,
    verticalAlign: "middle",
    marginLeft: 4
  },

  downloadMedia: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "inherit",
    padding: 10
  },
  imageLocation: {
    position: "relative",
    color: "red",
    width: 100,
    height: 100,
    borderRadius: 5
  },

  "@global": {
    "@keyframes wave": {
      "0%, 60%, 100%": {
        transform: "initial"
      },
      "30%": {
        transform: "translateY(-15px)"
      }
    },
    "@keyframes quiet": {
      "25%": {
        transform: "scaleY(.6)"
      },
      "50%": {
        transform: "scaleY(.4)"
      },
      "75%": {
        transform: "scaleY(.8)"
      }
    },
    "@keyframes normal": {
      "25%": {
        transform: "scaleY(.1)"
      },
      "50%": {
        transform: "scaleY(.4)"
      },
      "75%": {
        transform: "scaleY(.6)"
      }
    },
    "@keyframes loud": {
      "25%": {
        transform: "scaleY(1)"
      },
      "50%": {
        transform: "scaleY(.4)"
      },
      "75%": {
        transform: "scaleY(1.2)"
      }
    }
  },
  wave: {
    position: "relative",
    textAlign: "center",
    height: "30px",
    marginTop: "10px",
    marginLeft: "auto",
    marginRight: "auto"
  },
  dot: {
    display: "inline-block",
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    marginRight: "3px",
    background: theme.mode === "light" ? "#303030" : "#ffffff",
    animation: "wave 1.3s linear infinite",
    "&:nth-child(2)": {
      animationDelay: "-1.1s"
    },
    "&:nth-child(3)": {
      animationDelay: "-0.9s"
    }
  },

  wavebarsContainer: {
    display: "flex",
    justifyContent: "space-between",
    height: "30px",
    marginTop: "5px",
    marginBottom: "5px",
    marginLeft: "auto",
    marginRight: "auto",
    "--boxSize": "5px",
    "--gutter": "4px",
    width: "calc((var(--boxSize) + var(--gutter)) * 5)"
  },

  wavebars: {
    transform: "scaleY(.4)",
    height: "100%",
    width: "var(--boxSize)",
    animationDuration: "1.2s",
    backgroundColor: theme.mode === "light" ? "#303030" : "#ffffff",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
    borderRadius: "8px"
  },

  wavebar1: {
    animationName: "quiet"
  },
  wavebar2: {
    animationName: "normal"
  },
  wavebar3: {
    animationName: "quiet"
  },
  wavebar4: {
    animationName: "loud"
  },
  wavebar5: {
    animationName: "quiet"
  },
  linkPreviewThumbnail: {
    width: "328px",
    height: "172px"
  },
  linkPreviewTitle: {
    fontWeight: "bold",
    marginBottom: "4px"
  },
  linkPreviewDescription: {
    marginBottom: "4px"
  },
  linkPreviewUrl: {
    opacity: 0.6
  },
  linkPreviewAnchor: {
    textDecoration: "none",
    color: theme.mode === "light" ? "#303030" : "#ffffff"
  },
  messageHighlighted: {
    backgroundColor: theme.palette.primary.main
  },
  previewThumbnail: {
    width: "383px",
    maxWidth: "100%"
  },
  audioBottom: {
    marginBottom: "12px"
  },
  reactionsContainer: {
    width: "fit-content",
    height: 1,
    marginLeft: "auto",
    marginRight: "auto"
  },
  reactions: {
    top: -8,
    display: "ruby",
    position: "relative",
    zIndex: 1,
    maxWidth: "75%",
    paddingTop: 3,
    paddingLeft: 5,
    paddingRight: 5,
    paddingBottom: 3,
    borderRadius: 15,
    backgroundColor: "gray",
    cursor: "default"
  },
  mediaDescription: {
    padding: 5,
    marginBottom: 5,
    borderLeft: "5px solid",
    borderColor: theme.mode === "light" ? "#000" : "#fff"
  },
  messageButton: {
    display: "flex",
    width: "100%",
    textTransform: "none",
    margin: "auto"
  },
  messageErrorBand: {
    marginTop: 6,
    marginLeft: -5,
    marginRight: -5,
    overflow: "hidden",
    backgroundColor: "#c62828",
    color: "#ffeb3b",
    textAlign: "center",
    padding: "4px 6px",
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    lineHeight: 1.3,
    fontWeight: 700
  }
}));

// Zap Komunick: date, queue and channel of a ticket in the client history
// (RF-027)
// React escapes the text; i18next escaping would show "&amp;" in names
const historyNoEscape = { interpolation: { escapeValue: false } };

const historyTicketDetails = info => {
  if (!info) return "";
  const parts = [];
  try {
    parts.push(format(parseISO(info.createdAt), "dd/MM/yyyy"));
  } catch {
    // keep the other details
  }
  if (info.queue?.name) {
    parts.push(
      i18n.t("history.queue", { queue: info.queue.name, ...historyNoEscape })
    );
  }
  if (info.whatsapp?.name) {
    parts.push(
      i18n.t(
        info.whatsapp.connected
          ? "history.channel"
          : "history.disconnectedChannel",
        { channel: info.whatsapp.name, ...historyNoEscape }
      )
    );
  }
  if (info.user?.name) {
    parts.push(
      i18n.t("history.user", { user: info.user.name, ...historyNoEscape })
    );
  }
  return parts.join(" · ");
};

const MessagesList = ({
  ticket,
  ticketId,
  isGroup,
  markAsRead,
  readOnly,
  attachmentContextReady = true,
  attachmentContextKey,
  // Zap Komunick (RF-041): { id, ticketId } of a message to show
  focusTarget
}) => {
  const classes = useStyles();

  const [messagesList, dispatch] = useReducer(messageListReducer, []);
  const messagesListRef = useRef(messagesList);
  useEffect(() => {
    messagesListRef.current = messagesList;
  }, [messagesList]);
  const [nextId, setNextId] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  // Zap Komunick: context of the client history (RF-027)
  const [historyTickets, setHistoryTickets] = useState({});
  // Zap Komunick (RF-041): showing an old message loads only the messages
  // around it. Until the newest page is reached, `newerCursor` says where the
  // next one starts; null means the conversation is up to date.
  const [newerCursor, setNewerCursorState] = useState(null);
  const newerCursorRef = useRef(null);
  const setNewerCursor = cursor => {
    newerCursorRef.current = cursor || null;
    setNewerCursorState(newerCursorRef.current);
  };
  // Each time the list is emptied: the answer of an earlier request is dropped
  const viewRef = useRef(0);
  const [highlighted, setHighlighted] = useState(null);
  const highlightTimer = useRef(null);
  useEffect(() => () => clearTimeout(highlightTimer.current), []);
  // Messages that arrive while a page that may be the newest is on its way
  const arrivedRef = useRef(null);
  const scrollRef = useRef();
  const stickedRef = useRef();

  const [selectedMessage, setSelectedMessage] = useState({});
  const [selectedMessageData, setSelectedMessageData] = useState({});
  const [attachmentSelection, setAttachmentSelection] = useState(null);
  const attachmentScope =
    attachmentContextKey ||
    [
      ticketId,
      ticket?.contactId,
      ticket?.queueId,
      ticket?.userId,
      ticket?.status
    ].join(":");
  const attachmentsReady = attachmentContextReady && validTicketId(ticketId);
  const [anchorEl, setAnchorEl] = useState(null);
  const messageOptionsMenuOpen = Boolean(anchorEl);
  const currentTicketId = useRef(ticketId);
  const [contactPresence, setContactPresence] = useState("available");

  const socketManager = useContext(SocketContext);

  function loadData(incrementPage = false) {
    if (incrementPage && !nextId) {
      return;
    }

    setLoading(true);
    const view = viewRef.current;
    const thisNextId = incrementPage ? nextId : undefined;
    const delayDebounceFn = setTimeout(() => {
      const fetchMessages = async () => {
        if (ticketId === undefined) return;
        try {
          const { data } = await api.get("/messages/" + ticketId, {
            params: { nextId: thisNextId, markAsRead }
          });
          if (view !== viewRef.current) return;

          if (currentTicketId.current === ticketId) {
            dispatch({ type: "LOAD_MESSAGES", payload: data.messages });
            setHasMore(data.hasMore);
            setNextId(data.nextId || null);
            const pageTickets = {};
            (data.historyTickets || []).forEach(item => {
              pageTickets[item.id] = item;
            });
            setHistoryTickets(prev =>
              incrementPage ? { ...prev, ...pageTickets } : pageTickets
            );
            setLoading(false);
          }

          if (!incrementPage && data.messages.length > 1) {
            scrollToBottom();
          }
        } catch (err) {
          if (view !== viewRef.current) return;
          setLoading(false);
          toastError(err);
        }
      };
      fetchMessages();
    }, 500);
    return () => {
      clearTimeout(delayDebounceFn);
    };
  }

  function refreshMessagesList() {
    viewRef.current += 1;
    arrivedRef.current = null;
    setNewerCursor(null);
    dispatch({ type: "RESET" });
    setNextId(null);
    setHasMore(false);
    loadData();
  }

  useEffect(async () => {
    viewRef.current += 1;
    arrivedRef.current = null;
    setNewerCursor(null);
    dispatch({ type: "RESET" });
    setContactPresence("available");
    setHistoryTickets({});

    currentTicketId.current = ticketId;

    await loadPageMutex.runExclusive(async () => {
      loadData();
    });
  }, [ticketId]);

  useEffect(() => {
    if (!ticket.id) {
      return;
    }

    const companyId = localStorage.getItem("companyId");

    const socket = socketManager.GetSocket(companyId);

    const onConnect = () => {
      socket.emit("joinChatBox", `${ticket.id}`);
    };

    socketManager.onConnect(onConnect);

    const onAppMessage = data => {
      if (data.message.ticketId === currentTicketId.current) {
        setContactPresence("available");
        if (data.action === "create") {
          const message = data.message;
          if (arrivedRef.current) arrivedRef.current.push(message);
          // Zap Komunick (RF-041): far from the newest messages, a new one
          // would look like the answer to an old one. What the team sends
          // brings the conversation back to the present.
          if (
            newerCursorRef.current &&
            message.mediaType !== "reactionMessage"
          ) {
            if (message.fromMe) refreshMessagesList();
            return;
          }
          const { scrollTop, clientHeight, scrollHeight } = scrollRef.current;
          const isAtBottom =
            scrollTop + clientHeight >= scrollHeight - clientHeight / 4;
          message.bottomStick = (!isAtBottom && !message.fromMe) || undefined;
          dispatch({ type: "ADD_MESSAGE", payload: message });
          if (
            (isAtBottom || data.message.fromMe) &&
            data.message.mediaType !== "reactionMessage"
          ) {
            scrollToBottom();
          }
          if (message.bottomStick) {
            scrollStickedToBottom();
          }
        }

        if (data.action === "update") {
          dispatch({ type: "UPDATE_MESSAGE", payload: data.message });
        }
      }
    };

    socket.on(`company-${companyId}-appMessage`, onAppMessage);
    socket.on("wsRefreshRequired", refreshRequired => {
      if (!refreshRequired || !currentTicketId.current) {
        return;
      }
      // the next pages bring what was missed
      if (newerCursorRef.current) return;

      loadPageMutex.runExclusive(async () => {
        const currentList = messagesListRef.current;
        if (currentList.length > 0) {
          const maxUpdatedAt = currentList.reduce(
            (max, msg) => (msg.updatedAt > max ? msg.updatedAt : max),
            currentList[0].updatedAt
          );

          try {
            const { data } = await api.get(
              "/messages/" + currentTicketId.current,
              {
                params: { minUpdatedAt: maxUpdatedAt }
              }
            );
            const newMessages = newMessagesForRefresh(
              currentList,
              data.messages
            );
            // Zap Komunick: the facts of the tickets of these messages (the
            // dividers and the actions of the history depend on them)
            if (data.historyTickets?.length) {
              const refreshedTickets = {};
              data.historyTickets.forEach(item => {
                refreshedTickets[item.id] = item;
              });
              setHistoryTickets(prev => ({ ...prev, ...refreshedTickets }));
            }
            let isAtBottom = false;
            let newestMessage = null;

            if (newMessages.length > 0) {
              const { scrollTop, clientHeight, scrollHeight } =
                scrollRef.current;
              isAtBottom =
                scrollTop + clientHeight >= scrollHeight - clientHeight / 4;
              newestMessage = newMessages.reduce((latest, msg) =>
                new Date(msg.createdAt) > new Date(latest.createdAt)
                  ? msg
                  : latest
              );
              newestMessage.bottomStick =
                (!isAtBottom && !newestMessage.fromMe) || undefined;
            }

            dispatch({ type: "MERGE_MESSAGES", payload: data.messages });

            if (newMessages.length > 0) {
              if (
                (isAtBottom || newestMessage.fromMe) &&
                newestMessage.mediaType !== "reactionMessage"
              ) {
                scrollToBottom();
              }
              if (newestMessage.bottomStick) {
                scrollStickedToBottom();
              }
            }
          } catch (err) {
            toastError(err);
          }
        } else {
          refreshMessagesList();
        }
      });
    });

    socket.on(`company-${companyId}-presence`, data => {
      const { scrollTop, clientHeight, scrollHeight } = scrollRef.current;
      console.log({
        presence: data.presence,
        scrollTop,
        clientHeight,
        scrollHeight
      });
      const isAtBottom =
        scrollTop + clientHeight >= scrollHeight - clientHeight / 4;
      if (data?.ticketId === ticket.id) {
        setContactPresence(data.presence);
        if (["composing", "recording"].includes(data.presence)) {
          if (isAtBottom && !newerCursorRef.current) {
            scrollToBottom();
          }
        }
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [ticketId, ticket, socketManager]);

  const loadMore = async () => {
    await loadPageMutex.runExclusive(async () => {
      loadData(true);
    });
  };

  const keepHistoryTickets = (items, replace) => {
    const pageTickets = {};
    (items || []).forEach(item => {
      pageTickets[item.id] = item;
    });
    setHistoryTickets(prev =>
      replace ? pageTickets : { ...prev, ...pageTickets }
    );
  };

  // The newest page is on screen: adds what arrived while it was loading.
  const finishNewerPage = cursor => {
    setNewerCursor(cursor);
    if (!cursor && arrivedRef.current?.length) {
      dispatch({
        type: "MERGE_MESSAGES",
        payload: arrivedRef.current.filter(
          message => message.mediaType !== "reactionMessage"
        )
      });
    }
    arrivedRef.current = null;
  };

  const loadNewer = async () => {
    const view = viewRef.current;
    const cursor = newerCursorRef.current;
    if (!cursor) return;
    setLoading(true);
    arrivedRef.current = [];
    try {
      const { data } = await api.get("/messages/" + ticketId, {
        params: {
          afterId: cursor.id,
          afterTicketId: cursor.ticketId,
          markAsRead
        }
      });
      if (view !== viewRef.current) return;
      dispatch({ type: "APPEND_MESSAGES", payload: data.messages });
      keepHistoryTickets(data.historyTickets, false);
      finishNewerPage(data.newerCursor);
      setLoading(false);
    } catch (err) {
      if (view !== viewRef.current) return;
      arrivedRef.current = null;
      setLoading(false);
      toastError(err);
    }
  };

  // Message IDs repeat between the tickets of one client, so the search is by
  // ticket and ID. The first match is the row of the conversation (the strip
  // of new messages at the bottom repeats rows).
  const showMessage = target => {
    const element = Array.from(
      scrollRef.current?.querySelectorAll("[data-message-key]") || []
    ).find(row => row.dataset.messageKey === messageIdentity(target));
    if (!element) return false;
    element.scrollIntoView({ block: "center" });
    // in the state: the next render would take a class put by hand away
    setHighlighted(messageIdentity(target));
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlighted(null), 2500);
    return true;
  };

  const focusMessage = async target => {
    if (showMessage(target)) return;
    viewRef.current += 1;
    const view = viewRef.current;
    setLoading(true);
    arrivedRef.current = [];
    try {
      const { data } = await api.get("/messages/" + ticketId, {
        params: { aroundId: target.id, aroundTicketId: target.ticketId }
      });
      if (view !== viewRef.current) return;
      dispatch({ type: "RESET" });
      dispatch({ type: "LOAD_MESSAGES", payload: data.messages });
      setHasMore(data.hasMore);
      setNextId(data.nextId || null);
      keepHistoryTickets(data.historyTickets, true);
      finishNewerPage(data.newerCursor);
      showMessage(target);
      setLoading(false);
    } catch (err) {
      if (view !== viewRef.current) return;
      arrivedRef.current = null;
      setLoading(false);
      toastError(err);
      // the first page may have been given up for this one
      if (!messagesListRef.current.length) refreshMessagesList();
    }
  };

  useEffect(() => {
    if (focusTarget && validTicketId(ticketId)) focusMessage(focusTarget);
    // Only a new choice moves the conversation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);

  const scrollToBottom = () => {
    if (scrollRef.current) {
      dispatch({ type: "RESET_STICKY" });
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  };

  const scrollStickedToBottom = () => {
    if (stickedRef.current) {
      stickedRef.current.scrollTop = stickedRef.current.scrollHeight;
    }
  };

  const handleScroll = e => {
    const messagesList = e.currentTarget;
    const sticky = document.querySelector(`.${classes.stickedMessages}`);
    if (sticky && sticky.style.display !== "none") {
      const { scrollTop, clientHeight, scrollHeight } = messagesList;
      const stickyHeight = sticky.offsetHeight;
      // If any part of sticky is visible at the bottom
      if (scrollTop + clientHeight >= scrollHeight - stickyHeight) {
        dispatch({ type: "RESET_STICKY" });
      }
    }

    if (newerCursor && !loading) {
      const { scrollTop, clientHeight, scrollHeight } = messagesList;
      if (scrollTop + clientHeight >= scrollHeight - 50) {
        loadNewer();
        return;
      }
    }

    if (!hasMore) return;
    const { scrollTop } = e.currentTarget;

    if (scrollTop === 0) {
      document.getElementById("messagesList").scrollTop = 1;
    }

    if (loading) {
      return;
    }

    if (scrollTop < 50) {
      loadMore();
    }
  };

  const handleOpenMessageOptionsMenu = (e, message, data) => {
    setAnchorEl(e.currentTarget);
    setSelectedMessage(message);
    setSelectedMessageData(data);
  };

  const handleCloseMessageOptionsMenu = e => {
    setAnchorEl(null);
  };

  // Zap Komunick: previews are reauthorized through the selected ticket context.
  const attachmentItems = useMemo(
    () => buildMessageAttachments(messagesList, attachmentScope),
    [messagesList, attachmentScope]
  );

  useEffect(() => {
    setAttachmentSelection(null);
  }, [attachmentScope, attachmentsReady]);
  const selectAttachment = item => {
    if (!attachmentsReady) return;
    const current = attachmentItems.find(
      candidate => attachmentIdentity(candidate) === attachmentIdentity(item)
    );
    if (current)
      setAttachmentSelection({ ...current, contextKey: attachmentScope });
  };
  const checkMessageMedia = (message, data, isSticker = false) => (
    <MessageAttachment
      message={message}
      data={data}
      isSticker={isSticker}
      classes={classes}
      canView={attachmentsReady}
      onView={() =>
        selectAttachment({
          messageId: message.id,
          sourceTicketId: message.ticketId,
          fileName: message.body
        })
      }
    />
  );

  const renderMessageAck = message => {
    if (message.ack === -1) {
      return <ErrorOutline fontSize="small" className={classes.ackIcons} />;
    }
    if (message.ack === 0) {
      return <Warning fontSize="small" className={classes.ackIcons} />;
    }
    if (message.ack === 1) {
      return <AccessTime fontSize="small" className={classes.ackIcons} />;
    }
    if (message.ack === 2) {
      return <Done fontSize="small" className={classes.ackIcons} />;
    }
    if (message.ack === 3) {
      return <DoneAll fontSize="small" className={classes.ackIcons} />;
    }
    if (message.ack === 4) {
      return <DoneAll fontSize="small" className={classes.ackDoneReadIcon} />;
    }
  };

  const renderDailyTimestamps = (message, index) => {
    if (index === 0) {
      return (
        <span
          className={classes.dailyTimestamp}
          key={`timestamp-${messageIdentity(message)}`}
        >
          <div className={classes.dailyTimestampText}>
            {format(parseISO(messagesList[index].createdAt), "dd/MM/yyyy")}
          </div>
        </span>
      );
    }
    if (index < messagesList.length) {
      let messageDay = parseISO(messagesList[index].createdAt);
      let previousMessageDay = parseISO(messagesList[index - 1].createdAt);

      if (!isSameDay(messageDay, previousMessageDay)) {
        return (
          <span
            className={classes.dailyTimestamp}
            key={`timestamp-${messageIdentity(message)}`}
          >
            <div className={classes.dailyTimestampText}>
              {format(parseISO(messagesList[index].createdAt), "dd/MM/yyyy")}
            </div>
          </span>
        );
      }
    }
  };

  // Zap Komunick: a line where the messages of another ticket of the same
  // client start (RF-017)
  const renderTicketDivider = (message, index) => {
    const previous = index > 0 ? messagesList[index - 1] : null;
    if (previous && previous.ticketId === message.ticketId) return null;
    if (!previous && message.ticketId === ticket?.id) return null;
    return (
      <div
        className={classes.ticketDivider}
        key={`ticket-${messageIdentity(message)}`}
      >
        <span>
          {i18n.t(
            historyDividerKey(
              message.ticketId,
              ticket?.id,
              historyTickets[message.ticketId]
            ),
            { id: message.ticketId }
          )}
          {historyTicketDetails(historyTickets[message.ticketId]) && (
            <span className={classes.ticketDividerDetails}>
              {" · "}
              {historyTicketDetails(historyTickets[message.ticketId])}
            </span>
          )}
        </span>
      </div>
    );
  };

  const renderTransferNote = (message, data) => {
    const info = data?.transferNote || {};
    const from = info.from?.queue?.name || info.from?.user?.name;
    const to = info.to?.queue?.name || info.to?.user?.name;
    return (
      <div
        className={clsx(classes.transferNote, {
          [classes.messageHighlighted]: highlighted === messageIdentity(message)
        })}
        id={message.id}
        data-message-key={messageIdentity(message)}
      >
        <div className={classes.transferNoteHead}>
          <span>{i18n.t("history.transferNote")}</span>
          {from && to && (
            <span>{i18n.t("history.transferFromTo", { from, to })}</span>
          )}
        </div>
        {info.note && (
          <div className={classes.transferNoteText}>{info.note}</div>
        )}
        {(info.quotes || []).map(quote => (
          <div
            key={messageIdentity(quote)}
            className={classes.transferNoteQuote}
          >
            <strong>
              {quote.fromMe
                ? i18n.t("transferContext.us")
                : quote.senderName || i18n.t("transferContext.client")}
              :
            </strong>{" "}
            {quote.body}
          </div>
        ))}
        <div className={classes.transferNoteMeta}>
          {info.robot
            ? `${i18n.t("externalBot.robot")} · `
            : info.author?.name
              ? `${info.author.name} · `
              : ""}
          {format(parseISO(message.createdAt), "dd/MM/yyyy HH:mm")} ·{" "}
          {i18n.t("history.internalOnly")}
        </div>
      </div>
    );
  };

  const renderMessageDivider = (message, index) => {
    if (index < messagesList.length && index > 0) {
      let messageUser = messagesList[index].fromMe;
      let previousMessageUser = messagesList[index - 1].fromMe;

      if (messageUser !== previousMessageUser) {
        return (
          <span
            style={{ marginTop: 16 }}
            key={`divider-${messageIdentity(message)}`}
          ></span>
        );
      }
    }
  };

  const scrollToMessage = id => {
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ behavior: "smooth" });

      // Add the highlight class
      element.classList.add(classes.messageHighlighted);

      // Remove the highlight class after 2 seconds
      setTimeout(() => {
        element.classList.remove(classes.messageHighlighted);
      }, 2000);
    }
  };

  const getQuotedMessageText = quotedMsg => {
    if (!quotedMsg?.body && quotedMsg?.mediaUrl) {
      return "📎 " + quotedMsg.mediaUrl.split("/").pop();
    }

    if (isVCard(quotedMsg?.body)) {
      return "🪪";
    }

    return quotedMsg?.body;
  };

  const renderQuotedMessage = message => {
    const data = JSON.parse(message.quotedMsg.dataJson);

    const thumbnail = data?.message?.imageMessage?.jpegThumbnail;
    const mediaUrl =
      message.quotedMsg?.mediaType === "image"
        ? message.quotedMsg.mediaUrl
        : null;
    const imageUrl = thumbnail
      ? "data:image/png;base64, " + thumbnail
      : mediaUrl;
    return (
      <div
        className={clsx(classes.quotedContainerLeft, {
          [classes.quotedContainerRight]: message.fromMe
        })}
        onClick={() => scrollToMessage(message.quotedMsg.id)}
      >
        <span
          className={clsx(classes.quotedSideColorLeft, {
            [classes.quotedSideColorRight]: message.quotedMsg?.fromMe
          })}
        ></span>
        <div className={classes.quotedMsg}>
          {!message.quotedMsg?.fromMe && (
            <span className={classes.messageContactName}>
              {message.quotedMsg?.contact?.name}
            </span>
          )}
          <WhatsMarked>{getQuotedMessageText(message.quotedMsg)}</WhatsMarked>
        </div>
        {imageUrl && <img className={classes.quotedThumbnail} src={imageUrl} />}
      </div>
    );
  };

  const renderReplies = replies => {
    const reactions =
      replies &&
      visibleReactions(replies).map(reply => {
        return reply.contact?.name ? (
          <Tooltip
            key={messageIdentity(reply)}
            title={reply.contact?.name}
            placement="top"
            arrow
          >
            <div>{reply.body}</div>
          </Tooltip>
        ) : (
          <div key={messageIdentity(reply)}>{reply.body}</div>
        );
      });

    return (
      reactions?.length > 0 && (
        <div className={classes.reactionsContainer}>
          <div className={classes.reactions}>{reactions}</div>
        </div>
      )
    );
  };

  const getMessageErrorData = message => {
    if (!message?.error) {
      return null;
    }

    if (typeof message.error === "string") {
      const text = message.error.trim();
      if (!text) {
        return null;
      }
      return {
        code: "ERROR",
        message: text,
        title: `[ERROR] ${text}`
      };
    }

    const errorCode =
      typeof message.error.code === "string" && message.error.code.trim()
        ? message.error.code.trim()
        : "ERROR";
    const errorMessage =
      typeof message.error.message === "string" && message.error.message.trim()
        ? message.error.message.trim()
        : "Unknown error";

    return {
      code: errorCode,
      message: errorMessage,
      title: `[${errorCode}] ${errorMessage}`
    };
  };

  const renderLinkPreview = message => {
    const data = JSON.parse(message.dataJson);

    const title = data?.message?.extendedTextMessage?.title;
    const description = data?.message?.extendedTextMessage?.description;
    const canonicalUrl = data?.message?.extendedTextMessage?.canonicalUrl;
    const url = canonicalUrl && new URL(canonicalUrl);

    if (!title && !description && !url) {
      return <></>;
    }

    const thumbnail = data?.message?.extendedTextMessage?.jpegThumbnail;
    const imageUrl = thumbnail ? "data:image/png;base64, " + thumbnail : "";
    return (
      <a
        href={canonicalUrl}
        className={classes.linkPreviewAnchor}
        target="_blank"
        rel="noreferrer"
      >
        <div
          className={clsx(classes.quotedContainerLeft, {
            [classes.quotedContainerRight]: message.fromMe
          })}
        >
          <div className={classes.quotedMsg}>
            {title && <div className={classes.linkPreviewTitle}>{title}</div>}
            {description && (
              <div className={classes.linkPreviewDescription}>
                {description}
              </div>
            )}
            {url?.hostname && (
              <div className={classes.linkPreviewUrl}>{url.hostname}</div>
            )}
          </div>
          {!message.thumbnailUrl && imageUrl && (
            <img className={classes.quotedThumbnail} src={imageUrl} />
          )}
        </div>
      </a>
    );
  };

  const sendReply = async (body, quotedMessage) => {
    const message = {
      read: 1,
      fromMe: true,
      mediaUrl: "",
      body,
      quotedMsg: quotedMessage
    };

    api.post(`/messages/${ticketId}`, message).catch(err => {
      toastError(err);
    });
  };

  const renderReplyButton = (text, parentMessage) => {
    return (
      <Button
        className={classes.messageButton}
        color="primary"
        startIcon={<Reply />}
        disabled={!!readOnly}
        onClick={() => {
          if (!readOnly) {
            sendReply(text, parentMessage);
          }
        }}
      >
        {text}
      </Button>
    );
  };

  const renderUrlButton = ({ displayText, url }) => (
    <Button
      className={classes.messageButton}
      color="primary"
      startIcon={
        displayText === "Facebook" ? (
          <Facebook />
        ) : displayText === "Instagram" ? (
          <Instagram />
        ) : (
          <Launch />
        )
      }
    >
      <a
        href={url}
        target="_blank"
        style={{ textDecoration: "none", color: "inherit" }}
        rel="noreferrer"
      >
        {displayText}
      </a>
    </Button>
  );

  const renderButtons = (message, parentMessage) => {
    const objects =
      message?.buttonsMessage?.buttons ||
      message?.listMessage?.sections ||
      message?.templateMessage?.hydratedTemplate?.hydratedButtons ||
      message?.interactiveMessage?.nativeFlowMessage?.buttons ||
      message?.templateMessage?.interactiveMessageTemplate?.nativeFlowMessage
        ?.buttons;

    if (!objects) return <></>;

    return objects.map(item => {
      if (item.urlButton) {
        return renderUrlButton({
          displayText: item.urlButton.displayText,
          url: item.urlButton.url
        });
      } else if (item.quickReplyButton) {
        return renderReplyButton(
          item.quickReplyButton.displayText,
          parentMessage
        );
      } else if (item.type === "RESPONSE" && item.buttonText) {
        return renderReplyButton(item.buttonText.displayText, parentMessage);
      } else if (item.buttonParamsJson) {
        const params = JSON.parse(item.buttonParamsJson);
        if (params?.payment_setting?.payment_link?.uri) {
          return renderUrlButton({
            displayText: i18n.t("messagesList.openPaymentLink"),
            url: params.payment_setting.payment_link.uri
          });
        }
        if (params?.url && params.display_text) {
          return renderUrlButton({
            displayText: params.display_text,
            url: params.url
          });
        }
        if (params?.display_text) {
          return renderReplyButton(params.display_text, parentMessage);
        }
      } else if (item.rows) {
        return item.rows.map(row => {
          return renderReplyButton(row.title, parentMessage);
        });
      }

      return <></>;
    });
  };

  const formatVCardN = n => {
    return (
      (n[3] ? n[3] + " " : "") +
      (n[1] ? n[1] + " " : "") +
      (n[2] ? n[2] + " " : "") +
      (n[0] ? n[0] + " " : "") +
      (n[4] ? n[4] + " " : "")
    );
  };

  const isVCard = message => {
    return message.startsWith('{"ticketzvCard":');
  };

  const stringOrFirstElement = data => {
    if (!data) {
      return "";
    }
    if (Array.isArray(data)) {
      return data[0];
    }
    return data;
  };

  const handleContactClick = (name, number) => {
    api
      .post(`/contacts/findOrInsert`, {
        name,
        number
      })
      .then(response => {
        if (response?.data?.id) {
          window.mentionClick(response.data);
        }
      })
      .catch(err => {
        toastError(err);
      });
  };

  const renderVCard = vcardJson => {
    const cardArray = JSON.parse(vcardJson)?.ticketzvCard;

    if (!cardArray || !Array.isArray(cardArray)) {
      return <div>Invalid VCARD data</div>;
    }

    return cardArray.map(item => {
      const message = item?.vcard;
      if (!message) {
        return <></>;
      }
      const parsedVCard = vCard.parse(message);
      console.debug("vCard data:", { message, parsedVCard });

      const name = stringOrFirstElement(
        parsedVCard["X-WA-BIZ-NAME"]?.[0]?.value ||
          parsedVCard.fn?.[0]?.value ||
          formatVCardN(parsedVCard.n?.[0]?.value)
      );
      const description = stringOrFirstElement(
        parsedVCard["X-WA-BIZ-DESCRIPTION"]?.[0]?.value || ""
      );
      const number = stringOrFirstElement(parsedVCard?.tel?.[0]?.value);
      const metaNumber =
        parsedVCard?.tel?.[0]?.meta?.waid?.[0] || number || "unknown";

      return (
        <div>
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              marginTop: 20,
              marginBottom: 20
            }}
          >
            <Avatar
              style={{
                backgroundColor: generateColor(metaNumber),
                marginRight: 10,
                marginLeft: 20,
                width: 60,
                height: 60,
                color: "white",
                fontWeight: "bold"
              }}
            >
              {getInitials(name)}
            </Avatar>
            <div style={{ width: 350 }}>
              <div>
                <Typography
                  noWrap
                  component="h4"
                  variant="body2"
                  color="textPrimary"
                  style={{ fontWeight: "700" }}
                >
                  {name}
                </Typography>
              </div>

              <div style={{ width: 350 }}>
                <Typography
                  component="span"
                  variant="body2"
                  color="textPrimary"
                  style={{ display: "flex" }}
                >
                  {description}
                </Typography>
              </div>

              <div style={{ width: 350 }}>
                <Typography
                  component="span"
                  variant="body2"
                  color="textPrimary"
                  style={{ display: "flex" }}
                >
                  <span
                    class="ticketzMention"
                    onClick={() => handleContactClick(name, metaNumber)}
                  >
                    {number}
                  </span>
                </Typography>
              </div>
            </div>
          </div>
        </div>
      );
    });
  };

  const convertToDMS = degrees => {
    const deg = Math.floor(degrees);
    const minFloat = (degrees - deg) * 60;
    const min = Math.floor(minFloat);
    const sec = Math.floor((minFloat - min) * 60);
    const frac = ((minFloat - min) * 60 - sec).toFixed(2).substring(1);
    return `${deg}°${min}'${sec}${frac}"`;
  };

  const convertCoordinates = (lat, lon) => {
    const latitude = convertToDMS(Math.abs(lat)) + (lat >= 0 ? " N" : " S");
    const longitude = convertToDMS(Math.abs(lon)) + (lon >= 0 ? " E" : " W");
    return `${latitude}, ${longitude}`;
  };

  const messageLocation = (data, createdAt) => {
    const location = data?.message?.locationMessage;
    if (!location) {
      return <></>;
    }

    const mapUrl = `https://www.google.com/maps?q=${location?.degreesLatitude},${location?.degreesLongitude}`;

    return (
      <div
        onClick={() => {
          window.open(mapUrl, "_blank");
        }}
        className={[clsx(classes.textContentItem, classes.messageLocation)]}
      >
        <div>
          {location?.jpegThumbnail ? (
            <img
              src={`data:image/png;base64, ${location.jpegThumbnail}`}
              className={classes.imageLocation}
            />
          ) : (
            <LocationOn
              className={classes.imageLocation}
              fontSize="large"
              color="red"
            />
          )}
        </div>
        <div className={classes.messageLocationText}>
          {location.name ? (
            <>
              <b>{location.name}</b>
              <br />
            </>
          ) : (
            ""
          )}
          {location.url ? (
            <>
              <a href={location.url} target="_blank" rel="noreferrer">
                {location.url}
              </a>
              <br />
            </>
          ) : (
            ""
          )}
          {location.address ? (
            <>
              {location.address}
              <br />
            </>
          ) : (
            ""
          )}
          {convertCoordinates(
            location.degreesLatitude,
            location.degreesLongitude
          )}
        </div>
        <span className={classes.timestamp}>
          {format(parseISO(createdAt), "HH:mm")}
        </span>
      </div>
    );
  };

  const getDataContextInfo = data => {
    if (!data) {
      return null;
    }

    return (
      data.message?.extendedTextMessage?.contextInfo ||
      data.message?.imageMessage?.contextInfo ||
      data.message?.videoMessage?.contextInfo ||
      data.message?.audioMessage?.contextInfo ||
      data.message?.documentMessage?.contextInfo ||
      data.message?.stickerMessage?.contextInfo ||
      data.message?.productMessage?.contextInfo ||
      data.message?.locationMessage?.contextInfo ||
      data.message?.liveLocationMessage?.contextInfo ||
      data.message?.contactMessage?.contextInfo ||
      data.message?.listMessage?.contextInfo ||
      data.message?.buttonsResponseMessage?.contextInfo ||
      data.message?.paymentMessage?.contextInfo ||
      data.message?.orderMessage?.contextInfo ||
      data.message?.productCatalogMessage?.contextInfo ||
      data.message?.templateButtonReplyMessage?.contextInfo ||
      data.message?.templateMessage?.contextInfo ||
      data.message?.documentWithCaptionMessage?.contextInfo ||
      null
    );
  };

  const renderMessages = () => {
    const stickedMessages = [];
    const viewMessagesList = messagesList.map((message, index) => {
      if (message.mediaType === "reactionMessage") {
        return;
      }

      const data = JSON.parse(message.dataJson);

      if (message.mediaType === "transferNote") {
        return (
          <React.Fragment key={messageIdentity(message)}>
            {renderTicketDivider(message, index)}
            {renderDailyTimestamps(message, index)}
            {renderTransferNote(message, data)}
          </React.Fragment>
        );
      }

      const dataContext = getDataContextInfo(data);
      const messageError = getMessageErrorData(message);
      const isSticker = data?.message && "stickerMessage" in data.message;
      if (!message.fromMe) {
        const messageFragment = (
          <React.Fragment key={messageIdentity(message)}>
            {renderTicketDivider(message, index)}
            {renderDailyTimestamps(message, index)}
            {renderMessageDivider(message, index)}
            <div
              id={message.id}
              data-message-key={messageIdentity(message)}
              className={[
                clsx(classes.messageContainer, classes.messageLeft, {
                  [classes.messageMediaSticker]: isSticker,
                  [classes.messageHighlighted]:
                    highlighted === messageIdentity(message)
                })
              ]}
              title={message.queueId && message.queue?.name}
            >
              {readOnly || (
                <IconButton
                  variant="contained"
                  size="small"
                  id={`messageActionsButton-${message.id}`}
                  disabled={message.isDeleted}
                  className={classes.messageActionsButton}
                  onClick={e => handleOpenMessageOptionsMenu(e, message, data)}
                >
                  <ExpandMore />
                </IconButton>
              )}
              {dataContext?.isForwarded && (
                <span className={classes.forwardedMessage}>
                  <Forward fontSize="small" className={classes.forwardedIcon} />{" "}
                  {i18n.t("message.forwarded")}
                </span>
              )}
              {isGroup && (
                <span
                  className={classes.messageContactName}
                  onClick={() => {
                    window.mentionClick({
                      contactId: message.contact?.id,
                      name: message.contact?.name,
                      number: message.contact?.number
                    });
                  }}
                >
                  {message.contact?.name}
                </span>
              )}

              {message.thumbnailUrl && !message.mediaUrl && (
                <img
                  className={classes.previewThumbnail}
                  src={message.thumbnailUrl}
                />
              )}

              {data?.message?.locationMessage ? (
                messageLocation(data, message.createdAt)
              ) : isVCard(message.body) ? (
                <div
                  className={[
                    clsx(classes.textContentItem, {
                      [classes.textContentItemEdited]: message.isEdited
                    }),
                    { marginRight: 0 }
                  ]}
                >
                  {renderVCard(message.body)}
                </div>
              ) : (
                <div
                  className={[
                    clsx(classes.textContentItem, {
                      [classes.textContentItemDeleted]: message.isDeleted,
                      [classes.textContentItemEdited]: message.isEdited
                    })
                  ]}
                >
                  {message.quotedMsg && renderQuotedMessage(message)}
                  {renderLinkPreview(message)}
                  {!isSticker &&
                    (message.mediaUrl && !data?.message?.extendedTextMessage ? (
                      ""
                    ) : (
                      <>
                        {message.isDeleted && (
                          <Block
                            color="disabled"
                            fontSize="small"
                            className={classes.deletedIcon}
                          />
                        )}
                        <WhatsMarked>{message.body}</WhatsMarked>
                      </>
                    ))}
                  <span
                    className={[
                      clsx(classes.timestamp, {
                        [classes.timestampStickerLeft]: isSticker
                      })
                    ]}
                  >
                    {message.isEdited && (
                      <span> {i18n.t("message.edited")} </span>
                    )}
                    {format(parseISO(message.createdAt), "HH:mm")}
                  </span>
                </div>
              )}
              {message.mediaUrl &&
                !data?.message?.extendedTextMessage &&
                checkMessageMedia(message, data, isSticker)}
              {renderButtons(data?.message, message)}
              {renderReplies(message.replies)}
            </div>
          </React.Fragment>
        );
        if (message.bottomStick) {
          stickedMessages.push(messageFragment);
        }
        return messageFragment;
      } else {
        return (
          <React.Fragment key={messageIdentity(message)}>
            {renderTicketDivider(message, index)}
            {renderDailyTimestamps(message, index)}
            {renderMessageDivider(message, index)}
            <div
              id={message.id}
              data-message-key={messageIdentity(message)}
              className={[
                clsx(classes.messageContainer, classes.messageRight, {
                  [classes.messageMediaSticker]: isSticker,
                  [classes.messageHighlighted]:
                    highlighted === messageIdentity(message)
                })
              ]}
              title={message.queueId && message.queue?.name}
            >
              {readOnly || (
                <IconButton
                  variant="contained"
                  size="small"
                  id={`messageActionsButton-${message.id}`}
                  disabled={message.isDeleted}
                  className={classes.messageActionsButton}
                  onClick={e => handleOpenMessageOptionsMenu(e, message, data)}
                >
                  <ExpandMore />
                </IconButton>
              )}

              {dataContext?.isForwarded && (
                <span className={classes.forwardedMessage}>
                  <Forward fontSize="small" className={classes.forwardedIcon} />{" "}
                  {i18n.t("message.forwarded")}
                </span>
              )}

              {message.thumbnailUrl && !message.mediaUrl && (
                <img
                  className={classes.previewThumbnail}
                  src={message.thumbnailUrl}
                />
              )}

              <div
                className={clsx(classes.textContentItem, {
                  [classes.textContentItemDeleted]: message.isDeleted,
                  [classes.textContentItemEdited]: message.isEdited
                })}
              >
                {message.isDeleted && (
                  <Block
                    color="disabled"
                    fontSize="small"
                    className={classes.deletedIcon}
                  />
                )}

                {data?.message?.locationMessage ? (
                  messageLocation(data, message.createdAt)
                ) : isVCard(message.body) ? (
                  <div className={[classes.textContentItem]}>
                    {renderVCard(message.body)}
                  </div>
                ) : (
                  message.quotedMsg && renderQuotedMessage(message)
                )}
                {renderLinkPreview(message)}
                {!isSticker &&
                  (message.mediaUrl ? (
                    ""
                  ) : (
                    <WhatsMarked>{message.body}</WhatsMarked>
                  ))}
                <span
                  className={[
                    clsx(classes.timestamp, {
                      [classes.timestampStickerRight]: isSticker
                    })
                  ]}
                  style={{ bottom: messageError ? 24 : 0 }}
                >
                  {message.externalBot && (
                    <span> {i18n.t("externalBot.robot")} · </span>
                  )}
                  {message.isEdited && (
                    <span> {i18n.t("message.edited")} </span>
                  )}
                  {format(parseISO(message.createdAt), "HH:mm")}
                  {renderMessageAck(message)}
                </span>
              </div>
              {message.mediaUrl && checkMessageMedia(message, data, isSticker)}
              {renderReplies(message.replies)}
              {messageError && (
                <div
                  className={classes.messageErrorBand}
                  title={messageError.title}
                >
                  {messageError.code} - {messageError.message}
                </div>
              )}
            </div>
          </React.Fragment>
        );
      }
    });
    return (
      <>
        {viewMessagesList}
        <div
          ref={stickedRef}
          className={classes.stickedMessages}
          style={{ display: stickedMessages.length > 0 ? "flex" : "none" }}
        >
          {stickedMessages}
        </div>
      </>
    );
  };

  return (
    <div className={classes.messagesListWrapper}>
      <MessageOptionsMenu
        message={selectedMessage}
        replyOnly={isReplyOnlyHistoryMessage(
          selectedMessage,
          ticket?.id,
          historyTickets[selectedMessage?.ticketId]
        )}
        data={selectedMessageData}
        anchorEl={anchorEl}
        menuOpen={messageOptionsMenuOpen}
        handleClose={handleCloseMessageOptionsMenu}
      />
      <div
        id="messagesList"
        className={classes.messagesList}
        onScroll={handleScroll}
        ref={scrollRef}
      >
        {messagesList.length > 0 ? renderMessages() : []}
        {contactPresence === "composing" && (
          <div className={classes.messageLeft}>
            <div className={classes.wave}>
              <span className={classes.dot}></span>
              <span className={classes.dot}></span>
              <span className={classes.dot}></span>
            </div>
          </div>
        )}
        {contactPresence === "recording" && (
          <div className={classes.messageLeft}>
            <div className={classes.wavebarsContainer}>
              <div className={clsx(classes.wavebars, classes.wavebar1)}></div>
              <div className={clsx(classes.wavebars, classes.wavebar2)}></div>
              <div className={clsx(classes.wavebars, classes.wavebar3)}></div>
              <div className={clsx(classes.wavebars, classes.wavebar4)}></div>
              <div className={clsx(classes.wavebars, classes.wavebar5)}></div>
            </div>
          </div>
        )}
      </div>
      {ticket?.channel !== "whatsapp" ||
        (ticket.channel === undefined && (
          <div
            style={{
              width: "100%",
              display: "flex",
              padding: "10px",
              alignItems: "center",
              backgroundColor: "#E1F3FB"
            }}
          >
            {ticket?.channel === "facebook" ? (
              <Facebook small />
            ) : (
              <Instagram small />
            )}

            <span>
              Você tem 24h para responder após receber uma mensagem, de acordo
              com as políticas do Facebook.
            </span>
          </div>
        ))}
      {newerCursor && (
        <Button
          size="small"
          variant="contained"
          color="primary"
          className={classes.backToPresent}
          endIcon={<ExpandMore />}
          onClick={refreshMessagesList}
        >
          {i18n.t("conversationSearch.backToPresent")}
        </Button>
      )}
      {loading && (
        <div>
          <CircularProgress className={classes.circleLoading} />
        </div>
      )}
      <AttachmentViewer
        open={
          attachmentsReady &&
          !!attachmentSelection &&
          attachmentItems.some(
            item =>
              attachmentIdentity(item) ===
                attachmentIdentity(attachmentSelection) &&
              item.version === attachmentSelection.version
          )
        }
        ticketId={ticketId}
        contextKey={attachmentScope}
        selection={attachmentSelection}
        items={attachmentItems}
        onSelect={selectAttachment}
        onClose={() => setAttachmentSelection(null)}
      />
    </div>
  );
};

export default MessagesList;
