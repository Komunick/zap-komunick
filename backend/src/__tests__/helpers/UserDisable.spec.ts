import {
  ACCESS_TOKEN_LIFETIME_MS,
  clearRevokedUserSessions,
  isAccessTokenRevoked,
  isUserDisabled,
  resetRevokedUserSessions,
  revokeUserSessions,
  userStatusChangeError,
  wantsDisabledUsers
} from "../../helpers/UserDisable";

const admin = { id: 10, companyId: 2, profile: "admin", super: false };
const agent = { id: 20, companyId: 2, super: false };

describe("isUserDisabled", () => {
  it("is disabled only with a date", () => {
    expect(isUserDisabled({ disabledAt: new Date() })).toBe(true);
    expect(isUserDisabled({ disabledAt: "2026-11-30T12:00:00Z" })).toBe(true);
    expect(isUserDisabled({ disabledAt: null })).toBe(false);
    expect(isUserDisabled({})).toBe(false);
    expect(isUserDisabled(null)).toBe(false);
  });
});

describe("userStatusChangeError", () => {
  it("lets a company admin disable a member of the same company", () => {
    expect(userStatusChangeError(admin, agent)).toBeNull();
  });

  it("refuses an agent", () => {
    expect(userStatusChangeError({ ...admin, profile: "user" }, agent)).toBe(
      "ERR_NO_PERMISSION"
    );
  });

  it("refuses an admin of another company", () => {
    expect(userStatusChangeError({ ...admin, companyId: 3 }, agent)).toBe(
      "ERR_FORBIDDEN"
    );
  });

  it("refuses a company admin touching a super user", () => {
    expect(userStatusChangeError(admin, { ...agent, super: true })).toBe(
      "ERR_FORBIDDEN"
    );
  });

  it("lets a super user act in any company", () => {
    expect(
      userStatusChangeError(
        { id: 5, companyId: 1, profile: "admin", super: true },
        agent
      )
    ).toBeNull();
  });

  it("never disables the first account", () => {
    expect(
      userStatusChangeError(
        { id: 5, companyId: 1, profile: "admin", super: true },
        { id: 1, companyId: 1, super: true }
      )
    ).toBe("ERR_FORBIDDEN");
  });

  it("never lets anyone lock themselves out", () => {
    expect(userStatusChangeError(admin, { ...agent, id: admin.id })).toBe(
      "ERR_CANNOT_DISABLE_SELF"
    );
  });

  it("answers not found and no permission for missing records", () => {
    expect(userStatusChangeError(admin, null)).toBe("ERR_NO_USER_FOUND");
    expect(userStatusChangeError(null, agent)).toBe("ERR_NO_PERMISSION");
  });
});

describe("wantsDisabledUsers", () => {
  it("only accepts an explicit yes", () => {
    expect(wantsDisabledUsers("true")).toBe(true);
    expect(wantsDisabledUsers("1")).toBe(true);
    expect(wantsDisabledUsers(true)).toBe(true);
    expect(wantsDisabledUsers(undefined)).toBe(false);
    expect(wantsDisabledUsers("false")).toBe(false);
    expect(wantsDisabledUsers(["true"])).toBe(false);
  });
});

describe("access tokens of a disabled account", () => {
  const disabledAt = Date.UTC(2026, 10, 30, 15, 0, 0);
  const seconds = (ms: number) => Math.floor(ms / 1000);

  beforeEach(() => resetRevokedUserSessions());

  it("accepts every token of an account never disabled", () => {
    expect(isAccessTokenRevoked(20, seconds(disabledAt), disabledAt)).toBe(
      false
    );
  });

  it("refuses a token issued before the account was disabled", () => {
    revokeUserSessions(20, disabledAt);
    expect(
      isAccessTokenRevoked(20, seconds(disabledAt - 60_000), disabledAt + 1000)
    ).toBe(true);
    // same second, issued just before: refused
    expect(isAccessTokenRevoked("20", seconds(disabledAt), disabledAt)).toBe(
      true
    );
  });

  it("refuses a token without issue time", () => {
    revokeUserSessions(20, disabledAt);
    expect(isAccessTokenRevoked(20, undefined, disabledAt)).toBe(true);
  });

  it("does not touch other accounts", () => {
    revokeUserSessions(20, disabledAt);
    expect(
      isAccessTokenRevoked(21, seconds(disabledAt - 60_000), disabledAt)
    ).toBe(false);
  });

  it("forgets the account once every old token has expired", () => {
    revokeUserSessions(20, disabledAt);
    const later = disabledAt + ACCESS_TOKEN_LIFETIME_MS + 1;
    expect(isAccessTokenRevoked(20, seconds(disabledAt - 1000), later)).toBe(
      false
    );
  });

  it("accepts the new tokens after the account is enabled again", () => {
    revokeUserSessions(20, disabledAt);
    clearRevokedUserSessions(20);
    expect(isAccessTokenRevoked(20, seconds(disabledAt), disabledAt)).toBe(
      false
    );
  });
});
