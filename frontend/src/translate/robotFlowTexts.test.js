import { komunickMessages, robotFlowMessages } from "./languages/komunick";

// Zap Komunick (KOM-631): the "Robô" page has its texts in every language the
// page is translated to, and the reasons of the server all have words.
const flatKeys = (value, prefix = "") =>
  Object.entries(value).flatMap(([key, item]) =>
    typeof item === "string"
      ? [`${prefix}${key}`]
      : flatKeys(item, `${prefix}${key}.`)
  );

describe("robot flow texts", () => {
  const languages = ["pt", "en", "es"];
  const keys = flatKeys(robotFlowMessages.pt.robotFlow).sort();

  it("has the same texts in every language, none empty", () => {
    expect(keys.length).toBeGreaterThan(50);
    languages.forEach(language => {
      const texts = robotFlowMessages[language].robotFlow;
      expect(flatKeys(texts).sort()).toEqual(keys);
      const empty = flatKeys(texts).filter(key => {
        const text = key.split(".").reduce((at, part) => at[part], texts);
        return !text.trim();
      });
      expect(empty).toEqual([]);
    });
  });

  it("reaches the screen: page, menu entry and error of the server", () => {
    languages.forEach(language => {
      const { translations } = komunickMessages[language];
      expect(translations.robotFlow.title).toBeTruthy();
      expect(translations.mainDrawer.listItems.robotFlow).toBeTruthy();
      expect(translations.backendErrors.ERR_ROBOT_FLOW_INVALID).toBeTruthy();
      // KOM-653: the refusal of a key of no known provider
      expect(translations.backendErrors.ERR_ROBOT_AI_KEY_UNKNOWN).toBeTruthy();
      expect(translations.robotFlow.ai.recognized).toContain("{{provider}}");
    });
  });

  it("has words for every reason, kind, format and place the server sends", () => {
    const { reasons, kinds, kindHelp, formats, fields, parts, lists } =
      robotFlowMessages.pt.robotFlow;
    expect(Object.keys(reasons).sort()).toEqual(
      [
        "invalid",
        "placeholder",
        "repeated",
        "required",
        "too_long",
        "too_many",
        "too_short",
        "unknown_sector"
      ].sort()
    );
    expect(Object.keys(kinds).sort()).toEqual(["caso", "pedido", "resposta"]);
    expect(Object.keys(kindHelp).sort()).toEqual([
      "caso",
      "pedido",
      "resposta"
    ]);
    expect(Object.keys(formats).sort()).toEqual(
      ["cnpj", "cpf", "cpf_cnpj", "email", "numero", "telefone", "texto"].sort()
    );
    [
      "titulo",
      "descricao",
      "setor",
      "pergunta",
      "texto",
      "pedido",
      "aviso",
      "rotulo",
      "formato",
      "molde",
      "identificador",
      "setorPadrao"
    ].forEach(field => expect(fields[field]).toBeTruthy());
    ["subject", "option", "case", "field", "phrase"].forEach(part => {
      expect(parts[part]).toBeTruthy();
      expect(lists[part]).toBeTruthy();
    });
  });
});
