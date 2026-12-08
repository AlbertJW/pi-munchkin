#!/usr/bin/env python3
"""Measure pi main-session JSONL logs; emit aggregate Markdown to stdout."""

import argparse
import json
import math
import re
import shlex
from bisect import bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from stat import S_ISREG
from statistics import median


SESSIONS_ROOT = Path.home() / ".pi/agent/sessions"
LOG_DIR = SESSIONS_ROOT / "--home-user--"
REPORT = Path(__file__).resolve().parent.parent / "E_baseline.md"
TRACE = "2026-11-20T10-42-40-078Z_01a1f88d-1d4d-764b-a826-f76a84fccfe9.jsonl"
CONTEXT_FIELDS = ("input", "cacheRead", "cacheWrite")
CORRECTION = re.compile(
    r"^(?:no|wrong|that['’]s not|stop|undo|you didn['’]t|still|again|not what)\b"
    r"|\b(?:doesn['’]t|didn['’]t) work\b",
    re.IGNORECASE,
)


def utc(value):
    if not isinstance(value, str):
        return None
    try:
        stamp = datetime.fromisoformat(value)
        return stamp.astimezone(UTC) if stamp.tzinfo is not None else None
    except (ValueError, OverflowError):
        return None


def text_parts(message):
    content = message.get("content", [])
    if isinstance(content, str):
        yield content
    elif isinstance(content, list):
        for block in content:
            if block.get("type") == "text" and isinstance(block.get("text"), str):
                yield block["text"]


def context_tokens(message):
    usage = message.get("usage") or {}
    total = 0
    for key in CONTEXT_FIELDS:
        value = usage.get(key)
        if type(value) is not int or value < 0:
            return None
        total += value
    return total


def workload_counts(kind, context=None):
    counts = Counter({kind: 1})
    if kind == "assistant" and context is not None:
        counts["context samples"] += 1
        counts[">100k"] += context > 100_000
        counts["zero context"] += context == 0
    return counts


@dataclass
class Metrics:
    counts: Counter[str] = field(default_factory=Counter)
    tokens: list[int] = field(default_factory=list)
    seconds: list[float] = field(default_factory=list)
    tools: Counter[str] = field(default_factory=Counter)
    models: Counter[tuple[str, str]] = field(default_factory=Counter)
    files: set[str] = field(default_factory=set)

    @property
    def direct(self):
        return self.tools.total() - self.tools["subagent"]


def snapshot_lines(source, bytes_at_open):
    remaining = bytes_at_open
    while remaining:
        line = source.readline(remaining)
        if not line:
            break
        remaining -= len(line)
        yield line


def read_session_markers(marker_file, cutoff):
    markers = defaultdict(list)
    skipped = Counter()
    root = SESSIONS_ROOT.resolve()
    try:
        handle = marker_file.open("rb")
    except FileNotFoundError:
        return markers, skipped
    with handle:
        for line in handle:
            try:
                fields = line.decode("utf-8").rstrip("\r\n").split("\t")
            except UnicodeError:
                skipped["invalid UTF-8"] += 1
                continue
            if len(fields) != 4 or not all(fields):
                skipped["invalid fields"] += 1
                continue
            stamp_text, filename, lead, crew = fields
            stamp = utc(stamp_text)
            if stamp is None:
                skipped["invalid timestamp"] += 1
                continue
            if stamp > cutoff:
                skipped["after cutoff"] += 1
                continue
            path = Path(filename)
            if not path.is_absolute() or path.suffix != ".jsonl":
                skipped["not an absolute .jsonl path"] += 1
                continue
            try:
                real = path.resolve(strict=True)
                if not real.is_relative_to(root):
                    skipped["real path outside session root"] += 1
                elif real.suffix != ".jsonl" or not S_ISREG(real.stat().st_mode):
                    skipped["real path not a regular .jsonl file"] += 1
                else:
                    markers[real].append((stamp, (lead, crew)))
            except FileNotFoundError:
                skipped["session file not found"] += 1
            except (OSError, RuntimeError, ValueError):
                skipped["cannot resolve or stat session file"] += 1
    for intervals in markers.values():
        intervals.sort(key=lambda marker: marker[0])
    return markers, skipped


