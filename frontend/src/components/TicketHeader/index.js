import React from "react";

import { Card } from "@material-ui/core";
import { makeStyles } from "@material-ui/core/styles";
import TicketHeaderSkeleton from "../TicketHeaderSkeleton";

const useStyles = makeStyles(theme => ({
  ticketHeader: {
    display: "flex",
    flex: "none",
    borderBottom: "1px solid rgba(0, 0, 0, 0.12)",
    // Zap Komunick: the name of the client gives way to the buttons, which
    // were cut on a window of about 1024 px. On a phone there is no room for
    // both, and the name stays.
    [theme.breakpoints.up("sm")]: {
      "& .MuiCardHeader-root, & .MuiCardHeader-content": { minWidth: 0 }
    }
  }
}));

const TicketHeader = ({ loading, children }) => {
  const classes = useStyles();

  return (
    <>
      {loading ? (
        <TicketHeaderSkeleton />
      ) : (
        <Card square className={classes.ticketHeader}>
          {children}
        </Card>
      )}
    </>
  );
};

export default TicketHeader;
