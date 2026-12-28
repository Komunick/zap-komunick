import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@material-ui/core/styles";
import TicketsManagerTabs from ".";
import { AuthContext } from "../../context/Auth/AuthContext";
import { createKomunickTheme } from "../../theme/komunick";

// Zap Komunick: the search field is always on screen, above the views
// (docs/PRD.md, RF-040).

jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("../../context/Auth/AuthContext", () => ({
  AuthContext: require("react").createContext({})
}));
jest.mock("../../hooks/useSettings", () => () => ({
  getSetting: async () => "disabled"
}));
jest.mock("../NewTicketModal", () => () => null);
jest.mock("../ContactSelect", () => ({ ContactSelect: () => null }));
jest.mock("../ClientMatches", () => () => null);
jest.mock("../TagsFilter", () => ({ TagsFilter: () => null }));
jest.mock("../UsersFilter", () => ({ UsersFilter: () => null }));
jest.mock("../TicketsFilters", () => ({
  EMPTY_FILTERS: {},
  TicketsFilterButton: () => null
}));
jest.mock("../TicketsBulk", () => ({
  BulkBar: () => null,
  BulkSelectionContext: require("react").createContext(null),
  useBulkSelectionState: () => ({
    selecting: false,
    start: jest.fn(),
    stop: jest.fn()
  })
}));
const mockLists = {};
jest.mock(
  "../TicketsListCustom",
  () =>
    ({ isSearch, searchParam, status, listKey, filters, updateCount }) => {
      // the test reads what each list was asked for and reports its count
      mockLists[listKey || status] = { filters, updateCount };
      return (
        <div data-testid={isSearch ? "results" : `list-${listKey || status}`}>
          {searchParam}
        </div>
      );
    }
);

const field = () => screen.getByLabelText("tickets.search.placeholder");
const tabNamed = name => screen.getByRole("tab", { name });
const selected = () =>
  screen
    .getAllByRole("tab")
    .filter(tab => tab.getAttribute("aria-selected") === "true")
    .map(tab => tab.textContent);

beforeEach(async () => {
  jest.useFakeTimers();
  localStorage.clear();
  await act(async () => {
    render(
      <MemoryRouter>
        <ThemeProvider theme={createKomunickTheme({ mode: "light" })}>
          <AuthContext.Provider
            value={{ user: { id: 101, profile: "user", queues: [{ id: 1 }] } }}
          >
            <TicketsManagerTabs />
          </AuthContext.Provider>
        </ThemeProvider>
      </MemoryRouter>
    );
  });
});
afterEach(() => jest.useRealTimers());

test("typing opens the results and searches once the typing stops", () => {
  expect(screen.queryByTestId("results")).toBeNull();

  fireEvent.change(field(), { target: { value: "Nota" } });
  fireEvent.change(field(), { target: { value: "Nota Fiscal" } });
  expect(screen.getByTestId("results").textContent).toBe("");
  expect(selected()).toEqual([]);

  act(() => jest.advanceTimersByTime(500));
  expect(screen.getByTestId("results").textContent).toBe("nota fiscal");
});

test("closing the search goes back to the view it was opened from", () => {
  fireEvent.click(tabNamed("tickets.tabs.closed.title"));
  fireEvent.click(field());
  fireEvent.change(field(), { target: { value: "nota" } });
  fireEvent.click(screen.getByRole("button", { name: "ticketSearch.close" }));

  expect(selected()).toEqual(["tickets.tabs.closed.title"]);
  expect(field().value).toBe("");
  act(() => jest.advanceTimersByTime(500));
  fireEvent.click(field());
  expect(screen.getByTestId("results").textContent).toBe("");
});

test("choosing a view leaves the search and empties the field", () => {
  fireEvent.change(field(), { target: { value: "nota" } });
  fireEvent.click(tabNamed("tickets.views.waiting"));

  expect(screen.queryByTestId("results")).toBeNull();
  expect(selected()).toEqual(["tickets.views.waiting"]);
  expect(field().value).toBe("");
});

// Zap Komunick (KOM-630): "Com o robô" shows who is talking to the external
// robot.
test("the robot view only shows while someone is with the robot", () => {
  const robotTab = () =>
    screen.queryByRole("tab", { name: /externalBot\.withRobot/ });
  expect(robotTab()).toBeNull();

  act(() => mockLists.robot.updateCount(2));
  expect(robotTab()).not.toBeNull();
  expect(robotTab().textContent).toContain("2");

  fireEvent.click(robotTab());
  expect(selected()).toEqual([robotTab().textContent]);

  // still on screen while it is the view open, even after the last one leaves
  act(() => mockLists.robot.updateCount(0));
  expect(robotTab()).not.toBeNull();
  fireEvent.click(tabNamed("tickets.views.waiting"));
  expect(robotTab()).toBeNull();
});

// Zap Komunick (KOM-635): the attendant follows the robot from "Aguardando"
// too. With the robot answering until someone accepts, a ticket it already
// forwarded to a sector would otherwise never show to that sector.
test("the waiting list keeps the tickets the robot list shows", () => {
  expect(mockLists.pending.filters.robot).toBeUndefined();
  expect(mockLists.robot.filters.robot).toBe("only");
  expect(mockLists.open.filters.robot).toBeUndefined();
});
