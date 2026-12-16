import sequelize from "../../database";
import MetricsService from "../../services/ReportService/MetricsService";

jest.mock("../../database", () => ({ query: jest.fn() }));
jest.mock("../../models/User", () => ({ findAll: async () => [] }));
jest.mock("../../models/Queue", () => ({ findAll: async () => [] }));
jest.mock("../../models/CloseReason", () => ({ findAll: async () => [] }));
jest.mock("../../helpers/CheckSettings", () => ({
  GetCompanySetting: async () => "5"
}));

it("reports acceptance and response separately for totals and both tables", async () => {
  const row = {
    accepted: 4,
    acceptedInTime: 4,
    avgWait: 60,
    avgFirstResponse: 360,
    responseBase: 3,
    answeredInTime: 1
  };
  const queries = sequelize.query as jest.Mock;
  queries.mockImplementation(async sql =>
    sql.includes('AS "responseBase"') ? [row] : []
  );
  const data = await MetricsService(10, {
    from: "2026-12-16",
    to: "2026-12-16",
    days: 1,
    queueId: null,
    userId: null
  });
  [data.totals, data.byQueue[0], data.byUser[0]].forEach(item => {
    expect(item).toMatchObject({
      acceptancePercent: 100,
      slaPercent: 33.3,
      avgWait: 60,
      avgFirstResponse: 360
    });
  });
  const [sql, options] = queries.mock.calls[0];
  expect(sql).toContain('tt."firstHumanResponseAt" - tt."firstInboundAt"');
  expect(sql).toContain('CURRENT_TIMESTAMP - tt."firstInboundAt"');
  expect(options.replacements.slaSeconds).toBe(300);
});
