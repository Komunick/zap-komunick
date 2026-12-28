import { openView, openViewTab } from "./ticketViews";
import {
  EMPTY_FILTERS,
  countFilters,
  filtersToParams,
  hasFilterCriteria,
  ticketMatchesFilters,
  withRobotView
} from "./ticketFilters";

// Zap Komunick (KOM-630): "Com o robô" shows who talks to the robot. Since
// KOM-635 "Aguardando" asks for no view and lists them too; the "exclude"
// view below is the rule for a list that leaves them out.
describe("views of the first tab", () => {
  it("maps each list to its view and back", () => {
    expect(openView("open")).toBe("mine");
    expect(openView("pending")).toBe("waiting");
    expect(openView("robot")).toBe("robot");
    expect(openViewTab("mine")).toBe("open");
    expect(openViewTab("waiting")).toBe("pending");
    expect(openViewTab("robot")).toBe("robot");
  });

  it("leaves the other tabs alone", () => {
    ["paused", "closed", "groups", "search"].forEach(view =>
      expect(openViewTab(view)).toBeNull()
    );
  });
});

describe("robot view of the ticket list", () => {
  const ctx = { userId: 1, isAdmin: false, slaMinutes: 0 };
  const withRobot = { id: 1, status: "pending", externalBot: true };
  const waiting = { id: 2, status: "pending", externalBot: false };
  const robotView = withRobotView(EMPTY_FILTERS, "only");
  const waitingView = withRobotView(EMPTY_FILTERS, "exclude");

  it("sends the view to the server without counting as a panel filter", () => {
    expect(filtersToParams(robotView)).toEqual({ robot: "only" });
    expect(filtersToParams(waitingView)).toEqual({ robot: "exclude" });
    expect(filtersToParams(EMPTY_FILTERS)).toEqual({});
    expect(countFilters(robotView)).toBe(0);
    expect(hasFilterCriteria(robotView)).toBe(true);
    expect(hasFilterCriteria(EMPTY_FILTERS)).toBe(false);
    expect(hasFilterCriteria(null)).toBe(false);
  });

  it("keeps the filters of the panel next to the view", () => {
    const filters = withRobotView({ ...EMPTY_FILTERS, unread: true }, "only");
    expect(filtersToParams(filters)).toEqual({ robot: "only", unread: "true" });
    expect(countFilters(filters)).toBe(1);
    expect(withRobotView(null, "only")).toEqual({
      ...EMPTY_FILTERS,
      robot: "only"
    });
  });

  it("lists in the robot view only the tickets the robot holds", () => {
    expect(ticketMatchesFilters(withRobot, robotView, ctx)).toBe(true);
    expect(ticketMatchesFilters(waiting, robotView, ctx)).toBe(false);
  });

  it("leaves the tickets the robot holds out of the waiting view", () => {
    expect(ticketMatchesFilters(withRobot, waitingView, ctx)).toBe(false);
    expect(ticketMatchesFilters(waiting, waitingView, ctx)).toBe(true);
    // a ticket without the field (older event) waits for a person
    expect(ticketMatchesFilters({ id: 3 }, waitingView, ctx)).toBe(true);
  });

  it("moves the ticket between the views when the robot hands it over", () => {
    const handedOver = { ...withRobot, externalBot: false, queueId: 7 };
    expect(ticketMatchesFilters(handedOver, robotView, ctx)).toBe(false);
    expect(ticketMatchesFilters(handedOver, waitingView, ctx)).toBe(true);
  });

  it("does not touch the lists without a view", () => {
    expect(ticketMatchesFilters(withRobot, EMPTY_FILTERS, ctx)).toBe(true);
    expect(ticketMatchesFilters(waiting, EMPTY_FILTERS, ctx)).toBe(true);
  });
});
