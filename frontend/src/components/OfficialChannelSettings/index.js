import React, { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { makeStyles } from "@material-ui/core/styles";
import {
  Button,
  IconButton,
  TextField,
  Tooltip,
  Typography
} from "@material-ui/core";
import FileCopyOutlinedIcon from "@material-ui/icons/FileCopyOutlined";
import clsx from "clsx";

import api from "../../services/api";
import toastError from "../../errors/toastError";
import { getBackendURL } from "../../services/config";
import { i18n } from "../../translate/i18n";

// Zap Komunick: Meta account of a connection through the official API
// (docs/PRD.md, RF-036). The token goes in once and never comes back.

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
  number: { marginTop: 8, fontSize: 13 },
  actions: { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 },
  webhook: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
    padding: 8,
    borderRadius: 8,
    border: `1px solid ${theme.komunick.border}`,
    backgroundColor: theme.komunick.subtle
  },
  webhookText: {
    flex: 1,
    fontFamily: "monospace",
    fontSize: 12,
    wordBreak: "break-all"
  }
}));

const EMPTY = {
  configured: false,
  phoneNumberId: null,
  wabaId: null,
  displayPhoneNumber: null,
  verifiedName: null
};

export const officialWebhookUrl = () =>
  `${getBackendURL().replace(/\/+$/, "")}/webhooks/whatsapp-oficial`;

const OfficialChannelSettings = ({ whatsAppId }) => {
  const classes = useStyles();
  const [account, setAccount] = useState(EMPTY);
  const [form, setForm] = useState({
    phoneNumberId: "",
    wabaId: "",
    token: ""
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!whatsAppId) return;
    let alive = true;
    api
      .get(`/whatsapp/${whatsAppId}/official`)
      .then(({ data }) => {
        if (!alive) return;
        setAccount(data);
        setForm({
          phoneNumberId: data.phoneNumberId || "",
          wabaId: data.wabaId || "",
          token: ""
        });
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
          {i18n.t("officialChannel.title")}
        </Typography>
        <Typography className={classes.help}>
          {i18n.t("officialChannel.saveFirst")}
        </Typography>
      </div>
    );
  }

  const change = field => e => setForm({ ...form, [field]: e.target.value });

  // the fields live inside the connection form: Enter saves the Meta
  // account instead of the whole connection
  const onEnter = e => {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.put(`/whatsapp/${whatsAppId}/official`, {
        phoneNumberId: form.phoneNumberId,
        wabaId: form.wabaId,
        ...(form.token ? { token: form.token } : {})
      });
      setAccount(data);
      setForm({ ...form, token: "" });
      toast.success(i18n.t("officialChannel.saved"));
    } catch (err) {
      const reason = err.response?.data?.details?.reason;
      if (
        err.response?.data?.error === "ERR_WHATSAPP_OFFICIAL_META_REFUSED" &&
        reason
      ) {
        toast.error(i18n.t("officialChannel.metaRefused", { reason }));
      } else {
        toastError(err);
      }
    } finally {
      setBusy(false);
    }
  };

  const copyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(officialWebhookUrl());
      toast.success(i18n.t("officialChannel.copied"));
    } catch {
      toast.error(i18n.t("officialChannel.copyFailed"));
    }
  };

  const missing =
    !form.phoneNumberId.trim() ||
    !form.wabaId.trim() ||
    (!account.configured && !form.token.trim());

  return (
    <div className={classes.root}>
      <div className={classes.head}>
        <Typography className={classes.title}>
          {i18n.t("officialChannel.title")}
        </Typography>
        <span
          className={clsx(classes.status, {
            [classes.statusActive]: account.configured
          })}
        >
          {i18n.t(
            account.configured
              ? "officialChannel.statusConfigured"
              : "officialChannel.statusMissing"
          )}
        </span>
      </div>
      <Typography className={classes.help}>
        {i18n.t("officialChannel.help")}
      </Typography>
      {account.configured && (
        <Typography className={classes.number}>
          {i18n.t("officialChannel.number")}:{" "}
          {account.displayPhoneNumber || "-"}
          {account.verifiedName &&
            ` · ${i18n.t("officialChannel.verifiedName")}: ${
              account.verifiedName
            }`}
        </Typography>
      )}
      <TextField
        label={i18n.t("officialChannel.phoneNumberId")}
        value={form.phoneNumberId}
        onChange={change("phoneNumberId")}
        onKeyDown={onEnter}
        inputProps={{ inputMode: "numeric" }}
        variant="outlined"
        margin="dense"
        fullWidth
        disabled={busy}
      />
      <TextField
        label={i18n.t("officialChannel.wabaId")}
        value={form.wabaId}
        onChange={change("wabaId")}
        onKeyDown={onEnter}
        inputProps={{ inputMode: "numeric" }}
        variant="outlined"
        margin="dense"
        fullWidth
        disabled={busy}
      />
      <TextField
        label={i18n.t("officialChannel.token")}
        helperText={i18n.t(
          account.configured
            ? "officialChannel.tokenSaved"
            : "officialChannel.tokenHelp"
        )}
        type="password"
        autoComplete="new-password"
        value={form.token}
        onChange={change("token")}
        onKeyDown={onEnter}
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
          disabled={busy || missing}
          onClick={save}
        >
          {i18n.t("officialChannel.save")}
        </Button>
      </div>
      <Typography className={classes.help}>
        {i18n.t("officialChannel.webhook")}
      </Typography>
      <div className={classes.webhook}>
        <span className={classes.webhookText}>{officialWebhookUrl()}</span>
        <Tooltip title={i18n.t("officialChannel.copy")}>
          <IconButton
            size="small"
            aria-label={i18n.t("officialChannel.copy")}
            onClick={copyWebhook}
          >
            <FileCopyOutlinedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </div>
      <Typography className={classes.help}>
        {i18n.t("officialChannel.webhookHelp")}
      </Typography>
    </div>
  );
};

export default OfficialChannelSettings;
