import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { createTheme, ThemeProvider } from "@material-ui/core/styles";
import Metrics from "./index";
import api from "../../services/api";

jest.mock("../../services/api", () => ({ get: jest.fn() }));
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("recharts", () => ({
  Area: () => null,
  AreaChart: () => null,
  CartesianGrid: () => null,
  ResponsiveContainer: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null
}));

it("separates acceptance from human response in both breakdowns and CSV", async () => {
  const row = {
    created: 5,
    finished: 0,
    avgWait: 60,
    avgFirstResponse: 360,
    acceptancePercent: 100,
    slaPercent: 33.3
  };
  api.get.mockImplementation(async url => ({
    data:
      url === "/metrics"
        ? {
            period: { from: "2026-12-01", to: "2026-12-16" },
            totals: row,
            byQueue: [{ ...row, queueId: 1, name: "Fiscal" }],
            byUser: [{ ...row, userId: 2, name: "Bia" }],
            slaMinutes: 5,
            byDay: [],
            closeReasons: [],
            heatmap: []
          }
        : []
  }));
  const theme = createTheme({ komunick: { shadow: "none", accent: "#000" } });
  render(
    <ThemeProvider theme={theme}>
      <Metrics />
    </ThemeProvider>
  );
  expect(await screen.findAllByText("100%")).toHaveLength(3);
  expect(screen.getAllByText("33.3%")).toHaveLength(3);
  expect(screen.getAllByText("1 min")).toHaveLength(3);
  expect(screen.getAllByText("6 min")).toHaveLength(3);
  const previous = URL.createObjectURL;
  const download = jest
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  URL.createObjectURL = jest.fn(() => "blob:metrics");
  try {
    fireEvent.click(screen.getByText("metrics.export"));
    const blob = URL.createObjectURL.mock.calls[0][0];
    const file = new FileReader();
    const csv = await new Promise((resolve, reject) => {
      file.onload = () => resolve(file.result);
      file.onerror = reject;
      file.readAsText(blob);
    });
    expect(csv).toContain("metrics.kpi.avgWait;1 min");
    expect(csv).toContain("metrics.kpi.acceptance;100%");
    expect(csv).toContain("metrics.kpi.avgFirstResponse;6 min");
    expect(csv).toContain("metrics.kpi.sla;33.3%");
    expect(csv).toContain("Fiscal;5;0;1 min;100%;6 min;-;33.3%");
    expect(csv).toContain("Bia;0;5;1 min;100%;6 min;-;33.3%");
  } finally {
    URL.createObjectURL = previous;
    download.mockRestore();
  }
});
