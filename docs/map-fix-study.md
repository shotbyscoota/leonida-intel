# Map fix study (13–16 Dec 2026)

Read of every commit on `main` from 2026-12-13 through 2026-12-16 that touches the map: map JS, tiles, `sw.js`, `map.html`, or map data. The lag on zoom and pan was fixed in place. The renderer, the tile pipeline, and the way pins load were left as those commits landed them.

The speed work is five commits, in order. Two other commits only change pin data, and one only refreshes the feed the map loads after the first picture.

## What changed, and why the map got faster

The canvas map could not redraw Leonida on every frame. Each pan and zoom showed a stand-in picture, then a later commit swapped that stand-in for a different one. The version that shipped on 14 Dec draws the city from the data on the GPU, so there is no picture to slide, stretch, or lose.

### 13 Dec, noon — `4499519c` — 9 new pins (Atlas batch)

`content/map/places.json` gained a batch of pins. `tools/build-map.mjs` rewrote the hashed pins and details files and the names in `dist/map.html`. No change to how a frame is drawn. A data-only commit still has to go through the builder so `dist/data/pins.<hash>.js` and `dist/data/details.<hash>.js` stay in step with `places.json`.

### 13 Dec — `21fcf6c1` — installable site, map full screen (#73)

A web app manifest, home-screen icons, and `dist/sw.js` (source of truth: `tools/pwa/sw.js`). HTML stays network-first so the twice-daily content deploys still show up. On a phone, an installed GTADROPZ opens the map to the screen. This commit does not make a pan cheaper. It is here because every later map commit had to keep the worker's rules.

### 13 Dec — `cd3fcca9` — keep the picture on the compositor (#74)

Panning and zooming repainted the whole canvas on every move. A phone-sized view was presenting about 7 frames a second and uploading that canvas each frame. A mouse or trackpad drag now slides the current picture with a CSS transform on a wrapper, and the canvas is painted again when the gesture ends. A closer zoom is drawn while the map sits still (`maybeAhead`), so a pinch already has streets and blocks. Neon glow was softened. The transform is on the wrapper, never on the canvas element: Safari drops the bitmap when the canvas itself is transformed, which hid every pin.

### 13 Dec — `ce7a5da1` — a finger redraws the 3D map (#78)

A touch drag was sliding the canvas as a flat photo. That shoved the pins off the phone and left the 3D view sitting on an empty hole. iOS often never delivered the pointer-up to the canvas, so the slide never got painted back. A finger now redraws the world (lower pixel ratio while the finger is down, full resolution on lift). The lift is caught on the document as well as the canvas. The service worker fetches a fresh map renderer instead of a cached one, so an installed app does not keep painting the old file.

### 13 Dec — `de0010b4` — phone map stops going black (#79)

Panning on a phone kept allocating full-screen canvases until the city picture faded out. Phones now browse a pre-rendered WebP pyramid (`dist/tiles/<hash>/z/x/y.webp`, painted by `tools/build-tiles.mjs`). The coarser level is stretched underneath, so a zoom is never an empty frame. The same guard as the live-map hotfix: a phone canvas stays under a million pixels, a blank canvas is drawn again, and a snapshot is never reused as the buffer the next picture is painted into. Pins are redrawn if iOS clears them. 3D stays a choice. `?map=legacy` and a desktop still use the live canvas city.

### 13 Dec — `6c253191` — Thrax clips, one pin touch (#76)

How-to clips on the Andrew Node Thrax card. `places.json` changed by a few lines (the Pay 'n' Spray still is the lead image). The builder refreshed the details hash in `map.html`. Not a renderer change.

### 14 Dec — `84108d33` — draw the map on the GPU (#81)

This is the fix that made zoom and pan fast. Browsers with WebGL2 load `dist/map-gl.js`: MapLibre GL JS 6.22.0 (BSD-3, self-hosted in `dist/vendor/maplibre-gl-6.22.0/`, no CDN) on vector tiles cut from `content/map/leonida.json` by `tools/map-gl/build.mjs` into `dist/tiles/v<hash>/`. Every frame is drawn from the data. Pins, name tags, and blocks stay on their spots while the map moves. The commit's own check: desktop Chrome ready in 1.2 s, no frame over 14 ms in a pan or zoom, a deep zoom sharp 1 s after the first wheel tick. The first canvas picture had been taking 3.75 s, and a wheel zoom had been a blurry blow-up with no pins until the city was rebuilt in slices.

