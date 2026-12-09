import {
  installHostedDeviceFilter,
  isHostedDevice,
  withoutHostedDevices
} from "../../helpers/HostedDeviceFilter";

const usync = () => [
  {
    id: "5571999990001@s.whatsapp.net",
    devices: {
      deviceList: [
        { id: 0 },
        { id: 3, keyIndex: 7 },
        { id: 99, keyIndex: 2, isHosted: true }
      ]
    }
  },
  {
    id: "5571999990002@s.whatsapp.net",
    devices: { deviceList: [{ id: 0 }, { id: 1, keyIndex: 4 }] }
  },
  { id: "5571999990003@s.whatsapp.net" }
];

describe("isHostedDevice", () => {
  it("is the device flagged as hosted or numbered 99", () => {
    expect(isHostedDevice({ id: 99 })).toBe(true);
    expect(isHostedDevice({ id: 5, isHosted: true })).toBe(true);
    expect(isHostedDevice({ id: 0 })).toBe(false);
    expect(isHostedDevice({ id: 3, keyIndex: 1, isHosted: false })).toBe(false);
  });
});

describe("withoutHostedDevices", () => {
  it("drops only the hosted device and keeps the phone and companions", () => {
    const { result, removed } = withoutHostedDevices(usync());
    expect(removed).toBe(1);
    const [first, second, third] = result as ReturnType<typeof usync>;
    expect(first.devices.deviceList.map(d => d.id)).toEqual([0, 3]);
    expect(second.devices.deviceList.map(d => d.id)).toEqual([0, 1]);
    expect(third).toEqual({ id: "5571999990003@s.whatsapp.net" });
  });

  it("returns the same list when nobody has a hosted device", () => {
    const list = usync().slice(1);
    expect(withoutHostedDevices(list)).toEqual({ result: list, removed: 0 });
  });

  it("does not touch the original result", () => {
    const list = usync();
    withoutHostedDevices(list);
    expect(list[0].devices.deviceList).toHaveLength(3);
  });

  it("passes anything that is not a list along", () => {
    expect(withoutHostedDevices(undefined)).toEqual({
      result: undefined,
      removed: 0
    });
  });
});

describe("installHostedDeviceFilter", () => {
  it("wraps extractDeviceJids once and reports what it left out", () => {
    const seen: unknown[] = [];
    const signal = {
      extractDeviceJids: jest.fn((result: unknown, ...rest: unknown[]) => {
        seen.push(result, rest);
        return "extracted";
      })
    };
    const original = signal.extractDeviceJids;
    const removed: number[] = [];

    expect(installHostedDeviceFilter(n => removed.push(n), signal)).toBe(true);
    const wrapped = signal.extractDeviceJids;
    expect(installHostedDeviceFilter(n => removed.push(n), signal)).toBe(true);
    expect(signal.extractDeviceJids).toBe(wrapped);

    expect(signal.extractDeviceJids(usync(), "me@s.whatsapp.net", true)).toBe(
      "extracted"
    );
    expect(original).toHaveBeenCalledTimes(1);
    const [passed, rest] = seen as [ReturnType<typeof usync>, unknown[]];
    expect(passed[0].devices.deviceList.map(d => d.id)).toEqual([0, 3]);
    expect(rest).toEqual(["me@s.whatsapp.net", true]);
    expect(removed).toEqual([1]);
  });

  it("patches the real library module", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require("path");
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const signal = require(
      path.join(
        path.dirname(require.resolve("libzapitu-rf")),
        "Utils",
        "signal.js"
      )
    );
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const utils = require(
      path.join(
        path.dirname(require.resolve("libzapitu-rf")),
        "Utils",
        "index.js"
      )
    );
    expect(installHostedDeviceFilter()).toBe(true);
    // messages-send.js calls it through lib/Utils, which must see the wrapper
    expect(utils.extractDeviceJids).toBe(signal.extractDeviceJids);
    const extracted = utils.extractDeviceJids(
      usync(),
      "5571999990009:1@s.whatsapp.net",
      false,
      "123456789:1@lid"
    );
    expect(extracted.map((d: { device: number }) => d.device)).toEqual([
      0, 3, 0, 1
    ]);
  });
});
