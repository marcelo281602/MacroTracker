# Macros: calorie & macro tracker (offline-first PWA)

A calorie and macro tracker with four features: daily calorie and macro targets, saved meals with quick log, a fasting timer, and trends (analytics). The first launch needs a Google sign-in. After that the app runs fully offline, and every entry is saved on the device.

Visual system: the Corbel Supply Co. dashboard reference (warm gray background, black / white / two gray cards, green and red change badges, a tick gauge, a pill segmented control, a floating black dock). Interaction and type follow the `apple-design` and `mobile-native` skills.

## Run

```bash
npm install          # puppeteer-core (tests) and the Inter font package
node serve.mjs       # http://localhost:3000
node e2e.mjs         # 23 end-to-end checks in Chrome, screenshots in "temporary screenshots/"
```

## Turn on Google sign-in

1. Google Cloud Console → APIs & Services → Credentials → Create OAuth client ID → **Web application**.
2. Under **Authorized JavaScript origins**, add `http://localhost:3000` and your HTTPS domain.
3. Paste the client ID into `config.js` (`googleClientId`).

While `googleClientId` is empty, the sign-in screen shows these setup steps. On localhost only, it also shows a "developer preview" button for local testing.

The app has no backend. It decodes Google's ID token in the browser and checks `aud` and `iss` to identify the local profile, but it does not verify the token's signature. Any future cloud sync must verify the token on a server.

## How offline works

- `sw.js` caches the app shell: the page, config, font and icons. Pages load network-first with a 3.5 s fallback to the cache. Static files load from the cache first.
- Data lives in `localStorage` under `macros:data:<google-sub>`, and the app asks the browser for persistent storage. Settings has **Export backup** and **Import backup** (JSON).
- First-time users who are offline see a "connect once to sign in" message. Signing out while offline shows the same message.
- Bump `VERSION` in `sw.js` whenever a cached file changes.

## Test on a real phone

The service worker and Google sign-in both need HTTPS or `localhost`, so a LAN IP over plain http won't work. Two options:

- **Android:** USB + `chrome://inspect` → Port forwarding `3000 → localhost:3000`, then open `localhost:3000` on the phone.
- **iPhone:** deploy the folder to any HTTPS static host (Netlify, Vercel or GitHub Pages; no build step), add that origin to the OAuth client, then open it in Safari → Share → Add to Home Screen.

Check on the device:
- safe areas (notch and home indicator)
- the keyboard over the log sheet
- dragging the sheet down to dismiss
- that the status bar color matches the page
- the app with airplane mode on

## Files

| File | Purpose |
|---|---|
| `index.html` | The whole app: inline CSS and JS, the offline food list, all screens |
| `config.js` | App name and Google client ID |
| `sw.js`, `manifest.webmanifest`, `icons/`, `fonts/` | PWA shell. Inter is licensed OFL-1.1 (from `@fontsource-variable/inter`) |
| `serve.mjs`, `screenshot.mjs`, `e2e.mjs` | Dev server, screenshot helper, end-to-end tests |

Food values are typical per-serving estimates. Users can edit servings, add their own foods, or quick-add calories.
