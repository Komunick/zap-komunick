import React from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from "@testing-library/react";
import "@testing-library/jest-dom";
import { CompanyForm } from "./index";

jest.mock("../../services/api", () => ({
  request: jest.fn(),
  get: jest.fn(),
  put: jest.fn(),
  post: jest.fn()
}));
jest.mock("../../translate/i18n", () => ({ i18n: { t: key => key } }));
jest.mock("../../hooks/usePlans", () => () => ({
  list: jest.fn().mockResolvedValue([])
}));
jest.mock("../SelectLanguage", () => ({
  SelectLanguage: () => null
}));

// Zap Komunick: robot of the company in the company form (RF-044)

const company = {
  id: 4,
  name: "Clínica Exemplo",
  email: "contato@clinica.exemplo",
  planId: 1,
  status: true
};

const pickNiche = label => {
  fireEvent.mouseDown(
    screen.getByRole("button", { name: /robotProfile\.(none|niches\.)/ })
  );
  fireEvent.click(
    within(screen.getByRole("listbox")).getByRole("option", { name: label })
  );
};

const submitted = async onSubmit => {
  fireEvent.click(screen.getByRole("button", { name: "common.save" }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1), {
    timeout: 2000
  });
  return onSubmit.mock.calls[0][0];
};

it("keeps the robot texts closed until a niche is chosen", () => {
  render(
    <CompanyForm
      initialValue={company}
      onSubmit={jest.fn()}
      onCancel={jest.fn()}
    />
  );
  expect(screen.getByText("robotProfile.title")).toBeInTheDocument();
  expect(screen.getByText("robotProfile.chooseNiche")).toBeInTheDocument();
  expect(screen.getByLabelText("robotProfile.displayName")).toBeDisabled();
  expect(screen.getByLabelText("robotProfile.notes")).toBeDisabled();
});

it("offers the six niches and saves the chosen one with the texts", async () => {
  const onSubmit = jest.fn();
  render(
    <CompanyForm
      initialValue={company}
      onSubmit={onSubmit}
      onCancel={jest.fn()}
    />
  );
  fireEvent.mouseDown(
    screen.getByRole("button", { name: /robotProfile\.none/ })
  );
  expect(
    within(screen.getByRole("listbox"))
      .getAllByRole("option")
      .map(option => option.textContent)
  ).toEqual([
    "robotProfile.none",
    "robotProfile.niches.advocacia",
    "robotProfile.niches.contabilidade",
    "robotProfile.niches.saude",
    "robotProfile.niches.alimentacao",
    "robotProfile.niches.transporte",
    "robotProfile.niches.geral"
  ]);
  fireEvent.click(
    within(screen.getByRole("listbox")).getByRole("option", {
      name: "robotProfile.niches.saude"
    })
  );
  const name = screen.getByLabelText("robotProfile.displayName");
  await waitFor(() => expect(name).toBeEnabled());
  fireEvent.change(name, { target: { value: "  Clínica Exemplo Centro " } });
  fireEvent.change(screen.getByLabelText("robotProfile.hours"), {
    target: { value: "8h às 18h" }
  });

  const data = await submitted(onSubmit);
  expect(data.robotProfile).toEqual({
    niche: "saude",
    displayName: "Clínica Exemplo Centro",
    hours: "8h às 18h"
  });
});

it("shows the saved profile and sends null after choosing not to use it", async () => {
  const onSubmit = jest.fn();
  render(
    <CompanyForm
      initialValue={{
        ...company,
        robotProfile: { niche: "advocacia", assistantName: "Ana" }
      }}
      onSubmit={onSubmit}
      onCancel={jest.fn()}
    />
  );
  expect(screen.getByLabelText("robotProfile.assistantName")).toHaveValue(
    "Ana"
  );
  pickNiche("robotProfile.none");

  const data = await submitted(onSubmit);
  expect(data.robotProfile).toBeNull();
});

it("limits each text to the size the server accepts", () => {
  render(
    <CompanyForm
      initialValue={{ ...company, robotProfile: { niche: "geral" } }}
      onSubmit={jest.fn()}
      onCancel={jest.fn()}
    />
  );
  expect(screen.getByLabelText("robotProfile.displayName")).toHaveAttribute(
    "maxlength",
    "80"
  );
  expect(screen.getByLabelText("robotProfile.notes")).toHaveAttribute(
    "maxlength",
    "1500"
  );
});
