import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState
} from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography
} from "@material-ui/core";
import { makeStyles } from "@material-ui/core/styles";
import AnnouncementIcon from "@material-ui/icons/Announcement";
import api from "../../services/api";
import { getBackendURL } from "../../services/config";
import { SocketContext } from "../../context/Socket/SocketContext";
import { i18n } from "../../translate/i18n";

// Zap Komunick: announcements that open on the screen of every user, once each
// (docs/PRD.md, RF-042). The server knows who already read each one, so the
// notice does not come back in another tab or on another computer.
//
// The person may be in the middle of a reply to a customer. The pop-up takes
// the keyboard when it opens, so it waits for a pause in the typing; what was
// typed stays in the field behind it.
export const TYPING_PAUSE_MS = 3000;

// A click aimed at something else, or the second half of a double click, must
// not dismiss an announcement nobody had time to read.
export const READ_GUARD_MS = 700;

const useStyles = makeStyles(theme => ({
  title: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1.5)
  },
  icon: { color: theme.palette.primary.main, flexShrink: 0 },
  heading: { fontWeight: 700, overflowWrap: "anywhere" },
  image: {
    display: "block",
    maxWidth: "100%",
    maxHeight: "40vh",
    margin: theme.spacing(0, "auto", 2),
    borderRadius: 8
  },
  // the line breaks typed by whoever wrote the announcement
  text: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  actions: {
    justifyContent: "space-between",
    padding: theme.spacing(1.5, 3, 2)
  }
}));

const isImpersonated = () => localStorage.getItem("impersonated") === "true";

const AnnouncementPopup = ({ userId, enabled = true, onSettled }) => {
  const classes = useStyles();
  const socketManager = useContext(SocketContext);
  const [pending, setPending] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [readable, setReadable] = useState(false);
  const answered = useRef(new Set());
  const lastKeyAt = useRef(0);
  const lastShown = useRef(null);
  const latestLoad = useRef(0);

  // Support staff inside a customer's account must not read the announcement
  // in that person's place.
  const active = Boolean(userId) && !isImpersonated();

  const load = useCallback(async () => {
    latestLoad.current += 1;
    const thisLoad = latestLoad.current;
    try {
      const { data } = await api.get("/announcements/popups");
      if (thisLoad !== latestLoad.current) return;
      setPending(data.filter(item => !answered.current.has(item.id)));
    } catch {
      // Not worth an error on the screen: it is tried again on the next visit.
    }
    if (thisLoad === latestLoad.current) setLoaded(true);
  }, []);

  useEffect(() => {
    if (!active) {
      setLoaded(true);
      return undefined;
    }
    load();

    const socket = socketManager.GetSocket(localStorage.getItem("companyId"));
    const onRead = ({ id }) => {
      answered.current.add(id);
      setPending(items => items.filter(item => item.id !== id));
    };
    socket.on("company-announcement", load);
    socket.on("announcement-read", onRead);
    // whatever was published while the connection was down
    socket.on("wsRefreshRequired", isRequired => isRequired && load());

    return () => {
      latestLoad.current += 1;
      socket.disconnect();
    };
  }, [active, load, socketManager]);

  useEffect(() => {
    const onKeyDown = () => {
      lastKeyAt.current = Date.now();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const current = pending[0];
  const currentId = current?.id;

  useEffect(() => {
    if (!enabled || !currentId) {
      setOpen(false);
      return undefined;
    }
    if (open) return undefined;

    let timer;
    const openOnPause = () => {
      const wait = lastKeyAt.current + TYPING_PAUSE_MS - Date.now();
      if (wait <= 0) setOpen(true);
      else timer = setTimeout(openOnPause, wait);
    };
    openOnPause();
    return () => clearTimeout(timer);
  }, [enabled, currentId, open]);

  useEffect(() => {
    setReadable(false);
    if (!open) return undefined;
    const timer = setTimeout(() => setReadable(true), READ_GUARD_MS);
    return () => clearTimeout(timer);
  }, [open, currentId]);

  // Tells the layout, once, that nothing here is waiting to be read; the tour
  // invitation comes after it.
  const settled = loaded && !currentId;
  useEffect(() => {
    if (settled) onSettled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  const confirm = () => {
    answered.current.add(currentId);
    setPending(items => items.filter(item => item.id !== currentId));
    // If it fails, the announcement comes back on the next visit.
    api.post(`/announcements/${currentId}/read`).catch(() => {});
  };

  // the text stays while the dialog fades out
  if (current) lastShown.current = current;
  const shown = current || lastShown.current;
  if (!shown) return null;

  const others = pending.length - 1;

  return (
    <Dialog
      open={open && Boolean(current)}
      maxWidth="sm"
      fullWidth
      aria-labelledby="announcement-popup-title"
      aria-describedby="announcement-popup-text"
    >
      <DialogTitle id="announcement-popup-title" disableTypography>
        <div className={classes.title}>
          <AnnouncementIcon className={classes.icon} />
          <Typography className={classes.heading} variant="h6" component="h2">
            {shown.title}
          </Typography>
        </div>
      </DialogTitle>
      <DialogContent>
        {shown.mediaPath && (
          <img
            className={classes.image}
            src={`${getBackendURL()}/public/${shown.mediaPath}`}
            alt={shown.mediaName || ""}
          />
        )}
        <Typography id="announcement-popup-text" className={classes.text}>
          {shown.text}
        </Typography>
      </DialogContent>
      <DialogActions className={classes.actions}>
        <Typography variant="body2" color="textSecondary">
          {others === 1 && i18n.t("announcementPopup.oneMore")}
          {others > 1 && i18n.t("announcementPopup.more", { total: others })}
        </Typography>
        <Button
          onClick={confirm}
          color="primary"
          variant="contained"
          disabled={!readable}
        >
          {i18n.t("announcementPopup.confirm")}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default AnnouncementPopup;
