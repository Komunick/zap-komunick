import {
  parseRobotFlow,
  robotBlockWithFlow,
  robotFlowFieldKey,
  ROBOT_FLOW_LIMITS
} from "../../helpers/RobotFlowRules";
import { buildExternalBotEvent } from "../../helpers/ExternalBotRules";

// Zap Komunick (KOM-631): the flow the company builds in the "Robô" page.

const SECTORS = ["Fiscal", "Financeiro", "Atendimento geral"];

const request = (extra: Record<string, unknown> = {}) => ({
  titulo: "Segunda via",
  molde: "pedido",
  ...extra
});
const subject = (extra: Record<string, unknown> = {}) => ({
  titulo: "Boletos",
  setor: "Financeiro",
  opcoes: [request()],
  ...extra
});
const flowWith = (extra: Record<string, unknown> = {}) => ({
  assuntos: [subject()],
  ...extra
});
const issueOf = (value: unknown, sectors: string[] | null = SECTORS) =>
  parseRobotFlow(value, sectors).issue;
const many = (n: number, make: (i: number) => unknown) =>
  Array.from({ length: n }, (_, i) => make(i));

describe("parseRobotFlow", () => {
  it("has no flow when nothing is sent", () => {
    expect(parseRobotFlow(null, SECTORS)).toEqual({ flow: null });
    expect(parseRobotFlow(undefined, SECTORS)).toEqual({ flow: null });
  });

  it("stores a flow with the three kinds of option, trimmed and without empty fields", () => {
    const { flow } = parseRobotFlow(
      {
        identificador: { rotulo: " CNPJ ", formato: "cnpj" },
        setorPadrao: "Atendimento geral",
        intruso: "x",
        assuntos: [
          {
            titulo: "  Boletos ",
            descricao: "",
            setor: "Financeiro",
            pergunta: " Sobre o boleto: ",
            frases: [" segunda via do boleto ", "segunda via do boleto", ""],
            opcoes: [
              {
                titulo: "Vencimento",
                molde: "resposta",
                texto: " O boleto vence no dia 10. ",
                pedido: "não é de resposta"
              },
              {
                titulo: "Segunda via",
                molde: "pedido",
                pedido: "Quer a segunda via do boleto.",
                aviso: "Confirmar o CNPJ.",
                texto: "não é de pedido",
                dados: [
                  { pergunta: "De qual mês?", rotulo: "Mês do boleto" },
                  {
                    pergunta: "Qual o valor?",
                    rotulo: "Valor",
                    formato: "numero"
                  }
                ]
              },
              {
                titulo: "Não reconheço",
                molde: "caso",
                pergunta: "O que aconteceu?",
                casos: [
                  {
                    titulo: "Cobrado a mais",
                    texto: "Vamos conferir.",
                    tomSobrio: true
                  },
                  { titulo: "Já paguei", texto: "Envie o comprovante." }
                ]
              }
            ]
          }
        ]
      },
      SECTORS
    );
    expect(flow).toEqual({
      identificador: { rotulo: "CNPJ", formato: "cnpj" },
      setorPadrao: "Atendimento geral",
      assuntos: [
        {
          titulo: "Boletos",
          setor: "Financeiro",
          pergunta: "Sobre o boleto:",
          frases: ["segunda via do boleto"],
          opcoes: [
            {
              titulo: "Vencimento",
              molde: "resposta",
              texto: "O boleto vence no dia 10."
            },
            {
              titulo: "Segunda via",
              molde: "pedido",
              pedido: "Quer a segunda via do boleto.",
              aviso: "Confirmar o CNPJ.",
              dados: [
                {
                  pergunta: "De qual mês?",
                  guarda: "mes_do_boleto",
                  rotulo: "Mês do boleto",
                  formato: "texto"
                },
                {
                  pergunta: "Qual o valor?",
                  guarda: "valor",
                  rotulo: "Valor",
                  formato: "numero"
                }
              ]
            },
            {
              titulo: "Não reconheço",
              molde: "caso",
              pergunta: "O que aconteceu?",
              casos: [
                {
                  titulo: "Cobrado a mais",
                  texto: "Vamos conferir.",
                  tomSobrio: true
                },
                { titulo: "Já paguei", texto: "Envie o comprovante." }
              ]
            }
          ]
        }
      ]
    });
  });

  it("needs at least one subject and one option in each subject", () => {
    expect(issueOf({})).toEqual({ path: "assuntos", reason: "required" });
    expect(issueOf({ assuntos: [] })).toEqual({
      path: "assuntos",
      reason: "required"
    });
    expect(issueOf(flowWith({ assuntos: [subject({ opcoes: [] })] }))).toEqual({
      path: "assuntos.0.opcoes",
      reason: "required"
    });
    expect(issueOf("texto")).toEqual({ path: "", reason: "invalid" });
    expect(issueOf([])).toEqual({ path: "", reason: "invalid" });
  });

  it("keeps the menus inside what the WhatsApp list shows", () => {
    const { subjects, options, title, description } = ROBOT_FLOW_LIMITS;
    expect(
      issueOf({
        assuntos: many(subjects + 1, i => subject({ titulo: `Assunto ${i}` }))
      })
    ).toEqual({
      path: "assuntos",
      reason: "too_many"
    });
    expect(
      parseRobotFlow(
        { assuntos: many(subjects, i => subject({ titulo: `Assunto ${i}` })) },
        SECTORS
      ).flow?.assuntos
    ).toHaveLength(subjects);
    expect(
      issueOf(
        flowWith({
          assuntos: [
            subject({
              opcoes: many(options + 1, i => request({ titulo: `Opção ${i}` }))
            })
          ]
        })
      )
    ).toEqual({ path: "assuntos.0.opcoes", reason: "too_many" });
    expect(
      issueOf(
        flowWith({ assuntos: [subject({ titulo: "x".repeat(title + 1) })] })
      )
    ).toEqual({
      path: "assuntos.0.titulo",
      reason: "too_long"
    });
    expect(issueOf(flowWith({ assuntos: [subject({ titulo: "x" })] }))).toEqual(
      {
        path: "assuntos.0.titulo",
        reason: "too_short"
      }
    );
    expect(
      issueOf(
        flowWith({
          assuntos: [subject({ descricao: "x".repeat(description + 1) })]
        })
      )
    ).toEqual({
      path: "assuntos.0.descricao",
      reason: "too_long"
    });
  });

  it("refuses two items with the same title in the same menu", () => {
    expect(
      issueOf({ assuntos: [subject(), subject({ titulo: "boletos" })] })
    ).toEqual({
      path: "assuntos.1.titulo",
      reason: "repeated"
    });
    expect(
      issueOf(
        flowWith({ assuntos: [subject({ opcoes: [request(), request()] })] })
      )
    ).toEqual({
      path: "assuntos.0.opcoes.1.titulo",
      reason: "repeated"
    });
  });

  it("compares titles as the robot does, without accents, capitals and punctuation", () => {
    expect(
      issueOf({
        assuntos: [
          subject({ titulo: "Emissão de notas" }),
          subject({ titulo: "EMISSAO de notas!" })
        ]
      })
    ).toEqual({ path: "assuntos.1.titulo", reason: "repeated" });
    expect(
      issueOf({
        assuntos: [
          subject({ titulo: "Notas" }),
          subject({ titulo: "Notas fiscais" })
        ]
      })
    ).toBeUndefined();
  });

  it("points a subject only to a sector of the company", () => {
    expect(
      issueOf(flowWith({ assuntos: [subject({ setor: "Jurídico" })] }))
    ).toEqual({
      path: "assuntos.0.setor",
      reason: "unknown_sector"
    });
    expect(issueOf(flowWith({ assuntos: [subject({ setor: "" })] }))).toEqual({
      path: "assuntos.0.setor",
      reason: "required"
    });
    expect(issueOf(flowWith({ setorPadrao: "Jurídico" }))).toEqual({
      path: "setorPadrao",
      reason: "unknown_sector"
    });
    // the event sends what is stored even after a sector is renamed
    expect(
      issueOf(flowWith({ assuntos: [subject({ setor: "Jurídico" })] }), null)
    ).toBeUndefined();
  });

  it("asks of each kind of option what it needs", () => {
    const option = (extra: Record<string, unknown>) =>
      flowWith({ assuntos: [subject({ opcoes: [extra] })] });
    const at = "assuntos.0.opcoes.0";
    expect(issueOf(option({ titulo: "Sem tipo" }))).toEqual({
      path: `${at}.molde`,
      reason: "required"
    });
    expect(
      issueOf(option({ titulo: "Tipo errado", molde: "enquete" }))
    ).toEqual({ path: `${at}.molde`, reason: "invalid" });
    expect(issueOf(option({ titulo: "Resposta", molde: "resposta" }))).toEqual({
      path: `${at}.texto`,
      reason: "required"
    });
    expect(
      issueOf(
        option({
          titulo: "Resposta",
          molde: "resposta",
          texto: "a\n\nb\n\nc\n\nd"
        })
      )
    ).toEqual({
      path: `${at}.texto`,
      reason: "too_many"
    });
    expect(
      issueOf(
        option({
          titulo: "Casos",
          molde: "caso",
          casos: [{ titulo: "Um", texto: "x" }]
        })
      )
    ).toEqual({
      path: `${at}.pergunta`,
      reason: "required"
    });
    expect(
      issueOf(option({ titulo: "Casos", molde: "caso", pergunta: "Qual?" }))
    ).toEqual({
      path: `${at}.casos`,
      reason: "required"
    });
    expect(
      issueOf(
        option({
          titulo: "Casos",
          molde: "caso",
          pergunta: "Qual?",
          casos: [{ titulo: "Um" }]
        })
      )
    ).toEqual({ path: `${at}.casos.0.texto`, reason: "required" });
  });

  it("asks the client for at most three data in a request", () => {
    const fields = (n: number) =>
      many(n, i => ({ pergunta: `Pergunta ${i}?`, rotulo: `Dado ${i}` }));
    const withFields = (dados: unknown) =>
      flowWith({ assuntos: [subject({ opcoes: [request({ dados })] })] });
    expect(issueOf(withFields(fields(4)))).toEqual({
      path: "assuntos.0.opcoes.0.dados",
      reason: "too_many"
    });
    expect(
      parseRobotFlow(withFields(fields(3)), SECTORS).flow?.assuntos[0].opcoes[0]
        .dados
    ).toHaveLength(3);
    expect(issueOf(withFields([{ pergunta: "Qual?" }]))).toEqual({
      path: "assuntos.0.opcoes.0.dados.0.rotulo",
      reason: "required"
    });
    expect(
      issueOf(withFields([{ pergunta: "Qual?", rotulo: "CPF", formato: "rg" }]))
    ).toEqual({
      path: "assuntos.0.opcoes.0.dados.0.formato",
      reason: "invalid"
    });
  });

  it("names each data from its label, without repeating and without the names the model uses", () => {
    expect(robotFlowFieldKey("Mês do boleto", [])).toBe("mes_do_boleto");
    expect(robotFlowFieldKey("Nome", [])).toBe("nome_2");
    expect(robotFlowFieldKey("Valor", ["valor"])).toBe("valor_2");
    expect(robotFlowFieldKey("2ª via", [])).toBe("dado_2_via");
    expect(robotFlowFieldKey("???", [])).toBe("dado");
  });

  it("refuses a text that was left to fill in", () => {
    expect(
      issueOf(flowWith({ assuntos: [subject({ titulo: "PREENCHER título" })] }))
    ).toEqual({
      path: "assuntos.0.titulo",
      reason: "placeholder"
    });
  });
});

