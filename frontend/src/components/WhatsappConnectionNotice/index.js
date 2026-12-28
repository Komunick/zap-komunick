import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState
} from "react";
import { useHistory } from "react-router-dom";
import { toast } from "react-toastify";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography
} from "@material-ui/core";
import { makeStyles } from "@material-ui/core/styles";
import SignalCellularConnectedNoInternet0BarIcon from "@material-ui/icons/SignalCellularConnectedNoInternet0Bar";
import api from "../../services/api";
import { SocketContext } from "../../context/Socket/SocketContext";
import { i18n } from "../../translate/i18n";
import {
  acknowledge,
  keepAcknowledged,
  nextCheckIn,
  noticeKind,
  outChannels,
  trackConnections,
  unseenChannels
} from "../../helpers/whatsappConnection";

// Zap Komunick: tells every user that a WhatsApp connection of the company
// dropped, and shows the administrator how to connect it again (docs/PRD.md,
// RF-045).
//
// Two pieces. A button in the top bar stays while a connection is out, so
// nobody forgets why the messages stopped. A message opens once for each drop,
// because an attendant who keeps writing to a customer has to know that
// nothing is leaving; closing it leaves the button, which opens it again.
//
// The person may be in the middle of a reply. The message takes the keyboard
// when it opens, so it waits for a pause in the typing, like the announcements
// (RF-042); what was typed stays in the field behind it.
export const TYPING_PAUSE_MS = 3000;

// The socket tells when something changed. This slow clock is for the page
// that missed it, so the notice neither stays after the connection is back
// nor fails to appear.
export const SAFETY_CHECK_MS = 5 * 60 * 1000;

const useStyles = makeStyles(theme => ({
  button: {
    flexShrink: 0,
    marginRight: theme.spacing(1),
    whiteSpace: "nowrap",
    fontWeight: 700,
    color: theme.palette.error.contrastText,
    backgroundColor: theme.palette.error.main,
    "&:hover": { backgroundColor: theme.palette.error.dark },
    // the bar paints its icons with the text colour; this one sits on red
    "& .MuiSvgIcon-root": {
      color: `${theme.palette.error.contrastText} !important`
    },
    // on a phone the bar is crowded: only the icon stays
    [theme.breakpoints.down("xs")]: {
      minWidth: 0,
      padding: "4px 8px",
      "& .MuiButton-startIcon": { margin: 0 }
    }
  },
  label: { [theme.breakpoints.down("xs")]: { display: "none" } },
  title: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1.5)
  },
  icon: { color: theme.palette.error.main, flexShrink: 0 },
  heading: { fontWeight: 700 },
  paragraph: { marginBottom: theme.spacing(1.5), overflowWrap: "anywhere" },
  list: {
    margin: theme.spacing(0, 0, 1.5),
    paddingLeft: theme.spacing(3),
    overflowWrap: "anywhere",
    "& li": { marginBottom: theme.spacing(0.5) }
  },
  name: { fontWeight: 700 },
  how: { fontWeight: 700, marginBottom: theme.spacing(0.5) },
  actions: { padding: theme.spacing(1.5, 3, 2) }
}));

// Names of connections and of buttons go into the sentences as they are; React
// escapes them when it renders.
const text = (key, values) =>
  i18n.t(key, { ...values, interpolation: { escapeValue: false } });