@dataclass
class Baseline:
    as_of: datetime
    start: datetime | None = None
    crew_pairs: dict[tuple[str, str], Metrics] = field(default_factory=lambda: defaultdict(Metrics))
    sessions: dict[str, Metrics] = field(default_factory=dict)
    months: dict[str, Metrics] = field(default_factory=lambda: defaultdict(Metrics))
    all: Metrics = field(default_factory=Metrics)
    recent: Metrics = field(default_factory=Metrics)
    diagnostics: Counter[str] = field(default_factory=Counter)
    seen_entries: set[tuple[str, datetime | None, str]] = field(default_factory=set)
    copies: Counter[str] = field(default_factory=Counter)
    first_event: datetime | None = None
    last_event: datetime | None = None

    @property
    def recent_start(self):
        return self.as_of - timedelta(days=14)

    def groups(self, session, filename, stamp, pair):
        month = stamp.strftime("%Y-%m") if stamp else "Undated"
        groups = [session, self.all, self.months[month]]
        if stamp and self.recent_start < stamp <= self.as_of:
            groups.append(self.recent)
        if pair is not None:
            groups.append(self.crew_pairs[pair])
        for group in groups:
            group.files.add(filename)
        return groups

    def measure(self, filename, lines, markers=None):
        marker_times = [stamp for stamp, _ in markers] if markers is not None else []
        interval = -1
        pair = None
        session = Metrics()
        seen_calls, seen_read_paths = set(), set()
        call_leads: dict[str, str] = {}
        previous_dialogue = previous_id = None
        prompt = last_assistant = None

        def finish_prompt():
            if prompt is not None and last_assistant is not None:
                elapsed = (last_assistant - prompt).total_seconds()
                if elapsed < 0:
                    self.diagnostics["negative intervals"] += 1
                else:
                    for group in self.groups(session, filename, prompt, pair):
                        group.seconds.append(elapsed)

        for line in lines:
            try:
                entry = json.loads(line)
            except (ValueError, UnicodeError):
                self.diagnostics["invalid JSON rows"] += 1
                continue
            stamp = utc(entry.get("timestamp"))
            if stamp and stamp > self.as_of:
                continue
            if stamp is None and (self.start is not None or markers is not None):
                self.diagnostics["undated rows"] += 1
                previous_id = entry.get("id")
                continue
            if stamp is not None and self.start is not None and stamp < self.start:
                previous_id = entry.get("id")
                continue
            if markers is not None:
                active = bisect_right(marker_times, stamp) - 1
                if active != interval:
                    finish_prompt()
                    prompt = last_assistant = previous_dialogue = None
                    interval = active
                    pair = markers[active][1] if active >= 0 else None
                    if pair is not None and pair[1] == "gate=off":
                        pair = None
                if pair is None:
                    previous_id = entry.get("id")
                    continue
            if stamp:
                self.first_event = min(stamp, self.first_event or stamp)
                self.last_event = max(stamp, self.last_event or stamp)
            else:
                self.diagnostics["undated rows"] += 1
            kind = entry.get("type")
            if kind == "session":
                self.sessions[filename] = session
                session.files.add(filename)
                self.all.files.add(filename)
                if pair is not None:
                    self.crew_pairs[pair].files.add(filename)
                continue
            entry_id = entry.get("id")
            if entry.get("parentId") != previous_id:
                self.diagnostics["non-linear parent links"] += 1
            previous_id = entry_id
            message = entry.get("message") or {}
            if kind == "message":
                kind = message.get("role")
            if kind not in ("compaction", "user", "assistant", "toolResult"):
                continue
            entry_pair = pair
            if pair is not None:
                lead, crew = pair
                if kind == "assistant" and (model_id := message.get("model")):
                    provider = message.get("provider")
                    lead = f"{provider}/{model_id}" if provider else model_id
                elif kind == "toolResult":
                    lead = call_leads.get(message.get("toolCallId"), lead)
                entry_pair = (lead, crew)
            groups = self.groups(session, filename, stamp, entry_pair)
            if filename not in self.sessions:
                self.sessions[filename] = session
            identity = (entry_id, stamp, kind)
            copied = bool(entry_id and identity in self.seen_entries)
            if entry_id:
                self.seen_entries.add(identity)
            context = context_tokens(message) if kind == "assistant" else None
            counts = workload_counts(kind, context)

            if kind == "user":
                finish_prompt()
                prompt, last_assistant = stamp, None
                if previous_dialogue == "assistant":
                    counts["eligible corrections"] += 1
                    text = "\n".join(text_parts(message)).lstrip()
                    counts["corrections"] += bool(CORRECTION.search(text))
                previous_dialogue = kind
            elif kind == "toolResult":
                counts["result chars"] += sum(map(len, text_parts(message)))
                content = message.get("content")
                if isinstance(content, list):
                    counts["non-text result blocks"] += sum(b.get("type") != "text" for b in content)
            elif kind == "assistant":
                last_assistant = stamp
                previous_dialogue = kind
                model = (message.get("provider") or "(unknown)", message.get("model") or "(unknown)")
                tools = Counter()
                for call in message.get("content", []):
                    if call.get("type") != "toolCall":
                        continue
                    if entry_pair is not None and (call_id := call.get("id")):
                        call_leads[call_id] = entry_pair[0]
                    name = call.get("name") or "(unknown)"
                    args = call.get("arguments")
                    tools[name] += 1
                    key = (name, json.dumps(args, sort_keys=True, separators=(",", ":")))
                    counts["repeat calls"] += key in seen_calls
                    seen_calls.add(key)
                    path = args.get("path") if name == "read" and isinstance(args, dict) else None
                    if isinstance(path, str) and path:
                        counts["repeat reads"] += path in seen_read_paths
                        seen_read_paths.add(path)
                direct_calls = tools.total() - tools["subagent"]
                counts["turns with direct calls"] += direct_calls > 0
                for group in groups:
                    group.models[model] += 1
                    group.tools.update(tools)
                    if context is not None:
                        group.tokens.append(context)
                if copied:
                    self.copies["subagent"] += tools["subagent"]
                    self.copies["direct"] += direct_calls
            for group in groups:
                group.counts.update(counts)
            if copied:
                self.copies.update(counts)
        finish_prompt()


