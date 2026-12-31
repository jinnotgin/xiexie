# Testing

## Before every commit

```bash
npm test
npx vue-tsc --noEmit
npx eslint <files you touched>
```

If the change can move anything on screen, also check the sizes below.

## Screen sizes

Sizes are in CSS pixels, width × height. **Cut-outs** are the parts of the screen the notch, camera and home bar take
(top / bottom / left / right). They only matter where the page fills the whole screen, as it does once installed.

**Always** means every layout change. **Release** means before each release.

### Phones

| Device | Size | Cut-outs | When |
|---|---|---|---|
| **iPhone 13 mini**, installed | 375 × 812 | 50 / 34 / 0 / 0 | Always |
| **iPhone 13 mini**, in Safari | 375 × 629 | none | Always |
| iPhone 13 mini, sideways | 812 × 375 | 0 / 21 / 50 / 50 | Release |
| iPhone SE | 375 × 667 | 20 / 0 / 0 / 0 | Release |
| iPhone 17 and 18 Pro, installed | 402 × 874 | 62 / 34 / 0 / 0 | Always |
| iPhone 17 and 18 Pro, in Safari | 402 × 690 | none | Release |
| iPhone 17 and 18 Pro, sideways | 874 × 402 | 0 / 20 / 62 / 62 | Release |
| iPhone Pro Max, installed | 440 × 956 | 62 / 34 / 0 / 0 | Release |
| Android, common, in the browser | 360 × 640 | none | Always |
| Android, common, installed | 360 × 780 | 45 / 24 / 0 / 0 | Release |
| Android, large, installed | 412 × 915 | 50 / 24 / 0 / 0 | Release |
| Smallest we support | 320 × 568 | none | Always |

Heights in a browser are roughly what is left with its bars showing.

### iPhone Duo

| How it's held | In Safari | Installed | Installed cut-outs | When |
|---|---|---|---|---|
| **Folded** | 382 × 580 | 382 × 678 | 0 / 34 / 0 / 0 | Always |
| Folded, sideways | 594 × 368 | | | Release |
| **Unfolded**, wide | 951 × 585 | 867 × 669 | 0 / 34 / 0 / 0 | Always |
| Unfolded, tall | 669 × 867 | 669 × 869 | 82 / 34 / 0 / 0 | Release |
| Unfolded, two windows side by side | 385 × 571 | | | Release |

The folded screen is 466 wide, but the page only gets 382: the phone keeps the column with the camera and clock for
itself and fills it with our background colour. So there is no camera to avoid, only an ordinary rectangle.

Fold and unfold it in the middle of a word too: the ink has to stay and fit the new square.

### Tablets and computers

| Device | Size | Cut-outs | When |
|---|---|---|---|
| iPad | 820 × 1180 | 32 / 20 / 0 / 0 | Release |
| iPad, sideways | 1180 × 820 | 32 / 20 / 0 / 0 | Release |
| Small laptop, browser bars showing | 1366 × 650 | none | Always |
| Laptop | 1280 × 720 | none | Release |
| Laptop, larger | 1440 × 900 | none | Release |
| Desktop | 1920 × 1080 | none | Always |

### What to look for

- Nothing overlaps, runs off the side or sits under a notch.
- The writing screens don't scroll: the square, the boxes and the main button are all in view. Home and the result may
  scroll down, never sideways.
- Nothing jumps when a note appears or a button changes.
- Light and dark both read well.

### Which screens

- **Daily:** writing, with the first character left blank so "zhuàng left blank" shows (the longest it gets); marked;
  the secret word; the result.
- **Practice:** Home, a round in Freehand and in Stroke by stroke, the summary.
- **Library** and one open sheet, such as Level.

### How

In Chrome, open DevTools, turn on the device toolbar and add each size under Edit. For cut-outs, send this
from the Protocol monitor (in DevTools, under More tools):

```json
{ "command": "Emulation.setSafeAreaInsetsOverride", "parameters": { "insets": { "top": 50, "bottom": 34, "left": 0, "right": 0 } } }
```

Emulation doesn't show how writing feels, Safari's moving bars or the keyboard. Before a release, play on one real
iPhone and one real Android phone, installed and in the browser.

## The daily

Test on the preview addresses, never the real one: a round there counts in everyone's comparison. See
[docs/deployment.md](docs/deployment.md#test-before-a-release).

Where the numbers come from: the Duo in Safari from
[Apple's WebKit team](https://webkit.org/blog/18486/webkit-features-for-safari-27-1/), the Duo installed from
[one developer's simulator readings](https://github.com/mic7aelro/chess/pull/43), and other upright sizes and cut-outs
from [screens.guide](https://screens.guide/). The iPhone 13 mini and sideways phones aren't in any of them: check those on
a real phone.
