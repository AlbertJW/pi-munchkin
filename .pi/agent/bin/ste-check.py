#!/usr/bin/env python3
"""ste-check: approximate ASD-STE100 checker for harness prompts (see ~/.pi/agent/STE_STYLE.md).

Usage: ste-check.py FILE... [--quiet] [--changed]
Reports per file: sentences over 20 (instruction) / 25 (description) words, "-ing" verb forms,
common unapproved words, contractions, e.g./i.e./etc., and paragraphs over 6 sentences.
Code blocks, inline code, URLs, frontmatter keys and table separators are ignored.
--changed reports only lines added or changed against git HEAD, so a pre-existing file
does not block an edit. It finds the repository itself, else ~/.harness-config.git.
Exit 1 if any finding. It is a heuristic: it does not check the full STE dictionary.
"""
import os
import re
import subprocess
import sys

UNAPPROVED = {
    'ensure': 'make sure', 'ensures': 'make sure', 'verify': 'make sure/examine', 'verifies': 'make sure',
    'confirm': 'make sure', 'confirms': 'make sure', 'utilize': 'use', 'leverage': 'use', 'perform': 'do',
    'performs': 'do', 'obtain': 'get', 'retrieve': 'get', 'acquire': 'get', 'require': 'need/must',
    'requires': 'need/must', 'required': 'necessary', 'should': 'must/instruction', 'prior': 'before',
    'once': 'when/after', 'since': 'because', 'whether': 'if', 'unless': 'if ... not', 'via': 'through/with',
    'approximately': 'about', 'additional': 'more', 'sufficient': 'enough', 'numerous': 'many',
    'attempt': 'try', 'attempts': 'try', 'indicate': 'show', 'indicates': 'show', 'initial': 'first',
    'subsequent': 'next', 'immediately': 'at once/now', 'consider': 'think about/examine',
    'assume': 'think', 'determine': 'find', 'relevant': 'applicable/related', 'appropriate': 'correct',
    'e.g.': 'for example', 'i.e.': 'that is', 'etc.': 'full list', 'ideally': '(remove)',
    'basically': '(remove)', 'simply': '(remove)', 'just': '(remove or only)', 'really': '(remove)',
}
# -ing words that are not verbs (nouns/technical names) and are allowed.
ING_OK = {
    'thing', 'things', 'string', 'strings', 'something', 'nothing', 'anything', 'everything', 'during',
    'ceiling', 'king', 'ring', 'spring', 'wing', 'bring', 'sing', 'sling', 'swing', 'ping', 'thinking',
    'logging', 'testing', 'caching', 'routing', 'rendering', 'tagging', 'skinning', 'meshing', 'linting',
    'binding', 'bindings', 'mapping', 'padding', 'setting', 'settings', 'heading', 'headings', 'warning',
    'warnings', 'building', 'buildings', 'morning', 'evening', 'pricing', 'billing', 'housing', 'ceiling',
    'drawing', 'drawings', 'opening', 'openings', 'listing', 'clothing', 'wording', 'spacing', 'shading',
    'timing', 'timings', 'tooling', 'hosting', 'networking', 'swapping', 'streaming', 'prefilling',
    'embedding', 'embeddings', 'encoding', 'packaging', 'scaffolding', 'gating', 'remeshing', 'retopology',
    'existing',
}
CONTRACTION = re.compile(r"\b\w+(n't|'re|'ll|'ve|'d|'m)\b", re.I)
PASSIVE = re.compile(r"\b(is|are|was|were|be|been|being)\s+(\w+ed|done|made|given|taken|shown|written|known|seen|kept|sent|set|run|built|found|held|left|put|read)\b", re.I)
IMPERATIVE_START = re.compile(r"^(?:[-*]|\d+\.)?\s*(?:\*\*[^*]+\*\*\s*)?(?:if\b[^,]*,\s*)?([A-Za-z]+)")
COMMON_VERBS = set('''add ask avoid be call change check close collect compare continue copy count create cut decide
delete describe do edit examine find finish fix follow get give go hand keep kill launch let list load look make
mark measure merge move name note open pass paste pick plan prefer put quote read record reduce remove repeat replace
report reset restart return review rewrite run save say search select send set show skip split start state stop
switch take tell test treat try turn type update use wait watch write'''.split())


def strip(text):
    text = re.sub(r'^---\n.*?\n---\n', lambda m: '\n' * m.group(0).count('\n'), text, flags=re.S)
    text = re.sub(r'```.*?```', lambda m: '\n' * m.group(0).count('\n'), text, flags=re.S)
    text = re.sub(r'`[^`\n]*`', 'CODE', text)
    text = re.sub(r'https?://\S+', 'URL', text)
    text = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', text)
    return text


