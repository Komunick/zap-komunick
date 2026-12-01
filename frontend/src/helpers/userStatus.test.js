import {
  canChangeUserStatus,
  isUserDisabled,
  userOptionLabel,
  userStatusLabel
} from "./userStatus";
import { i18n } from "../translate/i18n";

const originalLanguage = i18n.language;

beforeAll(async () => {
  await i18n.changeLanguage("pt");
});

afterAll(async () => {
  await i18n.changeLanguage(originalLanguage);
});

const admin = { id: 10, profile: "admin", super: false };
const agent = { id: 20, name: "Ana", profile: "user" };

test("an account is disabled only with a date", () => {
  expect(isUserDisabled({ disabledAt: "2026-11-30T15:00:00.000Z" })).toBe(true);
  expect(isUserDisabled({ disabledAt: null })).toBe(false);
  expect(isUserDisabled(null)).toBe(false);
});

test("only an admin sees the button, never for themselves or the first account", () => {
  expect(canChangeUserStatus(admin, agent)).toBe(true);
  expect(canChangeUserStatus({ ...admin, profile: "user" }, agent)).toBe(false);
  expect(canChangeUserStatus(admin, { ...agent, id: 10 })).toBe(false);
  expect(canChangeUserStatus(admin, { ...agent, id: 1 })).toBe(false);
  expect(canChangeUserStatus(admin, { ...agent, super: true })).toBe(false);
  expect(
    canChangeUserStatus({ ...admin, super: true }, { ...agent, super: true })
  ).toBe(true);
  expect(canChangeUserStatus(null, agent)).toBe(false);
});

test("the chip says since when the account is disabled", () => {
  const label = userStatusLabel({ disabledAt: "2026-11-30T15:00:00.000Z" });
  expect(label).toMatch(/^Desativado desde 30\/11\/2026 \d\d:\d\d$/);
  expect(userStatusLabel({ disabledAt: null })).toBe("");
});

test("filters mark the disabled accounts", () => {
  expect(userOptionLabel(agent)).toBe("Ana");
  expect(
    userOptionLabel({ ...agent, disabledAt: "2026-11-30T15:00:00.000Z" })
  ).toBe("Ana (desativado)");
});
