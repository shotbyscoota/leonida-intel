# Leonida Intel

Unofficial GTA VI fan desk. The site Netlify serves is `dist/`. How the feed, the map and the intel pages are updated is in `HOW-TO-UPDATE.md`.

## Challenge screenshots

Exploration challenges live in `content/challenges/exploration.json`. Each challenge and each pinned location has an `image` field. It stays empty until you add your own in-game shot. Do not download a screenshot from another site.

1. Save the shot as `dist/img/challenges/<id>.webp` (avif, jpg or png also work). `<id>` is the challenge id or the location id from the JSON, for example `underwater-discoveries` or `uw-underwater-001`.
2. Set that entry's `image` field to `img/challenges/<id>.webp`.
3. From this folder run `node tools/build-challenges.mjs`.

The map popup and the Challenges page use that path. The picture is loaded with `loading="lazy"`, so it waits until the card or the page needs it. While `image` is `""`, the popup says "Screenshot coming soon".

A later challenge category is another JSON file in `content/challenges/` with the same shape. The build reads every file in that folder.
