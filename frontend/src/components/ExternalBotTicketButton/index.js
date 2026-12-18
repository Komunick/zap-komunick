import React, { useEffect, useState } from "react";
import { toast } from "react-toastify";
import { IconButton, Tooltip } from "@material-ui/core";
import AndroidIcon from "@material-ui/icons/Android";

import api from "../../services/api";
import toastError from "../../errors/toastError";
import { i18n } from "../../translate/i18n";

// Zap Komunick: the attendant hands an accepted ticket to the external robot
// and takes it back (docs/PRD.md, RF-037, KOM-540). The ticket stays with the
// attendant; the mark comes back through the ticket update event.
const ExternalBotTicketButton = ({ ticket }) => {
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setAvailable(false);
    api
      .get(`/tickets/${ticket.id}/external-bot`)
      .then(({ data }) => {
        if (alive) setAvailable(!!data.available);
      })
      // without the answer the button just does not show
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [ticket.id]);

  if (!available) return null;

  const withRobot = !!ticket.externalBot;
  const label = i18n.t(
    withRobot ? "externalBot.takeBack" : "externalBot.handOver"
  );

  const handleClick = async () => {
    setBusy(true);
    try {
      if (withRobot) {
        await api.delete(`/tickets/${ticket.id}/external-bot`);
        toast.success(i18n.t("externalBot.takenBack"));
      } else {
        await api.post(`/tickets/${ticket.id}/external-bot`);
        toast.success(i18n.t("externalBot.handedOver"));
      }
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Tooltip title={label}>
      <span>
        <IconButton
          aria-label={label}
          aria-pressed={withRobot}
          color={withRobot ? "primary" : "default"}
          disabled={busy}
          onClick={handleClick}
        >
          <AndroidIcon />
        </IconButton>
      </span>
    </Tooltip>
  );
};

export default ExternalBotTicketButton;
