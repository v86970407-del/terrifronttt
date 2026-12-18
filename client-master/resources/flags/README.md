# Bundled flags (optional)

`catalog.json` is empty by default, so the game loads flags from PixelFlags (https://r74n.com/pixelflags/) and caches the list in the browser.

To ship the flags with the game instead, run this once (needs internet), then commit the result:

```bash
npm run flags:download
```

The flags are then embedded in the build as images, so players never contact another site and flags work offline.
Flags are the work of PixelFlags, keep the credit and check their terms before redistributing them.
To switch back, replace the content of `catalog.json` with `[]`.
