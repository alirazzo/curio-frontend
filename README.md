# Curio

A reading app (PWA) that serves new things to learn every day from reliable sources.
The articles come from [curio-backend](https://github.com/alirazzo/curio-backend).

## Run locally

It's a static site, so any file server works:

```sh
npx serve .        # or: python3 -m http.server 8080
```

To use a local backend, set `BACKEND_URL` in [`config.js`](config.js) to `http://localhost:3001`.

## Files

| File | What it is |
|---|---|
| `index.html` | Page layout, icons, the interests sheet |
| `config.js` | Backend URL and page size |
| `app.js` | Feed paging, filters, saving, sharing, read tracking, pull-to-refresh |
| `style.css` | Dark and light themes, phone layout, card grid on wide screens |
| `sw.js` | Offline support. **Bump `VERSION` on each deploy** so users get the new files. |
| `manifest.json`, `icons/`, `favicon.ico` | Home screen / bookmark icons |

## Features

- **For you** feed based on the topics picked at first launch (⚙︎ Edit interests in the topic menu),
  plus *Everything* and each topic on its own; language filter (English, French, Arabic).
- Infinite scroll; pull down or tap Refresh for a fresh order.
- Save (bookmark), share (system share sheet, or copy link), saved-article search and Markdown export.
- Opened articles are marked as read and can be hidden.
- Works offline with what's already loaded; recent article images are cached.

Everything is stored on the device (`localStorage`); there are no accounts.
