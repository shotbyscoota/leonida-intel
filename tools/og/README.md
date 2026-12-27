# Share image (dist/og.jpg)

`og.html` is the source for the 1200x630 share image that every page points to in `og:image` and `twitter:image`.
It uses the site's own fonts and colors and the home page's Pexels night photo (`dist/img/hero.webp`, credited in `dist/img/credits.json`). There's no Rockstar art in it.

It carries the GTADROPZ name in the same layout as the topic cards below (a pink bar, Anton logo, "GTA 6" headline). To rebuild it, run from a folder that has playwright-core installed, such as the site-qa kit:

    cd ~/tools/site-qa && node <repo>/tools/og/topics.mjs site

That copies `og.html`, `hero.webp` and the three fonts it loads (anton-400, mr-dafoe-400, space-grotesk-700) into a temp folder and saves a quality-84 JPEG as `dist/og.jpg`. Keep the text free of dates and version numbers so it doesn't go stale.

## Topic cards (dist/og/<category>.jpg)

Guide and category pages share a card for their own topic: same photo, fonts and layout as `og.jpg`, in the category's colour, with the GTADROPZ name. `tools/intel/build.mjs` uses a card when `dist/og/<category>.jpg` exists and falls back to `og.jpg` otherwise, so a new category simply keeps the site card until its own is made.

To make them all (or name categories to make only those), run from a folder that has playwright-core installed, such as the site-qa kit:

    cd ~/tools/site-qa && node <repo>/tools/og/topics.mjs [category ...]

Then rebuild with `node tools/intel/build.mjs`. The cards carry no dates, versions or counts.
