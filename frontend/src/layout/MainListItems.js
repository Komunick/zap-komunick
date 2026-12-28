import React, {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useState
} from "react";
import { Link as RouterLink, useHistory, useLocation } from "react-router-dom";
import clsx from "clsx";

import ListItem from "@material-ui/core/ListItem";
import ListItemIcon from "@material-ui/core/ListItemIcon";
import ListItemText from "@material-ui/core/ListItemText";
import ListSubheader from "@material-ui/core/ListSubheader";
import Divider from "@material-ui/core/Divider";
import Tooltip from "@material-ui/core/Tooltip";
import { Badge, Collapse, List } from "@material-ui/core";
import DashboardOutlinedIcon from "@material-ui/icons/DashboardOutlined";
import WhatsAppIcon from "@material-ui/icons/WhatsApp";
import SyncAltIcon from "@material-ui/icons/SyncAlt";
import SettingsOutlinedIcon from "@material-ui/icons/SettingsOutlined";
import PeopleAltOutlinedIcon from "@material-ui/icons/PeopleAltOutlined";
import ContactPhoneOutlinedIcon from "@material-ui/icons/ContactPhoneOutlined";
import AccountTreeOutlinedIcon from "@material-ui/icons/AccountTreeOutlined";
import FlashOnIcon from "@material-ui/icons/FlashOn";
import CalendarToday from "@material-ui/icons/CalendarToday";
import HelpOutlineIcon from "@material-ui/icons/HelpOutline";
import CodeRoundedIcon from "@material-ui/icons/CodeRounded";
import EventIcon from "@material-ui/icons/Event";
import InfoIcon from "@material-ui/icons/Info";
import DarkMode from "../components/DarkMode";

import LocalOfferIcon from "@material-ui/icons/LocalOffer";
import EventAvailableIcon from "@material-ui/icons/EventAvailable";
import ExpandLessIcon from "@material-ui/icons/ExpandLess";
import ExpandMoreIcon from "@material-ui/icons/ExpandMore";
import PeopleIcon from "@material-ui/icons/People";
import ListIcon from "@material-ui/icons/ListAlt";
import LoyaltyRoundedIcon from "@material-ui/icons/LoyaltyRounded";
import AnnouncementIcon from "@material-ui/icons/Announcement";
import ForumIcon from "@material-ui/icons/Forum";
import RotateRight from "@material-ui/icons/RotateRight";
import ViewColumnIcon from "@material-ui/icons/ViewColumn";
import AlarmIcon from "@material-ui/icons/Alarm";
import InsertChartOutlinedIcon from "@material-ui/icons/InsertChartOutlined";
import SupervisedUserCircleOutlinedIcon from "@material-ui/icons/SupervisedUserCircleOutlined";
import AssignmentTurnedInOutlinedIcon from "@material-ui/icons/AssignmentTurnedInOutlined";
import AndroidOutlinedIcon from "@material-ui/icons/AndroidOutlined";
import SecurityOutlinedIcon from "@material-ui/icons/SecurityOutlined";
import HistoryOutlinedIcon from "@material-ui/icons/HistoryOutlined";
import SupportMenuIcon from "../components/SupportMenuIcon";
import { i18n } from "../translate/i18n";
import { WhatsAppsContext } from "../context/WhatsApp/WhatsAppsContext";
import { AuthContext } from "../context/Auth/AuthContext";
import { Can } from "../components/Can";
import { SocketContext } from "../context/Socket/SocketContext";
import { isArray } from "lodash";
import api from "../services/api";
import toastError from "../errors/toastError";
import { makeStyles } from "@material-ui/core/styles";

