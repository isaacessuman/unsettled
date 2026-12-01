# Unsettled brand: Seismograph (chosen Dec 1)

"Read the tremor before it hits." A pro trading-terminal identity: one line runs
calm, spikes once, and resolves into a lowercase u.

## Colour tokens

| Token      | Hex       | Use                                   |
|------------|-----------|---------------------------------------|
| ink        | `#0B0B0F` | page background                       |
| panel      | `#15161B` | cards, inputs                         |
| graphite   | `#2A2B31` | borders, dividers                     |
| bone       | `#F2F0EA` | primary text                          |
| bone-muted | `#9C9A94` | secondary text                        |
| signal     | `#C6F432` | primary action, long, index line      |
| alert      | `#FF4D4D` | short, liquidation, errors            |

Text on `signal` uses `ink`. Keep `signal` for one primary action per screen.

## Type

- Interface and copy: **Inter Tight** (400/600/700)
- Numbers, tickers, addresses: **JetBrains Mono** (400/600), tabular figures

## Logo

- `brand/a-seismograph-logo.svg`: draft wordmark (Recraft V4.1).
- `brand/a-seismograph-icon.svg`: draft icon. Reads too much like a heart-rate
  monitor; redraw as a single spike that resolves into a "u" before launch.

## Motion

The seismograph line draws in once on load; the FEAR30 line ticks live.
Respect `prefers-reduced-motion`.
