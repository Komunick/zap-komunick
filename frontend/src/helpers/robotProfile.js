// Zap Komunick: niche and data of the company for the external robot, in the
// company form (docs/PRD.md, RF-044; docs/specs/robo-por-nicho.md). The
// catalog and the limits are the same as in backend/src/helpers/
// RobotProfileRules.ts, which checks them again before saving.

export const ROBOT_NICHES = [
  "advocacia",
  "contabilidade",
  "saude",
  "alimentacao",
  "transporte",
  "geral"
];

export const ROBOT_PROFILE_LIMITS = {
  displayName: 80,
  assistantName: 40,
  hours: 200,
  address: 200,
  site: 200,
  phone: 40,
  notes: 1500
};

const FIELDS = Object.keys(ROBOT_PROFILE_LIMITS);

/**
 * Values for the form: the niche and every text as a string, "" when empty.
 * A niche that is not in the catalog shows as "no robot".
 */
export const robotProfileToForm = profile => {
  const form = { niche: "" };
  FIELDS.forEach(field => {
    form[field] = "";
  });
  if (!profile || typeof profile !== "object") return form;
  if (ROBOT_NICHES.includes(profile.niche)) form.niche = profile.niche;
  FIELDS.forEach(field => {
    if (typeof profile[field] === "string") form[field] = profile[field];
  });
  return form;
};

/**
 * What goes to the server: null without a niche (the robot keeps its own
 * profile and the texts are dropped); otherwise the niche and the filled
 * texts, trimmed.
 */
export const robotProfileFromForm = form => {
  if (!form || !ROBOT_NICHES.includes(form.niche)) return null;
  const profile = { niche: form.niche };
  FIELDS.forEach(field => {
    const text = typeof form[field] === "string" ? form[field].trim() : "";
    if (text) profile[field] = text;
  });
  return profile;
};