const useStyles = makeStyles(theme => ({
  ListSubheader: {
    height: 26,
    marginTop: "-15px",
    marginBottom: "-10px"
  },
  menuLink: {
    // bigger touch targets: 48 px high, 26 px icons, 15.5 px text
    margin: "3px 0",
    width: "auto",
    minHeight: 48,
    borderRadius: 12,
    paddingLeft: 13,
    paddingRight: 13,
    // Zap Komunick: black side menu (Direção B), green bar on the active item
    position: "relative",
    color: theme.komunick.sidebarText,
    "& .MuiListItemText-primary": {
      fontWeight: 600,
      fontSize: 15.5
    },
    "& .MuiSvgIcon-root, & svg": {
      fontSize: 26
    },
    "&:hover": {
      backgroundColor: theme.komunick.sidebarHover,
      color: theme.komunick.sidebarHoverText
    }
  },
  menuLinkActive: {
    backgroundColor: `${theme.komunick.sidebarActive} !important`,
    color: theme.komunick.sidebarTextActive,
    "&:hover": {
      color: theme.komunick.sidebarTextActive
    },
    "&::before": {
      content: '""',
      position: "absolute",
      left: -10,
      top: 6,
      bottom: 6,
      width: 4,
      borderRadius: "0 4px 4px 0",
      backgroundColor: theme.komunick.accent
    }
  },
  menuIcon: {
    color: "inherit",
    minWidth: 46
  },
  submenuLink: {
    margin: "2px 0",
    minHeight: 42,
    "& .MuiListItemText-primary": {
      fontSize: 14.5,
      fontWeight: 600
    },
    "& .MuiSvgIcon-root, & svg": {
      fontSize: 22
    },
    width: "auto",
    borderRadius: 10,
    paddingLeft: "0px",
    color: theme.komunick.sidebarText,
    paddingTop: 0,
    paddingBottom: 0,
    "&:hover": {
      backgroundColor: theme.komunick.sidebarHover,
      color: theme.komunick.sidebarHoverText
    }
  },
  submenuIcon: {
    color: "inherit"
  },
  collapseMenu: {
    marginLeft: "22px",
    borderLeftStyle: "solid",
    borderWidth: "1px",
    borderColor: theme.komunick.sidebarBorder
  }
}));

// Zap Komunick: in the icon rail the label is shown as a tooltip
const NavCollapsedContext = createContext(false);

function ListItemLink(props) {
  const classes = useStyles();
  const collapsed = useContext(NavCollapsedContext);
  const { icon, primary, to } = props;
  const location = useLocation();
  const active =
    to === "/" ? location.pathname === "/" : location.pathname.startsWith(to);

  const renderLink = React.useMemo(
    () =>
      React.forwardRef((itemProps, ref) => (
        <RouterLink to={to} ref={ref} {...itemProps} />
      )),
    [to]
  );

  return (
    <li>
      <Tooltip
        title={collapsed && typeof primary === "string" ? primary : ""}
        placement="right"
        arrow
      >
        <ListItem
          button
          dense
          component={renderLink}
          className={clsx(classes.menuLink, active && classes.menuLinkActive)}
          aria-current={active ? "page" : undefined}
          aria-label={typeof primary === "string" ? primary : undefined}
          data-tour={`nav:${to}`}
        >
          {icon ? (
            <ListItemIcon className={classes.menuIcon}>{icon}</ListItemIcon>
          ) : null}
          <ListItemText primary={primary} />
        </ListItem>
      </Tooltip>
    </li>
  );
}

const reducer = (state, action) => {
  if (action.type === "LOAD_CHATS") {
    const chats = action.payload;
    const newChats = [];

    if (isArray(chats)) {
      chats.forEach(chat => {
        const chatIndex = state.findIndex(u => u.id === chat.id);
        if (chatIndex !== -1) {
          state[chatIndex] = chat;
        } else {
          newChats.push(chat);
        }
      });
    }

    return [...state, ...newChats];
  }

  if (action.type === "UPDATE_CHATS") {
    const chat = action.payload;
    const chatIndex = state.findIndex(u => u.id === chat.id);

    if (chatIndex !== -1) {
      state[chatIndex] = chat;
      return [...state];
    } else {
      return [chat, ...state];
    }
  }

  if (action.type === "DELETE_CHAT") {
    const chatId = action.payload;

    const chatIndex = state.findIndex(u => u.id === chatId);
    if (chatIndex !== -1) {
      state.splice(chatIndex, 1);
    }
    return [...state];
  }

  if (action.type === "RESET") {
    return [];
  }

  if (action.type === "CHANGE_CHAT") {
    const changedChats = state.map(chat => {
      if (chat.id === action.payload.chat.id) {
        return action.payload.chat;
      }
      return chat;
    });
    return changedChats;
  }
};

