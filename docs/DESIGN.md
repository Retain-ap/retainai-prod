# How RetainAI looks and moves

One design covers the public site, sign-in and the workspace. The main idea is the
**visit line**: every client's completed visits as dots on a line that ends at
Today, with a bar for each day past their usual return. It is drawn by one component
from one calculation, so it says the same thing everywhere it appears.

## Colour

| Colour | Means | Never |
|---|---|---|
| Marigold `--ui-due` | A client is past their usual visit | Buttons, highlights, warnings, decoration |
| Green `--ui-action` | Booked, done, a link, or the one main button | Decoration |
| Red `--ui-bad` | An error, or something that deletes | "Late" |
| Black, grey, white, pale green | Everything else | |

Colour never carries a meaning alone: a late client also has a bar and the words
"9 days late". Marigold is 1.9:1 on white, so it always has an ink edge or ink text.

## Where things live (`frontend/src`)

- `tokens.css`: the only place with colour, type, radius and timing values. Use the
  roles (`--ui-…`), never a hex value, in any other file.
- `motion.js`: the same timings for scripted motion, and `prefersCalm()`.
- `index.css`: the page, text and headings. `components/product-system.css`: buttons,
  fields, tabs, notices, dialogs and empty states shared by the site and the app.
  `retainai-ui.css` is the app shell.
- `visitState.js` works out each client's state; `components/VisitLine.jsx` draws it.
- `components/FlipScope.jsx` slides rows to their new place; `TabMarker.jsx` moves
  the line under a tab; `Notices.jsx` is the message at the bottom with Undo.
- Fonts are Radio Canada and Radio Canada Big (OFL), served from `assets/fonts`.
  Nothing loads from another domain.

## Rules

- Hairlines and space separate things. No boxed cards, no shadows except on what
  floats over the page, no small capitals labels, no icons as decoration.
- One main (green, filled) button per screen or dialog. On Today it belongs to the
  client who is furthest past due: that row is drawn larger, with its dates
  (`<VisitRow lead>`), and the rows under it have outlined buttons. A late client's own
  panel and their draft in AI Studio are drawn the same way.
- Words: client (not customer or lead), booking, visit, past due, "9 days late".
  A button and the message that follows it use the same verb.
- Motion answers a press and shows what changed: a row leaves one list and joins
  another, a bar shrinks, a drawer comes from its edge. Only `transform`, `opacity`
  and `clip-path` move, for 100 to 320 ms. Nothing loops. With reduced motion on,
  everything is in its final place at once.
- The screen changes before the server answers, and changes back with a reason if the
  server refuses. What can be taken back offers Undo.
- Breakpoints for lists are container queries in rem (56.25rem and 38.75rem), so
  larger text gets the narrow layout. Today and Clients (`is-list`) keep one row for
  each client down to 46.25rem, so an iPad shows the whole day. Check 320, 390, 820, 1280 and 200% text.
- A dialog is `components/AppDialog.jsx`: a panel in the middle of the page, on a
  phone a sheet from the bottom edge with its `.ui-actions` pinned. Anything else that
  opens over the page calls `useBackToClose(open, close)`, so Back closes it first.
- `CLAUDE.md` has the stacking rules for drawers, dialogs and the fixed bars.

## Product pictures

`frontend/public/images/retainai-today-example*.webp` are the real app with example
data. Take them again when Today changes, and set `capturedOn` in
`frontend/src/proofContent.json`.
