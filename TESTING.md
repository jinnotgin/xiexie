# Testing

## Before every commit

```bash
npm test
npx vue-tsc --noEmit
npx eslint <files you touched>
```

If a change can affect layout or positioning, check the screen sizes below as well.

---

## Screen sizes

All sizes are in CSS pixels (`width × height`). **Cut-outs** list safe-area insets in `top / bottom / left / right` order for notches, cameras and home bars; they only apply when the app runs full-screen (installed as a PWA).

- **Always:** check on every layout change.
- **Release:** check before each release.

### Phones

| Device | Size | Cut-outs (`t/b/l/r`) | When |
|---|---|---|---|
| **iPhone 13 mini**, installed | 375 × 812 | 50 / 34 / 0 / 0 | Always |
| **iPhone 13 mini**, in Safari | 375 × 629 | none | Always |
| iPhone 13 mini, sideways | 812 × 375 | 0 / 21 / 50 / 50 | Release |
| iPhone SE | 375 × 667 | 20 / 0 / 0 / 0 | Release |
| **iPhone 17 / 18 Pro**, installed | 402 × 874 | 62 / 34 / 0 / 0 | Always |
| iPhone 17 / 18 Pro, in Safari | 402 × 690 | none | Release |
| iPhone 17 / 18 Pro, sideways | 874 × 402 | 0 / 20 / 62 / 62 | Release |
| iPhone Pro Max, installed | 440 × 956 | 62 / 34 / 0 / 0 | Release |
| **Android, common**, in browser | 360 × 640 | none | Always |
| Android, common, installed | 360 × 780 | 45 / 24 / 0 / 0 | Release |
| Android, large, installed | 412 × 915 | 50 / 24 / 0 / 0 | Release |
| **Smallest supported** | 320 × 568 | none | Always |

In-browser heights approximate the visible viewport with browser chrome showing.

### iPhone Duo

| Orientation / mode | In Safari | Installed | Installed cut-outs (`t/b/l/r`) | When |
|---|---|---|---|---|
| **Folded** | 382 × 580 | 382 × 678 | 0 / 34 / 0 / 0 | Always |
| Folded, sideways | 594 × 368 | — | — | Release |
| **Unfolded**, wide | 951 × 585 | 867 × 669 | 0 / 34 / 0 / 0 | Always |
| Unfolded, tall | 669 × 867 | 669 × 869 | 82 / 34 / 0 / 0 | Release |
| Unfolded, two windows side by side | 385 × 571 | — | — | Release |

- Although the folded screen is 466 px wide, the page receives 382 px—the system reserves the camera/clock strip and fills it with our background colour, leaving a plain rectangle with no camera cut-out.
- Also test folding and unfolding **mid-word**: the ink must survive and rescale cleanly into the new writing square.

### Tablets and desktops

| Device | Size | Cut-outs (`t/b/l/r`) | When |
|---|---|---|---|
| iPad | 820 × 1180 | 32 / 20 / 0 / 0 | Release |
| iPad, sideways | 1180 × 820 | 32 / 20 / 0 / 0 | Release |
| **Small laptop** (browser chrome showing) | 1366 × 650 | none | Always |
| Laptop | 1280 × 720 | none | Release |
| Laptop, larger | 1440 × 900 | none | Release |
| **Desktop** | 1920 × 1080 | none | Always |

---

## Visual checklist

### What to verify

- Nothing overlaps, clips off the side, or sits under a notch or home bar.
- Writing screens never scroll: the writing square, character boxes and primary button all stay visible at once. Home and result screens may scroll vertically, never horizontally.
- No layout jumps when a note appears or a button label changes.
- Both light and dark themes read cleanly.

### Screens to cover

- **Daily:** writing (leave the first character blank so `"zhuàng left blank"` appears—the longest status string), marked word, secret sixth word, and the result screen.
- **Practice:** Home, a round in **Freehand**, a round in **Stroke by stroke**, and the summary screen.
- **Library** plus an open bottom sheet (such as **Level**).

### Emulating sizes and cut-outs in Chrome

1. Open Chrome DevTools, toggle the device toolbar, and add the sizes above under **Edit**.
2. To simulate safe-area cut-outs, open **More tools → Protocol monitor** and send:

```json
{ "command": "Emulation.setSafeAreaInsetsOverride", "parameters": { "insets": { "top": 50, "bottom": 34, "left": 0, "right": 0 } } }
```

Emulation does not capture writing feel, Safari's retracting bars, or on-screen keyboards. Before a release, always play through on at least one real iPhone and one real Android phone (both in-browser and installed).

---

## Testing the daily

Always test the daily on preview URLs, **never** on production—a round played on production counts in everyone's comparison. See [docs/deployment.md](docs/deployment.md#test-before-a-release).

---

## Viewport measurement sources

- iPhone Duo in Safari: [Apple's WebKit blog](https://webkit.org/blog/18486/webkit-features-for-safari-27-1/)
- iPhone Duo installed: [simulator readings](https://github.com/mic7aelro/chess/pull/43)
- Other upright sizes and cut-outs: [screens.guide](https://screens.guide/)
- iPhone 13 mini and landscape phone layouts are not covered by the sources above—verify those on a real phone.
