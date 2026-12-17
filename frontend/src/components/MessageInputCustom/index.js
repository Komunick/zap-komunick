import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useContext,
  useMemo,
  useRef
} from "react";
import withWidth, { isWidthUp } from "@material-ui/core/withWidth";
import "emoji-mart/css/emoji-mart.css";
import { Picker } from "emoji-mart";
import MicRecorder from "mic-recorder-to-mp3";
import clsx from "clsx";

import {
  Code,
  FormatListNumbered,
  FormatListBulleted,
  FormatQuote
} from "@material-ui/icons";

import { makeStyles } from "@material-ui/core/styles";
import Paper from "@material-ui/core/Paper";
import InputBase from "@material-ui/core/InputBase";
import CircularProgress from "@material-ui/core/CircularProgress";
import { green } from "@material-ui/core/colors";
import AttachFileIcon from "@material-ui/icons/AttachFile";
import IconButton from "@material-ui/core/IconButton";
import MoodIcon from "@material-ui/icons/Mood";
import SendIcon from "@material-ui/icons/Send";
import CancelIcon from "@material-ui/icons/Cancel";
import ClearIcon from "@material-ui/icons/Clear";
import MicIcon from "@material-ui/icons/Mic";
import CheckCircleOutlineIcon from "@material-ui/icons/CheckCircleOutline";
import HighlightOffIcon from "@material-ui/icons/HighlightOff";
import CameraAltIcon from "@material-ui/icons/CameraAlt";
import {
  FormControlLabel,
  Switch,
  Tooltip,
  InputAdornment,
  Typography,
  Popper
} from "@material-ui/core";
import Autocomplete from "@material-ui/lab/Autocomplete";
import { isString, isEmpty, isObject, has } from "lodash";

import { i18n } from "../../translate/i18n";
import api from "../../services/api";
import RecordingTimer from "./RecordingTimer";
import { ReplyMessageContext } from "../../context/ReplyingMessage/ReplyingMessageContext";
import { AuthContext } from "../../context/Auth/AuthContext";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import toastError from "../../errors/toastError";
import { EditMessageContext } from "../../context/EditingMessage/EditingMessageContext";

import useQuickMessages from "../../hooks/useQuickMessages";

import LinearWithValueLabel from "./ProgressBarCustom";
import WhatsMarked from "react-whatsmarked";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faLock, faSignature } from "@fortawesome/free-solid-svg-icons";
import { isMobile } from "../../helpers/isMobile";
import { SocketContext } from "../../context/Socket/SocketContext";
import { toast } from "react-toastify";
import { selectAttachments } from "../../helpers/attachmentSelection";
import { sendMediasInOrder } from "../../helpers/mediaUpload";
import TicketAssistant from "../TicketAssistant";
import MediaSendPreview from "../MediaSendPreview";
import IntegratedAssistant from "../IntegratedAssistant";
import useTicketDraft from "../../hooks/useTicketDraft";
import useOfficialWindow from "../../hooks/useOfficialWindow";
import OfficialWindowNotice from "../OfficialWindowNotice";
import SpellSuggestions from "../SpellSuggestions";
import { selectedWord } from "../../helpers/spelling";

const Mp3Recorder = new MicRecorder({ bitRate: 128 });

// The bar of the files that wait to be sent: icon buttons of 48 px plus its
// own padding.
const VIEW_MEDIA_BAR_HEIGHT = 68;

