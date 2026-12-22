import plainFailure from "./plainFailure";

test("codes and browser messages become plain words, sentences pass through", () => {
  const other = "Please try again.";
  expect(plainFailure(new TypeError("Failed to fetch"), other)).toMatch(/could not be reached/);
  expect(plainFailure({ error: "authentication_required" }, other)).toMatch(/signed out/);
  for (const technical of ["write_failed", "OPENROUTER_API_KEY is missing on the backend.", "Unexpected response type: text/html", "Request failed (502)", ""]) {
    expect(plainFailure({ error: technical }, other)).toBe(other);
  }
  const sentence = "The invoice could not be created. Trying again is safe and will not send a duplicate.";
  expect(plainFailure(new Error(sentence), other)).toBe(sentence);
  expect(plainFailure(undefined, other)).toBe(other);
});
