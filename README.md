# pi-munchkin

A personal Pi (pi.dev coding agent) harness configuration for running small, locally
served LLMs as multi-turn coding agents: prompt contracts, token-budgeted context
management, guardrail extensions, curated skills, and subagent orchestration — all
tuned for models with small context windows running on a home lab.

> **Provenance.** This repository previously hosted an earlier research project with
> the same name (a runtime guardrail library, optimizer, and evidence docs). That code
> was replaced by this harness snapshot on 2026-12-08. Some earlier branches
> (`codex/*`) remain; older `main` history was force-replaced.

## What is in the box

| Path | Contents |
|---|---|
| `.pi/agent/AGENTS.md` | Agent-wide conventions: project basis, local-model rules, session hygiene, evidence policy, git workflow. |
| `.pi/agent/APPEND_SYSTEM.md` | The "Operating contract": orient → size → edit → check → close loop, tool rules, delegation rules, review loop, safety rules, voice. |
| `.pi/agent/settings.json` | Pi settings: version-pinned packages, hidden skills, compaction budgets (per-model overrides for small contexts), subagent model pins. |
| `.pi/agent/models.json`, `model-prefs.json`, `model-modes.json` | Local/cloud model catalogs, pinned favourites, and the `/local` ↔ `/cloud` full-switch definitions. |
| `.pi/agent/extensions/` | Ten local extensions: bash file-dump nudge, delegation nudge, local GPU guard, model picker, local/cloud switch, OpenRouter catalog caps, three UI/status extensions, plain-English reading aid. Several include `node --test` files. |
| `.pi/agent/agents/`, `prompts/` | Custom subagent definitions (researcher, quality-reviewer, evidence-auditor) and task prompts (`/brief`, `/work-review`). |
| `.pi/agent/skills/`, `.agents/skills/` | Curated skill catalog (workspace QA, visual QA, game fixing, site crawl, Gaussian-splat lab, dev-skills pack). Most installed skills are deliberately hidden to keep the prompt small. |
| `.pi/agent/pi-blackhole/`, `pi-plan-mode.json` | Blackhole compaction engine config (auto compaction, observation/reflection workers) and the read-only plan-mode tool policy. |
| `.pi/agent/SETUP.md` | Setup log: every change with measured before/after numbers, verification steps, and re-enable instructions. |
| `.pi/agent/web-search.json`, `patches/` | Private LAN web stack config (SearXNG → Crawl4AI → Firecrawl routing, SSRF-locked) and a local interstitial-detection patch. |
| `LLM/llama-swap/` | llama-swap router config for the local model fleet, plus update scripts. |
| `.local/bin/` | `ptr`: synthetic input helper (move/click/type/key) for surfaces without accessibility support. |
| `.pi-lens/`, `.config/` | Code-intelligence and hashline-edit configuration. |

## Design principles

- **Small models need a tight prompt.** System prompt, tool JSON, and skill catalogue
  are measured and trimmed; SETUP.md records each change with numbers.
- **Everything is version-pinned.** Packages, model builds, and router configs are
  pinned; nothing auto-updates into a running setup.
- **Evidence over claims.** Changes are verified offline where possible (faux provider
  SDK sessions) and in live sessions; results land in SETUP.md.
- **Local first.** Default provider is a local llama-swap router; cloud models are a
  switchable alternate, not the baseline.
- **Delegation keeps the lead clean.** Recon, implementation, and review go to
  subagents with written briefs; the lead session plans and decides.

## Using it

This is a snapshot of one working setup, not an installable package:

1. Copy `.pi/agent/` into `~/.pi/agent/` (and `.agents/skills/`, `.pi-lens/`,
   `.config/`, `.local/bin/` as needed).
2. Point the model catalog at your own router/endpoint; replace `192.0.2.x`
   placeholders (RFC 5737 documentation range) and `~/` paths with your own.
3. Read `SETUP.md` before changing anything — it documents what was trimmed, why,
   and how to re-enable each piece.
4. Adjust `settings.json` package pins to versions you have vetted.

## Sanitization

Home-directory paths appear as `~`, LAN addresses as `192.0.2.x` (documentation
range), and session-directory slugs as `home-user`. No credentials, tokens, or
account data are included.

## Notes

- No LICENSE file is currently present in this repository.
- Extensions target Pi 1.8.x and the package versions pinned in `settings.json`;
  other Pi versions may not load them unchanged.