const useStyles = makeStyles(theme => ({
  mainWrapper: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    paddingTop: 8,
    backgroundColor: theme.komunick.chatBackground
  },

  newMessageBox: {
    display: "flex",
    alignItems: "center",
    // Zap Komunick: the composer is a rounded bar in its own tone over the
    // conversation background, apart from the rest of the screen
    margin: "0 12px 10px",
    width: "calc(100% - 24px)",
    padding: "4px 6px",
    borderRadius: 26,
    border: `1px solid ${theme.komunick.composerBorder}`,
    backgroundColor: theme.komunick.composer,
    boxShadow: theme.komunick.composerShadow,
    "&:focus-within": {
      borderColor: theme.komunick.accent
    }
  },

  messageInputWrapper: {
    padding: "6px 4px",
    marginRight: 4,
    display: "flex",
    flex: 1
  },

  messageInput: {
    paddingLeft: 10,
    flex: 1,
    border: "none"
  },

  cameraIcon: {
    color: "grey"
  },

  sendMessageIcons: {
    color: "grey"
  },

  uploadInput: {
    display: "none"
  },

  // Zap Komunick: the composer while files wait to be sent. On a low window
  // (browser zoomed in, phone lying down) it may be given less height than the
  // preview would like: the preview shrinks (components/MediaSendPreview), and
  // the bar with the name of the file, cancel and send keeps its full height
  // (`flex: none`) at the bottom. If even the smallest preview does not fit,
  // the preview scrolls inside itself, above the bar. The composer itself only
  // scrolls in the odd case of a bar taller than the room there is (a very
  // long file name on several lines).
  viewMediaInputWrapper: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: "0 1 auto",
    // the bar plus the 1 px border above it (everything is border-box)
    minHeight: VIEW_MEDIA_BAR_HEIGHT + 1,
    overflowY: "auto",
    backgroundColor: theme.komunick.composer,
    color: theme.komunick.text,
    borderTop: `1px solid ${theme.komunick.composerBorder}`
  },

  viewMediaBar: {
    display: "flex",
    flex: "none",
    minHeight: VIEW_MEDIA_BAR_HEIGHT,
    boxSizing: "border-box",
    padding: "10px 13px",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
    backgroundColor: theme.komunick.composer
  },

  viewMediaName: {
    minWidth: 0,
    overflowWrap: "anywhere"
  },

  viewMediaIcons: {
    color: theme.komunick.textSecondary
  },

  emojiBox: {
    position: "absolute",
    bottom: 63,
    width: 40,
    borderTop: "1px solid #e8e8e8"
  },

  circleLoading: {
    color: green[500],
    opacity: "70%",
    position: "absolute",
    top: "20%",
    left: "50%",
    marginLeft: -12
  },

  audioLoading: {
    color: green[500],
    opacity: "70%"
  },

  recorderWrapper: {
    display: "flex",
    alignItems: "center",
    alignContent: "middle"
  },

  cancelAudioIcon: {
    color: "red"
  },

  sendAudioIcon: {
    color: "green"
  },

  replyginMsgWrapper: {
    display: "flex",
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 8,
    paddingLeft: 73,
    paddingRight: 7
  },

  replyginMsgContainer: {
    flex: 1,
    marginRight: 5,
    overflowY: "hidden",
    backgroundColor: "rgba(0, 0, 0, 0.05)",
    borderRadius: "7.5px",
    display: "flex",
    position: "relative"
  },

  replyginMsgBody: {
    padding: 10,
    height: "auto",
    display: "block",
    whiteSpace: "pre-wrap",
    overflow: "hidden"
  },

  replyginContactMsgSideColor: {
    flex: "none",
    width: "4px",
    backgroundColor: "#35cd96"
  },

  replyginSelfMsgSideColor: {
    flex: "none",
    width: "4px",
    backgroundColor: "#6bcbef"
  },

  messageContactName: {
    display: "flex",
    color: "#6bcbef",
    fontWeight: 500
  },

  iconSwitch: {
    color: props => (props.value ? theme.palette.primary.main : "gray"),
    width: 48,
    height: 48,
    "&.Mui-disabled": {
      color: props =>
        props.value ? theme.palette.primary.main : theme.palette.text.disabled
    }
  },

  formatMenu: {
    backgroundColor: theme.palette.background.paper,
    color: theme.palette.text.primary,
    borderRadius: 30,
    boxShadow: theme.shadows[2],
    padding: "4px 8px",
    display: "flex",
    alignItems: "center"
  }
}));

const EmojiOptions = props => {
  const { disabled, showEmoji, setShowEmoji, handleAddEmoji } = props;
  const classes = useStyles();
  return (
    <>
      <IconButton
        aria-label="emojiPicker"
        component="span"
        disabled={disabled}
        onClick={e => setShowEmoji(prevState => !prevState)}
      >
        <MoodIcon className={classes.sendMessageIcons} />
      </IconButton>
      {showEmoji ? (
        <div className={classes.emojiBox}>
          <Picker
            perLine={16}
            showPreview={false}
            showSkinTones={false}
            onSelect={handleAddEmoji}
          />
        </div>
      ) : null}
    </>
  );
};

const SignSwitch = props => {
  const { setSignMessage, signMessage } = props;
  const classes = useStyles({ signMessage });

  return (
    <IconButton
      onClick={() => setSignMessage(!signMessage)}
      className={classes.signatureIcon}
    >
      <FontAwesomeIcon icon={faSignature} />
    </IconButton>
  );
};

const IconSwitch = props => {
  const { setter, value, icon, tooltip, disabled } = props;
  const classes = useStyles({ value });

  return (
    <Tooltip title={tooltip}>
      <span>
        <IconButton
          aria-label={tooltip}
          aria-pressed={value}
          disabled={disabled}
          onClick={() => setter(!value)}
          className={classes.iconSwitch}
        >
          <FontAwesomeIcon icon={icon} />
        </IconButton>
      </span>
    </Tooltip>
  );
};

const FileInput = props => {
  const { handleChangeMedias, disableOption } = props;
  const classes = useStyles();
  return (
    <>
      <input
        multiple
        type="file"
        id="upload-button"
        disabled={disableOption}
        className={classes.uploadInput}
        onChange={handleChangeMedias}
      />
      <label htmlFor="upload-button">
        <IconButton
          aria-label="upload"
          component="span"
          disabled={disableOption}
        >
          <AttachFileIcon className={classes.sendMessageIcons} />
        </IconButton>
      </label>
    </>
  );
};