def integer(value):
    return f"{value:,}"


def number(value):
    return f"{value:,.2f}".rstrip("0").rstrip(".")


def percent(numerator, denominator):
    return f"{100 * numerator / denominator:.2f}%" if denominator else "—"


def p90(values):
    return sorted(values)[math.ceil(0.9 * len(values)) - 1]


def spread(values, summary_functions):
    return [number(fn(values)) for fn in summary_functions] if values else ["—"] * len(summary_functions)


def ratio(metric):
    subagent = metric.tools["subagent"]
    return f"{metric.direct / subagent:.2f}:1" if subagent else "—"


def bridge_turns(metric):
    return sum(n for (provider, _), n in metric.models.items() if provider == "claude-bridge")


def cell(value):
    return str(value).replace("\r", " ").replace("\n", " ").replace("|", "&#124;")


def table(headers, rows):
    def row(values):
        return "| " + " | ".join(map(cell, values)) + " |"

    print(row(headers), row(["---"] * len(headers)), sep="\n")
    for values in rows:
        print(row(values))
    print()


def summary(label, metric):
    c = metric.counts
    return [label, integer(len(metric.files)), integer(c["user"]), integer(c["assistant"]),
            integer(len(metric.tokens)), *spread(metric.tokens, (max, median, p90)),
            f'{integer(c[">100k"])} ({percent(c[">100k"], len(metric.tokens))})',
            integer(metric.direct), integer(metric.tools["subagent"]), ratio(metric),
            integer(c["result chars"]), integer(c["compaction"]), integer(c["repeat calls"]),
            integer(c["repeat reads"]),
            f'{c["corrections"]}/{c["eligible corrections"]} ({percent(c["corrections"], c["eligible corrections"])})',
            integer(len(metric.seconds)), *spread(metric.seconds, (median, p90)),
            integer(bridge_turns(metric)), integer(c["assistant"] - bridge_turns(metric))]


