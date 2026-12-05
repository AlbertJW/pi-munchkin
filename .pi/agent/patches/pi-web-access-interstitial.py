#!/usr/bin/env python3
"""Local patch for pi-web-access (2026-12-05): a plain-HTTP fetch that returns a short cookie wall, consent page,
"enable JavaScript" stub or JS-challenge page counts as a failed fetch, so the self-hosted crawl4ai fallback gets a turn
(it renders the page in a browser). If every fallback fails, pi still returns the HTTP text with an error note.
Idempotent; re-run after any pi-web-access update. Usage: pi-web-access-interstitial.py [--check]"""
import sys
from pathlib import Path
PKG = Path.home()/'.pi/agent/npm/node_modules/pi-web-access/dist'
MARK = '/* local-patch: interstitial-fallback */'
OLD = "    httpResult = result;\n    declaredLinks = discoveredLinks;\n"
NEW = OLD + (f"    {MARK}\n"
  "    if (!httpResult.error && typeof httpResult.content === \"string\" && httpResult.content.length < 6000 &&\n"
  "        /js_challenge|enable (js|javascript)|javascript (is )?(disabled|required)|privacy-instellingen|cookie(s)? (settings|preferences|consent)|accept (all )?cookies|before you continue|are you (a )?(human|robot)|humans only|checking your browser/i.test(httpResult.content)) {\n"
  "      httpResult = { ...httpResult, error: \"Page looks like a cookie wall, consent page or JavaScript challenge\" };\n"
  "    }\n")
rc = 0
for f in ('index.js', 'mcp-cli.js'):
    p = PKG/f; s = p.read_text()
    if MARK in s: print(f, 'patched'); continue
    if '--check' in sys.argv: print(f, 'NOT patched'); rc = 1; continue
    if s.count(OLD) != 1: print(f, 'anchor not found; pi-web-access changed, review the patch'); rc = 2; continue
    p.with_suffix('.js.orig').write_text(s) if not p.with_suffix('.js.orig').exists() else None
    p.write_text(s.replace(OLD, NEW)); print(f, 'patched now')
sys.exit(rc)
