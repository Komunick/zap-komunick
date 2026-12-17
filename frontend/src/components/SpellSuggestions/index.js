import React, { useEffect, useState } from "react";
import Button from "@material-ui/core/Button";
import { makeStyles } from "@material-ui/core/styles";

import { i18n } from "../../translate/i18n";
import { bestSuggestions } from "../../helpers/spelling";
import { checkWord } from "../../services/spellchecker";

// The first word waits for the dictionary; the next ones answer at once.
const LOADING_DELAY = 250;

const useStyles = makeStyles(theme => ({
  // over the formatting bar, and hidden with it
  root: {
    position: "absolute",
    bottom: "calc(100% + 6px)",
    left: 0,
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    width: "max-content",
    maxWidth: "min(420px, 58vw)",
    padding: 4,
    borderRadius: 12,
    border: `1px solid ${theme.komunick.composerBorder}`,
    backgroundColor: theme.palette.background.paper,
    boxShadow: theme.shadows[2]
  },
  suggestion: {
    minWidth: 0,
    padding: "3px 10px",
    borderRadius: 8,
    textTransform: "none",
    fontWeight: 600
  },
  note: {
    padding: "3px 10px",
    fontSize: 13,
    color: theme.komunick.textSecondary
  }
}));

// Zap Komunick (RF-042): what to write in place of the misspelled word that is
// selected in the composer. Shows nothing for a word that is right.
const SpellSuggestions = ({ word, onPick }) => {
  const classes = useStyles();
  const [answer, setAnswer] = useState(null);

  useEffect(() => {
    setAnswer(null);
    if (!word) return undefined;
    let active = true;
    const loading = setTimeout(
      () => setAnswer({ note: "spelling.loading" }),
      LOADING_DELAY
    );
    const show = next => {
      clearTimeout(loading);
      if (active) setAnswer(next);
    };
    checkWord(word)
      .then(({ correct, suggestions }) => {
        if (correct) {
          show(null);
          return;
        }
        const best = bestSuggestions(word, suggestions);
        show(best.length ? { best } : { note: "spelling.none" });
      })
      .catch(() => show({ note: "spelling.unavailable" }));
    return () => {
      active = false;
      clearTimeout(loading);
    };
  }, [word]);

  if (!word || !answer) return null;

  return (
    <div
      className={classes.root}
      role="group"
      aria-label={i18n.t("spelling.label", { word })}
      data-testid="spell-suggestions"
    >
      {answer.note ? (
        <span className={classes.note} role="status">
          {i18n.t(answer.note)}
        </span>
      ) : (
        answer.best.map(suggestion => (
          <Button
            key={suggestion}
            size="small"
            color="primary"
            className={classes.suggestion}
            // the text stays selected until the word is replaced
            onMouseDown={event => event.preventDefault()}
            onClick={() => onPick(suggestion)}
          >
            {suggestion}
          </Button>
        ))
      )}
    </div>
  );
};

export default SpellSuggestions;
