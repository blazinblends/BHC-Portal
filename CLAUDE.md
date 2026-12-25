# BHC Portal — design standards

Keep every screen homogeneous. These rules apply to every module (Production & Supply, Evaluations, Store Inventory, Workspace, Fry Planner, driver and store-manager views).

## Cards
- Standard card: white card with a red title bar — `.plcard` + `.plcardhead` (title `h3`, subtitle `.small`).
- Lists of items (orders, drafts, counts): one card per item, stacked one under the other, laid out like the spice order cards (store name and status on top, details, small buttons at the bottom).
- Tables inside cards: `grid pltable` (light gray header, no yellow).
- No card changes color on hover.

## Buttons
- Main page actions, outside cards (e.g. "+ New scorecard", "+ Add person"): red filled (`primary`).
- Every button inside a card: white with black border and text, small (the size of the spice order card buttons: 4px 10px padding, 13px text).
- No button changes color on hover.
- Buttons in a card's red title bar: white.
- Filter chips (Open / Closed / All): the selected one stays highlighted.

## Other
- No emojis.
