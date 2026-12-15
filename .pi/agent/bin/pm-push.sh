#!/bin/sh
# pm-push.sh: publish harness-git master to the public pi-munchkin repo as sanitized copies.
#
#   pm-push.sh          dry run: build and check the sanitized commits in a temp clone, push nothing
#   pm-push.sh --push   the same, then push them to main (fast-forward only, never force)
#
# How it works. harness-git has no remote, and the public main is a separate history: each local commit
# is replayed there as its own commit whose message ends "Sanitized copy of harness master <sha8>.".
# The script finds the last replayed commit from main's tip message, then replays every later
# first-parent commit of local master, oldest first. Local files are never changed.
#
# Sanitizing (standing permission, scratch/security-policy.md 2026-12-08), applied to the pushed copy only:
#   $HOME -> ~     home-<user> session slug -> home-user     LAN prefix -> 192.0.2. (RFC 5737)
# The LAN prefix is read from ~/.pi/agent/scratch/pm-push.conf (untracked; line: LAN_PREFIX=a.b.c.)
# so it never appears in this tracked, published file.
#
# Stops, pushing nothing, when: the tracked tree has uncommitted changes, main's tip is not a sanitized copy,
# a replayed tree differs from the sanitized local tree, the result still holds a home path, user name or
# LAN prefix, or the added lines match a secret pattern. The AGENTS.md security-hygiene-check still
# applies: this script does the literal and pattern scan, not the contextual review.
set -eu

URL=git@github.com:AlbertJW/pi-munchkin.git
BRANCH=main
CONF="$HOME/.pi/agent/scratch/pm-push.conf"
PUSH=0
[ "${1:-}" = --push ] && PUSH=1
[ $# -gt 1 ] || [ "${1:---push}" != --push ] && { echo "usage: pm-push.sh [--push]" >&2; exit 2; }

hg() { GIT_OPTIONAL_LOCKS=0 git --git-dir="$HOME/.harness-config.git" --work-tree="$HOME" "$@"; }
die() { echo "pm-push: $*" >&2; exit 1; }

[ -f "$CONF" ] || die "missing $CONF (needs LAN_PREFIX=...)"
LAN_PREFIX=$(sed -n 's/^LAN_PREFIX=//p' "$CONF")
[ -n "$LAN_PREFIX" ] || die "LAN_PREFIX not set in $CONF"
USER_NAME=$(basename "$HOME")
LAN_RE=$(printf '%s' "$LAN_PREFIX" | sed 's/\./\\./g')
HOME_RE=$(printf '%s' "$HOME" | sed 's/[.[\*^$/]/\\&/g')

# sanitize DIR: the three substitutions, in place, on text files only
sanitize() {
  ( cd "$1" && grep -rlIZ -e "$HOME" -e "$LAN_RE" -e "home-$USER_NAME" . | xargs -0 -r sed -i \
      -e "s/$HOME_RE/~/g" -e "s/$LAN_RE/192.0.2./g" -e "s/home-$USER_NAME/home-user/g" )
}

[ -z "$(hg status --porcelain -uno)" ] || die "uncommitted tracked changes in harness-git; commit first"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/pm-push.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
CLONE="$WORK/clone"
git clone -q --single-branch -b "$BRANCH" "$URL" "$CLONE"
git -C "$CLONE" config user.name harness
git -C "$CLONE" config user.email harness@localhost

BASE8=$(git -C "$CLONE" log -1 --format=%B | sed -n 's/^Sanitized copy of harness master \([0-9a-f]\{7,\}\)\.$/\1/p' | tail -1)
[ -n "$BASE8" ] || die "tip of $BRANCH is not a sanitized copy; replay by hand"
BASE=$(hg rev-parse --verify -q "$BASE8^{commit}") || die "local master lacks $BASE8"
hg merge-base --is-ancestor "$BASE" master || die "$BASE8 is not an ancestor of master"

COMMITS=$(hg rev-list --reverse --first-parent "$BASE..master")
[ -n "$COMMITS" ] || { echo "pm-push: $BRANCH is up to date (copy of ${BASE8})"; exit 0; }
echo "pm-push: $BRANCH has ${BASE8}; replaying $(echo "$COMMITS" | wc -l) commit(s)"

for c in $COMMITS; do
  c8=$(echo "$c" | cut -c1-8)
  git -C "$CLONE" rm -rq --cached .
  find "$CLONE" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
  hg archive "$c" | tar -x -C "$CLONE"
  sanitize "$CLONE"
  git -C "$CLONE" add -A
  msg=$(hg log -1 --format=%B "$c")
  body=$(printf '%s\n' "$msg" | grep -v '^Co-Authored-By:' | sed -e :a -e '/^\n*$/{$d;N;ba' -e '}')
  trailers=$(printf '%s\n' "$msg" | grep '^Co-Authored-By:' || true)
  set -- -m "$body" -m "Sanitized copy of harness master $c8."
  [ -n "$trailers" ] && set -- "$@" -m "$trailers"
  GIT_AUTHOR_DATE=$(hg log -1 --format=%aD "$c") git -C "$CLONE" commit -q --allow-empty "$@"

  # the replayed tree must equal the sanitized local tree
  rm -rf "$WORK/v"; mkdir "$WORK/v"
  hg archive "$c" | tar -x -C "$WORK/v"; sanitize "$WORK/v"
  diff -rq --exclude=.git "$WORK/v" "$CLONE" >/dev/null || die "tree mismatch for $c8"
  echo "  $c8 -> $(git -C "$CLONE" rev-parse --short HEAD)  $(git -C "$CLONE" log -1 --format=%s)"
done

# nothing private left anywhere in the final tree
LEFT=$(grep -rIl --exclude-dir=.git -e "$HOME" -e "$LAN_RE" -e "$USER_NAME" "$CLONE" || true)
[ -z "$LEFT" ] || die "private literals remain in: $(echo "$LEFT" | sed "s#$CLONE/##" | tr '\n' ' ')"

# secret patterns in the lines being added
HITS=$(git -C "$CLONE" diff "origin/$BRANCH" HEAD | grep '^+' | grep -nE \
  '(^|[^A-Za-z0-9_-])(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|hf_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})|BEGIN [A-Z ]*PRIVATE[ ]KEY|https?://[^/ ]*:[^/ ]*@|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|(^|[^A-Za-z0-9])(10\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|192\.168\.[0-9]{1,3}\.[0-9]{1,3})' || true)
[ -z "$HITS" ] || { echo "$HITS" >&2; die "secret-like strings in added lines; review before pushing"; }

AUTH=$(git -C "$CLONE" log --format='%an <%ae>' "origin/$BRANCH..HEAD" | sort -u)
[ "$AUTH" = "harness <harness@localhost>" ] || die "unexpected author metadata: $AUTH"
echo "pm-push: checks passed (trees match, no private literals, no secret patterns, author harness@localhost)"

if [ "$PUSH" = 1 ]; then
  git -C "$CLONE" push -q origin "HEAD:$BRANCH"
  echo "pm-push: pushed; $BRANCH is now $(git ls-remote "$URL" "refs/heads/$BRANCH" | cut -c1-8)"
else
  echo "pm-push: dry run, nothing pushed (run with --push)"
fi