const MainListItems = props => {
  const classes = useStyles();
  const { drawerClose, drawerOpen, collapsed } = props;
  const { whatsApps } = useContext(WhatsAppsContext);
  const { user, handleLogout } = useContext(AuthContext);
  const [connectionWarning, setConnectionWarning] = useState(false);
  const [openCampaignSubmenu, setOpenCampaignSubmenu] = useState(false);
  const [openKanbanSubmenu, setOpenKanbanSubmenu] = useState(false);

  const [showCampaigns, setShowCampaigns] = useState(false);
  const history = useHistory();
  const [invisible, setInvisible] = useState(true);
  const [pageNumber, setPageNumber] = useState(1);
  const [searchParam] = useState("");
  const [chats, dispatch] = useReducer(reducer, []);
  const [version, setVersion] = useState("v N/A");

  const socketManager = useContext(SocketContext);

  useEffect(() => {
    dispatch({ type: "RESET" });
    setPageNumber(1);
  }, [searchParam]);

  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      fetchChats();
    }, 500);
    return () => clearTimeout(delayDebounceFn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParam, pageNumber]);

  useEffect(() => {
    const companyId = localStorage.getItem("companyId");
    const socket = socketManager.GetSocket(companyId);

    const onCompanyChatMainListItems = data => {
      if (data.action === "new-message") {
        dispatch({ type: "CHANGE_CHAT", payload: data });
      }
      if (data.action === "update") {
        dispatch({ type: "CHANGE_CHAT", payload: data });
      }
    };

    socket.on(`company-${companyId}-chat`, onCompanyChatMainListItems);
    return () => {
      socket.disconnect();
    };
  }, [socketManager]);

  useEffect(() => {
    let unreadsCount = 0;
    if (chats.length > 0) {
      for (let chat of chats) {
        for (let chatUser of chat.users) {
          if (chatUser.userId === user.id) {
            unreadsCount += chatUser.unreads;
          }
        }
      }
    }
    if (unreadsCount > 0) {
      setInvisible(false);
    } else {
      setInvisible(true);
    }
  }, [chats, user.id]);

  useEffect(() => {
    if (localStorage.getItem("cshow")) {
      setShowCampaigns(true);
    }
  }, []);

  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      if (whatsApps.length > 0) {
        const offlineWhats = whatsApps.filter(whats => {
          return (
            whats.status === "qrcode" ||
            whats.status === "PAIRING" ||
            whats.status === "DISCONNECTED" ||
            whats.status === "TIMEOUT" ||
            whats.status === "OPENING"
          );
        });
        if (offlineWhats.length > 0) {
          setConnectionWarning(true);
        } else {
          setConnectionWarning(false);
        }
      }
    }, 2000);
    return () => clearTimeout(delayDebounceFn);
  }, [whatsApps]);

  const fetchChats = async () => {
    try {
      const { data } = await api.get("/chats/", {
        params: { searchParam, pageNumber }
      });
      dispatch({ type: "LOAD_CHATS", payload: data.records });
    } catch (err) {
      toastError(err);
    }
  };

  const handleClickLogout = () => {
    //handleCloseMenu();
    handleLogout();
  };

  return (
    <NavCollapsedContext.Provider value={!!collapsed}>
      <div onClick={drawerClose}>
        <Can
          role={user.profile}
          perform={"drawer-service-items:view"}
          style={{
            overflowY: "scroll"
          }}
          no={() => (
            <>
              <ListSubheader
                hidden={!drawerOpen}
                style={{
                  position: "relative",
                  fontSize: "17px",
                  textAlign: "left",
                  paddingLeft: 20
                }}
                inset
                color="inherit"
              >
                {i18n.t("mainDrawer.listItems.service")}
              </ListSubheader>
              <>
                <ListItemLink
                  to="/tickets"
                  primary={i18n.t("mainDrawer.listItems.tickets")}
                  icon={<WhatsAppIcon />}
                />
                <ListItemLink
                  to="/kanban"
                  primary={i18n.t("mainDrawer.listItems.kanban")}
                  icon={<ViewColumnIcon />}
                />
                {/* Zap Komunick: "Tarefas" hidden from the menu (27/10/2026);
                    the page still opens at /todolist */}
                <ListItemLink
                  to="/quick-messages"
                  primary={i18n.t("mainDrawer.listItems.quickMessages")}
                  icon={<FlashOnIcon />}
                />
                <ListItemLink
                  to="/contacts"
                  primary={i18n.t("mainDrawer.listItems.contacts")}
                  icon={<ContactPhoneOutlinedIcon />}
                />
                <ListItemLink
                  to="/schedules"
                  primary={i18n.t("mainDrawer.listItems.schedules")}
                  icon={<EventIcon />}
                />
                <ListItemLink
                  to="/tags"
                  primary={i18n.t("mainDrawer.listItems.tags")}
                  icon={<LocalOfferIcon />}
                />
                <ListItemLink
                  to="/chats"
                  primary={i18n.t("mainDrawer.listItems.chats")}
                  icon={
                    <Badge
                      color="secondary"
                      variant="dot"
                      invisible={invisible}
                    >
                      <ForumIcon />
                    </Badge>
                  }
                />
                <ListItemLink
                  to="/helps"
                  primary={i18n.t("mainDrawer.listItems.helps")}
                  icon={<HelpOutlineIcon />}
                />
                {/* Zap Komunick: support tickets (RF-030) */}
                <ListItemLink
                  to="/support"
                  primary={i18n.t("mainDrawer.listItems.support")}
                  icon={<SupportMenuIcon />}
                />
              </>
            </>
          )}
        />

        <Can
          role={user.profile}
          perform={"drawer-admin-items:view"}
          yes={() => (
            <>
              <Divider />
              <ListSubheader
                hidden={!drawerOpen}
                style={{
                  position: "relative",
                  fontSize: "17px",
                  textAlign: "left",
                  paddingLeft: 20
                }}
                inset
                color="inherit"
              >
                {i18n.t("mainDrawer.listItems.management")}
              </ListSubheader>
              <ListItemLink
                small
                to="/"
                primary="Dashboard"
                icon={<DashboardOutlinedIcon />}
              />
              <ListItemLink
                small
                to="/sla"
                primary={i18n.t("mainDrawer.listItems.sla")}
                icon={<AlarmIcon />}
              />
              <ListItemLink
                small
                to="/metrics"
                primary={i18n.t("mainDrawer.listItems.metrics")}
                icon={<InsertChartOutlinedIcon />}
              />
              <ListItemLink
                small
                to="/users-online"
                primary={i18n.t("mainDrawer.listItems.onlineUsers")}
                icon={<SupervisedUserCircleOutlinedIcon />}
              />
              <ListItemLink
                small
                to="/ip-allowlist"
                primary={i18n.t("securityIp.title")}
                icon={<SecurityOutlinedIcon />}
              />
              <ListItemLink
                small
                to="/audit-logs"
                primary={i18n.t("audit.title")}
                icon={<HistoryOutlinedIcon />}
              />
            </>
          )}
        />
        <Can
          role={user.profile}
          perform="drawer-admin-items:view"
          yes={() => (
            <>
              <Divider />
              <ListSubheader
                hidden={!drawerOpen}
                style={{
                  position: "relative",
                  fontSize: "17px",
                  textAlign: "left",
                  paddingLeft: 20
                }}
                inset
                color="inherit"
              >
                {i18n.t("mainDrawer.listItems.administration")}
              </ListSubheader>

              {showCampaigns && (
                <>
                  <ListItem
                    className={classes.menuLink}
                    button
                    onClick={() => setOpenCampaignSubmenu(prev => !prev)}
                  >
                    <ListItemIcon className={classes.menuIcon}>
                      <EventAvailableIcon />
                    </ListItemIcon>
                    <ListItemText
                      primary={i18n.t("mainDrawer.listItems.campaigns")}
                    />
                    {openCampaignSubmenu ? (
                      <ExpandLessIcon />
                    ) : (
                      <ExpandMoreIcon />
                    )}
                  </ListItem>
                  <Collapse
                    className={classes.collapseMenu}
                    in={openCampaignSubmenu}
                    timeout="auto"
                    unmountOnExit
                  >
                    <List component="div" disablePadding>
                      <ListItem
                        className={classes.submenuLink}
                        onClick={() => history.push("/campaigns")}
                        button
                      >
                        <ListItemIcon className={classes.submenuIcon}>
                          <ListIcon />
                        </ListItemIcon>
                        <ListItemText primary="Listagem" />
                      </ListItem>
                      <ListItem
                        className={classes.submenuLink}
                        onClick={() => history.push("/contact-lists")}
                        button
                      >
                        <ListItemIcon className={classes.submenuIcon}>
                          <PeopleIcon />
                        </ListItemIcon>
                        <ListItemText primary="Listas de Contatos" />
                      </ListItem>
                      <ListItem
                        className={classes.submenuLink}
                        onClick={() => history.push("/campaigns-config")}
                        button
                      >
                        <ListItemIcon className={classes.submenuIcon}>
                          <SettingsOutlinedIcon />
                        </ListItemIcon>
                        <ListItemText primary="Configurações" />
                      </ListItem>
                    </List>
                  </Collapse>
                </>
              )}
              {user.super && (
                <ListItemLink
                  to="/announcements"
                  primary={i18n.t("mainDrawer.listItems.annoucements")}
                  icon={<AnnouncementIcon />}
                />
              )}
              <ListItemLink
                to="/connections"
                primary={i18n.t("mainDrawer.listItems.connections")}
                icon={
                  <Badge
                    badgeContent={connectionWarning ? "!" : 0}
                    color="error"
                  >
                    <SyncAltIcon />
                  </Badge>
                }
              />
              <ListItemLink
                to="/queues"
                primary={i18n.t("mainDrawer.listItems.queues")}
                icon={<AccountTreeOutlinedIcon />}
              />
              <ListItemLink
                to="/close-reasons"
                primary={i18n.t("mainDrawer.listItems.closeReasons")}
                icon={<AssignmentTurnedInOutlinedIcon />}
              />
              {/* Zap Komunick (KOM-631): flow of the external robot */}
              <ListItemLink
                to="/robot-flow"
                primary={i18n.t("mainDrawer.listItems.robotFlow")}
                icon={<AndroidOutlinedIcon />}
              />
              <ListItemLink
                to="/users"
                primary={i18n.t("mainDrawer.listItems.users")}
                icon={<PeopleAltOutlinedIcon />}
              />
              <ListItemLink
                to="/messages-api"
                primary={i18n.t("mainDrawer.listItems.messagesAPI")}
                icon={<CodeRoundedIcon />}
              />
              <ListItemLink
                to="/settings"
                primary={i18n.t("mainDrawer.listItems.settings")}
                icon={<SettingsOutlinedIcon />}
              />
            </>
          )}
        />
        <Divider />
      </div>
    </NavCollapsedContext.Provider>
  );
};

export default MainListItems;
