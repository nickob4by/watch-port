# Time Kept — Watch Port

Private watch collection gallery built with **Blood (`0.0.22`)**, plain CSS, and zero-dependency vanilla JavaScript for smooth hardware-accelerated `<video>` scrubbing.

Live site: [https://watch-port.vercel.app/](https://watch-port.vercel.app/)

## Architecture

- **Server & SSR:** `blood-server/main.blood` (native HTTP binary using Blood's `http` package with `206 Partial Content` byte-range video serving, `ETag`, `Cache-Control`, and path validation)
- **Data source:** `watches()` in `blood-server/main.blood` (served live at `/api/watches` and exported to `blood-server/dist/api/watches.json`)
- **Frontend:** `blood-server/static/style.css` and `blood-server/static/app.js` (~15 KB raw / ~5 KB gzip total with HTML)
- **Media:** `public/` (posters and scroll/touch/large/HD MP4 variants)

## Local development

```sh
cd blood-server
blood check
blood test
blood build watch_port.main -o watch-port-server --release
./watch-port-server
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000).

## Updating the Vercel deployment

Vercel serves the Blood-exported static files directly from CDN (`vercel.json` skips `npm install` and serverless functions):

```sh
cd blood-server
./watch-port-server --export dist
chmod 644 dist/index.html dist/api/watches.json
```

Then commit and push to `main`.

## Performance (vs. previous Next.js build)

| Metric | Next.js | Blood |
|---|---:|---:|
| Cold start | 2,197.9 ms | **8.0 ms** |
| Idle / post-load RSS | 100.8 / 206.4 MB | **2.76 / 2.84 MB** |
| Throughput (`GET /`, c=20) | 320 req/s | **5,913 req/s** |
| Initial HTML+CSS+JS (raw) | 725 KB | **15 KB** |
| Initial HTML+CSS+JS (gzip) | 226 KB | **4.9 KB** |
| Runtime footprint (excl. videos) | 424 MB | **888 KB** |
