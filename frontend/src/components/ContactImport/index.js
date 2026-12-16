import React from "react";

import { makeStyles } from "@material-ui/core/styles";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogActions from "@material-ui/core/DialogActions";
import DialogContent from "@material-ui/core/DialogContent";
import DialogTitle from "@material-ui/core/DialogTitle";
import Typography from "@material-ui/core/Typography";

import api from "../../services/api";
import toastError from "../../errors/toastError";
import { i18n } from "../../translate/i18n";

// Zap Komunick: contacts imported from a spreadsheet (.csv, .xlsx, .xls,
// .ods). The server answers with what happened to each line, shown here so
// the admin knows which lines to fix.

export const CONTACT_IMPORT_ACCEPT = ".csv,.xlsx,.xls,.ods";

export const pickContactSpreadsheet = ({ onStart, onResult, onEnd }) => {
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = CONTACT_IMPORT_ACCEPT;
  fileInput.onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("contacts", file);
    onStart?.();
    try {
      const { data } = await api.post("/contacts/importCsv", formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      onResult(data);
    } catch (err) {
      toastError(err);
    } finally {
      onEnd?.();
    }
  };
  fileInput.click();
};

const useStyles = makeStyles(theme => ({
  counts: { margin: "0 0 12px", paddingLeft: 20 },
  problems: {
    maxHeight: 220,
    overflowY: "auto",
    margin: "4px 0 12px",
    paddingLeft: 20,
    fontSize: 14
  },
  hint: { color: theme.palette.text.secondary, fontSize: 13 }
}));

export const ContactImportDialog = ({ result, onClose }) => {
  const classes = useStyles();
  if (!result) return null;

  const t = (key, options) => i18n.t(`contactImport.${key}`, options);
  const leftOut = result.duplicated + result.invalid + result.failed;

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t("title")}</DialogTitle>
      <DialogContent>
        {result.total === 0 ? (
          <Typography>{t("emptyFile")}</Typography>
        ) : (
          <ul className={classes.counts}>
            <li>{t("created", { count: result.created })}</li>
            {result.duplicated > 0 && (
              <li>{t("duplicated", { count: result.duplicated })}</li>
            )}
            {result.invalid > 0 && (
              <li>{t("invalid", { count: result.invalid })}</li>
            )}
            {result.failed > 0 && (
              <li>{t("failed", { count: result.failed })}</li>
            )}
          </ul>
        )}

        {result.problems.length > 0 && (
          <>
            <Typography variant="subtitle2">{t("problemsTitle")}</Typography>
            <ul className={classes.problems}>
              {result.problems.map(({ line, problem }) => (
                <li key={line}>
                  {t("line", { line })}: {t(`problems.${problem}`)}
                </li>
              ))}
            </ul>
            {leftOut > result.problems.length && (
              <Typography className={classes.hint} paragraph>
                {t("moreProblems", { count: result.problems.length })}
              </Typography>
            )}
          </>
        )}

        <Typography className={classes.hint}>{t("columnsHint")}</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="primary" variant="contained">
          {t("close")}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
