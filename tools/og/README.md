# Share image (dist/og.jpg)

`og.html` is the source for the 1200x630 share image that every page points to in `og:image` and `twitter:image`.
It uses the site's own fonts and colors and the home page's Pexels night photo (`dist/img/hero.webp`, credited in `dist/img/credits.json`). There's no Rockstar art in it.

To rebuild it, copy `og.html` into a folder next to `hero.webp` and the four fonts it loads (anton-400, mr-dafoe-400, space-grotesk-700, syne-800 from `dist/fonts/`), then run:

    google-chrome --headless=new --no-sandbox --hide-scrollbars --window-size=1200,630 --screenshot=og.png file://$PWD/og.html

Convert it to JPEG at about quality 84 and save it as `dist/og.jpg`. Keep the text free of dates and version numbers so it doesn't go stale.