const ActionButtons = props => {
  const {
    inputMessage,
    loading,
    recording,
    ticketStatus,
    handleSendMessage,
    handleCancelAudio,
    handleUploadAudio,
    handleStartRecording,
    disableOption
  } = props;
  const classes = useStyles();
  if (inputMessage) {
    return (
      <IconButton
        aria-label="sendMessage"
        component="span"
        onClick={handleSendMessage}
        disabled={disableOption}
      >
        <SendIcon className={classes.sendMessageIcons} />
      </IconButton>
    );
  } else if (recording) {
    return (
      <div className={classes.recorderWrapper}>
        <IconButton
          aria-label="cancelRecording"
          component="span"
          fontSize="large"
          disabled={disableOption}
          onClick={handleCancelAudio}
        >
          <HighlightOffIcon className={classes.cancelAudioIcon} />
        </IconButton>
        {loading ? (
          <div>
            <CircularProgress className={classes.audioLoading} />
          </div>
        ) : (
          <RecordingTimer />
        )}

        <IconButton
          aria-label="sendRecordedAudio"
          component="span"
          onClick={handleUploadAudio}
          disabled={disableOption}
        >
          <CheckCircleOutlineIcon className={classes.sendAudioIcon} />
        </IconButton>
      </div>
    );
  } else {
    return (
      <IconButton
        aria-label="showRecorder"
        component="span"
        disabled={disableOption}
        onClick={handleStartRecording}
      >
        <MicIcon className={classes.sendMessageIcons} />
      </IconButton>
    );
  }
};

function UpwardPopper(props) {
  return (
    <Popper
      {...props}
      placement="top-start" // force always upwards
      modifiers={{
        flip: { enabled: false }, // disable flipping
        preventOverflow: { enabled: false } // disable overflow adjustment
      }}
    />
  );
}