const WhatsappConnectionNotice = ({
  user,
  enabled = true,
  hidden = false,
  onShownChange
}) => {
  const classes = useStyles();
  const history = useHistory();
  const socketManager = useContext(SocketContext);
  const [view, setView] = useState({ channels: [], tracking: {} });
  const [acknowledged, setAcknowledged] = useState({});
  const [open, setOpen] = useState(false);
  const lastKeyAt = useRef(0);
  const latestLoad = useRef(0);
  const lastOut = useRef([]);
  const wasOut = useRef(false);

  const userId = user?.id;
  const isAdmin = user?.profile === "admin";

  const load = useCallback(async () => {
    latestLoad.current += 1;
    const thisLoad = latestLoad.current;
    try {
      const { data } = await api.get("/whatsapp-connection-status");
      if (thisLoad !== latestLoad.current) return;
      const channels = Array.isArray(data) ? data : [];
      setView(current => ({
        channels,
        tracking: trackConnections(current.tracking, channels, Date.now())
      }));
    } catch {
      // Not worth an error on the screen: what is shown stays, and the next
      // change or the slow clock asks again.
    }
  }, []);

  useEffect(() => {
    if (!userId) return undefined;
    load();

    const companyId = localStorage.getItem("companyId");
    const socket = socketManager.GetSocket(companyId);
    socket.on(`company-${companyId}-whatsappConnection`, load);
    // whatever changed while the page was without its own connection
    socket.on("wsRefreshRequired", isRequired => isRequired && load());
    const clock = setInterval(load, SAFETY_CHECK_MS);

    return () => {
      latestLoad.current += 1;
      clearInterval(clock);
      socket.disconnect();
    };
  }, [userId, load, socketManager]);

  // A connection that is only trying counts as out when it lasts.
  useEffect(() => {
    const wait = nextCheckIn(view.tracking, Date.now());
    if (wait === null) return undefined;
    const timer = setTimeout(() => {
      setView(current => ({
        channels: current.channels,
        tracking: trackConnections(
          current.tracking,
          current.channels,
          Date.now()
        )
      }));
    }, wait);
    return () => clearTimeout(timer);
  }, [view]);

  useEffect(() => {
    const onKeyDown = () => {
      lastKeyAt.current = Date.now();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const out = outChannels(view.channels, view.tracking);
  const outKey = out.map(channel => `${channel.id}:${channel.state}`).join(",");
  const isOut = out.length > 0;
  const shown = isOut && !hidden;

  useEffect(() => {
    setAcknowledged(current => keepAcknowledged(current, out));
    if (!isOut) setOpen(false);
    if (wasOut.current && !isOut)
      toast.success(text("whatsappNotice.restored"));
    wasOut.current = isOut;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outKey]);

  // The layout makes room for the button in the crowded bar of a phone.
  useEffect(() => {
    onShownChange?.(shown);
    return () => onShownChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  const mustOpen =
    shown && enabled && unseenChannels(out, acknowledged).length > 0;

  useEffect(() => {
    if (!mustOpen || open) return undefined;

    let timer;
    const openOnPause = () => {
      const wait = lastKeyAt.current + TYPING_PAUSE_MS - Date.now();
      if (wait <= 0) setOpen(true);
      else timer = setTimeout(openOnPause, wait);
    };
    openOnPause();
    return () => clearTimeout(timer);
  }, [mustOpen, open]);

  const close = () => {
    setAcknowledged(current => acknowledge(current, out));
    setOpen(false);
  };

  const openConnections = () => {
    close();
    history.push("/connections");
  };

  // the text stays while the message fades out
  if (isOut) lastOut.current = out;
  const listed = isOut ? out : lastOut.current;
  if (!listed.length) return null;

  const kind = noticeKind(listed);
  const single = listed.length === 1;
  const needsHelp = listed.filter(channel => channel.state === "disconnected");
  const labels = {
    connections: i18n.t("mainDrawer.listItems.connections"),
    retry: i18n.t("connections.toolTips.retry"),
    newQr: i18n.t("connections.toolTips.newQr"),
    scan: i18n.t("connections.toolTips.scan")
  };
  const title =
    kind === "disconnected"
      ? text("whatsappNotice.titleDisconnected")
      : text("whatsappNotice.titleReconnecting");

  const renderGuidance = () => {
    if (kind === "reconnecting") {
      return (
        <Typography className={classes.paragraph}>
          {text(
            isAdmin ? "whatsappNotice.waitAdmin" : "whatsappNotice.waitUser"
          )}
        </Typography>
      );
    }
    if (!isAdmin) {
      return (
        <Typography className={classes.paragraph}>
          {text("whatsappNotice.askAdmin")}
        </Typography>
      );
    }
    const byQrCode = needsHelp.some(channel => !channel.official);
    const official = needsHelp.some(channel => channel.official);
    return (
      <>
        <Typography className={classes.how} component="h3">
          {text("whatsappNotice.howTitle")}
        </Typography>
        <ol
          className={classes.list}
          aria-label={text("whatsappNotice.howTitle")}
        >
          <li>{text("whatsappNotice.stepOpen", labels)}</li>
          <li>{text("whatsappNotice.stepRetry", labels)}</li>
          {byQrCode && <li>{text("whatsappNotice.stepNewQr", labels)}</li>}
          {byQrCode && <li>{text("whatsappNotice.stepPhone", labels)}</li>}
          {official && <li>{text("whatsappNotice.stepOfficial", labels)}</li>}
        </ol>
      </>
    );
  };

  return (
    <>
      {shown && (
        <span role="status" aria-live="polite" data-testid="whatsapp-notice">
          <Button
            size="small"
            variant="contained"
            className={classes.button}
            startIcon={<SignalCellularConnectedNoInternet0BarIcon />}
            aria-haspopup="dialog"
            aria-label={text("whatsappNotice.buttonLabel")}
            title={text("whatsappNotice.buttonLabel")}
            onClick={() => setOpen(true)}
          >
            <span className={classes.label}>{title}</span>
          </Button>
        </span>
      )}
      <Dialog
        open={open && shown}
        onClose={close}
        maxWidth="sm"
        fullWidth
        aria-labelledby="whatsapp-notice-title"
      >
        <DialogTitle id="whatsapp-notice-title" disableTypography>
          <div className={classes.title}>
            <SignalCellularConnectedNoInternet0BarIcon
              className={classes.icon}
            />
            <Typography className={classes.heading} variant="h6" component="h2">
              {title}
            </Typography>
          </div>
        </DialogTitle>
        <DialogContent>
          {single ? (
            <Typography className={classes.paragraph}>
              {text(
                kind === "disconnected"
                  ? "whatsappNotice.oneDisconnected"
                  : "whatsappNotice.oneReconnecting",
                { name: listed[0].name }
              )}
            </Typography>
          ) : (
            <>
              <Typography className={classes.paragraph}>
                {text("whatsappNotice.several")}
              </Typography>
              <ul className={classes.list}>
                {listed.map(channel => (
                  <li key={channel.id}>
                    <span className={classes.name}>{channel.name}</span>
                    {": "}
                    {text(
                      channel.state === "disconnected"
                        ? "whatsappNotice.stateDisconnected"
                        : "whatsappNotice.stateReconnecting"
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <Typography className={classes.paragraph}>
            {text(
              single
                ? "whatsappNotice.impactOne"
                : "whatsappNotice.impactSeveral"
            )}
          </Typography>
          {renderGuidance()}
        </DialogContent>
        <DialogActions className={classes.actions}>
          {isAdmin && kind === "disconnected" && (
            <Button onClick={openConnections} color="primary">
              {text("whatsappNotice.openConnections", labels)}
            </Button>
          )}
          <Button onClick={close} color="primary" variant="contained">
            {text("whatsappNotice.confirm")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default WhatsappConnectionNotice;
