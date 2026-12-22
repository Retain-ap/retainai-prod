import React from "react";
import { render, screen, within } from "@testing-library/react";
import { vi } from "vitest";
import { MemoryRouter } from "react-router";
import PrivacyPolicy from "./PrivacyPolicy";

test("email disclosure names customer campaigns and transactional delivery through SendGrid", () => {
  render(<PrivacyPolicy />);
  const provider = screen.getAllByRole("listitem").find(item => item.textContent.startsWith("Email:"));
  expect(provider).toHaveTextContent(/SendGrid delivers transactional emails, notifications, and customer follow-up and marketing emails on behalf of businesses/);
});

test("the AI disclosure names the one fixed model and provider and what can be sent, without overclaiming", () => {
  render(<MemoryRouter><PrivacyPolicy /></MemoryRouter>);
  const text = document.body.textContent;
  expect(screen.getByRole("heading", { name: "AI Features" })).toBeInTheDocument();
  expect(text).toMatch(/one fixed model, OpenAI's GPT-4\.1 mini \(openai\/gpt-4\.1-mini\), processed only by\s+OpenAI/);
  expect(text).toMatch(/fallback to other providers or models is turned\s+off/);
  expect(text).toMatch(/the request is not sent anywhere\s+else/);
  expect(text).not.toMatch(/OpenRouter chooses the model|selects automatically|can differ from one request/);
  expect(text).toMatch(/can include data you imported from Google Contacts/);
  expect(text).toMatch(/their email address is used as the name/);
  expect(text).toMatch(/Zero-data-retention routing is not currently\s+enabled/);
  expect(text).toMatch(/run without a separate click/);
  expect(text).not.toMatch(/no Google Contacts (data|fields) (is|are) (ever )?sent/i);
  expect(text).not.toMatch(/zero data retention is enabled/i);
  expect(text).not.toMatch(/\bZDR\b/);
});

test("the contents list links to every section of the policy", () => {
  render(<PrivacyPolicy />);
  const links = within(screen.getByRole("navigation", { name: "Contents" })).getAllByRole("link");
  const headings = screen.getAllByRole("heading", { level: 2 });
  expect(links.map((link) => link.textContent)).toEqual(headings.map((heading) => heading.textContent));
  expect(links.map((link) => link.getAttribute("href"))).toEqual(headings.map((heading) => `#${heading.id}`));
  expect(new Set(headings.map((heading) => heading.id)).size).toBe(headings.length);
});

test("a link to a section opens the policy at that section", () => {
  const scrolled = vi.fn();
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scrolled;
  window.history.replaceState(null, "", "#security");
  try {
    render(<PrivacyPolicy />);
    expect(scrolled.mock.contexts).toEqual([screen.getByRole("heading", { name: "8. Security" })]);
  } finally {
    Element.prototype.scrollIntoView = original;
    window.history.replaceState(null, "", window.location.pathname);
  }
});
