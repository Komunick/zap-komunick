import React from "react";
import { makeStyles } from "@material-ui/core/styles";
import { Typography } from "@material-ui/core";
import { i18n } from "../../translate/i18n";

// Zap Komunick: why the reply field is closed on the official channel
// (docs/PRD.md, RF-036).

const useStyles = makeStyles(theme => ({
  notice: {
    width: "calc(100% - 16px)",
    margin: "0 8px 8px",
    padding: "8px 12px",
    borderRadius: 8,
    fontSize: 13,
    color: theme.komunick.text,
    border: `1px solid ${theme.komunick.border}`,
    backgroundColor: theme.komunick.tagBackground
  }
}));

const OfficialWindowNotice = () => {
  const classes = useStyles();
  return (
    <Typography role="status" className={classes.notice}>
      {i18n.t("officialChannel.windowClosed")}
    </Typography>
  );
};

export default OfficialWindowNotice;
