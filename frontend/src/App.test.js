import { render, screen } from "@testing-library/react";
import App from "./App";

test("renders the RetainAI landing experience", () => {
  window.history.pushState({}, "", "/");
  render(<App />);
  expect(
    screen.getByRole("heading", { level: 1, name: /See which regulars are due for a visit/i })
  ).toBeInTheDocument();
  expect(screen.getAllByText(/start.*14-day trial/i).length).toBeGreaterThan(0);
});
