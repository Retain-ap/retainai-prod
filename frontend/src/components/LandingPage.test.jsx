import fs from "node:fs";
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import LandingPage from "./LandingPage";
import publicContent from "../publicContent.json";
import { CustomerProof, OwnerBlock, ProductCapture, SourcedProof } from "./MarketingProof";
import MarketingPage from "../pages/MarketingPage";
import Partners from "../pages/Partners";
import LostRevenueScan from "../pages/LostRevenueScan";
import PrivacyPolicy from "../pages/PrivacyPolicy";

test("the actual product capture is labelled as example data, not customer proof", () => {
  render(<MemoryRouter><LandingPage /></MemoryRouter>);
  const preview = screen.getByRole("figure", { name: "RetainAI workspace with example data" });
  expect(within(preview).getByText("Actual RetainAI workspace with example data")).toBeInTheDocument();
  expect(within(preview).getByRole("img", { name: /Today screen for an example hair salon/ })).toHaveAttribute("src", "/images/retainai-today-example.webp");
  expect(within(preview).queryByText(/^\s*Live\s*$/)).not.toBeInTheDocument();
});

test("the header keeps the RetainAI wordmark, Log in and the trial CTA", () => {
  render(<MemoryRouter><LandingPage /></MemoryRouter>);
  const home = screen.getByRole("link", { name: /RetainAI home/i });
  expect(home).toHaveTextContent("RetainAI");
  expect(screen.getAllByRole("link", { name: "Log in" })[0]).toHaveAttribute("href", "/login");
  expect(screen.getAllByRole("link", { name: /Start free trial/ })[0]).toHaveAttribute("href", "/signup");
});

test("walkthroughs are real links and every answer exists even when collapsed", () => {
  render(<LandingPage />);
  const links = screen.getAllByRole("link", { name: /walkthrough/i });
  expect(links).toHaveLength(3);
  links.forEach((link) => expect(link).toHaveAttribute("href", publicContent.bookingUrl));
  publicContent.faqs.forEach(([question, answer]) => {
    expect(screen.getByRole("group", { name: question })).toBeInTheDocument();
    expect(screen.getByText(answer)).toBeInTheDocument();
  });
  expect(screen.getByRole("group", { name: publicContent.faqs[0][0] })).toHaveAttribute("open");
  expect(screen.getByText(/A card is required and kept on file by Stripe/)).toBeVisible();
});

test("Explore dismisses on link selection, outside interaction and Escape", () => {
  render(<LandingPage />);
  const toggle = screen.getByLabelText("Explore");
  const menu = screen.getByRole("group", { name: "Site sections" });
  menu.open = true;
  const pricing = within(menu).getByRole("link", { name: "Pricing" });
  fireEvent.click(pricing);
  expect(menu).not.toHaveAttribute("open");
  menu.open = true;
  fireEvent.pointerDown(screen.getByRole("heading", { level: 1 }));
  expect(menu).not.toHaveAttribute("open");
  menu.open = true;
  pricing.focus();
  fireEvent.keyDown(pricing, { key: "Escape" });
  expect(menu).not.toHaveAttribute("open");
  expect(toggle).toHaveFocus();
});

test("empty and unapproved evidence produces no fabricated customer proof", () => {
  const { container, rerender } = render(<><CustomerProof /><SourcedProof /></>);
  expect(container).toBeEmptyDOMElement();
  const incomplete = { testimonials: [{ name: "Unapproved example", quote: "This must stay private" }], usage: { count: 100, label: "customers" }, externalMention: { title: "Unverified review" } };
  rerender(<><CustomerProof proof={incomplete} /><SourcedProof proof={incomplete} /></>);
  expect(container).toBeEmptyDOMElement();
});

test("owner trust names the actual owner without an invented photo or biography", () => {
  render(<OwnerBlock />);
  expect(screen.getByRole("heading", { name: "Mateo Zufic" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "owner@retainai.ca" })).toHaveAttribute("href", "mailto:owner@retainai.ca");
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});

test.each(Object.keys(publicContent.pages))("%s has distinct content and one h1", (path) => {
  render(<MarketingPage path={path} />);
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(publicContent.pages[path].heading);
  expect(screen.getAllByRole("link", { name: /Start your 14-day trial/ })[0]).toHaveAttribute("href", "/signup");
});

