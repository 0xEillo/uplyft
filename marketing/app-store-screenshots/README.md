# App Store screenshots

The iPhone App Store screenshots for Gym Bot, built from real app captures.

```
raw/        captures from the iPhone 17 Pro Max simulator (1320x2868, light mode)
compose.html  layout: headline, phone frame, Gym Bot orbs; slide order + headlines in ORDER
render.sh     renders one slide with headless Chrome
render-all.sh renders every slide at both sizes into out/
out/6.9/    1320x2868  -> App Store Connect display type APP_IPHONE_67 (6.9")
out/6.5/    1284x2778  -> APP_IPHONE_65 (6.5")
```

## Changing a headline or the order

Edit `ORDER` (and `SEAMS` for the orbs shared between neighbouring slides) in
`compose.html`, then run `./render-all.sh`. To preview one slide, open
`compose.html#home` (or any slide key) in Chrome at 1320x2868.

## Recapturing a screen

The captures use the demo account `appstore-demo@repaifit.app` (seeded with ~10 weeks
of push/pull/legs training). Sign in on the iPhone 17 Pro Max simulator, turn on
light mode, hide the dev "Tools" button (dev menu -> Tools button off), and set a clean
status bar:

```
xcrun simctl status_bar <udid> override --time 9:41 --batteryState discharging --batteryLevel 100 --wifiBars 3 --cellularBars 4
```

Save the capture at device resolution (1320x2868) into `raw/` under the name `compose.html` uses.

Shipped with 1.0.37 (8 slides, both sizes).
