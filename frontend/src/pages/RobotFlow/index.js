import React, { useContext, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";

import { makeStyles } from "@material-ui/core/styles";
import Accordion from "@material-ui/core/Accordion";
import AccordionDetails from "@material-ui/core/AccordionDetails";
import AccordionSummary from "@material-ui/core/AccordionSummary";
import Button from "@material-ui/core/Button";
import CircularProgress from "@material-ui/core/CircularProgress";
import FormControlLabel from "@material-ui/core/FormControlLabel";
import IconButton from "@material-ui/core/IconButton";
import MenuItem from "@material-ui/core/MenuItem";
import Paper from "@material-ui/core/Paper";
import Switch from "@material-ui/core/Switch";
import TextField from "@material-ui/core/TextField";
import Tooltip from "@material-ui/core/Tooltip";
import Typography from "@material-ui/core/Typography";
import AddIcon from "@material-ui/icons/Add";
import ArrowDownwardIcon from "@material-ui/icons/ArrowDownward";
import ArrowUpwardIcon from "@material-ui/icons/ArrowUpward";
import DeleteOutlineIcon from "@material-ui/icons/DeleteOutline";
import ExpandMoreIcon from "@material-ui/icons/ExpandMore";
import { Alert } from "@material-ui/lab";

import MainContainer from "../../components/MainContainer";
import MainHeader from "../../components/MainHeader";
import MainHeaderButtonsWrapper from "../../components/MainHeaderButtonsWrapper";
import Title from "../../components/Title";
import CompanyCredentialSettings from "../../components/CompanyCredentialSettings";
import ConfirmationModal from "../../components/ConfirmationModal";
import api from "../../services/api";
import toastError from "../../errors/toastError";
import { i18n } from "../../translate/i18n";
import { AuthContext } from "../../context/Auth/AuthContext";
import {
  DEFAULT_ROBOT_FLOW_LIMITS,
  ROBOT_FLOW_KINDS,
  changeOptionKind,
  describeIssuePath,
  draftFromFlow,
  moveItem,
  newCase,
  newField,
  newFlow,
  newOption,
  newSubject,
  phrasesFromText,
  removeItem,
  replaceItem,
  subjectOfIssue,
  textFromPhrases
} from "../../helpers/robotFlow";
import { AI_PROVIDER_NAMES, aiKeyProvider } from "../../helpers/aiKeyProvider";

// Zap Komunick (KOM-631): the company builds the flow of the external robot.
// Spec in docs/specs/fluxo-do-robo.md; the rules are on the server.

const t = (key, values) => i18n.t(`robotFlow.${key}`, values);

// KOM-653: the keys of the robot, in the order it tries them, and what the
// page says about the key being typed.
const AI_KEYS = [
  ["robotOpenAiKey", "robot-openai-key-field", "robotFlow.ai.key"],
  ["robotAiKey2", "robot-ai-key-2-field", "robotFlow.ai.key2"],
  ["robotAiKey3", "robot-ai-key-3-field", "robotFlow.ai.key3"]
];
const recognizeAiKey = value => {
  const provider = aiKeyProvider(value);
  return provider
    ? {
        ok: true,
        text: t("ai.recognized", { provider: AI_PROVIDER_NAMES[provider] })
      }
    : { ok: false, text: t("ai.unknown") };
};

const useStyles = makeStyles(theme => ({
  content: {
    flex: 1,
    overflowY: "auto",
    padding: theme.spacing(1),
    ...theme.scrollbarStyles
  },
  block: {
    padding: theme.spacing(2),
    marginBottom: theme.spacing(2)
  },
  note: {
    marginBottom: theme.spacing(2)
  },
  row: {
    display: "flex",
    flexWrap: "wrap",
    gap: theme.spacing(2),
    "& > *": { flex: "1 1 240px" }
  },
  item: {
    padding: theme.spacing(2),
    marginTop: theme.spacing(2)
  },
  itemHeader: {
    display: "flex",
    alignItems: "center",
    marginBottom: theme.spacing(1)
  },
  itemTitle: {
    flex: 1,
    fontWeight: 600
  },
  details: {
    display: "block"
  },
  summary: {
    display: "flex",
    alignItems: "center",
    width: "100%",
    gap: theme.spacing(1)
  },
  summaryTitle: {
    flex: 1,
    fontWeight: 600
  },
  add: {
    marginTop: theme.spacing(2)
  },
  privacy: {
    color: theme.palette.text.secondary,
    marginTop: theme.spacing(2)
  },
  help: {
    color: theme.palette.text.secondary,
    marginBottom: theme.spacing(1)
  },
  aiKey: {
    marginTop: theme.spacing(2)
  }
}));

// each box gets an id, so its label reaches the field for screen readers
let lastFieldId = 0;
const useFieldId = () => {
  const id = useRef(null);
  if (id.current === null) {
    lastFieldId += 1;
    id.current = `robot-flow-field-${lastFieldId}`;
  }
  return id.current;
};

/** Text box that shows how much of the limit is used. */
const Text = ({ label, value, onChange, max, help, multiline, rows }) => {
  const id = useFieldId();
  return (
    <TextField
      id={id}
      fullWidth
      variant="outlined"
      margin="dense"
      label={label}
      value={value || ""}
      onChange={e => onChange(e.target.value)}
      multiline={!!multiline}
      minRows={multiline ? rows || 2 : undefined}
      inputProps={max ? { maxLength: max } : undefined}
      helperText={
        max && !multiline
          ? `${help ? `${help} ` : ""}${(value || "").length}/${max}`
          : help
      }
    />
  );
};

const Phrases = ({ value, onChange }) => (
  <Text
    label={t("fields.frases")}
    help={t("phrasesHelp")}
    value={textFromPhrases(value)}
    onChange={text => onChange(phrasesFromText(text))}
    multiline
  />
);

/** Up, down and remove of an item of a list. */
const ItemActions = ({ index, total, onMove, onRemove, canRemove = true }) => (
  <>
    <Tooltip title={t("moveUp")}>
      <span>
        <IconButton
          size="small"
          aria-label={t("moveUp")}
          disabled={index === 0}
          onClick={e => {
            e.stopPropagation();
            onMove(-1);
          }}
        >
          <ArrowUpwardIcon fontSize="small" />
        </IconButton>
      </span>
    </Tooltip>
    <Tooltip title={t("moveDown")}>
      <span>
        <IconButton
          size="small"
          aria-label={t("moveDown")}
          disabled={index === total - 1}
          onClick={e => {
            e.stopPropagation();
            onMove(1);
          }}
        >
          <ArrowDownwardIcon fontSize="small" />
        </IconButton>
      </span>
    </Tooltip>
    <Tooltip title={t("remove")}>
      <span>
        <IconButton
          size="small"
          aria-label={t("remove")}
          disabled={!canRemove}
          onClick={e => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <DeleteOutlineIcon fontSize="small" />
        </IconButton>
      </span>
    </Tooltip>
  </>
);

const FormatSelect = ({ value, onChange, formats }) => {
  const id = useFieldId();
  return (
    <TextField
      id={id}
      select
      fullWidth
      variant="outlined"
      margin="dense"
      label={t("fields.formato")}
      value={value || "texto"}
      onChange={e => onChange(e.target.value)}
    >
      {formats.map(format => (
        <MenuItem key={format} value={format}>
          {t(`formats.${format}`)}
        </MenuItem>
      ))}
    </TextField>
  );
};

const OptionEditor = ({ option, onChange, limits, formats, classes }) => {
  const kindId = useFieldId();
  const set = changes => onChange({ ...option, ...changes });
  const cases = option.casos || [];
  const fields = option.dados || [];

  return (
    <>
      <div className={classes.row}>
        <Text
          label={t("fields.titulo")}
          value={option.titulo}
          max={limits.title}
          onChange={titulo => set({ titulo })}
        />
        <Text
          label={t("fields.descricao")}
          value={option.descricao}
          max={limits.description}
          onChange={descricao => set({ descricao })}
        />
        <TextField
          id={kindId}
          select
          fullWidth
          variant="outlined"
          margin="dense"
          label={t("fields.molde")}
          value={option.molde}
          helperText={t(`kindHelp.${option.molde}`)}
          onChange={e => onChange(changeOptionKind(option, e.target.value))}
        >
          {ROBOT_FLOW_KINDS.map(kind => (
            <MenuItem key={kind} value={kind}>
              {t(`kinds.${kind}`)}
            </MenuItem>
          ))}
        </TextField>
      </div>

      {option.molde === "resposta" && (
        <>
          <Text
            label={t("answerText")}
            help={t("answerHelp", { max: limits.paragraphs })}
            value={option.texto}
            max={limits.text}
            onChange={texto => set({ texto })}
            multiline
            rows={3}
          />
          <FormControlLabel
            control={
              <Switch
                color="primary"
                checked={!!option.tomSobrio}
                onChange={e => set({ tomSobrio: e.target.checked })}
              />
            }
            label={t("sober")}
          />
        </>
      )}

      {option.molde === "caso" && (
        <>
          <Text
            label={t("caseQuestion")}
            value={option.pergunta}
            max={limits.text}
            onChange={pergunta => set({ pergunta })}
            multiline
          />
          {cases.map((item, i) => {
            const setCase = changes =>
              set({ casos: replaceItem(cases, i, { ...item, ...changes }) });
            return (
              // eslint-disable-next-line react/no-array-index-key
              <Paper key={i} variant="outlined" className={classes.item}>
                <div className={classes.itemHeader}>
                  <Typography className={classes.itemTitle}>
                    {t("parts.case", { number: i + 1 })}
                  </Typography>
                  <ItemActions
                    index={i}
                    total={cases.length}
                    canRemove={cases.length > 1}
                    onMove={step => set({ casos: moveItem(cases, i, step) })}
                    onRemove={() => set({ casos: removeItem(cases, i) })}
                  />
                </div>
                <div className={classes.row}>
                  <Text
                    label={t("fields.titulo")}
                    value={item.titulo}
                    max={limits.title}
                    onChange={titulo => setCase({ titulo })}
                  />
                  <Text
                    label={t("fields.descricao")}
                    value={item.descricao}
                    max={limits.description}
                    onChange={descricao => setCase({ descricao })}
                  />
                </div>
                <Text
                  label={t("caseText")}
                  value={item.texto}
                  max={limits.text}
                  onChange={texto => setCase({ texto })}
                  multiline
                  rows={3}
                />
              </Paper>
            );
          })}
          <Button
            className={classes.add}
            size="small"
            startIcon={<AddIcon />}
            disabled={cases.length >= limits.cases}
            onClick={() => set({ casos: [...cases, newCase()] })}
          >
            {t("addCase")}
          </Button>
        </>
      )}

      {option.molde === "pedido" && (
        <>
          <div className={classes.row}>
            <Text
              label={t("requestText")}
              help={t("requestHelp")}
              value={option.pedido}
              max={limits.request}
              onChange={pedido => set({ pedido })}
            />
            <Text
              label={t("fields.aviso")}
              help={t("warningHelp")}
              value={option.aviso}
              max={limits.warning}
              onChange={aviso => set({ aviso })}
            />
          </div>
          <Typography variant="body2" className={classes.help}>
            {t("dataHelp", { max: limits.fields })}
          </Typography>
          {fields.map((field, i) => {
            const setField = changes =>
              set({ dados: replaceItem(fields, i, { ...field, ...changes }) });
            return (
              // eslint-disable-next-line react/no-array-index-key
              <Paper key={i} variant="outlined" className={classes.item}>
                <div className={classes.itemHeader}>
                  <Typography className={classes.itemTitle}>
                    {t("parts.field", { number: i + 1 })}
                  </Typography>
                  <ItemActions
                    index={i}
                    total={fields.length}
                    onMove={step => set({ dados: moveItem(fields, i, step) })}
                    onRemove={() => set({ dados: removeItem(fields, i) })}
                  />
                </div>
                <div className={classes.row}>
                  <Text
                    label={t("fieldQuestion")}
                    value={field.pergunta}
                    max={limits.text}
                    onChange={pergunta => setField({ pergunta })}
                    multiline
                    rows={1}
                  />
                  <Text
                    label={t("fields.rotulo")}
                    value={field.rotulo}
                    max={limits.label}
                    onChange={rotulo => setField({ rotulo })}
                  />
                  <FormatSelect
                    value={field.formato}
                    formats={formats}
                    onChange={formato => setField({ formato })}
                  />
                </div>
              </Paper>
            );
          })}
          <Button
            className={classes.add}
            size="small"
            startIcon={<AddIcon />}
            disabled={fields.length >= limits.fields}
            onClick={() => set({ dados: [...fields, newField()] })}
          >
            {t("addField")}
          </Button>
        </>
      )}

      <Phrases value={option.frases} onChange={frases => set({ frases })} />
    </>
  );
};

const SubjectEditor = ({
  subject,
  onChange,
  sectors,
  limits,
  formats,
  classes
}) => {
  const sectorId = useFieldId();
  const set = changes => onChange({ ...subject, ...changes });
  const options = subject.opcoes || [];

  return (
    <>
      <div className={classes.row}>
        <Text
          label={t("fields.titulo")}
          value={subject.titulo}
          max={limits.title}
          onChange={titulo => set({ titulo })}
        />
        <Text
          label={t("fields.descricao")}
          value={subject.descricao}
          max={limits.description}
          onChange={descricao => set({ descricao })}
        />
        <TextField
          id={sectorId}
          select
          fullWidth
          variant="outlined"
          margin="dense"
          label={t("fields.setor")}
          value={subject.setor || ""}
          onChange={e => set({ setor: e.target.value })}
        >
          {/* a sector that was renamed or removed still shows, to be changed */}
          {subject.setor &&
            !sectors.some(sector => sector.name === subject.setor) && (
              <MenuItem value={subject.setor}>{subject.setor}</MenuItem>
            )}
          {sectors.map(sector => (
            <MenuItem key={sector.id} value={sector.name}>
              {sector.name}
            </MenuItem>
          ))}
        </TextField>
      </div>
      <Text
        label={t("subjectQuestion")}
        help={t("subjectQuestionHelp")}
        value={subject.pergunta}
        max={limits.text}
        onChange={pergunta => set({ pergunta })}
        multiline
        rows={1}
      />
      <Phrases value={subject.frases} onChange={frases => set({ frases })} />

      <Typography variant="body2" className={classes.help}>
        {t("optionsHelp", { max: limits.options })}
      </Typography>
      {options.map((option, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <Paper key={i} variant="outlined" className={classes.item}>
          <div className={classes.itemHeader}>
            <Typography className={classes.itemTitle}>
              {t("parts.option", { number: i + 1 })}
              {option.titulo ? `: ${option.titulo}` : ""}
            </Typography>
            <ItemActions
              index={i}
              total={options.length}
              canRemove={options.length > 1}
              onMove={step => set({ opcoes: moveItem(options, i, step) })}
              onRemove={() => set({ opcoes: removeItem(options, i) })}
            />
          </div>
          <OptionEditor
            option={option}
            limits={limits}
            formats={formats}
            classes={classes}
            onChange={next => set({ opcoes: replaceItem(options, i, next) })}
          />
        </Paper>
      ))}
      <Button
        className={classes.add}
        size="small"
        startIcon={<AddIcon />}
        disabled={options.length >= limits.options}
        onClick={() => set({ opcoes: [...options, newOption("resposta")] })}
      >
        {t("addOption")}
      </Button>
    </>
  );
};

/** "Assunto 1, Opção 2, Título: falta preencher" */
const issueText = issue => {
  const where = describeIssuePath(issue.path)
    .map(step => {
      if (step.part) return t(`parts.${step.part}`, { number: step.number });
      if (step.list) return t(`lists.${step.list}`);
      return t(`fields.${step.field}`);
    })
    .join(", ");
  const why = t(`reasons.${issue.reason}`);
  return where ? `${where}: ${why}` : why;
};

const RobotFlow = () => {
  const classes = useStyles();
  const defaultSectorId = useFieldId();
  const { user } = useContext(AuthContext);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState(null);
  const [stored, setStored] = useState(false);
  const [sectors, setSectors] = useState([]);
  const [limits, setLimits] = useState(DEFAULT_ROBOT_FLOW_LIMITS);
  const [formats, setFormats] = useState(["texto"]);
  const [issue, setIssue] = useState(null);
  const [expanded, setExpanded] = useState(0);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const isAdmin = user.profile === "admin";

  const apply = data => {
    const names = data.sectors || [];
    setSectors(names);
    setLimits({ ...DEFAULT_ROBOT_FLOW_LIMITS, ...(data.limits || {}) });
    setFormats(data.formats?.length ? data.formats : ["texto"]);
    setStored(!!data.flow);
    setDraft(
      data.flow ? draftFromFlow(data.flow) : newFlow(names[0]?.name || "")
    );
    setIssue(null);
  };

  useEffect(() => {
    if (!isAdmin) return undefined;
    let active = true;
    (async () => {
      try {
        const { data } = await api.get("/robot-flow");
        if (active) apply(data);
      } catch (err) {
        if (active) toastError(err);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const send = async (flow, message) => {
    setSaving(true);
    setIssue(null);
    try {
      const { data } = await api.put("/robot-flow", { flow });
      apply(data);
      toast.success(message);
    } catch (err) {
      const refused = err?.response?.data;
      if (refused?.error === "ERR_ROBOT_FLOW_INVALID" && refused.reason) {
        setIssue({ path: refused.path || "", reason: refused.reason });
        const subject = subjectOfIssue(refused.path);
        if (subject !== null) setExpanded(subject);
      } else {
        toastError(err);
      }
    } finally {
      setSaving(false);
    }
  };

  if (!isAdmin) {
    return (
      <MainContainer>
        <Alert severity="warning">{t("onlyAdmin")}</Alert>
      </MainContainer>
    );
  }

  const subjects = draft?.assuntos || [];
  const setSubjects = assuntos => setDraft({ ...draft, assuntos });
  const identifier = draft?.identificador;

  return (
    <MainContainer>
      <ConfirmationModal
        title={t("removeTitle")}
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => send(null, t("removed"))}
      >
        {t("removeMessage")}
      </ConfirmationModal>
      <MainHeader>
        <Title>{t("title")}</Title>
        <MainHeaderButtonsWrapper>
          {stored && (
            <Button
              variant="outlined"
              disabled={saving || loading}
              onClick={() => setConfirmRemove(true)}
            >
              {t("removeFlow")}
            </Button>
          )}
          <Button
            variant="contained"
            color="primary"
            disabled={saving || loading || !draft || !sectors.length}
            onClick={() => send(draft, t("saved"))}
          >
            {saving ? t("saving") : t("save")}
          </Button>
        </MainHeaderButtonsWrapper>
      </MainHeader>

      <div className={classes.content}>
        {/* CssBaseline is outside the theme: text out of a Paper sets its ink */}
        <Typography
          variant="body2"
          color="textSecondary"
          className={classes.note}
        >
          {t("intro")}
        </Typography>
        <Paper variant="outlined" className={classes.block}>
          <Typography variant="subtitle1" gutterBottom>
            {t("ai.title")}
          </Typography>
          <Typography variant="body2" className={classes.help}>
            {t("ai.help")}
          </Typography>
          {AI_KEYS.map(([credentialKey, fieldId, label]) => (
            <div key={credentialKey} className={classes.aiKey}>
              <CompanyCredentialSettings
                credentialKey={credentialKey}
                fieldId={fieldId}
                label={label}
                removeWarning="robotFlow.ai.removeWarning"
                recognize={recognizeAiKey}
              />
            </div>
          ))}
          <Typography variant="body2" className={classes.privacy}>
            {t("ai.order")}
          </Typography>
          <Typography variant="body2" className={classes.privacy}>
            {t("ai.privacy")}
          </Typography>
        </Paper>
        {loading && <CircularProgress size={24} />}
        {!loading && !sectors.length && (
          <Alert severity="warning" className={classes.note}>
            {t("noSectors")}
          </Alert>
        )}
        {!loading && draft && !stored && (
          <Alert severity="info" className={classes.note}>
            {t("notSaved")}
          </Alert>
        )}
        {issue && (
          <Alert severity="error" className={classes.note}>
            {t("refused")} {issueText(issue)}
          </Alert>
        )}

        {!loading && draft && (
          <>
            <Paper variant="outlined" className={classes.block}>
              <Typography variant="subtitle1" gutterBottom>
                {t("before")}
              </Typography>
              <FormControlLabel
                control={
                  <Switch
                    color="primary"
                    checked={!!identifier}
                    onChange={e => {
                      const { identificador, ...rest } = draft;
                      setDraft(
                        e.target.checked
                          ? {
                              ...rest,
                              identificador: { rotulo: "", formato: "cpf_cnpj" }
                            }
                          : rest
                      );
                    }}
                  />
                }
                label={t("askId")}
              />
              <div className={classes.row}>
                {identifier && (
                  <Text
                    label={t("fields.rotulo")}
                    help={t("idHelp")}
                    value={identifier.rotulo}
                    max={limits.label}
                    onChange={rotulo =>
                      setDraft({
                        ...draft,
                        identificador: { ...identifier, rotulo }
                      })
                    }
                  />
                )}
                {identifier && (
                  <FormatSelect
                    value={identifier.formato}
                    formats={formats}
                    onChange={formato =>
                      setDraft({
                        ...draft,
                        identificador: { ...identifier, formato }
                      })
                    }
                  />
                )}
                <TextField
                  id={defaultSectorId}
                  select
                  fullWidth
                  variant="outlined"
                  margin="dense"
                  label={t("fields.setorPadrao")}
                  helperText={t("defaultSectorHelp")}
                  value={draft.setorPadrao || ""}
                  onChange={e =>
                    setDraft({ ...draft, setorPadrao: e.target.value })
                  }
                >
                  <MenuItem value="">{t("defaultSectorNone")}</MenuItem>
                  {sectors.map(sector => (
                    <MenuItem key={sector.id} value={sector.name}>
                      {sector.name}
                    </MenuItem>
                  ))}
                </TextField>
              </div>
            </Paper>

            <Typography variant="subtitle1" color="textPrimary">
              {t("mainMenu")}
            </Typography>
            <Typography variant="body2" className={classes.help}>
              {t("mainMenuHelp", { max: limits.subjects })}
            </Typography>
            {subjects.map((subject, i) => (
              <Accordion
                // eslint-disable-next-line react/no-array-index-key
                key={i}
                expanded={expanded === i}
                onChange={(_, open) => setExpanded(open ? i : null)}
                TransitionProps={{ unmountOnExit: true }}
              >
                <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                  <div className={classes.summary}>
                    <Typography className={classes.summaryTitle}>
                      {t("parts.subject", { number: i + 1 })}
                      {subject.titulo ? `: ${subject.titulo}` : ""}
                    </Typography>
                    <Typography variant="body2" color="textSecondary">
                      {t("optionsCount", {
                        count: (subject.opcoes || []).length
                      })}
                    </Typography>
                    <ItemActions
                      index={i}
                      total={subjects.length}
                      canRemove={subjects.length > 1}
                      onMove={step => {
                        setSubjects(moveItem(subjects, i, step));
                        setExpanded(null);
                      }}
                      onRemove={() => {
                        setSubjects(removeItem(subjects, i));
                        setExpanded(null);
                      }}
                    />
                  </div>
                </AccordionSummary>
                <AccordionDetails className={classes.details}>
                  <SubjectEditor
                    subject={subject}
                    sectors={sectors}
                    limits={limits}
                    formats={formats}
                    classes={classes}
                    onChange={next =>
                      setSubjects(replaceItem(subjects, i, next))
                    }
                  />
                </AccordionDetails>
              </Accordion>
            ))}
            <Button
              className={classes.add}
              variant="outlined"
              startIcon={<AddIcon />}
              disabled={subjects.length >= limits.subjects}
              onClick={() => {
                setSubjects([...subjects, newSubject(sectors[0]?.name || "")]);
                setExpanded(subjects.length);
              }}
            >
              {t("addSubject")}
            </Button>
          </>
        )}
      </div>
    </MainContainer>
  );
};

export default RobotFlow;