Kept from the canvas map, word for word where it could be: hash links, found ticks, filters, the card, the list, camera numbers, the neon look (2D flat footprints in cyan, pink, and orange; 3D lit blocks), name tags for the pins nearest the middle, phones opening in 2D. No WebGL2, or `/map?map=legacy`, still gets `dist/map.js` unchanged.

The worker cache key went to VERSION 4. Netlify caches the hashed renderer, the pins file, the details file, the vector tiles, and the MapLibre engine for a year. `tools/test-map-gl.mjs` covers the page, the fallback, and the caching. GitHub runs `node tools/map-gl/build.mjs --check` on every scan.

### 15 Dec — `e100d9aa` — feed publish

`dist/data/feed.js` only. The map loads it after the first frame (`loadFeed` on the next animation frame). A feed publish does not rebuild tiles and does not belong in the first-paint path.

## Patterns to keep

### How pins and data load

Places live in `content/map/places.json`. `node tools/build-map.mjs` writes:

- `dist/data/map.js` — the full list. The list page and the home page still read `window.LEONIDA_MAP`.
- `dist/data/pins.<hash>.js` — what `/map` paints first (`window.LEONIDA_PINS`): pin fields, filters, the light outline. No steps, no sources, no photos.
- `dist/data/details.<hash>.js` — the card. Loaded when a pin opens.
- The world files the canvas map's worker decodes, and the hashed copy of `dist/map.js`.

`map.html` names those files. Commit what the builder writes. `node tools/build-map.mjs --check` fails if a data file is stale.

First paint does not wait on `data/feed.js` or `data/challenges.js`. Both renderers load them on the frame after the map is up. Strings from the data are set with `textContent` (or drawn into a picture), never parsed as HTML.

`pos` is `[x, y]` in Open GTA 6 Map units (0 to 1024, y grows south, 1 unit = 32 m). `mapped` or `near` needs `mapRef` naming the community-map record the numbers were copied from. `area` sits on a town or district middle that is already in `areas`. `pos: null` with `precision: "region"` means not placed yet. Do not drop a second pin on a middle that already holds one.

### Tile setup

Two tile sets, for two maps. Do not mix them.

- Canvas / phone: WebP pyramid `dist/tiles/<hash>/`. `tools/build-tiles.mjs` rewrites the `#tile-preload` block in `map.html`. A frame stamps the level in view, with the next coarser level already underneath. The in-view tiles decode before the off-screen ring and before the next zoom, so a slow connection is not stuck behind tiles the player cannot see. The cache holds 48 tiles and drops the oldest above zoom 1.
- GPU: vector tiles `dist/tiles/v<hash>/*.pbf`, from `content/map/leonida.json` only. Rebuild with `node tools/map-gl/build.mjs` after that geometry file changes, then commit the new folder (the build deletes the old one). A pin edit does not change `leonida.json` and does not need a tile rebuild. Only the tiles in view are fetched. At street zoom that is a handful of small files.

The head script in `map.html` picks the map before the body finishes parsing. WebGL2 preloads MapLibre's CSS and module. Otherwise it preloads the coarse WebP tiles. The canvas world worker does not start on the GPU path.

Positions on the GPU map are the same kilometres as `map.js`, converted to a stand-in longitude and latitude on the equator (`K` km per degree, in the `#vtiles` JSON). That keeps shape and distance true across Leonida. Do not replace it with real-world lat/lng.

### Render loop

Neither renderer runs an idle animation. `requestAnimationFrame` is scheduled only while something is moving, fading, or dirty, then it stops.

Canvas (`dist/map.js`): one `frame()` function. A mouse drag sets a CSS transform and does not call `render` until the gesture ends or a sharper picture is ready to rebase. A finger in 3D redraws. The 2D phone path, when `window.LEONIDA_TILES` is set, paints the WebP tiles instead of stretching one bitmap. A wheel zoom eases toward a target distance; the picture scales on the compositor until it lands, except on the tile map, which paints real tiles. City geometry is decoded off the main thread in `world-worker.js`, base first (land, water, parks, highways), then the ~2 km area nearest the camera.