test("the example lines are labelled as an example and say what the product would say", () => {
  render(<LandingPage />);
  const example = screen.getByRole("figure", { name: "Example clients on December 22" });
  expect(within(example).getByText("Example data for a hair salon on December 22.")).toBeInTheDocument();
  const rows = within(example).getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent(/Lily Pham.*23 days late/);
  expect(rows[5]).toHaveTextContent(/Ava Tremblay.*Booked today, 9:30 AM/);
});

test("the example rows answer a press, say what happened and can be undone", () => {
  render(<LandingPage />);
  fireEvent.click(screen.getByRole("button", { name: "Complete" }));
  expect(screen.getByText(/Example: Ava’s visit joined her line/)).toHaveAttribute("role", "status");
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(screen.getByRole("button", { name: "Complete" })).toBeInTheDocument();
  expect(screen.queryByText(/Example: Ava’s visit joined her line/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Mark as contacted" }));
  expect(screen.getByText("Contacted today")).toBeInTheDocument();
});

test("a phone picture of the workspace is shown beside the wide one only when there is one", () => {
  const productCapture = { src: "/wide.png", alt: "Wide", width: 1280, height: 800, capturedOn: "2026-12-22" };
  const { rerender } = render(<ProductCapture proof={{ productCapture }} />);
  expect(screen.getAllByRole("img")).toHaveLength(1);
  rerender(<ProductCapture proof={{ productCapture: { ...productCapture, phone: { src: "/phone.png", alt: "Phone", width: 390, height: 844 } } }} />);
  expect(screen.getByRole("link", { name: "Open the RetainAI phone screenshot at full size" })).toHaveAttribute("href", "/phone.png");
});

test("the price says when the trial starts and when the subscription begins", () => {
  render(<LandingPage />);
  expect(screen.getByText("Your trial starts")).toHaveTextContent("Today Your trial starts");
  expect(screen.getByText("Your subscription begins unless you cancel")).toHaveTextContent("After 14 days Your subscription begins unless you cancel");
});

test.each([
  ["/#pricing", "pricing", <LandingPage />],
  ["/pricing#faq", "faq", <MarketingPage path="/pricing" />],
  ["/partners#partner-contact", "partner-contact", <Partners />],
])("a link from another page to %s opens at that section", (address, id, page) => {
  const original = Element.prototype.scrollIntoView;
  const reached = [];
  Element.prototype.scrollIntoView = function scrollIntoView() { reached.push(this.id); };
  window.history.replaceState({}, "", address);
  try {
    render(page);
    expect(reached).toEqual([id]);
  } finally {
    Element.prototype.scrollIntoView = original;
    window.history.replaceState({}, "", "/");
  }
});

test.each([
  ["the home page", <LandingPage />],
  ["pricing", <MarketingPage path="/pricing" />],
  ["partners", <Partners />],
  ["the revenue scan", <LostRevenueScan />],
  ["a policy", <PrivacyPolicy />],
])("the header is the same on %s, and each name in it leads to one page", (_name, page) => {
  render(page);
  expect(screen.getByRole("link", { name: "Start free trial" }).className).toBe("product-button lp-head-trial");
  const audience = screen.getAllByRole("link", { name: "Who it’s for" }).map((link) => link.getAttribute("href"));
  expect(audience).toEqual(["/customers", "/customers", "/customers"]);
});

describe("styles", () => {
  const css = (file) => fs.readFileSync(`src/${file}`, "utf8");

  test("the partner page's spacing stays on the partner page", () => {
    const style = document.createElement("style");
    style.textContent = css("pages/Partners.css");
    document.head.appendChild(style);
    try {
      const top = (words) => getComputedStyle(screen.getByText(words)).marginTop;
      const { unmount } = render(<LandingPage />);
      expect(top(/^With only one visit on record/)).not.toBe("14px");
      unmount();
      render(<Partners />);
      expect(top(/^We’re welcoming referral partners/)).toBe("14px");
    } finally { style.remove(); }
  });

  test("the large example row grows with the text, so its date is not cut", () => {
    const heights = [...css("components/LandingPage.css").matchAll(/\.lp-large-line \{[^}]*?\bheight: ([^;]+);/g)].map((match) => match[1]);
    expect(heights.length).toBeGreaterThan(0);
    heights.forEach((height) => expect(height).toMatch(/rem/));
  });
});
