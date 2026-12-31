# Leonida Intel: how updates work (3 Dec 2026)

## ALL LEONIDA INTEL (/intel)
The guide database is built from `content/map/places.json`, `content/intel.json`, `dist/howto.html`, and `content/intel/guides.json`. Per-guide corrections and screenshots go in `content/intel/overrides.json`. `node tools/intel/build.mjs` writes the `/intel` pages, search index, redirects, and sitemap; `--check` validates without writing. Search is client-side in `dist/intel/search.mjs`. The 30-minute scanner runs `tools/intel/pipeline.mjs`; it saves its review queue and agent log as a GitHub Actions artifact. Eligible guides publish in a weekly batch, subject to the build check. Its memory (leads, queue, log, capture list) is cached between runs with `--cache .intel-cache` and committed only with a publish; whichever copy was saved last wins, so a queue decision made at the desk and pushed sticks. When the feed is publishing in the same run, `/intel` shares that commit. Write-up briefs for confirmed leads land in `data/intel-briefs.md`; research them, write a batch, and import it with `node tools/intel/import-batch.mjs <batch.json>` (dry run) then `--apply` (`--hold id --why "..."` keeps one in review). The importer re-decides every status: a search snippet never counts as a source, and "Officially confirmed" needs a Rockstar source. The feed publishes at most every 3 days, including Official drops (`publish` in `content/config.json`; the workflow's force input still publishes now). `/intel` publishes at most weekly (`intelPublish`).

The admin desk runs only on this computer: `node tools/admin/server.mjs`, then open the printed `http://127.0.0.1:4500` address and sign in with the one-time password printed in the same window. It can review leads, edit editorial guides and overrides, mark queue work done, add owned gameplay screenshots, inspect agent logs, and rebuild the pages. Nothing under `tools/admin/` is served by Netlify. The public form accepts tips for moderation; a submission does not become a published guide by itself.

Before publishing: `node --test tools/test-map.mjs tools/test-updater.mjs tools/test-intel.mjs`, `node tools/intel/build.mjs --check`, `node tools/audit-map.mjs`, `node tools/check-links.mjs`. Keep sources and last-verified dates honest. Unverified or disputed guides are labeled and excluded from the sitemap. A source seen only in a search snippet is not Official.

## Where everything lives
Everything for this site is in this folder, except the upload package (on the Desktop) and the shared test kit.

| What | Where |
|---|---|
| The site itself (what Netlify serves) | `dist/` |
| Place facts, intel, patches, map places | `content/` (`content/map/places.json` = every map pin) |
| Map geometry (built, committed) | `content/map/leonida.json` (from the importer) and `content/map/gtadb-trace.json` (traced buildings, streets, parks) |
| Tools and tests | `tools/` (map tools in `tools/map/`) |
| Map source data (not in git, large) | `local/sources/open-gta6-map` (Open GTA 6 Map, pinned commit in SHA.txt), `local/sources/gtadb` (GTADB.ORG in-game map tiles, sparse checkout, pinned) |
| Old upload packages (not in git) | `local/builds/<date>/` (every earlier Netlify package, kept, never deleted) |
| Upload package for Netlify | `leonida-intel-netlify.zip` and folder on the Desktop Windows shows (`%USERPROFILE%\OneDrive\Desktop`), made by `python tools/make-netlify.py` |
| Browser test kit (shared) | `%USERPROFILE%\tools\site-qa` (see its README.md); Python for the map tools: `%USERPROFILE%\tools\map-venv` |
| Notes and session history | Obsidian vault, `Projects/Leonida Intel/` (start with "Leonida Intel - start here") |
| Live site / code | Canonical origin is `siteUrl` in `content/config.json` (https://gtadropz.com). Netlify project is still "gtadropz" (https://gtadropz.netlify.app until the custom domain is primary). Repo: https://github.com/shotbyscoota/leonida-intel |

## Rebuild the map and make the upload package
From this folder, with the map Python (`%USERPROFILE%\tools\map-venv\Scripts\python.exe`, called `py` here):
1. Only when GTADB.ORG's tiles change: `py tools/map/trace-gtadb.py` (about 2 minutes), then check it by eye: `py tools/map/check-trace.py 492 516` (writes `local/check-trace.png`).
2. `py tools/map/import-leonida.py`, then `node tools/build-map.mjs`.
3. `node --test tools/test-map.mjs tools/test-updater.mjs`, `node tools/audit-map.mjs` (0 errors, 0 warnings), `node tools/check-links.mjs`.
4. `python tools/make-netlify.py`, then drag the zip into Netlify (site gtadropz, Deploys).

## On its own (no one at the keyboard)
Every 30 minutes (minutes 17 and 47, UTC) GitHub Actions (`.github/workflows/scan.yml`) runs `tools/update-feed.mjs`, which reads:
- **Rockstar's own pages** (Newswire and Support, via Google News `site:` searches) → **Official**.
- **Gaming outlets' own RSS**: GameSpot, IGN, Eurogamer, PC Gamer, VGC, Push Square, Pure Xbox → **Reported**.
- **Topic searches** (patches, cheats, glitches, secrets) on Google News → **Reported** if the publisher is on the trusted list in `content/config.json`, otherwise **Unverified**.
- **Your YouTube channel** (SX Exclusive), GTA VI titles only (title must contain GTA 6 / GTA VI / #GTA6) → SX TV.
- **Rockstar's YouTube channel**, GTA VI videos only → "Official drops" and the trailer buttons.
- **GTA 6 headlines** → the yellow tape and The Wire.

Every finding is kept in a ledger (`data/scan-state.json`) with its first-seen and last-checked time, publisher, source link, platform and version when the headline says so. The same story is never listed twice (same link, same video, or same headline). A source that fails keeps everything it found before.

**Publishing:** findings, including a new Official Rockstar item, publish at most every 3 days (`content/config.json` › `publish`). `/intel` publishes at most weekly (`intelPublish`), and shares the feed's commit when both are due in the same run. A publish commits changed files under `dist/`. Canonical URLs use `siteUrl`. A push to `content/` or `tools/` updates the scan cache and does not publish by itself.

**Deploying:** the live site updates once a day, at 13:00 Pacific (21:00 UTC). Merging to main, a release or a publish commit does not deploy by itself: `.github/workflows/daily-deploy.yml` reads `https://gtadropz.com/deploy.txt`, and if `dist/` or `netlify.toml` changed since that build it commits `dist/deploy.txt` with `[deploy]` in the message, which is the only kind of production commit Netlify builds (`tools/netlify-ignore.sh`, tested by `tools/test-deploy-gate.mjs`). It then waits until the live `deploy.txt` names the new commit, and fails (GitHub emails you) if Netlify skipped or failed the deploy. Why: each production deploy costs 15 Netlify credits and the Personal plan has 1,000 a month; deploying every merge used 57 deploys from 7 to 25 Dec 2026 and the site froze until credits came back. Pull requests still get their free deploy preview. **Deploy now** (an urgent fix): Actions › daily-deploy › Run workflow, or `gh workflow run daily-deploy.yml`. An urgent feed publish is Actions › scan-and-publish › Run workflow › force, then deploy now.

Reddit is switched off: since November 2026 its RSS needs a login. It can come back only through a Reddit API app (OAuth), never by scraping around the login.

## The labels (never bend these)
- **Official**: Rockstar's own page says it.
- **Tested**: we did it on camera; the record has the date, game version and platform (and for a cheat: exact input, unlock condition, whether it blocked saves and trophies; for a glitch: whether it still works on the latest update).
- **Reported**: a named outlet said it.
- **Patched**: a glitch that no longer reproduces on the latest update.
- **Unverified**: a lead. Shown under "Street leads", never as fact.

## The daily routine (start here if you are new)
1. **Scan:** `node tools/update-feed.mjs --force` (about a minute). It prints how many new findings it saw.
2. **See what is new:** `python tools/desk.py leads --since <yesterday>` lists the findings that have no desk card yet; `python tools/desk.py find <words>` says whether the site already has something.
3. **Research:** in Claude Code, ask for the daily research. The `leonida-scout` agent (in `~/.claude/agents`) reads the leads and the outlets, and hands back a batch file of cards and reject rules. It never edits the site.
4. **Add what checks out:** `node tools/audit-map.mjs --batch batch.json` first (it must end `batch: N place(s), 0 error(s) on batch places`; text at or over a cap goes back for a shorter rewrite, never a cut), then `python tools/desk.py add batch.json --dry-run`, then without `--dry-run`.
5. **The owner's own tests:** "I tested X" goes to the `leonida-desk` agent, or by hand: `python tools/desk.py test-place <id>` (map spots, vehicles) or `python tools/desk.py test-intel <id> --works yes` (glitches; `--works no` turns the card Patched). Defaults: PS5, the newest update in `content/patches.json`, today.
6. **Check and package:** the four checks under "Rebuild the map" (step 3), then `python tools/make-netlify.py` and drag the zip into Netlify.

`tools/desk.py` is the only safe way to write `content/intel.json` and `content/map/places.json` from a script. The two files have different layouts (intel: indent 2, CRLF, newline at the end; places: indent 1, ASCII escapes, CRLF, no newline at the end). Any other writer turns a 3-line change into a diff of every line.

## By hand (one line each, from this folder)
- Add a checked fact, a tested cheat or a re-tested glitch: `python tools/desk.py` (above) or edit `content/intel.json` (an example of a Tested cheat is at the top), then `node tools/update-feed.mjs --check`. It refuses Tested without the proof fields.
- New title update: add a row to `content/patches.json` (Official only with Rockstar's own link).
- Pin an SX clip to the big screen: `node tools/add-clip.mjs https://youtube.com/shorts/VIDEO_ID "Title" --pin`
- Post a drop to The Wire: `node tools/add-drop.mjs "Headline" "One or two lines" Reported https://source.link`
- Publish now: `node tools/update-feed.mjs --force`, or on GitHub: Actions › scan-and-publish › Run workflow › force.
- Run the tests: `node --test tools/test-map.mjs tools/test-updater.mjs`

Then commit and push to `main` when publishing is authorized. Netlify is linked to the repo and deploys a push that changes `dist/`.

## The map (map.html)
Built for years of small edits, with no libraries and no build step for the page itself.
- **Places live in one file:** `content/map/places.json`. Copy an existing entry, change it, then run `node tools/build-map.mjs`. That writes `dist/data/map.js` (the full list, still what the List page and the home page read), a pins index `dist/data/pins.<hash>.js` (what `/map` paints first), `dist/data/details.<hash>.js` (the card, loaded when a pin opens), the world files, and a content-hashed copy of `dist/map.js`. Commit the files it writes. `node tools/build-map.mjs --check` validates without writing; GitHub runs it on every scan and fails loudly if a rule is broken or a data file is stale.
- **Rules the builder enforces:** every place needs at least one source link; `pos` is `[x, y]` in Open GTA 6 Map units (0 to 1024 across the map, y grows south; 1 unit = 32 m in game), or `null` when no guide says where (it then shows under "Not placed yet"); `precision` is `mapped` (the community map data has this exact thing; `mapRef` names the record), `near` (pinned at the named landmark right beside it; `mapRef`), `area` (only the town/district is known), `region` (only the region) or `spot` (only when Tested by us or placed by Rockstar); `more` lists extra exact points of the same entry (wrecks, labs, parts), numbered on the map when the card is open; Tested needs `checked.on`, `checked.version`, `checked.platform` (and `checked.clip` for the SX video that proves it).
- **When Rockstar ships an update**, add it to `content/patches.json`: every map card read before that date shows "read before update X; check in game" until someone re-checks it.
- **Finding positions:** search the Open GTA 6 Map data (`https://fbritoferreira.github.io/gta6/data/locations.json` and `places.json`) for the thing itself. When one record is clearly the same thing (same name, same district, the description agrees with our source), copy its `x`, `y` into `pos`, set `precision: "mapped"` and `mapRef: { "id": ..., "name": ... }`. If it only matches a landmark next to it, use `near`. If the data and our source disagree about where it is, keep `area` and say so in the steps. Never guess an exact point.
- **The map itself (coast, water, roads, buildings):** `content/map/leonida.json`, made by `tools/map/import-leonida.py` from the Open GTA 6 Map data (CC BY 4.0; the usage line at the top of that script fetches it pinned to one commit; needs `pip install shapely`). Buildings, street surfaces and parks come from `content/map/gtadb-trace.json`, traced by `tools/map/trace-gtadb.py` from GTADB.ORG's zoom-6 in-game map tiles (CC BY 4.0; its docstring has the sparse, pinned fetch: never clone that repo whole, it is about 4 GB; needs `pip install opencv-python-headless`). Order: trace (about 2 minutes), then import, then `node tools/build-map.mjs`. Re-run when either project improves. Keep the credit line on the map and in the footer (the licence requires it), and the note that the in-game map is Rockstar's.
  `node tools/build-map.mjs` writes the world as a light base file (`dist/data/leonida.<hash>.js`: land, water, parks, highways) plus one file per area of about 2 km (`dist/data/leonida.x<col>y<row>.<hash>.js`: buildings and streets), and puts their names in `dist/map.html`. Commit them all; it deletes the old ones. The map page loads the base first and the areas nearest the camera next. The renderer (`map.<hash>.js`) and the pins index get the same year-long cache.
- **Tests:** `node --test tools/test-map.mjs` (20 with the updater tests).
- **The GPU map (what most visitors see):** browsers with WebGL2 draw `/map` with MapLibre GL JS (BSD-3, self-hosted in `dist/vendor/maplibre-gl-<version>/`, no CDN) from vector tiles in `dist/tiles/v<hash>/`; the code is `dist/map-gl.js` (hashed copy `map-gl.<hash>.js`, written by `node tools/build-map.mjs` like the canvas renderer). Browsers without WebGL2, and `/map?map=legacy`, get the canvas map (`dist/map.js`) as before. **After any change to `content/map/leonida.json`:** `cd tools/map-gl && npm ci --ignore-scripts && cd ../..`, then `node tools/map-gl/build.mjs` (rebuilds the tiles, about a minute, and points `map.html` at them; commit the new `dist/tiles/v<hash>/` folder, it deletes the old one). `node tools/map-gl/build.mjs --check` needs no packages; GitHub runs it on every scan with `node --test tools/test-map-gl.mjs`. A MapLibre upgrade is a version bump in `tools/map-gl/package.json` plus the same build (the vendor folder name carries the version, so caches refresh).

- **3D and 2D:** the map opens in 3D (tilted, buildings standing); the 3D/2D buttons (or V) switch to a flat north-up view and the choice is remembered on that device. Building heights are illustrative by neighbourhood (neither source has any), which the credit line and the "How the map is made" section say. Without `gtadb-trace.json` the importer falls back to the poster's ~2,600 buildings plus illustrative lots.
- **Research batches:** new spots go in `content/map/places.json` with a source each. Pin them from the open map data as above; never `spot` unless we stood there in game.
- **The editor's check:** `node tools/audit-map.mjs` catches what the builder lets through: text cut off at a length cap, broken characters, two cards for the same spot, a pin far from its region or out at sea, and a label that disagrees with its sources. Add `--links` to open every source link (slow). GitHub runs it on every scan. It must say `0 error(s), 0 warning(s)`.
- **Before adding a spot, search for it first** (on the List page or in places.json). If it is already there, add your source and any new steps to that card instead of making a second one. Two things in the same building go next to each other on the map.
- **When a label is lower than its best source** (an outlet confirms the item but only fan guides say where), keep the lower label and add `"statusNote"`: one sentence saying why. It shows on the card.
- **The List page** (`spots.html`) and the intel board's Map spots tab read the same `dist/data/map.js`, so every spot appears on the map, the list and the board automatically. The board's three examples per category are the `FEATURED` list at the top of the map-spots block in `dist/site.js`; a test fails if one of them is deleted.

## The How-to page (howto.html)
29 guides to the things GTA VI never explains, in six topics. Each guide is plain HTML in `dist/howto.html` (no build step), so search engines and people without JavaScript see all of it. `dist/howto.js` only adds the search box, topic chips, shared links and Copy link.
- **Add a guide:** copy one `<li id="...">` block inside the right `<section class="group">`, give it a new short `id` (that becomes its share link, `howto.html#your-id`), and update the number in that section's `<small>` heading and the "29 guides" count in the filter bar.
- **Every step needs a source you have read.** Link the outlet's own article (not a Google News link), with the date it was published. Label it Reported. Tested is only for something we did on camera (date, game version, platform).
- **Sites that block robots** (GameSpot, IGN, Rockstar Support) can't be checked automatically, so don't use them as a guide's only source.
- **After a game update,** change the "Checked" date and "Game update" stamp at the top, and re-read any guide the patch notes touch.
- **Before every deploy:** `node tools/check-links.mjs --external`. It opens every link on every page and must end with `no broken links`. Anything marked BLOCKED refuses robots; open it in a browser to confirm.

## Daily Shorts
See `creator/README.md` (the weekly batch loop) and `creator/queue-*.md` (this week's 7 clips).

## Settings
`content/config.json`: channels and title filters, research sources, trusted publishers, how many findings per category, publish throttle.

`siteUrl` in that file is the only public origin. Change it, then `node tools/intel/build.mjs`. The build writes canonicals, Open Graph, Twitter, `dist/sitemap.xml` and `dist/robots.txt` from it, and stamps the home, map, how-to and list pages.

`contactEmail` is the address on /contact/. It is shotbyscoota@gmail.com. While that value is a real email, /contact/ is in the sitemap. If it is set back to `TODO`, the page is `noindex` and left out of the sitemap until you rebuild with a real address.

## Brand, patch alerts, visit events and the home page HTML (9 Dec 2026)
- **Brand.** The public name is `brand` in `content/config.json` (now GTADROPZ), with `team` (who runs it) and `author` (the guide author in Article schema). `tools/intel/build.mjs` uses them for every `/intel`, About, Privacy, Contact, Legal and disclosure page. The hand pages (`dist/index.html`, `map.html`, `howto.html`, `spots.html`, `404.html`, `leonida.html`) and `tools/build-challenges.mjs` carry the name in their own markup, so a rename also means a search-and-replace there. URLs never carry the name.
- **Patch alerts signup.** `tools/lib/alerts.mjs` holds the form. Netlify Forms stores signups under the form name `patch-alerts` (Netlify > Forms). It sits under the home headline, after the home patch log and at the bottom of every guide. Hand pages mark the spot with `<!-- alerts:NAME --><!-- /alerts:NAME -->`; the build fills it. After a signup Netlify sends people to `/alerts/thanks/`. The honeypot field is `bot-field`. Nothing emails anyone yet: the list is only collected. Form detection must stay on in Netlify (Project > Forms).
- **Visit events.** GoatCounter events (`map-open`, `signup-submit`, `outbound-rockstar`) live next to the counter in `tools/lib/analytics.mjs`. They only run on gtadropz.com. No Google Analytics, Tag Manager or Clarity: those need a cookie banner.
  On a guide page (`/intel/<category>/<guide>/`) three more are counted by the guide they came from: `map-open/<guide>` (title `Pin link` or `Other map link`), `next-guide/<guide>` (a click to another guide, title `to <slug>`) and `proof-video/<guide>` (a reader's play of a clip on the page, a YouTube play button, or a link to a YouTube, TikTok or Twitch video). Filter the dashboard on `map-open` to see every map open, guide or not. New links need no markup: the source is the page address, the target is the link. Each name and title is sent once per page view, so a double click or double submit counts once. `signup-submit` is a sent form, not a confirmed subscriber: the accepted list is Netlify > Forms > patch-alerts. Test events only with `window.goatcounter.count` stubbed and gc.zgo.at blocked, never against the live dashboard.
- **Home page HTML.** `tools/lib/home.mjs` writes the desk counters, the patch log, the top story and the "Facts last checked" date into `dist/index.html` at build time, from `dist/data/feed.js` and the guides. `site.js` still redraws them from the feed when the page loads. The "Tested" box is hidden while the count is 0 and shows once a desk entry is Tested. The scheduled feed publish (scan.yml) does not rebuild the home page, so the raw HTML catches up on the next build (weekly intel publish or a hand deploy); visitors always see the live numbers.
- **Merch filter.** `isMerch()` in `tools/lib/intel.mjs` keeps Rockstar Store listings (tees, posters, caps, the dartboard, "Shop ... at the Rockstar Store") out of the Official bucket and the Breaking ticker. It only applies the word list to Rockstar's own posts, so an outlet's "gun shop" or "hidden hats" guide stays.
- **Moved off the home page.** The photo strip, the "Real people in Leonida" cast list and the six regions now live on `/leonida` (`dist/leonida.html`).
- **Thin sections.** A "Common mistakes" or "Other ways" list with one bullet is folded into "Good to know" on the guide page instead of standing alone.