SUMMARY_HEADERS = ("Cohort", "Files", "Prompts", "Turns", "Usage N", "Ctx max", "Ctx median", "Ctx p90",
                   "Ctx >100k", "Direct", "Subagent", "Direct:subagent", "Result chars", "Compactions",
                   "Repeat calls", "Repeat reads", "Correction hits/eligible", "Timed prompts",
                   "Finish median s", "Finish p90 s", "Claude bridge turns", "Other turns")


def inventory(counter, label):
    return "; ".join(f"{label(key)}: {integer(n)}" for key, n in sorted(counter.items())) or "—"


def render(baseline, source, size, session_list=None, selected_count=0, skipped_markers=None):
    total = baseline.all
    c, copies, diag = total.counts, baseline.copies, baseline.diagnostics
    periods = [("All main files", total), *sorted(baseline.months.items()), ("Last 14 days", baseline.recent)]
    sessions = sorted(baseline.sessions.items())
    if session_list is None:
        print("# Pi orchestrator hierarchy baseline\n")
        print(f"Cutoff: `{baseline.as_of.isoformat()}` (UTC). Observed entry span: "
              f"`{baseline.first_event}` to `{baseline.last_event}`. Last 14 days: "
              f"`({baseline.recent_start.isoformat()}, {baseline.as_of.isoformat()}]`.\n")
        print(f"Measured **{len(sessions)}** flat main-session JSONL files ({size:,} bytes at enumeration). "
              "The supplied inventory (~92 files / ~413 MB) does not match the flat main-session snapshot. "
              "Nested worker sessions, subagent artifacts, and transport ledgers are not main transcripts; "
              "their internal calls and messages are excluded.\n")
        if baseline.start is not None:
            print(f"Inclusive start: `{baseline.start.isoformat()}` (UTC).\n")
    else:
        periods = [("All marked sessions", total)]
        print("# Pi Lead gate pilot metrics\n")
        start = baseline.start.isoformat() if baseline.start is not None else "not set"
        print(f"Inclusive UTC window: `{start}` to `{baseline.as_of.isoformat()}`.\n")
        print(f"Session markers: `{session_list}`. Matched **{selected_count}** session JSONL files. "
              f"Measured **{len(sessions)}** files ({size:,} bytes at enumeration for matched files).\n")
        print(f"Skipped **{skipped_markers.total()}** marker lines ({inventory(skipped_markers, str)}).\n")
        if not selected_count:
            print("No matching session markers.\n")
        print("## Metrics by Lead model and Crew\n")
        table(("Lead model", "Crew", *SUMMARY_HEADERS[1:]),
              ([lead, crew, *summary(lead, metric)[1:]]
               for (lead, crew), metric in sorted(baseline.crew_pairs.items())))
    print("## Aggregate and UTC cohorts\n" if session_list is None else "## Aggregate\n")
    table(SUMMARY_HEADERS, (summary(label, metric) for label, metric in periods))
    print("### Calls by tool and assistant turns by provider/model\n")
    labels = [label for label, _ in periods]
    table(["Tool", "Call class", *labels],
          ([tool, "Subagent" if tool == "subagent" else "Direct", *(m.tools[tool] for _, m in periods)]
           for tool in sorted(total.tools)))
    table(["Provider", "Model", *labels],
          ([provider, model, *(m.models[(provider, model)] for _, m in periods)]
           for provider, model in sorted(total.models)))
    print("## Per-session metrics\n")
    table(("Session file", *SUMMARY_HEADERS[2:]),
          ([label, *summary(label, metric)[2:]] for label, metric in sessions))
    table(["Session file", "Calls by tool", "Assistant turns by provider / model"],
          ([label, inventory(metric.tools, str), inventory(metric.models, lambda key: " / ".join(key))]
           for label, metric in sessions))

    if session_list is None:
        print("## Reconcile the 2026-11-20 trace\n")
    trace = baseline.sessions.get(TRACE) if session_list is None else None
    if trace and trace.tokens:
        tc = trace.counts
        print(f"`{TRACE}` matches **{tc['>100k']:,}/{tc['assistant']:,}** turns over 100k "
              f"and max **{max(trace.tokens):,}** tokens (the prior 366k was rounded). "
              f"Its main transcript has **{trace.direct:,} direct / {trace.tools['subagent']:,} subagent** "
              f"call blocks ({ratio(trace)}), vs prior **~1,100 / 10**. Counting assistant turns with "
              f"any direct call instead gives {tc['turns with direct calls']:,}; counting tool-result entries "
              f"gives {tc['toolResult']:,} total results vs {trace.tools.total():,} call blocks. "
              "Multiple calls per turn can explain a count between the turn-based and block-based estimates, "
              "but the prior direct-call method is unknown. The full baseline pools more sessions, not just this trace.\n")
    elif session_list is None:
        print("The reference trace is not available in this snapshot.\n")

    print("## Definitions and caveats\n")
    if session_list is not None:
        print("- Gate-on markers start measured intervals; `gate=off` markers end them. "
              "The marker supplies the Crew. A turn uses its logged Lead model if present; "
              "a tool result uses its caller's Lead model if the call ID matches. Other rows use the marker Lead.")
    print("- Turns are `message` entries with role `assistant` (including tool-only/error/aborted); prompts "
          "are role `user`. Context is `usage.input + usage.cacheRead + usage.cacheWrite`, no output, "
          "not a reconstructed prompt size. Missing/invalid usage is excluded from context statistics. "
          f"Observed {c['assistant'] - len(total.tokens):,} missing/invalid samples and {c['zero context']:,} "
          "reported zeros (included, as in the reference trace). Threshold is strictly `>100000`; "
          "median is the ordinary sample median, p90 is nearest rank. Usage reporting can differ by provider.")
    print("- Each assistant `toolCall` block is a request. Only exact tool name `subagent` is classified "
          "as delegation, regardless of arguments/outcome; other names including enable/supervisor tools are "
          "direct. This does not count actual worker launches, implicit dispatch, or calls inside workers. "
          "Ratios with no subagent calls are undefined.")
    print("- Result chars sum Unicode characters in main `toolResult` text blocks as logged, including errors "
          f"and delegation returns. Excludes metadata and {c['non-text result blocks']:,} non-text blocks "
          "(e.g. images), and does not model subsequent context replays or provider-side truncation. "
          "Model/provider are the logged assistant fields; bridge means provider `claude-bridge`. "
          "Compactions count `compaction` records, not `context_edit` or compaction-summary model calls.")
    print("- Repeats count every occurrence after the first in a session: identical tool name plus JSON args "
          "(object key order ignored), and separately `read` calls to the same literal `arguments.path` "
          "(offset/limit ignored). Categories overlap; path aliases, equivalent commands, and legitimate "
          "rereads are not resolved.")
    print("- Correction rate divides matching user messages by users whose preceding user/assistant entry "
          "in file order was an assistant; intervening tool results, system messages and metadata don't break "
          "eligibility. Match once per user against joined text blocks with leading whitespace removed; "
          f"regex (case insensitive): `{CORRECTION.pattern}`. This proxy misses rephrased corrections and "
          "can match quoted text or non-corrections.")
    print("- Finish time is UTC envelope time from user entry to last assistant entry before the next user "
          "in file order (also measured at end of file if an assistant exists, so ongoing work is censored). "
          "Includes tool/wait time; excludes intervals with no timed assistant or invalid elapsed time. "
          f"{c['user'] - len(total.seconds):,} prompts have no measured interval; "
          f"{diag['negative intervals']:,} negative intervals were rejected. "
          "Monthly/recent finish time is assigned to prompt timestamp; other metrics are assigned to their "
          "event timestamp; repeats can have an earlier first occurrence outside that cohort. "
          "Cohort file counts for periods are files with metrics in the period, not header dates.")
    print(f"- All recorded branches are included; {diag['non-linear parent links']:,} non-linear parent links "
          "were observed. File-order correction/finish proxies may straddle branch jumps. Forked files can "
          f"copy history; duplicate `(entry id, timestamp, role/type)` keys contribute {copies['user']:,} "
          f"prompts, {copies['assistant']:,} turns, {copies['direct']:,} direct calls and "
          f"{copies['subagent']:,} subagent calls to the pooled figures. Counting those entries only once "
          f"gives {c['user'] - copies['user']:,} prompts, {c['assistant'] - copies['assistant']:,} turns, "
          f"{total.direct - copies['direct']:,} direct and {total.tools['subagent'] - copies['subagent']:,} "
          f"subagent calls, and {c['>100k'] - copies['>100k']:,}/{len(total.tokens) - copies['context samples']:,} "
          "context samples over 100k. Identifiers are used in memory only.")
    print(f"- Skipped {diag['invalid JSON rows']:,} invalid JSON rows; {diag['undated rows']:,} undated rows "
          "were observed. Files are opened read-only and scans are bounded by enumerated byte sizes. "
          "This is not an immutable snapshot: archive changes, forks added later with backdated entries, "
          "and a live session at collection can affect reproduction.\n")
    command = ["nice", "-n", "19", "taskset", "-c", "0-7", "timeout", "600", "python3", "-I",
               str(Path(__file__).resolve()), "--logs", str(source), "--as-of", baseline.as_of.isoformat()]
    if baseline.start is not None:
        command += ["--start-date", baseline.start.date().isoformat()]
    if session_list is not None:
        command += ["--session-list", str(session_list)]
    redirect = f" > {shlex.quote(str(REPORT))}" if session_list is None and baseline.start is None else ""
    print(f"## Reproduce\n\n```sh\n{shlex.join(command)}{redirect}\n```")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--logs", type=Path, default=LOG_DIR, help="flat main-session directory (baseline only)")
    parser.add_argument("--as-of", required=True, help="inclusive ISO 8601 cutoff with UTC offset")
    parser.add_argument("--start-date", type=date.fromisoformat, help="inclusive UTC start date (YYYY-MM-DD)")
    parser.add_argument("--session-list", type=Path, help="gate marker TSV: ISO time, session path, Lead, Crew")
    args = parser.parse_args()
    cutoff = utc(args.as_of)
    if cutoff is None:
        parser.error("--as-of requires an ISO 8601 timestamp with UTC offset")
    start = datetime.combine(args.start_date, time.min, UTC) if args.start_date is not None else None
    if start is not None and start > cutoff:
        parser.error("--start-date must be on or before --as-of")
    source = args.logs.resolve()
    markers, skipped = {}, Counter()
    if args.session_list is None:
        paths = [path for path in sorted(source.glob("*.jsonl")) if not path.is_symlink() and path.is_file()]
        if not paths:
            parser.error("no main-session JSONL files found")
    else:
        markers, skipped = read_session_markers(args.session_list, cutoff)
        paths = sorted(markers)
    root = SESSIONS_ROOT.resolve() if args.session_list is not None else source
    files = [(path, path.stat().st_size) for path in paths]
    baseline = Baseline(cutoff, start)
    for path, size in files:
        with path.open("rb") as handle:
            baseline.measure(path.relative_to(root).as_posix(), snapshot_lines(handle, size), markers.get(path))
    render(baseline, source, sum(size for _, size in files), args.session_list, len(files), skipped)


if __name__ == "__main__":
    main()
