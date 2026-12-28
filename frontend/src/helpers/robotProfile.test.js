import {
  ROBOT_NICHES,
  ROBOT_PROFILE_LIMITS,
  robotProfileFromForm,
  robotProfileToForm
} from "./robotProfile";
import { komunickMessages } from "../translate/languages/komunick";

const EMPTY = {
  niche: "",
  displayName: "",
  assistantName: "",
  hours: "",
  address: "",
  site: "",
  phone: "",
  notes: ""
};

it("starts the form empty for a company without a robot profile", () => {
  expect(robotProfileToForm(null)).toEqual(EMPTY);
  expect(robotProfileToForm(undefined)).toEqual(EMPTY);
});

it("fills the form with the saved profile", () => {
  expect(
    robotProfileToForm({
      niche: "saude",
      displayName: "Clínica Exemplo",
      hours: "8h às 18h"
    })
  ).toEqual({
    ...EMPTY,
    niche: "saude",
    displayName: "Clínica Exemplo",
    hours: "8h às 18h"
  });
});

it("shows a niche outside the catalog as no robot", () => {
  expect(robotProfileToForm({ niche: "imobiliaria" }).niche).toBe("");
});

it("sends null when no niche is chosen, even with texts filled", () => {
  expect(robotProfileFromForm(EMPTY)).toBeNull();
  expect(robotProfileFromForm({ ...EMPTY, displayName: "Exemplo" })).toBeNull();
  expect(robotProfileFromForm(undefined)).toBeNull();
});

it("sends the niche and only the filled texts, trimmed", () => {
  expect(
    robotProfileFromForm({
      ...EMPTY,
      niche: "transporte",
      assistantName: "  Leo ",
      phone: "   ",
      notes: "Coletas em Salvador e região.\n"
    })
  ).toEqual({
    niche: "transporte",
    assistantName: "Leo",
    notes: "Coletas em Salvador e região."
  });
});

it("uses the catalog and the limits of the server", () => {
  expect(ROBOT_NICHES).toEqual([
    "advocacia",
    "contabilidade",
    "saude",
    "alimentacao",
    "transporte",
    "geral"
  ]);
  expect(ROBOT_PROFILE_LIMITS).toEqual({
    displayName: 80,
    assistantName: 40,
    hours: 200,
    address: 200,
    site: 200,
    phone: 40,
    notes: 1500
  });
});

it.each(["pt", "pt_PT", "en", "es"])(
  "has a name for every niche and the field labels in %s",
  language => {
    const { robotProfile, backendErrors } =
      komunickMessages[language].translations;
    ROBOT_NICHES.forEach(niche => {
      expect(robotProfile.niches[niche]).toEqual(expect.any(String));
    });
    Object.keys(ROBOT_PROFILE_LIMITS).forEach(field => {
      expect(robotProfile[field]).toEqual(expect.any(String));
    });
    expect(robotProfile.title).toEqual(expect.any(String));
    expect(robotProfile.none).toEqual(expect.any(String));
    expect(backendErrors.ERR_ROBOT_PROFILE_INVALID).toEqual(expect.any(String));
  }
);
