import React from "react";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import PrivacyPolicy from "./PrivacyPolicy";
import TermsOfService from "./TermsOfService";

const textOf = (page) => {
  const { container, unmount } = render(<MemoryRouter>{page}</MemoryRouter>);
  const text = container.textContent;
  unmount();
  return text;
};

test("the terms state real liability limits, notice of changes and governing law, with no drafting notes", () => {
  const text = textOf(<TermsOfService />);
  expect(text).toMatch(/Updated December 5, 2026/);
  expect(text).toMatch(/at least 18 and authorized to act for the business/);
  expect(text).toMatch(/limited to the fees you paid RetainAI in the 12 months before the claim/);
  expect(text).toMatch(/Nothing in these Terms excludes liability or consumer rights that cannot legally be excluded/);
  expect(text).toMatch(/at least 30 days before they take effect/);
  expect(text).toMatch(/governed by the laws of Canada and of the province or territory where your business is located/);
  expect(text).not.toMatch(/qualified counsel/i);
});

test("the privacy policy describes only the cookies and storage RetainAI actually uses", () => {
  const text = textOf(<PrivacyPolicy />);
  expect(text).toMatch(/Updated December 5, 2026/);
  expect(text).toMatch(/We do not use advertising or analytics cookies/);
  expect(text).not.toMatch(/analytics \(if enabled\)/);
  expect(text).toMatch(/Browser notifications:/);
  expect(text).toMatch(/Render \(servers, stored data and service logs, in Oregon, United States\)/);
  expect(text).not.toMatch(/does not constitute legal advice/);
});
