#!/usr/bin/env bash
# Netlify runs this before every build (netlify.toml [build] ignore). Exit 1 = build, exit 0 = skip.
#
# Production deploys cost 15 Netlify credits each and the Personal plan has 1,000 a month. Deploying
# every merge to main used 57 production deploys between 7 and 25 Dec 2026; the team ran out of
# credits and Netlify skipped every deploy after that, so the site stayed up but stopped updating.
#
# So production deploys at most once a day: .github/workflows/daily-deploy.yml commits dist/deploy.txt
# with [deploy] in the message when main's dist/ differs from what the live site was built from.
# Any production commit whose message has [deploy] builds at once. Every other push to main waits
# for the next daily deploy. Deploy previews cost no credits and keep building whenever dist/ or
# netlify.toml changed, so pull requests still get their preview and checks.

if [ "${CONTEXT:-}" = "production" ]; then
  if git log -1 --format=%B "$COMMIT_REF" 2>/dev/null | grep -qF '[deploy]'; then
    echo "netlify-ignore: commit asks for a deploy, building."
    exit 1
  fi
  echo "netlify-ignore: production deploys once a day (daily-deploy workflow). Skipping ${COMMIT_REF:-this commit}."
  exit 0
fi

if [ -z "${CACHED_COMMIT_REF:-}" ] || [ "$CACHED_COMMIT_REF" = "${COMMIT_REF:-}" ]; then exit 1; fi
git diff --quiet "$CACHED_COMMIT_REF" "$COMMIT_REF" -- dist/ netlify.toml