describe("flow in the event of the robot", () => {
  const profile = {
    nicho: "contabilidade",
    horario: "segunda a sexta, das 8h às 18h"
  };
  const stored = parseRobotFlow(flowWith(), SECTORS).flow;

  it("goes with the data of the company", () => {
    expect(robotBlockWithFlow(profile, stored)).toEqual({
      ...profile,
      fluxo: stored
    });
  });

  it("uses the general niche for a company that built a flow without picking one", () => {
    expect(robotBlockWithFlow(null, stored)).toEqual({
      nicho: "geral",
      fluxo: stored
    });
  });

  it("changes nothing without a flow or with a stored value the rules refuse", () => {
    expect(robotBlockWithFlow(profile, null)).toBe(profile);
    expect(robotBlockWithFlow(null, null)).toBeNull();
    expect(robotBlockWithFlow(profile, { assuntos: [] })).toBe(profile);
    expect(robotBlockWithFlow(null, "texto")).toBeNull();
  });

  it("reaches the robot in empresa.robo.fluxo", () => {
    const event = buildExternalBotEvent({
      evento: "atendimento_assumido",
      connection: { id: 14, channel: "whatsapp" },
      ticketId: 90,
      contact: { number: "5571999990000", name: "Maria" },
      company: {
        id: 1,
        name: "Empresa 1",
        robotProfile: { niche: "contabilidade" },
        robotFlow: stored
      },
      queues: [{ id: 51, name: "Financeiro" }]
    });
    expect(event.empresa).toEqual({
      id: 1,
      nome: "Empresa 1",
      robo: { nicho: "contabilidade", fluxo: stored }
    });
  });
});
