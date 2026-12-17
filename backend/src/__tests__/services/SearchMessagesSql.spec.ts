import sequelize from "../../database";
import Message from "../../models/Message";
import { bodyContains } from "../../services/MessageServices/SearchMessagesService";

// Builds the condition the search sends to Postgres, without a database.
const sqlFor = (term: string): string => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { queryGenerator } = sequelize.getQueryInterface() as any;
  return queryGenerator.whereQuery(bodyContains(term), { model: Message });
};

describe("the condition of the search inside a conversation", () => {
  afterAll(() => sequelize.close());

  it("ignores case, accents and line breaks on both sides", () => {
    expect(sqlFor("Guia do FGTS")).toBe(
      `WHERE strpos(lower(immutable_unaccent(regexp_replace("Message"."body", '\\s+', ' ', 'g'))), lower(immutable_unaccent('Guia do FGTS'))) > 0`
    );
  });

  it.each(["R$ 100", "$1 :x ?", "100%", "a_b", "C:\\pasta"])(
    "keeps %p as it was typed",
    term => expect(sqlFor(term)).toContain(`immutable_unaccent('${term}')`)
  );

  it("keeps quotes inside the value", () => {
    expect(sqlFor("d'água') OR 1=1 --")).toContain(
      "immutable_unaccent('d''água'') OR 1=1 --')"
    );
  });
});
