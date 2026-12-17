import React, { useCallback, useEffect, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import {
  Button,
  ButtonBase,
  CircularProgress,
  IconButton,
  InputBase,
  Tooltip,
  Typography
} from "@material-ui/core";
import { makeStyles } from "@material-ui/core/styles";
import CloseIcon from "@material-ui/icons/Close";
import KeyboardArrowDownIcon from "@material-ui/icons/KeyboardArrowDown";
import KeyboardArrowUpIcon from "@material-ui/icons/KeyboardArrowUp";
import SearchIcon from "@material-ui/icons/Search";
import clsx from "clsx";
import api from "../../services/api";
import { i18n } from "../../translate/i18n";
import { messageIdentity } from "../../helpers/messageListState";

// Zap Komunick: a word or a phrase inside the open conversation
// (docs/PRD.md, RF-041). The server decides what may be found; choosing a
// result asks MessagesList to show that message.

const MIN_LENGTH = 2;
const MAX_LENGTH = 200;
const TYPING_PAUSE_MS = 400;

const useStyles = makeStyles(theme => ({
  root: {
    position: "relative",
    flex: "none",
    zIndex: 15,
    backgroundColor: theme.komunick.paper,
    borderBottom: `1px solid ${theme.komunick.border}`
  },
  bar: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    padding: theme.spacing(0.5, 1, 0.5, 2)
  },
  icon: { color: theme.palette.text.secondary },
  input: { flex: 1, minWidth: 0, marginLeft: theme.spacing(1) },
  count: {
    flex: "none",
    whiteSpace: "nowrap",
    color: theme.palette.text.secondary
  },
  // Over the conversation, so that opening and closing it moves nothing.
  results: {
    position: "absolute",
    top: "100%",
    left: 0,
    right: 0,
    maxHeight: "min(45vh, 420px)",
    overflowY: "auto",
    backgroundColor: theme.komunick.paper,
    borderBottom: `1px solid ${theme.komunick.borderStrong}`,
    boxShadow: theme.komunick.shadowRaised,
    ...theme.scrollbarStyles
  },
  result: {
    display: "block",
    width: "100%",
    textAlign: "left",
    padding: theme.spacing(1, 2),
    borderTop: `1px solid ${theme.komunick.border}`,
    "&:hover, &:focus-visible": { backgroundColor: theme.komunick.hover }
  },
  selected: { backgroundColor: theme.komunick.selectedRow },
  meta: {
    display: "flex",
    justifyContent: "space-between",
    gap: theme.spacing(1),
    color: theme.palette.text.secondary
  },
  excerpt: { overflowWrap: "anywhere" },
  match: {
    color: "inherit",
    fontWeight: 700,
    borderRadius: 3,
    backgroundColor: theme.komunick.bubbleMineBorder
  },
  notice: { padding: theme.spacing(1.5, 2) },
  more: { margin: theme.spacing(0.5, 1) }
}));

const t = (key, options) =>
  i18n.t(`conversationSearch.${key}`, {
    ...options,
    interpolation: { escapeValue: false }
  });

const senderOf = result => {
  if (result.isNote) return i18n.t("history.transferNote");
  if (result.fromMe) return i18n.t("transferContext.us");
  return result.senderName || i18n.t("transferContext.client");
};

