# Claude contributing guide

Read [docs/SPEC.md](docs/SPEC.md) and the relevant issue before starting work.

## Rules

- Claude pushes only to `claude/*` branches and opens pull requests. Claude never pushes to `main`. If a requested change is on a branch that does not start with `claude/`, create a separate `claude/*` branch and open a pull request instead.
- Version bumps, changes to `manifest.json`, and all store submissions are Forge-only.
- Forge reviews Claude's pull requests before Fred approves them. Claude must not approve or merge pull requests.
- One issue, one owner, decided by the label. Claude works only on issues labeled `ready-for-claude`. Issues labeled `ready-for-forge` belong to Forge. Never apply both labels to the same issue.
- Never use the prohibited legacy names anywhere in code, comments, or copy, even when repeating this rule. They are the joined parts `K` + `ITT` and the two words formed from `Kn` + `ight` and `Ri` + `der`. Use **Wrider Red** and **Wrider Scanner**.
- Never use `text-shadow`.
- Follow the Wrider style guide colors in [docs/SPEC.md](docs/SPEC.md#wrider-family-style-guide):
  - Wordmark: upright bold `#f5f5f5` product name, followed by italic bold `#ff3131` *Wrider*.
  - Surfaces: `#121212`, `#1a1a1a`, `#1f1f1f`, `#242424`. Borders: `1px #2e2e2e`.
  - Wrider Scanner: housing `#0a0a0c`, border `#2b1013`; LEDs `#e62932` lit, `#87161c` trail, `#2e0a0d` idle. It sweeps left to right only and respects reduced motion.
  - Active toggles: `#9e1b22`. Slider tracks: `#2a2a2a` with crimson fill.
  - Primary buttons: `#9e1b22` resting, `#c2353b` hover, `#b8252d` active, `#87161c` border, `#f5f5f5` text.
