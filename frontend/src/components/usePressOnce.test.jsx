import React from "react";
import { vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import usePressOnce from "./usePressOnce";

function List({ onPress }) {
  return (
    <div onClickCapture={usePressOnce()}>
      {["Maya", "Dana"].map((name) => <button key={name} type="button" onClick={() => onPress(name)}>{name}</button>)}
    </div>
  );
}

test("the second half of a double press does not reach the next row", () => {
  const onPress = vi.fn();
  render(<List onPress={onPress} />);
  const spot = { clientX: 40, clientY: 80 };
  fireEvent.click(screen.getByText("Maya"), { ...spot, detail: 1 });
  fireEvent.click(screen.getByText("Dana"), { ...spot, detail: 2 }); // a mouse
  fireEvent.click(screen.getByText("Dana"), { ...spot, detail: 1 }); // a finger
  expect(onPress.mock.calls).toEqual([["Maya"]]);
});

test("two rows pressed one after the other both answer, and so does the keyboard", () => {
  const onPress = vi.fn();
  render(<List onPress={onPress} />);
  fireEvent.click(screen.getByText("Maya"), { clientX: 40, clientY: 80, detail: 1 });
  fireEvent.click(screen.getByText("Dana"), { clientX: 40, clientY: 150, detail: 1 });
  fireEvent.click(screen.getByText("Maya"), { detail: 0 });
  expect(onPress).toHaveBeenCalledTimes(3);
});