const ConversationSearch = ({ ticketId, onSelect, onClose }) => {
  const classes = useStyles();
  const [text, setText] = useState("");
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // the term of the results on screen; null while there is none
  const [searched, setSearched] = useState(null);
  const [listOpen, setListOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const inputRef = useRef(null);
  const request = useRef({ id: 0, controller: null });

  const term = text.replace(/\s+/g, " ").trim();

  const cancel = useCallback(() => {
    request.current.id += 1;
    request.current.controller?.abort();
  }, []);

  const load = useCallback(
    async (wanted, previous = []) => {
      cancel();
      const controller = new AbortController();
      request.current.controller = controller;
      const { id } = request.current;
      setBusy(true);
      setFailed(false);
      try {
        const { data } = await api.get(`/messages/${ticketId}/search`, {
          params: { searchParam: wanted, offset: previous.length },
          signal: controller.signal
        });
        if (id !== request.current.id) return null;
        // a message that arrived meanwhile moves the pages by one
        const known = new Set(previous.map(messageIdentity));
        const next = [
          ...previous,
          ...data.results.filter(row => !known.has(messageIdentity(row)))
        ];
        setResults(next);
        setTotal(Math.max(data.total, next.length));
        setHasMore(data.hasMore);
        setSearched(wanted);
        return next;
      } catch {
        if (id === request.current.id) setFailed(true);
        return null;
      } finally {
        if (id === request.current.id) setBusy(false);
      }
    },
    [ticketId, cancel]
  );

  useEffect(() => {
    cancel();
    setResults([]);
    setTotal(0);
    setHasMore(false);
    setSearched(null);
    setSelectedIndex(-1);
    setFailed(false);
    setBusy(false);
    setListOpen(true);
    if (term.length < MIN_LENGTH) return undefined;
    const timer = setTimeout(() => load(term), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [term, load, cancel]);

  useEffect(() => cancel, [cancel]);

  const select = (index, rows = results) => {
    setSelectedIndex(index);
    setListOpen(false);
    onSelect({ id: rows[index].id, ticketId: rows[index].ticketId });
  };

  // Results go from the newest to the oldest: up in the conversation is the
  // next of the list.
  const goOlder = async () => {
    if (busy) return;
    const index = selectedIndex + 1;
    if (index < results.length) {
      select(index);
      return;
    }
    if (!hasMore) return;
    const rows = await load(searched, results);
    if (rows && index < rows.length) select(index, rows);
  };
  const goNewer = () => {
    if (selectedIndex > 0) select(selectedIndex - 1);
  };

  const handleKeyDown = event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    // Enter on a button is the button's
    if (event.key !== "Enter" || event.target !== inputRef.current) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    // Enter before the pause of the typing: searches at once
    if (searched !== term && !busy) {
      if (term.length >= MIN_LENGTH) load(term);
    } else if (event.shiftKey) goNewer();
    else goOlder();
  };

  const empty = searched !== null && !busy && !failed && !results.length;
  let count = "";
  if (results.length) {
    count =
      selectedIndex >= 0
        ? t("position", { position: selectedIndex + 1, total })
        : t("total", { total });
  }

  return (
    <div className={classes.root} role="search" onKeyDown={handleKeyDown}>
      <div className={classes.bar}>
        <SearchIcon className={classes.icon} fontSize="small" />
        <InputBase
          autoFocus
          inputRef={inputRef}
          className={classes.input}
          placeholder={t("placeholder")}
          value={text}
          inputProps={{
            "aria-label": t("placeholder"),
            maxLength: MAX_LENGTH
          }}
          onChange={event => setText(event.target.value)}
          onClick={() => setListOpen(true)}
        />
        {busy && <CircularProgress size={18} aria-label={t("loading")} />}
        <Typography
          variant="caption"
          className={classes.count}
          role="status"
          component="span"
        >
          {count}
        </Typography>
        <Tooltip title={t("older")}>
          <span>
            <IconButton
              size="small"
              aria-label={t("older")}
              disabled={
                busy || (selectedIndex + 1 >= results.length && !hasMore)
              }
              onClick={goOlder}
            >
              <KeyboardArrowUpIcon />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={t("newer")}>
          <span>
            <IconButton
              size="small"
              aria-label={t("newer")}
              disabled={selectedIndex <= 0}
              onClick={goNewer}
            >
              <KeyboardArrowDownIcon />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={t("close")}>
          <IconButton size="small" aria-label={t("close")} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Tooltip>
      </div>
      {(failed || empty || (listOpen && results.length > 0)) && (
        <div className={classes.results} data-testid="conversation-results">
          {failed && (
            <Typography
              variant="body2"
              className={classes.notice}
              role="alert"
              component="div"
            >
              {t("failed")}{" "}
              <Button size="small" onClick={() => load(term, results)}>
                {t("retry")}
              </Button>
            </Typography>
          )}
          {empty && (
            <Typography variant="body2" className={classes.notice}>
              {t("empty")}
            </Typography>
          )}
          {listOpen &&
            results.map((result, index) => (
              <ButtonBase
                key={messageIdentity(result)}
                className={clsx(
                  classes.result,
                  index === selectedIndex && classes.selected
                )}
                aria-current={index === selectedIndex || undefined}
                onClick={() => select(index)}
              >
                <Typography
                  variant="caption"
                  component="div"
                  className={classes.meta}
                >
                  <span>{senderOf(result)}</span>
                  <span>
                    {format(parseISO(result.createdAt), "dd/MM/yyyy HH:mm")}
                  </span>
                </Typography>
                <Typography
                  variant="body2"
                  component="div"
                  className={classes.excerpt}
                >
                  {result.excerpt.before}
                  {result.excerpt.match && (
                    <mark className={classes.match}>
                      {result.excerpt.match}
                    </mark>
                  )}
                  {result.excerpt.after}
                </Typography>
              </ButtonBase>
            ))}
          {listOpen && hasMore && !failed && (
            <Button
              size="small"
              className={classes.more}
              disabled={busy}
              onClick={() => load(searched, results)}
            >
              {t("more")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

export default ConversationSearch;
