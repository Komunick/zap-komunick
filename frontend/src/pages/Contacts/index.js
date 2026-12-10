import React, { useState, useEffect, useReducer, useContext } from "react";

import { toast } from "react-toastify";
import { useHistory } from "react-router-dom";

import { makeStyles } from "@material-ui/core/styles";
import Table from "@material-ui/core/Table";
import TableBody from "@material-ui/core/TableBody";
import TableCell from "@material-ui/core/TableCell";
import TableHead from "@material-ui/core/TableHead";
import TableRow from "@material-ui/core/TableRow";
import Typography from "@material-ui/core/Typography";
import Paper from "@material-ui/core/Paper";
import Button from "@material-ui/core/Button";
import Avatar from "@material-ui/core/Avatar";
import WhatsAppIcon from "@material-ui/icons/WhatsApp";
import SearchIcon from "@material-ui/icons/Search";
import TextField from "@material-ui/core/TextField";
import InputAdornment from "@material-ui/core/InputAdornment";

import IconButton from "@material-ui/core/IconButton";
import DeleteOutlineIcon from "@material-ui/icons/DeleteOutline";
import EditIcon from "@material-ui/icons/Edit";

import api from "../../services/api";
import TableRowSkeleton from "../../components/TableRowSkeleton";
import ContactModal from "../../components/ContactModal";
import ConfirmationModal from "../../components/ConfirmationModal/";
import {
  ContactImportDialog,
  pickContactSpreadsheet
} from "../../components/ContactImport";
import {
  WalletBulkBar,
  WalletTransferDialog
} from "../../components/WalletBulk";
import Checkbox from "@material-ui/core/Checkbox";

import { i18n } from "../../translate/i18n";
import MainHeader from "../../components/MainHeader";
import Title from "../../components/Title";
import MainHeaderButtonsWrapper from "../../components/MainHeaderButtonsWrapper";
import MainContainer from "../../components/MainContainer";
import toastError from "../../errors/toastError";
import { AuthContext } from "../../context/Auth/AuthContext";
import { Can } from "../../components/Can";
import { SocketContext } from "../../context/Socket/SocketContext";
import { getInitials } from "../../helpers/getInitials";

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCloudArrowUp } from "@fortawesome/free-solid-svg-icons";
import { faDownload } from "@fortawesome/free-solid-svg-icons";
import {
  Chip,
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Select,
  Tooltip
} from "@material-ui/core";

const reducer = (state, action) => {
  if (action.type === "LOAD_CONTACTS") {
    const contacts = action.payload;
    const newContacts = [];

    contacts.forEach(contact => {
      const contactIndex = state.findIndex(c => c.id === contact.id);
      if (contactIndex !== -1) {
        state[contactIndex] = contact;
      } else {
        newContacts.push(contact);
      }
    });

    return [...state, ...newContacts];
  }

  if (action.type === "UPDATE_CONTACTS") {
    const contact = action.payload;
    const contactIndex = state.findIndex(c => c.id === contact.id);

    if (contactIndex !== -1) {
      state[contactIndex] = contact;
      return [...state];
    } else {
      return [contact, ...state];
    }
  }

  if (action.type === "DELETE_CONTACT") {
    const contactId = action.payload;

    const contactIndex = state.findIndex(c => c.id === contactId);
    if (contactIndex !== -1) {
      state.splice(contactIndex, 1);
    }
    return [...state];
  }

  if (action.type === "RESET") {
    return [];
  }
};

