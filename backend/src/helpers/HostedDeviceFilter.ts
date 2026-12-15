// Zap Komunick: contacts with a hosted device (docs/TAD.md, "Aparelho hospedado").
//
// A business that uses WhatsApp Business together with the Cloud API has, besides
// its phone, a "hosted" device (id 99, `is_hosted="true"` in the device list).
// WhatsApp only accepts that device on the hosted domain; libzapitu-rf addresses
// it as an ordinary device (`user:99@s.whatsapp.net`), the key fetch before the
// send is refused with "bad-request" and the whole message fails with
// ERR_SENDING_WAPP_MSG, only for those contacts. Seen in production on
// 09/12/2026. Baileys 7 moves the device to the hosted domain; the library has
// no such domain, so here the hosted device is left out and the message goes to
// the phone and the other devices of the contact, as before WhatsApp started
// listing it.

import path from "path";

export const HOSTED_DEVICE_ID = 99;

type DeviceEntry = { id?: number; keyIndex?: number; isHosted?: boolean };
type UserResult = { id?: string; devices?: { deviceList?: DeviceEntry[] } };
type ExtractDeviceJids = (result: unknown, ...rest: unknown[]) => unknown;

type SignalModule = {
  extractDeviceJids: ExtractDeviceJids & { zkHostedFilter?: true };
};

export function isHostedDevice(device: DeviceEntry): boolean {
  return (
    !!device && (device.isHosted === true || device.id === HOSTED_DEVICE_ID)
  );
}

/** The USync result without hosted devices, and how many were left out. */
export function withoutHostedDevices(result: unknown): {
  result: unknown;
  removed: number;
} {
  if (!Array.isArray(result)) return { result, removed: 0 };
  let removed = 0;
  const filtered = (result as UserResult[]).map(user => {
    const deviceList = user?.devices?.deviceList;
    if (!Array.isArray(deviceList)) return user;
    const kept = deviceList.filter(device => !isHostedDevice(device));
    if (kept.length === deviceList.length) return user;
    removed += deviceList.length - kept.length;
    return { ...user, devices: { ...user.devices, deviceList: kept } };
  });
  return { result: removed ? filtered : result, removed };
}

function loadSignalModule(): SignalModule {
  // lib/Utils/signal.js is not in the package "exports"; an absolute path is
  // the same module instance messages-send.js reads through lib/Utils.
  const libDir = path.dirname(require.resolve("libzapitu-rf"));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(path.join(libDir, "Utils", "signal.js"));
}

/**
 * Wraps extractDeviceJids of libzapitu-rf so hosted devices never reach the
 * key fetch. Idempotent. Only the single-process socket is covered: the
 * multi-threaded one (useMultiThreadedWbot) runs the library in a worker.
 */
export function installHostedDeviceFilter(
  onRemoved: (removed: number) => void = () => undefined,
  signal: SignalModule = loadSignalModule()
): boolean {
  const original = signal.extractDeviceJids;
  if (typeof original !== "function") return false;
  if (original.zkHostedFilter) return true;

  const wrapped = ((result: unknown, ...rest: unknown[]) => {
    const { result: kept, removed } = withoutHostedDevices(result);
    if (removed) onRemoved(removed);
    return original(kept, ...rest);
  }) as SignalModule["extractDeviceJids"];
  wrapped.zkHostedFilter = true;
  signal.extractDeviceJids = wrapped;
  return true;
}
