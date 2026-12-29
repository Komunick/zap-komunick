import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import RobotFlow from "./index";
import api from "../../services/api";
import { AuthContext } from "../../context/Auth/AuthContext";

// Zap Komunick (KOM-631): the "Robô" page opens, saves what is on the screen
// and shows where the server refused the flow.

jest.mock("../../services/api", () => ({ get: jest.fn(), put: jest.fn() }));
jest.mock("../../errors/toastError", () => jest.fn());
jest.mock("react-toastify", () => ({ toast: { success: jest.fn() } }));
jest.mock("../../translate/i18n", () => ({
  i18n: {
    t: (key, values) =>
      values?.number !== undefined ? `${key} ${values.number}` : key
  }
}));

jest.mock("../../components/CompanyCredentialSettings", () => props => (
  <div data-testid="ai-key">{JSON.stringify(props)}</div>
));

const sectors = [
  { id: 51, name: "Financeiro" },
  { id: 52, name: "Fiscal" }
];
const answer = (flow = null) => ({
  data: {
    flow,
    sectors,
    limits: { subjects: 2 },
    formats: ["texto", "cnpj"],
    kinds: ["resposta", "caso", "pedido"]
  }
});
const open = (profile = "admin") =>
  render(
    <AuthContext.Provider value={{ user: { id: 1, profile } }}>
      <RobotFlow />
    </AuthContext.Provider>
  );

describe("RobotFlow", () => {
  beforeEach(() => jest.clearAllMocks());

  it("is only for administrators", () => {
    open("user");
    expect(screen.getByText("robotFlow.onlyAdmin")).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("starts a company without flow with one subject in its first sector", async () => {
    api.get.mockResolvedValue(answer());
    open();
    expect(await screen.findByText("robotFlow.notSaved")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith("/robot-flow");
    expect(screen.getByText("robotFlow.parts.subject 1")).toBeInTheDocument();
    expect(screen.queryByText("robotFlow.removeFlow")).not.toBeInTheDocument();
  });

  it("saves what is on the screen and then offers to go back to the default", async () => {
    api.get.mockResolvedValue(answer());
    api.put.mockImplementation((_, body) => Promise.resolve(answer(body.flow)));
    open();
    await screen.findByText("robotFlow.notSaved");
    const [subjectTitle, optionTitle] = screen.getAllByLabelText(
      "robotFlow.fields.titulo"
    );
    fireEvent.change(subjectTitle, { target: { value: "Boletos" } });
    fireEvent.change(optionTitle, { target: { value: "Vencimento" } });
    fireEvent.change(screen.getByLabelText("robotFlow.answerText"), {
      target: { value: "Vence no dia 10." }
    });
    fireEvent.click(screen.getByText("robotFlow.save"));

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    const [url, body] = api.put.mock.calls[0];
    expect(url).toBe("/robot-flow");
    expect(body.flow.assuntos).toHaveLength(1);
    expect(body.flow.assuntos[0]).toMatchObject({
      titulo: "Boletos",
      setor: "Financeiro",
      opcoes: [
        { titulo: "Vencimento", molde: "resposta", texto: "Vence no dia 10." }
      ]
    });
    expect(await screen.findByText("robotFlow.removeFlow")).toBeInTheDocument();
    expect(screen.queryByText("robotFlow.notSaved")).not.toBeInTheDocument();
  });

  it("shows where the server refused the flow and keeps the draft", async () => {
    api.get.mockResolvedValue(answer());
    api.put.mockRejectedValue({
      response: {
        data: {
          error: "ERR_ROBOT_FLOW_INVALID",
          path: "assuntos.0.opcoes.0.texto",
          reason: "required"
        }
      }
    });
    open();
    await screen.findByText("robotFlow.notSaved");
    fireEvent.change(screen.getAllByLabelText("robotFlow.fields.titulo")[0], {
      target: { value: "Boletos" }
    });
    fireEvent.click(screen.getByText("robotFlow.save"));

    const alert = await screen.findByText(/robotFlow\.refused/);
    expect(alert).toHaveTextContent(
      "robotFlow.parts.subject 1, robotFlow.parts.option 1, robotFlow.fields.texto: robotFlow.reasons.required"
    );
    expect(screen.getAllByLabelText("robotFlow.fields.titulo")[0]).toHaveValue(
      "Boletos"
    );
  });

  it("stops adding subjects at the limit the server sends", async () => {
    api.get.mockResolvedValue(answer());
    open();
    await screen.findByText("robotFlow.notSaved");
    const add = screen.getByRole("button", {
      name: "robotFlow.addSubject"
    });
    expect(add).toBeEnabled();
    fireEvent.click(add);
    expect(screen.getByText("robotFlow.parts.subject 2")).toBeInTheDocument();
    expect(add).toBeDisabled();
  });

  it("asks before deleting the flow and sends null", async () => {
    const stored = {
      assuntos: [
        {
          titulo: "Boletos",
          setor: "Financeiro",
          opcoes: [{ titulo: "Segunda via", molde: "pedido" }]
        }
      ]
    };
    api.get.mockResolvedValue(answer(stored));
    api.put.mockResolvedValue(answer());
    open();
    fireEvent.click(await screen.findByText("robotFlow.removeFlow"));
    expect(api.put).not.toHaveBeenCalled();
    expect(screen.getByText("robotFlow.removeMessage")).toBeInTheDocument();
    fireEvent.click(screen.getByText("confirmationModal.buttons.confirm"));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith("/robot-flow", { flow: null })
    );
  });

  it("gives the ink of the theme to the texts out of a card", async () => {
    api.get.mockResolvedValue(answer());
    open();
    expect(await screen.findByText("robotFlow.mainMenu")).toHaveClass(
      "MuiTypography-colorTextPrimary"
    );
    expect(screen.getByText("robotFlow.intro")).toHaveClass(
      "MuiTypography-colorTextSecondary"
    );
  });

  // KOM-653: three keys, in the order the robot tries them
  it("offers the AI keys of the robot, apart from the audio one", async () => {
    api.get.mockResolvedValue(answer());
    open();
    await screen.findByText("robotFlow.notSaved");
    const fields = screen
      .getAllByTestId("ai-key")
      .map(field => JSON.parse(field.textContent));
    expect(fields.map(field => field.credentialKey)).toEqual([
      "robotOpenAiKey",
      "robotAiKey2",
      "robotAiKey3"
    ]);
    expect(fields.map(field => field.label)).toEqual([
      "robotFlow.ai.key",
      "robotFlow.ai.key2",
      "robotFlow.ai.key3"
    ]);
    expect(new Set(fields.map(field => field.fieldId)).size).toBe(3);
    expect(screen.getByText("robotFlow.ai.order")).toBeInTheDocument();
    expect(screen.getByText("robotFlow.ai.privacy")).toBeInTheDocument();
  });

  it("cannot save while the company has no sector", async () => {
    api.get.mockResolvedValue({ data: { ...answer().data, sectors: [] } });
    open();
    expect(await screen.findByText("robotFlow.noSectors")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "robotFlow.save" })
    ).toBeDisabled();
  });
});
