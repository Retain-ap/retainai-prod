import { vi } from "vitest";
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import Automations from "./Automations";
import api from "./AutomationsService";

vi.mock("./AutomationsService", () => ({
  __esModule: true,
  default: {
    getTemplates: vi.fn(),
    getProfile: vi.fn(),
    getWATemplates: vi.fn(),
    getHealth: vi.fn(),
    listFlows: vi.fn(),
    getHistory: vi.fn(),
    getDashboard: vi.fn(),
  },
}));

const user = { email: "owner@example.com" };
const template = { id: "appointment-reminder", name: "Appointment reminder", description: "Remind clients", steps: [], trigger: { type: "no_reply", days: 30 } };

beforeEach(() => {
  localStorage.clear();
  api.getTemplates.mockResolvedValue({ templates: [template] });
  api.getProfile.mockResolvedValue({ profile: {} });
  api.getWATemplates.mockResolvedValue({ templates: [] });
  api.getHealth.mockResolvedValue({ ok: true });
  api.getHistory.mockResolvedValue({ runs: [] });
  api.getDashboard.mockResolvedValue({});
});

test("opening a playbook does not mark 'Activate your first playbook' as done", async () => {
  localStorage.setItem("retainai:selected-playbook", "appointment-reminder");
  localStorage.setItem("retainai:onboarding-playbook", "1"); // left over from the old behaviour
  api.listFlows.mockResolvedValue({ flows: [] });
  render(<Automations user={user} />);
  await waitFor(() => expect(api.listFlows).toHaveBeenCalled());
  await waitFor(() => expect(localStorage.getItem("retainai:selected-playbook")).toBeNull());
  expect(localStorage.getItem("retainai:onboarding-playbook")).toBeNull();
  expect(await screen.findByDisplayValue(/Appointment reminder/)).toBeInTheDocument(); // opened for review only
});

test("the step is done while a saved automation is active", async () => {
  api.listFlows.mockResolvedValue({ flows: [{ id: "f1", name: "Rebook", enabled: true, steps: [], trigger: { type: "no_reply", days: 30 } }] });
  render(<Automations user={user} />);
  await waitFor(() => expect(localStorage.getItem("retainai:onboarding-playbook")).toBe("1"));
});