def sentences(line):
    line = re.sub(r'^\s*(#+|[-*]|\d+\.|>)\s*', '', line)
    if re.match(r'^\|?\s*:?-{3,}', line):
        return []
    cells = [c for c in line.split('|')] if line.count('|') >= 2 else [line]
    out = []
    for cell in cells:
        for s in re.split(r'(?<=[.!?:;])\s+(?=[A-Z0-9*"(])|\s+→\s+', cell):
            if s.strip():
                out.append(s.strip())
    return out


def diff_lines(path):
    """Line numbers added or changed against HEAD, or None when the file cannot be checked this way."""
    path = os.path.abspath(path)
    base = os.path.dirname(path)
    attempts = []          # (git prefix, path in that work tree, directory to run from)
    root = subprocess.run(['git', '-C', base, 'rev-parse', '--show-toplevel'], capture_output=True, text=True)
    if root.returncode == 0:
        top = root.stdout.strip()
        attempts.append((['git'], os.path.relpath(path, top), top))
    home = os.path.expanduser('~')
    bare = os.path.join(home, '.harness-config.git')
    rel = os.path.relpath(path, home)
    if os.path.isdir(bare) and not rel.startswith('..'):
        attempts.append((['git', f'--git-dir={bare}', f'--work-tree={home}'], rel, home))
    for prefix, rel, cwd in attempts:
        r = subprocess.run(prefix + ['diff', '-U0', 'HEAD', '--', rel], capture_output=True, text=True, cwd=cwd)
        if r.returncode != 0:
            continue
        if not r.stdout.strip():
            tracked = subprocess.run(prefix + ['ls-files', '--error-unmatch', '--', rel], capture_output=True, text=True, cwd=cwd)
            if tracked.returncode != 0:
                return None          # untracked: every line is new
        lines = set()
        for m in re.finditer(r'^@@ -\S+ \+(\d+)(?:,(\d+))? @@', r.stdout, re.M):
            start, count = int(m.group(1)), int(m.group(2) or 1)
            lines.update(range(start, start + count))
        return lines
    return None


def check(path, quiet=False, only=None):
    raw = open(path, encoding='utf-8').read()
    allow = set(w.lower() for m in re.findall(r'ste-ok:([^>\n]*)', raw) for w in m.split())
    lines = strip(raw).split('\n')
    findings = []
    para = 0
    for no, line in enumerate(lines, 1):
        if not line.strip():
            para = 0
            continue
        for s in sentences(line):
            words = re.findall(r"[A-Za-z][A-Za-z'\-./]*", s)
            n = len([w for w in words if w != 'CODE' and w != 'URL'])
            first = IMPERATIVE_START.match(s)
            proc = bool(first and first.group(1).lower() in COMMON_VERBS)
            limit = 20 if proc else 25
            if n > limit:
                findings.append((no, f'{n}-word {"instruction" if proc else "sentence"} (max {limit}): {s[:90]}'))
            para += 1
        lower = line.lower()
        for w in re.findall(r"\b[a-z][a-z\-]*ing\b", lower):
            if w not in ING_OK and w not in allow and len(w) > 5:
                findings.append((no, f'-ing form "{w}"'))
        for w in re.findall(r"\b[a-z][a-z.]*\b\.?", lower):
            key = w if w in UNAPPROVED else w.rstrip('.')
            if key in UNAPPROVED and key not in allow:
                findings.append((no, f'unapproved "{key}" -> {UNAPPROVED[key]}'))
        for m in CONTRACTION.finditer(line):
            if m.group(0).lower() in allow:
                continue
            findings.append((no, f'contraction "{m.group(0)}"'))
        listish = line[:1] in (' ', '\t') or line.lstrip().startswith(('-', '*', '|', '>')) or re.match(r'\s*\d+\.', line)
        if listish:
            para = 0
        if para > 6 and not listish:
            findings.append((no, 'paragraph over 6 sentences'))
            para = 0
    if only is not None:
        findings = [f for f in findings if f[0] in only]
    if not quiet:
        for no, msg in findings:
            print(f'{path}:{no}: {msg}')
    return findings


if __name__ == '__main__':
    quiet = '--quiet' in sys.argv
    changed = '--changed' in sys.argv
    total = 0
    for p in [a for a in sys.argv[1:] if not a.startswith('--')]:
        only = diff_lines(p) if changed else None
        if changed and only is not None and not only:
            f = []                      # no line changed against HEAD: nothing to report
        else:
            f = check(p, quiet, only)
        total += len(f)
        if quiet:
            print(f'{len(f):5d}  {p}')
    sys.exit(1 if total else 0)
