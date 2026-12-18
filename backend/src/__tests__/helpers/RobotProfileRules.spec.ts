import {
  ROBOT_NICHES,
  ROBOT_PROFILE_LIMITS,
  isRobotNiche,
  normalizeRobotProfile,
  robotProfileForEvent
} from "../../helpers/RobotProfileRules";

const errorCode = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    return `${(err as { statusCode: number }).statusCode} ${
      (err as { message: string }).message
    }`;
  }
  return "no error";
};

const INVALID = "400 ERR_ROBOT_PROFILE_INVALID";

describe("ROBOT_NICHES", () => {
  it("is the catalog of the spec, in the order shown on the screen", () => {
    expect(ROBOT_NICHES).toEqual([
      "advocacia",
      "contabilidade",
      "saude",
      "alimentacao",
      "transporte",
      "geral"
    ]);
    expect(isRobotNiche("saude")).toBe(true);
    expect(isRobotNiche("Saude")).toBe(false);
    expect(isRobotNiche("imobiliaria")).toBe(false);
    expect(isRobotNiche(undefined)).toBe(false);
  });
});

describe("normalizeRobotProfile", () => {
  it("turns the profile off without a niche", () => {
    expect(normalizeRobotProfile(null)).toBeNull();
    expect(normalizeRobotProfile(undefined)).toBeNull();
    expect(normalizeRobotProfile({})).toBeNull();
    expect(normalizeRobotProfile({ niche: "" })).toBeNull();
    expect(normalizeRobotProfile({ niche: "   " })).toBeNull();
    // the other fields do not matter while there is no niche
    expect(
      normalizeRobotProfile({ niche: null, displayName: "Exemplo" })
    ).toBeNull();
  });

  it("keeps the niche and the filled texts, trimmed", () => {
    expect(
      normalizeRobotProfile({
        niche: " advocacia ",
        displayName: "  Exemplo Advogados ",
        assistantName: "Ana",
        hours: "segunda a sexta, das 8h às 18h",
        address: "Rua Exemplo, 100, Salvador",
        site: "https://exemplo.com.br",
        phone: "(71) 3000-0000",
        notes: "Atendemos online.\r\nA primeira consulta é gratuita.\r\n"
      })
    ).toEqual({
      niche: "advocacia",
      displayName: "Exemplo Advogados",
      assistantName: "Ana",
      hours: "segunda a sexta, das 8h às 18h",
      address: "Rua Exemplo, 100, Salvador",
      site: "https://exemplo.com.br",
      phone: "(71) 3000-0000",
      notes: "Atendemos online.\nA primeira consulta é gratuita."
    });
  });

  it("leaves blank texts and unknown keys out", () => {
    expect(
      normalizeRobotProfile({
        niche: "geral",
        displayName: "   ",
        hours: "",
        phone: null,
        site: undefined,
        companyId: 99,
        password: "x"
      })
    ).toEqual({ niche: "geral" });
  });

  it("refuses a niche outside the catalog", () => {
    expect(
      errorCode(() => normalizeRobotProfile({ niche: "imobiliaria" }))
    ).toBe(INVALID);
    expect(errorCode(() => normalizeRobotProfile({ niche: "ADVOCACIA" }))).toBe(
      INVALID
    );
    expect(errorCode(() => normalizeRobotProfile({ niche: 3 }))).toBe(INVALID);
  });

  it("refuses something that is not an object", () => {
    expect(errorCode(() => normalizeRobotProfile("advocacia"))).toBe(INVALID);
    expect(errorCode(() => normalizeRobotProfile(["advocacia"]))).toBe(INVALID);
  });

  it("refuses a text that is not a string", () => {
    expect(
      errorCode(() => normalizeRobotProfile({ niche: "geral", phone: 71 }))
    ).toBe(INVALID);
  });

  it.each(Object.entries(ROBOT_PROFILE_LIMITS))(
    "accepts %s up to %i characters and refuses one more",
    (field, limit) => {
      expect(
        normalizeRobotProfile({ niche: "geral", [field]: "a".repeat(limit) })
      ).toEqual({ niche: "geral", [field]: "a".repeat(limit) });
      expect(
        errorCode(() =>
          normalizeRobotProfile({
            niche: "geral",
            [field]: "a".repeat(limit + 1)
          })
        )
      ).toBe(INVALID);
    }
  );

  it("counts the limit after trimming", () => {
    const limit = ROBOT_PROFILE_LIMITS.assistantName;
    expect(
      normalizeRobotProfile({
        niche: "geral",
        assistantName: `  ${"a".repeat(limit)}  `
      })
    ).toEqual({ niche: "geral", assistantName: "a".repeat(limit) });
  });
});

describe("robotProfileForEvent", () => {
  it("is null for a company without a niche", () => {
    expect(robotProfileForEvent(null)).toBeNull();
    expect(robotProfileForEvent(undefined)).toBeNull();
    expect(robotProfileForEvent({ niche: "" })).toBeNull();
  });

  it("uses the names of the contract and leaves empty fields out", () => {
    expect(
      robotProfileForEvent({
        niche: "contabilidade",
        displayName: "Exemplo Contábil",
        assistantName: "Bia",
        hours: "8h às 17h",
        address: "Av. Exemplo, 1",
        site: "https://contabil.exemplo",
        phone: "(71) 3111-1111",
        notes: "Atendemos MEI."
      })
    ).toEqual({
      nicho: "contabilidade",
      nomeExibido: "Exemplo Contábil",
      assistente: "Bia",
      horario: "8h às 17h",
      endereco: "Av. Exemplo, 1",
      site: "https://contabil.exemplo",
      telefone: "(71) 3111-1111",
      informacoes: "Atendemos MEI."
    });
    expect(robotProfileForEvent({ niche: "saude", phone: " " })).toEqual({
      nicho: "saude"
    });
  });

  it("is null for a saved profile that no longer passes the rules", () => {
    expect(robotProfileForEvent({ niche: "imobiliaria" })).toBeNull();
    expect(
      robotProfileForEvent({ niche: "geral", notes: "a".repeat(5000) })
    ).toBeNull();
  });
});
