import React from "react";
import { act, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SocketContext } from "../../context/Socket/SocketContext";
import api from "../../services/api";
import CampaignReport from "./index";
import { komunickMessages } from "../../translate/languages/komunick";

jest.mock("react-router-dom", () => ({
  useParams: () => ({ campaignId: "42" })
}));
jest.mock("../../services/api", () => ({ get: jest.fn() }));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("../../hooks/useDate", () => ({
  useDate: () => ({ datetimeToClient: () => "-" })
}));
jest.mock(
  "../../components/MainContainer",
  () =>
    ({ children }) =>
      children
);
jest.mock(
  "../../components/MainHeader",
  () =>
    ({ children }) =>
      children
);
jest.mock(
  "../../components/Title",
  () =>
    ({ children }) =>
      children
);
jest.mock(
  "../../components/Dashboard/CardCounter",
  () =>
    ({ title, value }) => <div data-testid={title}>{value}</div>
);

const report = {
  campaign: { id: 42, confirmation: true },
  valids: 7,
  accepted: 4,
  delivered: 3,
  declined: 1,
  failed: 2
};
function setup() {
  const socket = { on: jest.fn(), disconnect: jest.fn() };
  const manager = { GetSocket: () => socket };
  render(
    <SocketContext.Provider value={manager}>
      <CampaignReport />
    </SocketContext.Provider>
  );
  return data => act(() => socket.on.mock.calls[0][1](data));
}
test("separates accepted, delivered, failed and declined counts and ignores other campaigns", async () => {
  api.get.mockResolvedValue({ data: report });
  const emit = setup();
  expect(
    await screen.findByTestId("campaignDelivery.accepted")
  ).toHaveTextContent("4");
  expect(screen.getByTestId("Entregues")).toHaveTextContent("3");
  expect(screen.getByTestId("campaignDelivery.failed")).toHaveTextContent("2");
  expect(screen.getByTestId("campaignDelivery.declined")).toHaveTextContent(
    "1"
  );
  emit({ ...report, campaign: { id: 99 }, delivered: 7 });
  expect(screen.getByTestId("Entregues")).toHaveTextContent("3");
  emit({ ...report, delivered: 4 });
  expect(screen.getByTestId("Entregues")).toHaveTextContent("4");
});
test("keeps the latest socket receipt when an old initial response arrives later", async () => {
  let finish;
  api.get.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const emit = setup();
  emit({ ...report, campaign: { id: 42, confirmation: false }, delivered: 4 });
  await act(async () => finish({ data: report }));
  expect(screen.getByTestId("Entregues")).toHaveTextContent("4");
  expect(screen.queryByTestId("campaignDelivery.declined")).toBeNull();
});
test("keeps legacy reports usable without inventing counters", async () => {
  api.get.mockResolvedValue({
    data: { campaign: { id: 42 }, valids: 0, delivered: 0 }
  });
  setup();
  await act(async () => {});
  expect(screen.queryByTestId("campaignDelivery.failed")).toBeNull();
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
});
test.each(["pt", "pt_PT", "es", "en"])("has delivery labels in %s", locale => {
  const { campaignDelivery } = komunickMessages[locale].translations;
  expect(Object.keys(campaignDelivery).sort()).toEqual([
    "accepted",
    "declined",
    "failed"
  ]);
});
