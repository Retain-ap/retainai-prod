import { act } from "@testing-library/react";

/** For tests: the browser moves in its history (Back unless told otherwise) and the page answers. */
export default function pressBack(by = -1) {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    window.history.go(by);
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
}
