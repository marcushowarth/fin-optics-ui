# fin-optics-ui

The front end for **FIN OPTICS** — a financial projection tool. Enter your
assets, income, expenditure, liabilities and one-off events, and see net worth and
cash position projected decades ahead, in both nominal and inflation-adjusted terms.

Built on the [`fin-optics-api`](https://github.com/marcushowarth/fin-optics-api)
service, which wraps the [`fin-model`](https://github.com/marcushowarth/fin-model)
calculation engine.

## Features

- **Stepped item entry** — add each financial item through a short guided flow
  (type & name → timing → amounts), so date fields default sensibly off one
  another instead of fighting a dense form
- **Edit in place** — every item can be reopened and revised through the same
  flow; the list highlights the one being edited
- **Projection charts** — net worth and cash position over time (ECharts), with a
  nominal line plus one real-terms line per inflation scenario, so you can see
  inflation eroding real value
- **Solvency warnings** — months where cash goes negative are shaded red on the
  cash chart against a zero reference line, with a banner naming the first breach.
  Nothing is gated — the projection runs and shows you the problem
- **Plans survive a refresh** — items, scenarios and the projection window are
  auto-saved to `localStorage` and restored on load, so reloading the tab keeps
  your plan. The API stays stateless — all persistence is client-side
- **Import / export** — save the whole plan (items + scenarios + dates) to a JSON
  file and load it back, so you can keep plan A vs B, share, or version a plan in
  git
- **Groups** — a named parent for any items, of any mix of types (an income and
  the spending it pays for under "Holidays"; assets and investments under "House";
  "ISA" and "SIPP"). An item is in one group or none. Groups nest three levels
  deep at most, show in the list and the timeline (shared collapse), and are
  created, renamed, removed and nested from the list. Drag an item onto a group
  (or onto another item to take its place and group), and a group onto a group to
  nest it. Removing a group moves its items and subgroups up a level. Items and
  groups have ids, so names can repeat and be edited; the API gets each item's id
  as its name and stays unaware of groups
- **Breakdown by group** — the Net Worth and Cash Position breakdowns can group by level: by item, top-level groups, or deeper levels (offered only for the depths in use). A group series sums everything beneath it; an item above the chosen level stays its own series, so the stack always adds up. One choice drives both charts
- **Dated changes to an investment** — the last step of an investment's form lists changes by date: a sale (a fixed amount or a percentage of the pot, paid to cash or into another investment, such as a cash tranche in the same group) or a new monthly drawdown from a date. Removing an investment that sales pay into sends those sales to cash and says so. Needs an API that accepts `changes`
- **Import holdings** — paste rows from a planning sheet (or load a CSV with
  `Tranche, Name, Value`) into a group (e.g. ISA, SIPP; a new name makes a new
  group). Each tranche becomes its own investment in it: value is the sum of its
  holdings, the holding names are its description, and each gets its own growth
  rate to play with. Re-import matches by group and tranche (renaming is fine),
  updates value and description, and keeps growth, contribution and drawdown.
  There is no holdings export: the sheet stays the source for holdings. Plans
  imported before groups existed are converted on load

## Stack

Vue 3 (`<script setup>`) · TypeScript · Vite · Pinia · ECharts (via `vue-echarts`)
· Axios.

## Develop

Requires Node 22+ (Vite 8).

```bash
npm install
npm run dev        # http://localhost:5173
```

The dev server proxies `/api` to the back end on `http://localhost:8090`, so
**[`fin-optics-api`](https://github.com/marcushowarth/fin-optics-api) needs to be
running** for projections to return.

```bash
npm run build      # type-check (vue-tsc) + production build
npm run preview    # serve the production build
```

## How it fits together

```
fin-optics-ui  ──HTTP──▶  fin-optics-api  ──depends on──▶  fin-model
  (this repo)             (Quarkus-native)                 (Java engine)
```

## Privacy

Nothing you enter is stored on the server — `fin-optics-api` has no database
and no session; it computes a projection from the request and returns it.
Plans you save persist client-side only (`localStorage` / exported JSON files
— see Features above), never sent anywhere but to the API to compute results.

Verified, not just asserted: the API has no access-log configuration
(Quarkus's HTTP access log is opt-in and disabled here), and the Caddy site
block in front of it has no `log` directive — neither logs the request body,
or anything else, for this service.

This tool is illustrative only and not financial advice.

## License

[MIT](LICENSE)
