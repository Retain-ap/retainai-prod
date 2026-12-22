import fs from "node:fs";

const folder = "src/components/";
const read = (file) => fs.readFileSync(folder + file, "utf8");

/** The text between the braces that open after `start`. */
function block(text, start) {
  const from = text.indexOf("{", text.indexOf(start)) + 1;
  let depth = 1;
  let to = from;
  for (; depth && to < text.length; to += 1) depth += { "{": 1, "}": -1 }[text[to]] || 0;
  return text.slice(from, to - 1);
}

test("on a phone every dialog is a sheet from the bottom edge, its buttons pinned under what scrolls", () => {
  const css = read("product-system.css");
  const sheet = block(css.slice(css.indexOf("/* On a phone every dialog")), "@media (max-width: 620px)");
  expect(block(sheet, ".ui-dialog-layout")).toMatch(/place-items: end stretch/);
  expect(block(sheet, ".ui-dialog-panel")).toMatch(/max-width: none/);
  expect(block(sheet, ":where(.ui-dialog-panel) .ui-actions")).toMatch(/position: sticky;\s+bottom: 0/);
  expect(block(sheet, ".ui-dialog-panel:has(.ui-actions)")).toMatch(/scroll-padding-bottom/); // or they cover the field that has the keyboard
});

test("no dialog places itself, which is how some came to be boxes and others sheets", () => {
  const files = fs.readdirSync(folder).filter((name) => name.endsWith(".css") && name !== "product-system.css");
  expect(files.filter((name) => read(name).includes(".ui-dialog-layout"))).toEqual([]);
});