GPU (`dist/map-gl.js`): MapLibre draws land, water, roads, the buildings, and every pin every frame it needs to. Pins are a GeoJSON source (`pins`, `sel`, `more`, `tagsrc`). `updateSources` rewrites a source only when its key changes, so a filter toggle does not rebuild the city. Pin heads and name tags are small images drawn once with the site's fonts (no glyph server) and placed as symbols. MapLibre keeps tags from stacking. Name tags are the pins nearest the middle: ten, or six on a phone, inside 4 km. Phones still open in 2D (`leonida-map-view`, or the coarse-pointer default). 3D is one tap, or V.

Categories, hash parsing, found-progress, and the list live in a shared block in both files (`CATS`, `MAP_CATS`, `parseMapHash`, `formatMapHash`). A new category is a row in both blocks, in `CATS` inside `tools/build-map.mjs`, and a filter button the existing loop already builds from `CATS`. The colors already on the map are the site palette (`#ff2e7e`, `#ffd23f`, `#19e3d0`, plus the other swatches in `:root` of `map.html`).

### Caching

`sw.js` VERSION is 4. Bump it only when the worker's behaviour changes. Old `gtadropz-*` caches are deleted on activate.

- HTML and the unhashed shell (`feed.js`, `site.js`, `map.js`, `data/map.js`) are network-first with `cache: "no-cache"`. The cached copy is for when the network fails.
- Hashed pins, details, world files, and images use stale-while-revalidate, with a byte cap (`MAP_CAP` 8 MB, tile cache 24 MB / 400 entries, each item under 2 MB).
- `map.<hash>.js` and `map-gl.<hash>.js` are network-first so a home-screen install cannot keep an old renderer.
- Vector tiles share the tile cache. `vendor/maplibre-gl-<version>/` is versioned in the path, so a MapLibre upgrade is a new folder, not a purge.
- `sw.js` itself is `Cache-Control: no-cache`. Hashed map assets in `dist/_headers` (generated from `netlify.toml` by `tools/intel/build.mjs`) are `public, max-age=31536000, immutable`.

Do not edit `dist/_headers` or `dist/sw.js` by hand. Change `netlify.toml` or `tools/pwa/sw.js` and rebuild.

## Do not break

1. Do not paint the city by sliding, scaling, or caching a screenshot of the canvas on the GPU path. MapLibre redraws from the tiles. A snapshot is what made pins vanish mid-move.
2. Do not put a CSS transform on the canvas element. The wrapper is the only thing that slides, and only on the legacy canvas map, and only for a mouse or trackpad.
3. Do not allocate full-screen canvases while a finger moves, and do not let a phone canvas exceed about a million pixels. Do not reuse a snapshot as the buffer the next picture is painted into.
4. Do not draw a phone zoom as an empty frame. The coarser WebP level stays underneath until the sharp tiles decode. In-view tiles come before the prefetch ring.
5. Do not load steps, sources, the feed, or challenges in the first paint. Pins first, details when a card opens, feed and challenges on the next frame.
6. Do not edit `dist/data/pins.*.js`, `dist/data/details.*.js`, or `dist/data/map.js` by hand. Edit `content/map/places.json` and run `node tools/build-map.mjs`.
7. Do not rebuild `dist/tiles/v<hash>/` for a pin change. Rebuild vector tiles only when `content/map/leonida.json` changes. Do not point the GPU map at the WebP pyramid, or the phone map at the `.pbf` tiles.
8. Do not drop the WebGL2 check or `?map=legacy`. Both stay: GPU map when `window.__leonidaGL` is set, canvas map otherwise.
9. Do not invent a coordinate. `mapped` / `near` copy a community-map record into `pos` and name it in `mapRef`. A district-only tip uses that district's existing `areas` point and `precision: "area"`, and only if that middle is free. Otherwise leave `pos` null.
10. Do not add a category in only one of `dist/map.js` and `dist/map-gl.js`. The filter row, the hash (`cats=`), and the found counts all read `CATS` / `MAP_CATS`. A shop pin belongs on `service` until a store type has no row there.
11. Do not parse pin text as HTML, and do not hotlink a pin photo. Photos are local `/img/...` paths.
12. Do not bump `sw.js` VERSION, retarget a hashed URL, or set a long cache on `sw.js` or on HTML unless the worker's rules actually changed.