const CustomInput = props => {
  const {
    loading,
    inputRef,
    ticketStatus,
    inputMessage,
    setInputMessage,
    handleSendMessage,
    handleInputPaste,
    handleChangeMedias,
    handlePresenceUpdate,
    disableOption,
    waitingAccept
  } = props;
  const classes = useStyles();
  const [quickMessages, setQuickMessages] = useState([]);
  const [options, setOptions] = useState([]);
  const [popupOpen, setPopupOpen] = useState(false);
  // Zap Komunick (RF-043): the selected word, for the spelling suggestions
  const [spelling, setSpelling] = useState(null);

  const { user } = useContext(AuthContext);

  const { list: listQuickMessages } = useQuickMessages();

  useEffect(() => {
    const handleClickAway = event => {
      const menu = document.getElementById("format-menu");
      if (menu && !menu.contains(event.target)) {
        menu.style.display = "none";
      }
    };
    document.addEventListener("mousedown", handleClickAway);
    return () => document.removeEventListener("mousedown", handleClickAway);
  }, []);

  useEffect(() => {
    async function fetchData() {
      const messages = await listQuickMessages();
      const options = messages.map(m => {
        let truncatedMessage = m.message;
        if (isString(truncatedMessage) && truncatedMessage.length > 35) {
          truncatedMessage = m.message.substring(0, 35) + "...";
        }
        return {
          value: m.message,
          label: `/${m.shortcode} - ${truncatedMessage}`
        };
      });
      setQuickMessages(options);
    }
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (
      isString(inputMessage) &&
      !isEmpty(inputMessage) &&
      inputMessage.length
    ) {
      const firstWord = inputMessage.charAt(0);
      setPopupOpen(firstWord.indexOf("/") > -1);

      const filteredOptions = quickMessages.filter(
        m => m.label.toLowerCase().indexOf(inputMessage.toLowerCase()) > -1
      );
      setOptions(filteredOptions);
    } else {
      setPopupOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputMessage]);

  const onKeyPress = e => {
    if (loading) return;
    else if (!e.shiftKey && e.key === "Enter" && !isMobile()) {
      e.preventDefault();
      handleSendMessage();
      return;
    }
    handlePresenceUpdate && handlePresenceUpdate("composing");
  };

  const onPaste = e => {
    if (ticketStatus === "open") {
      handleInputPaste(e);
    }
  };

  const renderPlaceholder = () => {
    // Zap Komunick: paused tickets wait for "Retomar" (docs/PRD.md, RF-007)
    if (ticketStatus === "paused") {
      return i18n.t("messagesInput.placeholderPaused");
    }
    if (ticketStatus === "open") {
      return i18n.t("messagesInput.placeholderOpen");
    }
    if (waitingAccept) {
      return i18n.t("ticketAccept.placeholder");
    }
    return i18n.t("messagesInput.placeholderClosed");
  };

  const setInputRef = input => {
    if (input) {
      inputRef.current = input;
      inputRef.current.spellcheck = true;
    }
  };

  const showFormatMenu = () => {
    const selection = window.getSelection();
    const menuElement = document.getElementById("format-menu");
    if (!selection?.toString()) {
      menuElement.style.display = "none";
      setSpelling(null);
    } else {
      const { value, selectionStart, selectionEnd } = inputRef.current;
      setSpelling(selectedWord(value, selectionStart, selectionEnd));
      menuElement.style.display = "flex";
      menuElement.style.top = `${selection.anchorNode.offsetTop - 40}px`;
      menuElement.style.left = `${selection.anchorNode.offsetLeft}px`;
    }
  };

  // Zap Komunick (RF-043)
  const replaceWord = suggestion => {
    const textArea = inputRef.current;
    const { start, end } = spelling;
    document.getElementById("format-menu").style.display = "none";
    setSpelling(null);
    textArea.focus();
    textArea.setSelectionRange(start, end);
    // as if typed, so that Ctrl+Z brings the word back
    if (document.execCommand?.("insertText", false, suggestion)) return;
    setInputMessage(
      current => current.slice(0, start) + suggestion + current.slice(end)
    );
    setTimeout(() => {
      const caret = start + suggestion.length;
      textArea.setSelectionRange(caret, caret);
    }, 0);
  };

  const formatText = (prefix, suffix) => {
    const selection = window.getSelection();
    const selectedText = selection.toString().trim();
    if (selectedText) {
      let formattedText = `${prefix}${selectedText}${suffix}`;
      const textArea = inputRef.current;
      const start = textArea.selectionStart;
      const end = textArea.selectionEnd;
      const textBefore = inputMessage.substring(0, start);
      const textAfter = inputMessage.substring(end);

      const prevChar = textBefore.charAt(start - 1);
      if (prevChar && prevChar !== " " && prevChar !== "\n") {
        formattedText = ` ${formattedText}`;
      }

      const nextChar = textAfter.charAt(0);
      if (nextChar && nextChar !== " " && nextChar !== "\n") {
        formattedText = `${formattedText} `;
      }

      setInputMessage(textBefore + formattedText + textAfter);
      document.getElementById("format-menu").style.display = "none";
      setTimeout(() => {
        textArea.focus();
        textArea.setSelectionRange(
          start + prefix.length - 1,
          start + prefix.length + formattedText.length - 1
        );
        showFormatMenu();
      }, 0);
    }
  };

  const splitSelectionLines = () => {
    const selection = window.getSelection();
    const selectedText = selection.toString();
    if (selectedText) {
      const textArea = inputRef.current;
      const start = textArea.selectionStart;
      const end = textArea.selectionEnd;

      const firstLineStart =
        inputMessage.substring(0, start).lastIndexOf("\n") + 1;
      const lastLineEnd = end + inputMessage.substring(end).indexOf("\n");
      const textBefore = inputMessage.substring(0, firstLineStart);
      const textAfter = inputMessage.substring(lastLineEnd);

      const lines = inputMessage
        .substring(firstLineStart, lastLineEnd)
        .split("\n");
      return { lines, textBefore, textAfter };
    }
    return { lines: [], textBefore: inputMessage, textAfter: "" };
  };

  const formatCode = () => {
    const selection = window.getSelection();
    if (selection.toString().indexOf("\n") === -1) {
      formatText("`", "`");
      return;
    }

    const { lines, textBefore, textAfter } = splitSelectionLines();
    if (lines.length > 0) {
      const formattedText = "```\n" + lines.join("\n") + "\n```\n";
      setInputMessage(textBefore + formattedText + textAfter);
      setTimeout(() => {
        const textArea = inputRef.current;
        textArea.focus();
        textArea.setSelectionRange(
          textBefore.length,
          textBefore.length + formattedText.length
        );
        showFormatMenu();
      }, 0);
    }
  };

  const formatListNumbered = () => {
    const { lines, textBefore, textAfter } = splitSelectionLines();
    if (lines.length > 0) {
      const formattedLines = lines.map(
        (line, index) => `${index + 1}. ${line}`
      );
      const formattedText = formattedLines.join("\n");

      setInputMessage(textBefore + formattedText + textAfter);
      setTimeout(() => {
        const textArea = inputRef.current;
        textArea.focus();
        textArea.setSelectionRange(
          textBefore.length,
          textBefore.length + formattedText.length
        );
        showFormatMenu();
      }, 0);
    }
  };

  const formatListBulleted = () => {
    const { lines, textBefore, textAfter } = splitSelectionLines();
    if (lines.length > 0) {
      const formattedLines = lines.map(line => `* ${line}`);
      const formattedText = formattedLines.join("\n");

      setInputMessage(textBefore + formattedText + textAfter);
      setTimeout(() => {
        const textArea = inputRef.current;
        textArea.focus();
        textArea.setSelectionRange(
          textBefore.length,
          textBefore.length + formattedText.length
        );
        showFormatMenu();
      }, 0);
    }
  };

  const formatQuote = () => {
    const { lines, textBefore, textAfter } = splitSelectionLines();
    if (lines.length > 0) {
      const formattedLines = lines.map(line => `> ${line}`);
      const formattedText = formattedLines.join("\n");

      setInputMessage(textBefore + formattedText + textAfter);
      setTimeout(() => {
        const textArea = inputRef.current;
        textArea.focus();
        textArea.setSelectionRange(
          textBefore.length,
          textBefore.length + formattedText.length
        );
        showFormatMenu();
      }, 0);
    }
  };

  return (
    <div className={classes.messageInputWrapper}>
      <Autocomplete
        disabled={disableOption}
        freeSolo
        open={popupOpen}
        PopperComponent={UpwardPopper}
        id="grouped-demo"
        value={inputMessage}
        options={options}
        closeIcon={null}
        getOptionLabel={option => {
          if (isObject(option)) {
            return option.label;
          } else {
            return option;
          }
        }}
        onChange={(event, opt) => {
          if (isObject(opt) && has(opt, "value")) {
            setInputMessage(opt.value);
            setTimeout(() => {
              inputRef.current.scrollTop = inputRef.current.scrollHeight;
            }, 200);
          }
        }}
        onInputChange={(event, opt, reason) => {
          if (reason === "input") {
            setInputMessage(event.target.value);
          }
        }}
        onPaste={onPaste}
        onKeyPress={onKeyPress}
        style={{ width: "100%" }}
        renderInput={params => {
          const { InputLabelProps, InputProps, ...rest } = params;
          return (
            <>
              <InputBase
                {...params.InputProps}
                {...rest}
                inputProps={{
                  ...params.inputProps,
                  "aria-label": i18n.t("assistant.composerDraft")
                }}
                disabled={disableOption}
                inputRef={input => setInputRef(input)}
                placeholder={renderPlaceholder()}
                multiline
                className={classes.messageInput}
                maxRows={5}
                spellCheck={true}
                endAdornment={
                  isMobile() && (
                    <InputAdornment position="end">
                      <input
                        type="file"
                        id="camera-button"
                        accept="image/*"
                        capture="camera"
                        className={classes.uploadInput}
                        onChange={handleChangeMedias}
                      />
                      <label htmlFor="camera-button">
                        <IconButton
                          aria-label="camera-upload"
                          component="span"
                          disabled={disableOption}
                        >
                          <CameraAltIcon className={classes.cameraIcon} />
                        </IconButton>
                      </label>
                    </InputAdornment>
                  )
                }
                onKeyDownCapture={e => {
                  if (
                    !popupOpen &&
                    (e.key === "ArrowUp" || e.key === "ArrowDown")
                  ) {
                    e.stopPropagation();
                  }
                }}
                onMouseUp={showFormatMenu}
                onKeyUp={showFormatMenu}
                onKeyDown={e => {
                  if (e.ctrlKey && e.key === "b") {
                    e.preventDefault();
                    formatText("*", "*");
                  } else if (e.ctrlKey && e.key === "i") {
                    e.preventDefault();
                    formatText("_", "_");
                  } else if (e.ctrlKey && e.key === "s") {
                    e.preventDefault();
                    formatText("~", "~");
                  } else if (e.ctrlKey && e.key === "m") {
                    e.preventDefault();
                    formatCode();
                  } else if (e.ctrlKey && e.key === "q") {
                    e.preventDefault();
                    formatQuote();
                  } else if (e.ctrlKey && e.key === "n") {
                    e.preventDefault();
                    formatListNumbered();
                  } else if (e.ctrlKey && e.key === "l") {
                    e.preventDefault();
                    formatListBulleted();
                  }
                }}
              />
              <div
                id="format-menu"
                className={classes.formatMenu}
                style={{ display: "none", position: "absolute", zIndex: 1000 }}
                // Zap Komunick: Enter on a button here is the button's; the
                // field around it would send the message
                onKeyPress={event => event.stopPropagation()}
                onKeyDown={event => event.stopPropagation()}
              >
                <SpellSuggestions word={spelling?.word} onPick={replaceWord} />
                <IconButton
                  size="small"
                  onClick={() => formatText("*", "*")}
                  style={{ padding: "6px", margin: "0 2px" }}
                >
                  <Typography style={{ fontWeight: "bold", fontSize: "15px" }}>
                    B
                  </Typography>
                </IconButton>
                <IconButton
                  size="small"
                  onClick={() => formatText("_", "_")}
                  style={{ padding: "6px", margin: "0 2px" }}
                >
                  <Typography style={{ fontStyle: "italic", fontSize: "15px" }}>
                    I
                  </Typography>
                </IconButton>
                <IconButton
                  size="small"
                  onClick={() => formatText("~", "~")}
                  style={{ padding: "6px", margin: "0 2px" }}
                >
                  <Typography
                    style={{ textDecoration: "line-through", fontSize: "15px" }}
                  >
                    S
                  </Typography>
                </IconButton>
                <IconButton
                  size="small"
                  onClick={formatCode}
                  style={{ padding: "6px", margin: "0 2px" }}
                >
                  <Code fontSize="small" />
                </IconButton>
                <IconButton
                  size="small"
                  onClick={formatListNumbered}
                  style={{ padding: "6px", margin: "0 2px" }}
                >
                  <FormatListNumbered fontSize="small" />
                </IconButton>
                <IconButton
                  size="small"
                  onClick={formatListBulleted}
                  style={{ padding: "6px", margin: "0 2px" }}
                >
                  <FormatListBulleted fontSize="small" />
                </IconButton>
                <IconButton
                  size="small"
                  onClick={formatQuote}
                  style={{ padding: "6px", margin: "0 2px" }}
                >
                  <FormatQuote fontSize="small" />
                </IconButton>
              </div>
            </>
          );
        }}
      />
    </div>
  );
};

function useCompanyMessageSignature(companyId, userId) {
  const scope = useMemo(
    () => (companyId && userId ? { companyId, userId } : null),
    [companyId, userId]
  );
  const [policy, setPolicy] = useState(null);

  useEffect(() => {
    if (!scope) return;
    let active = true;
    api
      .get("/settings/forceMessageSignature")
      .then(({ data }) => {
        if (active) {
          setPolicy({
            scope,
            value: data === "enabled" ? "enabled" : "disabled"
          });
        }
      })
      .catch(() => {
        if (active) setPolicy({ scope, value: "disabled" });
      });
    return () => {
      active = false;
    };
  }, [scope]);

  if (!scope) return "disabled";
  return policy?.scope === scope ? policy.value : "loading";
}

const MessageInputCustom = props => {
  const { ticket, showTabGroups, dropRequest, onMediaPreviewChange } = props;
  const { status: ticketStatus, id: ticketId } = ticket;
  const classes = useStyles();

  const [medias, setMedias] = useState([]);
  const [selectedMedia, setSelectedMedia] = useState(0);
  // Zap Komunick: tells the ticket screen that files wait to be sent, so the
  // conversation above gives room to the preview on a low window. Before the
  // browser paints: the screen must never be drawn with the preview on and the
  // conversation still claiming the height.
  const previewOpen = medias.length > 0;
  const notifyPreview = useRef(onMediaPreviewChange);
  notifyPreview.current = onMediaPreviewChange;
  useLayoutEffect(() => {
    notifyPreview.current?.(previewOpen);
    return () => {
      if (previewOpen) notifyPreview.current?.(false);
    };
  }, [previewOpen]);
  // A drop made before this composer existed is not for it.
  const handledDrop = useRef(dropRequest?.id);
  const [inputMessage, setInputMessage] = useTicketDraft(ticketId);
  // Zap Komunick: official channel, 24 hours after the client's last
  // message (RF-036); a new message from the client opens it again
  const officialWindow = useOfficialWindow(
    ticketId,
    ticket.whatsapp?.official,
    `${ticket.updatedAt}|${ticket.lastMessage}`
  );
  const officialWindowClosed = officialWindow.official && !officialWindow.open;
  const [showEmoji, setShowEmoji] = useState(false);
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [percentLoading, setPercentLoading] = useState(0);
  // Zap Komunick: one send of files at a time, and no state change after the
  // composer is gone.
  const sendingMedias = useRef(false);
  const composerMounted = useRef(true);
  useEffect(
    () => () => {
      composerMounted.current = false;
    },
    []
  );
  const assistantComposer = useRef(null);
  const prefilledEdit = useRef(null);

  const inputRef = useRef();
  const { setReplyingMessage, replyingMessage } =
    useContext(ReplyMessageContext);
  const { setEditingMessage, editingMessage } = useContext(EditMessageContext);
  const { user } = useContext(AuthContext);
  // Zap Komunick (RF-039): a waiting ticket can be read by anyone of the
  // sector; only who accepts it answers. Groups keep answering as before.
  const waitingAccept = ticketStatus === "pending" && !ticket.isGroup;
  assistantComposer.current = {
    ticketId,
    blocked:
      loading ||
      recording ||
      medias.length > 0 ||
      !!replyingMessage ||
      !!editingMessage ||
      ticketStatus === "closed" ||
      ticketStatus === "paused" ||
      waitingAccept
  };

  const useAssistantDraft = (text, sourceTicketId) => {
    if (
      Number(assistantComposer.current.ticketId) !== Number(sourceTicketId) ||
      assistantComposer.current.blocked
    )
      return false;
    setInputMessage(previous => {
      if (
        Number(assistantComposer.current.ticketId) !== Number(sourceTicketId) ||
        assistantComposer.current.blocked
      )
        return previous;
      return previous ? `${previous}\n\n${text}` : text;
    });
    inputRef.current?.focus();
    return true;
  };

  const [signPreference, setSignPreference] = useLocalStorage(
    "signOption",
    true
  );
  const signaturePolicy = useCompanyMessageSignature(user?.companyId, user?.id);
  const signatureRequired = signaturePolicy === "enabled";
  const signatureLocked = signaturePolicy !== "disabled";
  const signMessage = signatureRequired || signPreference;
  const signatureTooltip = {
    disabled: "messagesInput.signMessage",
    enabled: "companyMessageSignature.required",
    loading: "companyMessageSignature.loading"
  }[signaturePolicy];

  const socketManager = useContext(SocketContext);
  const [socket, setSocket] = useState(null);
  const [currentPresence, setCurrentPresence] = useState(null);
  const [presenceTimeout, setPresenceTimeout] = useState(null);

  useEffect(() => {
    const socket = socketManager.GetSocket();
    if (socket) {
      setSocket(socket);
    }
    return () => {
      socket.disconnect();
    };
  }, [socketManager]);

  useEffect(() => {
    if (editingMessage) {
      const prefix = `*${user.name}:*\n`;
      const body =
        signMessage && editingMessage.body.startsWith(prefix)
          ? editingMessage.body.slice(prefix.length)
          : editingMessage.body;
      const previousEdit = prefilledEdit.current;
      setInputMessage(current =>
        previousEdit?.message === editingMessage &&
        current !== previousEdit.body
          ? current
          : body
      );
      prefilledEdit.current = { message: editingMessage, body };
    } else {
      prefilledEdit.current = null;
    }

    if (replyingMessage || editingMessage) {
      inputRef.current.focus();
    }
  }, [replyingMessage, editingMessage, signMessage, user.name]);

  useEffect(() => {
    inputRef.current.focus();
    return () => {
      setShowEmoji(false);
      setMedias([]);
      setReplyingMessage(null);
      setEditingMessage(null);
    };
  }, [ticketId]);

  // const handleChangeInput = e => {
  // 	if (isObject(e) && has(e, 'value')) {
  // 		setInputMessage(e.value);
  // 	} else {
  // 		setInputMessage(e.target.value)
  // 	}
  // };

  const handleAddEmoji = e => {
    let emoji = e.native;
    setInputMessage(prevState => prevState + emoji);
  };

  // Zap Komunick: button, paste and drag and drop share selectAttachments.
  const acceptMedias = fileList => {
    const { files, skipped } = selectAttachments(fileList);
    if (skipped.length) {
      toast.warn(
        i18n.t("messagesInput.skippedFiles", {
          names: skipped.map(file => file?.name || "?").join(", ")
        })
      );
    }
    if (files.length) {
      setSelectedMedia(0);
      setMedias(files);
    }
  };

  const handleChangeMedias = e => {
    if (!e.target.files) {
      return;
    }

    acceptMedias(e.target.files);
    // The same file can be chosen again after a cancel.
    e.target.value = "";
  };

  const handleInputPaste = e => {
    // Zap Komunick: every pasted file, not only the first one.
    if (e.clipboardData.files[0]) {
      acceptMedias(e.clipboardData.files);
    }
  };

  // Zap Komunick: one file at a time, in the order chosen, each one after its
  // own compression (helpers/mediaUpload.js). It used to post everything
  // after a fixed 2 seconds, leaving out the images still being compressed.
  const handleUploadMedia = async e => {
    e.preventDefault();
    if (sendingMedias.current) return;
    sendingMedias.current = true;
    setLoading(true);

    const total = medias.length;
    const { sent, pending, error } = await sendMediasInOrder(
      medias,
      (formData, onProgress) =>
        api.post(`/messages/${ticketId}`, formData, {
          onUploadProgress: event =>
            onProgress(event.total ? event.loaded / event.total : 0)
        }),
      fraction => setPercentLoading(Math.round(fraction * 100))
    );

    sendingMedias.current = false;
    if (error) {
      toastError(error);
      if (total > 1) {
        // long enough to be read: it says what went and what did not
        toast.warn(
          i18n.t("messagesInput.sendStopped", {
            sent,
            total,
            name: pending[0]?.name
          }),
          { autoClose: 12000 }
        );
      }
    }
    if (!composerMounted.current) return;
    setLoading(false);
    setPercentLoading(0);
    // Files chosen for one ticket never show up in the composer of another.
    if (Number(assistantComposer.current.ticketId) !== Number(ticketId)) {
      return;
    }
    setSelectedMedia(0);
    setMedias(pending);
  };

  const handlePresenceUpdate = presence => {
    if (!socket || currentPresence === presence) return;

    if (presenceTimeout) {
      clearTimeout(presenceTimeout);
      setPresenceTimeout(null);
    }

    if (!presence) {
      setCurrentPresence(null);
      socket.emit("presenceUpdate", {
        ticketId,
        presence: "paused"
      });
      return;
    }

    setCurrentPresence(presence);
    socket.emit("presenceUpdate", {
      ticketId,
      presence
    });

    if (presence === "composing") {
      setPresenceTimeout(
        setTimeout(() => {
          setCurrentPresence(null);
          socket.emit("presenceUpdate", {
            ticketId,
            presence: "paused"
          });
        }, 5000)
      );
    }
  };

  const handleSendMessage = async () => {
    if (inputMessage.trim() === "") return;
    //if (disableOption) return
    setLoading(true);

    const message = {
      read: 1,
      fromMe: true,
      mediaUrl: "",
      body:
        signPreference && !signatureRequired
          ? `*${user?.name}:*\n${inputMessage.trim()}`
          : inputMessage.trim(),
      quotedMsg: replyingMessage
    };

    handlePresenceUpdate(null);

    const url =
      editingMessage !== null
        ? `/messages/edit/${editingMessage.id}`
        : `/messages/${ticketId}`;
    api.post(url, message).catch(err => {
      toastError(err);
    });

    setInputMessage("");
    setShowEmoji(false);
    setLoading(false);
    setReplyingMessage(null);
    setEditingMessage(null);
    inputRef.current.focus();
  };

  const handleStartRecording = async () => {
    if (disableOption) return;
    setLoading(true);
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
      await Mp3Recorder.start();
      setRecording(true);
      setLoading(false);
      handlePresenceUpdate("recording");
    } catch (err) {
      toastError(err);
      setLoading(false);
    }
  };

  const handleUploadAudio = async () => {
    setLoading(true);
    handlePresenceUpdate(null);
    try {
      const [, blob] = await Mp3Recorder.stop().getMp3();
      if (blob.size < 10000) {
        setLoading(false);
        setRecording(false);
        return;
      }

      const formData = new FormData();
      const filename = `audio-record-site-${new Date().getTime()}.mp3`;
      formData.append("medias", blob, filename);
      formData.append("body", filename);
      formData.append("fromMe", true);

      await api.post(`/messages/${ticketId}`, formData);
    } catch (err) {
      toastError(err);
    }

    setRecording(false);
    setLoading(false);
  };

  const handleCancelAudio = async () => {
    handlePresenceUpdate(null);
    try {
      await Mp3Recorder.stop().getMp3();
      setRecording(false);
    } catch (err) {
      toastError(err);
    }
  };

  const isGroup = showTabGroups && ticket.isGroup;
  const disableOption =
    (!isGroup && loading) ||
    recording ||
    ticketStatus === "closed" ||
    ticketStatus === "paused" ||
    waitingAccept ||
    officialWindowClosed;

  // Zap Komunick: files dropped on the conversation or on this field follow
  // the attach button, including when it is disabled.
  useEffect(() => {
    if (!dropRequest || dropRequest.id === handledDrop.current) return;
    handledDrop.current = dropRequest.id;
    if (disableOption) {
      toast.warn(i18n.t("messagesInput.dropUnavailable"));
      return;
    }
    acceptMedias(dropRequest.files);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropRequest]);

  const renderReplyingMessage = message => {
    return (
      <div className={classes.replyginMsgWrapper}>
        <div className={classes.replyginMsgContainer}>
          <span
            className={clsx(classes.replyginContactMsgSideColor, {
              [classes.replyginSelfMsgSideColor]: !message.fromMe
            })}
          ></span>
          {replyingMessage && (
            <div className={classes.replyginMsgBody}>
              <span className={classes.messageContactName}>
                {i18n.t("messagesInput.replying")} {message.contact?.name}
              </span>
              <WhatsMarked>
                {message.body.startsWith('{"ticketzvCard":')
                  ? "🪪"
                  : message.body}
              </WhatsMarked>
            </div>
          )}
          {editingMessage && (
            <div className={classes.replyginMsgBody}>
              <span className={classes.messageContactName}>
                {i18n.t("messagesInput.editing")}
              </span>
              <WhatsMarked>{message.body}</WhatsMarked>
            </div>
          )}
        </div>
        <IconButton
          aria-label="showRecorder"
          component="span"
          disabled={disableOption}
          onClick={() => {
            setReplyingMessage(null);
            setEditingMessage(null);
            setInputMessage("");
          }}
        >
          <ClearIcon className={classes.sendMessageIcons} />
        </IconButton>
      </div>
    );
  };

  if (medias.length > 0)
    return (
      <Paper
        elevation={0}
        square
        className={classes.viewMediaInputWrapper}
        data-testid="media-send-composer"
      >
        <MediaSendPreview
          files={medias}
          selected={selectedMedia}
          onSelect={setSelectedMedia}
        />
        <div className={classes.viewMediaBar} data-testid="media-send-bar">
          <IconButton
            aria-label="cancel-upload"
            component="span"
            disabled={disableOption || loading}
            onClick={e => setMedias([])}
          >
            <CancelIcon className={classes.viewMediaIcons} />
          </IconButton>

          {loading ? (
            <div>
              {/*<CircularProgress className={classes.circleLoading} />*/}
              <LinearWithValueLabel progress={percentLoading} />
            </div>
          ) : (
            <span className={classes.viewMediaName}>
              {medias[selectedMedia]?.name}
              {medias.length > 1 &&
                ` ${i18n.t("messagesInput.moreFiles", {
                  count: medias.length - 1
                })}`}
            </span>
          )}
          <IconButton
            aria-label="send-upload"
            component="span"
            onClick={handleUploadMedia}
            disabled={disableOption || loading}
          >
            <SendIcon className={classes.viewMediaIcons} />
          </IconButton>
        </div>
      </Paper>
    );
  else {
    return (
      <Paper square elevation={0} className={classes.mainWrapper}>
        <TicketAssistant
          key={`${ticketId}:${ticket.contactId}:${ticket.queueId}:${ticket.userId}:${ticketStatus}`}
          ticketId={ticketId}
          disabled={assistantComposer.current.blocked}
          onUseDraft={useAssistantDraft}
        />
        <IntegratedAssistant
          contextKey={`${ticketId}:${ticket.contactId}:${ticket.queueId}:${ticket.userId}:${ticketStatus}`}
          ticketId={ticketId}
          contactId={ticket.contactId}
          companyId={ticket.companyId}
          disabled={assistantComposer.current.blocked}
          onUseDraft={useAssistantDraft}
        />
        {(replyingMessage && renderReplyingMessage(replyingMessage)) ||
          (editingMessage && renderReplyingMessage(editingMessage))}
        {officialWindowClosed && <OfficialWindowNotice />}
        <div className={classes.newMessageBox}>
          {isMobile() || (
            <EmojiOptions
              disabled={disableOption}
              handleAddEmoji={handleAddEmoji}
              showEmoji={showEmoji}
              setShowEmoji={setShowEmoji}
            />
          )}

          <FileInput
            disableOption={disableOption}
            handleChangeMedias={handleChangeMedias}
          />

          <IconSwitch
            setter={setSignPreference}
            value={signMessage}
            icon={signatureLocked ? faLock : faSignature}
            tooltip={i18n.t(signatureTooltip)}
            disabled={signatureLocked}
          />

          <CustomInput
            loading={loading}
            inputRef={inputRef}
            ticketStatus={(isGroup && "open") || ticketStatus}
            inputMessage={inputMessage}
            setInputMessage={setInputMessage}
            // handleChangeInput={handleChangeInput}
            handleSendMessage={handleSendMessage}
            handleInputPaste={handleInputPaste}
            handleChangeMedias={handleChangeMedias}
            handlePresenceUpdate={handlePresenceUpdate}
            disableOption={disableOption}
            waitingAccept={waitingAccept}
          />

          <ActionButtons
            inputMessage={inputMessage}
            loading={loading}
            recording={recording}
            ticketStatus={ticketStatus}
            disabeleOption={disableOption}
            handleSendMessage={handleSendMessage}
            handleCancelAudio={handleCancelAudio}
            handleUploadAudio={handleUploadAudio}
            handleStartRecording={handleStartRecording}
          />
        </div>
      </Paper>
    );
  }
};

// Zap Komunick: loading placeholders must never own an interactive draft.
const ScopedMessageInput = props => {
  const id = Number(props.ticket?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return <MessageInputCustom {...props} />;
};

export default withWidth()(ScopedMessageInput);
