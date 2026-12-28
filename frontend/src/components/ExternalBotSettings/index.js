import React, { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { makeStyles } from "@material-ui/core/styles";
import {
  Button,
  IconButton,
  MenuItem,
  TextField,
  Tooltip,
  Typography
} from "@material-ui/core";
import FileCopyOutlinedIcon from "@material-ui/icons/FileCopyOutlined";
import clsx from "clsx";

import api from "../../services/api";
import toastError from "../../errors/toastError";
import { i18n } from "../../translate/i18n";

// Zap Komunick: external robot of a connection (docs/PRD.md, RF-037). The key
// comes back only right after it is generated; it is never read again.

const useStyles = makeStyles(theme => ({
  root: {
    marginTop: 16,
    paddingTop: 12,
    borderTop: `1px solid ${theme.komunick.border}`
  },
  head: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  title: { fontSize: 14, fontWeight: 600 },
  status: {
    flex: "none",
    padding: "2px 8px",
    borderRadius: 7,
    fontSize: 11,
    fontWeight: 600,
    color: theme.komunick.textSecondary,
    backgroundColor: theme.komunick.tagBackground
  },
  statusActive: { color: theme.komunick.accent },
  help: {
    marginTop: 4,
    fontSize: 12,
    color: theme.komunick.textSecondary
  },
  actions: { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 },
  key: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    marginTop: 8,
    padding: 8,
    borderRadius: 8,
    border: `1px solid ${theme.komunick.border}`,
    backgroundColor: theme.komunick.subtle
  },
  keyText: {
    flex: 1,
    fontFamily: "monospace",
    fontSize: 12,
    wordBreak: "break-all"
  }
}));

const statusOf = bot => {
  if (bot.active) return "statusActive";
  if (bot.url && !bot.hasKey) return "statusMissingKey";
  if (!bot.url && bot.hasKey) return "statusMissingUrl";
  return "statusOff";
};

// which explanation goes under "Quais atendimentos o robô atende"
const scopeHelp = {
  new: "externalBot.scopeNewHelp",
  waiting: "externalBot.scopeWaitingHelp",
  all: "externalBot.scopeAllHelp"
};

const ExternalBotSettings = ({ whatsAppId }) => {
  const classes = useStyles();
  const [bot, setBot] = useState({
    url: null,
    hasKey: false,
    active: false,
    scope: "new"
  });
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!whatsAppId) return;
    let alive = true;
    api
      .get(`/whatsapp/${whatsAppId}/external-bot`)
      .then(({ data }) => {
        if (!alive) return;
        setBot(data);
        setUrl(data.url || "");
      })
      .catch(toastError);
    return () => {
      alive = false;
    };
  }, [whatsAppId]);

  if (!whatsAppId) {
    return (
      <div className={classes.root}>
        <Typography className={classes.title}>
          {i18n.t("externalBot.title")}
        </Typography>
        <Typography className={classes.help}>
          {i18n.t("externalBot.saveFirst")}
        </Typography>
      </div>
    );
  }

  const run = async action => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };

  const saveUrl = () =>
    run(async () => {
      const { data } = await api.put(`/whatsapp/${whatsAppId}/external-bot`, {
        url
      });
      setBot(data);
      setUrl(data.url || "");
      toast.success(i18n.t("externalBot.saved"));
    });

  // which tickets the robot takes (KOM-539)
  const saveScope = scope =>
    run(async () => {
      const { data } = await api.put(
        `/whatsapp/${whatsAppId}/external-bot/scope`,
        { scope }
      );
      setBot(data);
      toast.success(i18n.t("externalBot.scopeSaved"));
    });

  const generateKey = () =>
    run(async () => {
      const { data } = await api.post(
        `/whatsapp/${whatsAppId}/external-bot/key`
      );
      const { key: newKey, ...view } = data;
      setBot(view);
      setKey(newKey);
    });

  const remove = () =>
    run(async () => {
      const { data } = await api.delete(`/whatsapp/${whatsAppId}/external-bot`);
      setBot(data);
      setUrl("");
      setKey("");
      toast.success(i18n.t("externalBot.removed"));
    });

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(key);
      toast.success(i18n.t("externalBot.copied"));
    } catch {
      toast.error(i18n.t("externalBot.copyFailed"));
    }
  };

  const status = statusOf(bot);

  return (
    <div className={classes.root}>
      <div className={classes.head}>
        <Typography className={classes.title}>
          {i18n.t("externalBot.title")}
        </Typography>
        <span
          className={clsx(classes.status, {
            [classes.statusActive]: status === "statusActive"
          })}
        >
          {i18n.t(`externalBot.${status}`)}
        </span>
      </div>
      <Typography className={classes.help}>
        {i18n.t("externalBot.help")}
      </Typography>
      <TextField
        label={i18n.t("externalBot.url")}
        helperText={i18n.t("externalBot.urlHelp")}
        value={url}
        onChange={e => setUrl(e.target.value)}
        onKeyDown={e => {
          // the field lives inside the connection form: Enter saves the
          // address instead of the whole connection
          if (e.key === "Enter") {
            e.preventDefault();
            saveUrl();
          }
        }}
        placeholder="https://"
        variant="outlined"
        margin="dense"
        fullWidth
        disabled={busy}
      />
      <div className={classes.actions}>
        <Button
          type="button"
          variant="outlined"
          color="primary"
          size="small"
          disabled={busy || (url || "") === (bot.url || "")}
          onClick={saveUrl}
        >
          {i18n.t("externalBot.save")}
        </Button>
        <Button
          type="button"
          variant="outlined"
          size="small"
          disabled={busy}
          onClick={generateKey}
        >
          {i18n.t(
            bot.hasKey ? "externalBot.regenerateKey" : "externalBot.generateKey"
          )}
        </Button>
        {(bot.url || bot.hasKey) && (
          <Button
            type="button"
            variant="outlined"
            color="secondary"
            size="small"
            disabled={busy}
            onClick={remove}
          >
            {i18n.t("externalBot.remove")}
          </Button>
        )}
      </div>
      <TextField
        select
        label={i18n.t("externalBot.scope")}
        helperText={i18n.t(scopeHelp[bot.scope] || scopeHelp.new)}
        value={bot.scope || "new"}
        onChange={e => saveScope(e.target.value)}
        variant="outlined"
        margin="dense"
        fullWidth
        disabled={busy}
      >
        <MenuItem value="new">{i18n.t("externalBot.scopeNew")}</MenuItem>
        <MenuItem value="waiting">
          {i18n.t("externalBot.scopeWaiting")}
        </MenuItem>
        <MenuItem value="all">{i18n.t("externalBot.scopeAll")}</MenuItem>
      </TextField>
      {key && (
        <>
          <div className={classes.key}>
            <span className={classes.keyText}>{key}</span>
            <Tooltip title={i18n.t("externalBot.copy")}>
              <IconButton
                size="small"
                aria-label={i18n.t("externalBot.copy")}
                onClick={copyKey}
              >
                <FileCopyOutlinedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </div>
          <Typography className={classes.help}>
            {i18n.t("externalBot.keyOnce")}
          </Typography>
        </>
      )}
    </div>
  );
};

export default ExternalBotSettings;