const useStyles = makeStyles(theme => ({
  mainPaper: {
    flex: 1,
    padding: theme.spacing(1),
    overflowY: "scroll",
    ...theme.scrollbarStyles
  },

  selectContainer: {
    width: "100%",
    textAlign: "left"
  },
  tagsdiv: {
    display: "flex",
    maxWidth: 350,
    flexWrap: "wrap"
  },
  tag: {
    marginTop: 3,
    borderRadius: 15,
    padding: "2px 15px",
    marginRight: 5,
    textWrapMode: "nowrap",
    maxWidth: 150,
    overflow: "hidden",
    textOverflow: "ellipsis"
  },
  contactName: {},
  // Zap Komunick (Direção B): neutral initials and a soft green wallet chip
  avatar: {
    backgroundColor: theme.komunick.tagBackground,
    color: theme.palette.text.primary,
    fontWeight: 700,
    fontSize: 14
  },
  walletChip: {
    backgroundColor: theme.komunick.bubbleMine,
    border: `1px solid ${theme.komunick.bubbleMineBorder}`,
    color: theme.palette.primary.main
  }
}));

const Contacts = () => {
  const classes = useStyles();
  const history = useHistory();

  const { user } = useContext(AuthContext);

  const [loading, setLoading] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const [searchParam, setSearchParam] = useState("");
  // Zap Komunick: filter by wallet ("", "me", "none") and by tags (RF-019)
  const [walletFilter, setWalletFilter] = useState("");
  const [tagFilter, setTagFilter] = useState([]);
  const [filterTags, setFilterTags] = useState([]);
  const [contacts, dispatch] = useReducer(reducer, []);
  const [selectedContactId, setSelectedContactId] = useState(null);
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [deletingContact, setDeletingContact] = useState(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [importConfirmOpen, setImportConfirmOpen] = useState(false);
  const [connections, setConnections] = useState([]);
  const [importConnectionId, setImportConnectionId] = useState("");
  const [hasMore, setHasMore] = useState(false);
  // Zap Komunick: wallet in bulk (RF-014), administrators only
  const [selectedIds, setSelectedIds] = useState([]);
  const [transferOpen, setTransferOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  // after a bulk change the list is read again: the realtime updates are
  // ignored while a search is typed
  const reloadContacts = () => {
    setSelectedIds([]);
    dispatch({ type: "RESET" });
    setPageNumber(1);
    setReloadKey(k => k + 1);
  };
  const isAdmin = user?.profile === "admin";
  const selectable = contacts.filter(c => !c.isGroup).map(c => c.id);
  const allSelected =
    selectable.length > 0 && selectable.every(id => selectedIds.includes(id));
  const toggleContact = id =>
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );

  const socketManager = useContext(SocketContext);

  useEffect(() => {
    api.get("/whatsapp").then(({ data }) => {
      setConnections(data);
      data.map(connection => {
        if (connection.channel === "whatsapp" && connection.isDefault) {
          setImportConnectionId(connection.id);
        }
      });
    });
  }, []);

  useEffect(() => {
    dispatch({ type: "RESET" });
    setPageNumber(1);
    setSelectedIds([]);
  }, [searchParam, walletFilter, tagFilter]);

  useEffect(() => {
    api
      .get("/tags/list")
      .then(({ data }) => setFilterTags(data))
      .catch(toastError);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const delayDebounceFn = setTimeout(() => {
      const fetchContacts = async () => {
        try {
          const { data } = await api.get("/contacts/", {
            params: {
              searchParam,
              pageNumber,
              ...(walletFilter ? { walletUserId: walletFilter } : {}),
              ...(tagFilter.length ? { tagIds: JSON.stringify(tagFilter) } : {})
            }
          });
          if (!active) return;
          dispatch({ type: "LOAD_CONTACTS", payload: data.contacts });
          setHasMore(data.hasMore);
        } catch (err) {
          if (active) toastError(err);
        } finally {
          if (active) setLoading(false);
        }
      };
      fetchContacts();
    }, 500);
    return () => {
      active = false;
      clearTimeout(delayDebounceFn);
    };
  }, [searchParam, pageNumber, walletFilter, tagFilter, reloadKey]);

  useEffect(() => {
    const companyId = localStorage.getItem("companyId");
    const socket = socketManager.GetSocket(companyId);
    let reloadTimer;
    const filtered = Boolean(searchParam || walletFilter || tagFilter.length);
    // Contact events do not contain every ticket tag. Revalidate active
    // filters on the server, once per burst of realtime updates.
    const scheduleReload = () => {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        dispatch({ type: "RESET" });
        setPageNumber(1);
        setSelectedIds([]);
        setReloadKey(value => value + 1);
      }, 200);
    };

    const onContact = data => {
      if (["update", "create"].includes(data.action)) {
        if (filtered) scheduleReload();
        else dispatch({ type: "UPDATE_CONTACTS", payload: data.contact });
      }

      if (data.action === "delete") {
        dispatch({ type: "DELETE_CONTACT", payload: +data.contactId });
      }
    };
    const onTicket = data => {
      if (tagFilter.length && ["update", "delete"].includes(data.action)) {
        scheduleReload();
      }
    };

    socket.on(`company-${companyId}-contact`, onContact);
    socket.on(`company-${companyId}-ticket`, onTicket);

    return () => {
      clearTimeout(reloadTimer);
      socket.disconnect();
    };
  }, [socketManager, searchParam, walletFilter, tagFilter]);

  const handleSearch = event => {
    setSearchParam(event.target.value.toLowerCase());
  };

  const handleOpenContactModal = () => {
    setSelectedContactId(null);
    setContactModalOpen(true);
  };

  const handleCloseContactModal = () => {
    setSelectedContactId(null);
    setContactModalOpen(false);
  };

  const hadleEditContact = contactId => {
    setSelectedContactId(contactId);
    setContactModalOpen(true);
  };

  const handleDeleteContact = async contactId => {
    try {
      await api.delete(`/contacts/${contactId}`);
      toast.success(i18n.t("contacts.toasts.deleted"));
    } catch (err) {
      toastError(err);
    }
    setDeletingContact(null);
    setSearchParam("");
    setPageNumber(1);
  };

  const handleimportContact = async () => {
    try {
      await api.post("/contacts/import", { whatsappId: importConnectionId });
      history.go(0);
    } catch (err) {
      toastError(err);
    }
  };

  const loadMore = () => {
    setPageNumber(prevState => prevState + 1);
  };

  const handleScroll = e => {
    if (!hasMore || loading) return;
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    if (scrollHeight - (scrollTop + 100) < clientHeight) {
      loadMore();
    }
  };

  const importCsv = () => {
    pickContactSpreadsheet({
      onStart: () => setImporting(true),
      onEnd: () => setImporting(false),
      onResult: data => {
        setImportResult(data);
        if (data.created > 0) setReloadKey(key => key + 1);
      }
    });
  };

  const exportCsv = async () => {
    try {
      const { data } = await api.get("/contacts/exportCsv", {
        responseType: "blob"
      });
      const url = window.URL.createObjectURL(new Blob([data]));
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", "contacts.csv");
      document.body.appendChild(link);
      link.click();
    } catch (err) {
      toastError(err);
    }
  };

  return (
    <MainContainer className={classes.mainContainer}>
      <ContactImportDialog
        result={importResult}
        onClose={() => setImportResult(null)}
      />
      <ContactModal
        open={contactModalOpen}
        onClose={handleCloseContactModal}
        aria-labelledby="form-dialog-title"
        contactId={selectedContactId}
      ></ContactModal>
      <ConfirmationModal
        title={`${i18n.t("contacts.confirmationModal.deleteTitle")} ${deletingContact?.name}?`}
        open={deleteConfirmOpen}
        onClose={setDeleteConfirmOpen}
        onConfirm={() => handleDeleteContact(deletingContact.id)}
      >
        {i18n.t("contacts.confirmationModal.deleteMessage")}
      </ConfirmationModal>
      <ConfirmationModal
        title={`${i18n.t("contacts.confirmationModal.importTitlte")}`}
        rawChildren
        okEnabled={importConnectionId}
        open={importConfirmOpen}
        onClose={setImportConfirmOpen}
        onConfirm={() => handleimportContact()}
      >
        <Grid container spacing={2}>
          <Grid item xs={12}>
            <FormControl
              className={classes.selectContainer}
              variant="outlined"
              margin="dense"
            >
              <InputLabel id="labelSelectWhatsapp">
                {i18n.t("common.connection")}
              </InputLabel>
              <Select
                labelId="labelSelectWhatsapp"
                label={i18n.t("common.connection")}
                name="whatsappId"
                value={importConnectionId || ""}
                onChange={e => setImportConnectionId(e.target.value)}
              >
                <MenuItem value="">&nbsp;</MenuItem>
                {connections.map(
                  connection =>
                    connection.channel === "whatsapp" && (
                      <MenuItem key={connection.id} value={connection.id}>
                        {connection.name}
                      </MenuItem>
                    )
                )}
              </Select>
            </FormControl>
          </Grid>
        </Grid>
      </ConfirmationModal>
      <WalletTransferDialog
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        onDone={reloadContacts}
      />
      <MainHeader>
        <Title>{i18n.t("contacts.title")}</Title>
        <MainHeaderButtonsWrapper>
          <TextField
            select
            size="small"
            variant="outlined"
            label={i18n.t("contactFilters.wallet")}
            value={walletFilter}
            onChange={e => setWalletFilter(e.target.value)}
            style={{ minWidth: 150 }}
          >
            <MenuItem value="">{i18n.t("contactFilters.all")}</MenuItem>
            <MenuItem value="me">{i18n.t("contactFilters.mine")}</MenuItem>
            {isAdmin && (
              <MenuItem value="none">{i18n.t("contactFilters.none")}</MenuItem>
            )}
          </TextField>
          <TextField
            select
            size="small"
            variant="outlined"
            label={i18n.t("contactFilters.tags")}
            value={tagFilter}
            onChange={e => setTagFilter(e.target.value)}
            SelectProps={{
              multiple: true,
              renderValue: ids =>
                filterTags
                  .filter(t => ids.includes(t.id))
                  .map(t => t.name)
                  .join(", ")
            }}
            style={{ minWidth: 150, maxWidth: 240 }}
          >
            {filterTags.map(tag => (
              <MenuItem key={tag.id} value={tag.id}>
                <Checkbox
                  size="small"
                  color="primary"
                  checked={tagFilter.includes(tag.id)}
                />
                {tag.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            placeholder={i18n.t("contacts.searchPlaceholder")}
            type="search"
            value={searchParam}
            onChange={handleSearch}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon style={{ color: "gray" }} />
                </InputAdornment>
              )
            }}
          />
          {user?.profile === "admin" && (
            <>
              <Button
                variant="outlined"
                onClick={() => importCsv()}
                disabled={importing}
                title={i18n.t("contactImport.button")}
                aria-label={i18n.t("contactImport.button")}
              >
                &nbsp;
                <FontAwesomeIcon icon={faCloudArrowUp} />
                &nbsp;
              </Button>
              <Button variant="outlined" onClick={() => exportCsv()}>
                &nbsp;
                <FontAwesomeIcon icon={faDownload} />
                &nbsp;
              </Button>
              <Button
                variant="outlined"
                onClick={() => setImportConfirmOpen(true)}
              >
                {i18n.t("contacts.buttons.import")}
              </Button>
              <Button variant="outlined" onClick={() => setTransferOpen(true)}>
                {i18n.t("walletBulk.transferButton")}
              </Button>
            </>
          )}
          <Button
            variant="contained"
            color="primary"
            onClick={handleOpenContactModal}
          >
            {i18n.t("contacts.buttons.add")}
          </Button>
        </MainHeaderButtonsWrapper>
      </MainHeader>
      {isAdmin && selectedIds.length > 0 && (
        <WalletBulkBar
          selectedIds={selectedIds}
          onDone={reloadContacts}
          onCancel={() => setSelectedIds([])}
        />
      )}
      <Paper
        className={classes.mainPaper}
        variant="outlined"
        onScroll={handleScroll}
      >
        <Table size="small">
          <TableHead>
            <TableRow>
              {isAdmin && (
                <TableCell padding="checkbox">
                  <Checkbox
                    color="primary"
                    checked={allSelected}
                    indeterminate={selectedIds.length > 0 && !allSelected}
                    onChange={() =>
                      setSelectedIds(allSelected ? [] : selectable)
                    }
                    inputProps={{
                      "aria-label": i18n.t("walletBulk.selectAll")
                    }}
                  />
                </TableCell>
              )}
              <TableCell padding="checkbox" />
              <TableCell className={classes.contactName}>
                {i18n.t("contacts.table.name")}
              </TableCell>
              <TableCell align="center">
                {i18n.t("contacts.table.whatsapp")}
              </TableCell>
              <TableCell align="center">
                {i18n.t("contacts.table.email")}
              </TableCell>
              <TableCell align="center">{i18n.t("wallet.column")}</TableCell>
              <TableCell align="center">
                {i18n.t("contacts.table.actions")}
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            <>
              {contacts.map(contact => (
                <TableRow
                  key={contact.id}
                  selected={selectedIds.includes(contact.id)}
                >
                  {isAdmin && (
                    <TableCell padding="checkbox">
                      <Checkbox
                        color="primary"
                        disabled={contact.isGroup}
                        checked={selectedIds.includes(contact.id)}
                        onChange={() => toggleContact(contact.id)}
                        inputProps={{
                          "aria-label": i18n.t("walletBulk.selectOne", {
                            name: contact.name
                          })
                        }}
                      />
                    </TableCell>
                  )}
                  <TableCell style={{ paddingRight: 0 }}>
                    {
                      <Avatar
                        className={classes.avatar}
                        src={contact.profilePicUrl}
                      >
                        {getInitials(contact?.name)}
                      </Avatar>
                    }
                  </TableCell>
                  <TableCell className={classes.contactName}>
                    {contact.name}
                    <div className={classes.tagsdiv}>
                      {contact.tags.map(tag => (
                        <Tooltip title={tag.name} placement="top" arrow>
                          <div
                            key={tag.id}
                            className={classes.tag}
                            style={{
                              backgroundColor: tag.color
                            }}
                          >
                            {tag.name}
                          </div>
                        </Tooltip>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell align="center">{contact.number}</TableCell>
                  <TableCell align="center">{contact.email}</TableCell>
                  <TableCell align="center">
                    {contact.walletUser?.name && (
                      <Chip
                        size="small"
                        label={contact.walletUser.name}
                        className={classes.walletChip}
                      />
                    )}
                  </TableCell>
                  <TableCell align="center">
                    {!contact.isGroup && (
                      <IconButton
                        size="small"
                        onClick={() =>
                          window.mentionClick({
                            contactId: contact.id,
                            name: contact?.name,
                            number: contact?.number
                          })
                        }
                      >
                        <WhatsAppIcon />
                      </IconButton>
                    )}
                    <IconButton
                      size="small"
                      onClick={() => hadleEditContact(contact.id)}
                    >
                      <EditIcon />
                    </IconButton>
                    <Can
                      role={user.profile}
                      perform="contacts-page:deleteContact"
                      yes={() => (
                        <IconButton
                          size="small"
                          onClick={() => {
                            setDeleteConfirmOpen(true);
                            setDeletingContact(contact);
                          }}
                        >
                          <DeleteOutlineIcon />
                        </IconButton>
                      )}
                    />
                  </TableCell>
                </TableRow>
              ))}
              {loading && <TableRowSkeleton avatar columns={4} />}
              {!loading && contacts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={isAdmin ? 7 : 6} align="center">
                    <Typography variant="body2" color="textSecondary">
                      {walletFilter === "me" && !tagFilter.length
                        ? i18n.t("wallet.emptyMine")
                        : i18n.t("wallet.empty")}
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </>
          </TableBody>
        </Table>
      </Paper>
    </MainContainer>
  );
};

export default Contacts;
