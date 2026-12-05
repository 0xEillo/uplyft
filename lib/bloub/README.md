# Bloub bot engine (vendored)

Framework-free animation engine for the Rep AI bot avatar, vendored from
[jeremy-prt/bloub](https://github.com/jeremy-prt/bloub) (MIT, see `LICENSE`),
`src/bot/` at commit `b4bb3c1b5f93c7b87a2e8d620f667c4093d97749`. Tests and the
montage/cycle editor (`cycles.ts`) were left out.

`BotEngine.sample(t)` is a pure function of time that returns SVG path data;
`components/rep-bot-avatar.tsx` renders it with `react-native-svg`.

Local changes:

- `eyefit.ts`: the eye-offset table is built lazily on first use instead of at
  import (we only use the default circle body, which never needs it).
