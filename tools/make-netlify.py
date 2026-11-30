"""Builds the Netlify drag-and-drop package from dist/ on the owner's real Desktop.

    python tools/make-netlify.py

Writes leonida-intel-netlify (folder) and leonida-intel-netlify.zip (files at the zip root) to the
Desktop Windows actually shows (on this PC that is OneDrive\\Desktop, read from the registry, not
C:\\Users\\<name>\\Desktop). The previous package is moved to local/builds/<its date>/, never deleted.
Upload: Netlify, site "gtadropz", Deploys, drag the zip or the folder in.
"""
import os, shutil, zipfile, datetime

SITE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
BACKUP = os.path.join(SITE, 'local', 'builds')
SKIP_DIRS = {'.taste-skill'}
SKIP_FILES = {os.path.normpath('app.js'), os.path.normpath('data/world.js')}   # unused, gitignored


def desktop():
    """The Desktop folder Explorer shows (it can be redirected, e.g. to OneDrive)."""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders') as k:
            return os.path.expandvars(winreg.QueryValueEx(k, 'Desktop')[0])
    except OSError:
        return os.path.join(os.path.expanduser('~'), 'Desktop')


DESK = desktop()
OUT = os.path.join(DESK, 'leonida-intel-netlify')
ZIP = OUT + '.zip'

# move the old package aside (named by its own date)
if os.path.exists(OUT) or os.path.exists(ZIP):
    stamp = datetime.datetime.fromtimestamp(os.path.getmtime(ZIP if os.path.exists(ZIP) else OUT)).strftime('%Y-%m-%d_%H%M')
    dest = os.path.join(BACKUP, stamp)
    os.makedirs(dest, exist_ok=True)
    for p in (OUT, ZIP):
        if os.path.exists(p):
            shutil.move(p, os.path.join(dest, os.path.basename(p)))
    print('old package moved to', dest)

src = os.path.join(SITE, 'dist')
files = []
for root, dirs, names in os.walk(src):
    dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
    for n in names:
        rel = os.path.normpath(os.path.relpath(os.path.join(root, n), src))
        if rel in SKIP_FILES:
            continue
        files.append(rel)
for rel in files:
    d = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(d), exist_ok=True)
    shutil.copy2(os.path.join(src, rel), d)

# Drag-and-drop deploys read _headers from the folder itself; same rules as netlify.toml.
headers = """# Same rules as netlify.toml (a dragged folder may not read netlify.toml).
/data/feed.js
  Cache-Control: public, max-age=0, must-revalidate

/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
"""
with open(os.path.join(OUT, '_headers'), 'w', encoding='utf8', newline='\n') as f:
    f.write(headers)
files.append('_headers')

with zipfile.ZipFile(ZIP, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for rel in sorted(files):
        z.write(os.path.join(OUT, rel), rel.replace(os.sep, '/'))

total = sum(os.path.getsize(os.path.join(OUT, r)) for r in files)
print(f'{len(files)} files, {total / 1e6:.1f} MB unpacked, zip {os.path.getsize(ZIP) / 1e6:.1f} MB')
print('folder:', OUT)
print('zip:   ', ZIP)
