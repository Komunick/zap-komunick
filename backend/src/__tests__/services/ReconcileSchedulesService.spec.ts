import { Queue } from "bull";
import Schedule from "../../models/Schedule";
import reconcileSchedules from "../../services/ScheduleServices/ReconcileSchedulesService";

jest.mock("../../models/Schedule", () => ({
  findAll: jest.fn(),
  update: jest.fn(),
  create: jest.fn()
}));
jest.mock("../../models/Contact", () => ({}));
jest.mock("../../libs/socket", () => ({
  getIO: () => ({ to: () => ({ emit: jest.fn() }) })
}));
jest.mock("../../utils/logger", () => ({ logger: { error: jest.fn() } }));
jest.mock("../../database", () => ({
  transaction: (work: (t: object) => Promise<unknown>) => work({})
}));

const due = new Date("2027-01-20T10:00:00Z");
const add = jest.fn();
const getJob = jest.fn();
const queue = { add, getJob } as unknown as Queue;

function pending(changes: Partial<Schedule> = {}) {
  const row = {
    id: 1,
    companyId: 10,
    contactId: 31,
    sendAt: due,
    sentAt: null,
    status: "PENDENTE",
    recurrence: "daily",
    updatedAt: new Date(0),
    recurrencePending: false,
    timezone: "UTC",
    ...changes
  };
  (Schedule.findAll as jest.Mock).mockImplementation(async () => [{ ...row }]);
  (Schedule.update as jest.Mock).mockImplementation(
    async (fields, { where }) => {
      if (!Object.entries(where).every(([key, value]) => row[key] === value))
        return [0];
      Object.assign(row, fields);
      return [1];
    }
  );
  return row;
}

beforeEach(() => {
  (Schedule.create as jest.Mock).mockResolvedValue({
    companyId: 10,
    reload: jest.fn()
  });
  getJob.mockResolvedValue(null);
  add.mockResolvedValue({});
  jest.useFakeTimers();
  jest.setSystemTime(new Date(due.getTime() - 25000));
});
afterEach(() => {
  jest.useRealTimers();
});

it("claims the missed occurrence once and creates only the next future date across two scans", async () => {
  const row = pending();
  const after = new Date("2027-01-21T10:00:05Z");
  await Promise.all([
    reconcileSchedules(queue, after),
    reconcileSchedules(queue, after)
  ]);
  expect(add).not.toHaveBeenCalled();
  expect(row).toMatchObject({
    status: "ERRO",
    recurrencePending: false,
    deliveryStage: "ready"
  });
  expect(Schedule.create).toHaveBeenCalledTimes(1);
  expect(Schedule.create).toHaveBeenCalledWith(
    expect.objectContaining({
      sendAt: new Date("2027-01-22T10:00:00Z"),
      status: "PENDENTE"
    }),
    expect.objectContaining({ transaction: expect.anything() })
  );
});

it("reconciles an interrupted handoff to Redis using the same ID and expires without catch-up sends", async () => {
  const row = pending();
  add.mockRejectedValueOnce(new Error("offline"));
  await reconcileSchedules(queue);
  expect(row.status).toBe("AGENDADA");
  await reconcileSchedules(queue);
  expect(add).toHaveBeenCalledTimes(2);
  expect(add.mock.calls[0][2]).toMatchObject({
    delay: 25000,
    jobId: add.mock.calls[1][2].jobId
  });
  getJob.mockResolvedValueOnce({ getState: async () => "waiting" });
  await reconcileSchedules(queue);
  expect(add).toHaveBeenCalledTimes(2);
  await reconcileSchedules(queue, new Date(due.getTime() + 5000));
  expect(row.status).toBe("ERRO");
  expect(Schedule.create).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledTimes(2);
});

it("resumes a durable recurrence left after a failed insert", async () => {
  const row = pending({
    status: "ENVIADA",
    recurrencePending: true,
    sentAt: due
  });
  await reconcileSchedules(queue, new Date(due.getTime() + 1000));
  expect(row.recurrencePending).toBe(false);
  expect(Schedule.create).toHaveBeenCalledTimes(1);
  expect(add).not.toHaveBeenCalled();
});

it.each([
  ["sending", "ERRO"],
  ["accepted", "ENVIADA"],
  ["partial", "ERRO"]
] as const)(
  "never repeats a stale %s delivery",
  async (deliveryStage, status) => {
    const row = pending({ status: "ENVIANDO", deliveryStage });
    await reconcileSchedules(queue, new Date(due.getTime() + 3600000));
    expect(row.status).toBe(status);
    expect(add).not.toHaveBeenCalled();
    expect(Schedule.create).toHaveBeenCalledTimes(1);
  }
);
