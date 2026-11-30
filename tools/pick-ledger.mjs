// Picks the scan ledger a GitHub Actions run starts from. There are two copies: the one the Actions cache kept
// from the last scan, and the one committed to the repo (a desk run on the PC commits it too). The copy with the
// later lastScan wins and ends up at data/scan-state.json. Used by .github/workflows/update.yml.
//   node tools/pick-ledger.mjs <cache copy> [repo copy, default data/scan-state.json]
import { readFileSync, copyFileSync, existsSync } from 'node:fs';

const [cache, repo = 'data/scan-state.json'] = process.argv.slice(2);
const lastScan = (p) => {
  if (!p || !existsSync(p)) return '';
  try { return String(JSON.parse(readFileSync(p, 'utf8')).lastScan || ''); } catch { return ''; }
};
const c = lastScan(cache), r = lastScan(repo);
if (c && c > r) {
  copyFileSync(cache, repo);
  console.log(`ledger: Actions cache copy (last scan ${c}); repo copy was ${r || 'missing'}`);
} else {
  console.log(`ledger: repo copy (last scan ${r || 'missing'}); cache copy was ${c || 'missing'}`);
}
