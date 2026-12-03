# Local inference stack

Two GTX 1070 8 GiB GPUs (CUDA0 06:00 headless on a chipset x4 Gen2 slot; CUDA1 07:00 display on x16), Ryzen 7 1700, 31 GiB RAM. The LAN llama-swap router serves one resident worker at a time. The shared llama.cpp runtime is pinned to upstream b12963 `debcc4d99206ddf15a21d9be636c39f2b0c2e5a7` (reports `1.1.0-dev`, build 1266; sm_61), with the local required-tool patch and a named-tool prompt restriction on top of upstream tool choice. Previous stable v1.1.0 `171527522` is kept at `llama.cpp/build.prev-v1.1.0-171527522`; b12613 `362ac9297` is kept as `llama.cpp/build.prev-b12613-362ac9297`; b12490 `ad9d9e8f5` remains at `llama.cpp/build.previous`; an independent pre-upgrade snapshot is in `backups/stack-pre-v1.0.0-20261113-GZD8KY/`. The updater builds a detached pinned worktree, so the top-level source checkout's HEAD is not the installed runtime version. The router is locally patched llama-swap **v278** (`v278-openai1`, 2026-12-03; v273 kept as `llama-swap/llama-swap-openai.previous`). Gyro-S runs on a separate Pascal build of Strata 0.2.13.1 (since 2026-11-12, 44/44 + picture gate in `benchmark-results/gyro-s-20261026/v0213-gate/`; `strata-0.2.13.1/`, own venv), which uses the model data and picture encoder in `strata-0.2.6/`. Rollback to 0.2.9: the `*.pre-v0213-20261112` backups of `llama-swap/config.yaml` (in `llama-swap/backups/`), `run-gyro-s.sh`, `tests/test_gyro_configuration.py` and `STRATA-MANIFEST.sha256`, then restart the router. Do not delete `strata-0.2.6/`.

Removed on 2026-11-18 at the user's request (unused): Swift 1.5 27B, Qwen3.6 35B-A3B, Tiel Coder 35B-A3B, Ling 3 tiny APEX DFlash and the Gemma 4 E4B tagger (backup `backups/retire-e4b-20261118/`), models deleted from disk (configs/tests/run scripts kept in `backups/retire-swift-qwen36-tiel-ling-20261118/`). Retired on 2026-10-27: the Strata Coder (its `strata-0.2.1/` tree is deleted; 0.2.6 is now a standalone git checkout), Flint, the LFM2.5 experiment and Hermes. Earlier retirements (the Bartowski Ling Q8 profile, which returned on 2026-11-15 as the APEX DFlash profile, the Q2_0 Flash Next profiles, APEX, the Swift DFlash2 profile) are recorded in the dated docs.

## Profiles

| Canonical ID | Short aliases | Context / role |
|---|---|---|
| `strata-qwen38-flash-next-gyro-s-128k` | `gyro`, `gyro-s`, `flash-next-gyro`, `strata`, `flash-next` | **General use.** Qwen3.8 Flash Next Gyro-S (all 512 experts), 131072 / INT8 KV, MTP spec 3, Sharp v22.5.0 template, vision (CPU encoder, ~10 s per picture); 340 tok/s prefill; about 24 tok/s decode on a 16K prompt, with no experts skipped (tail skip off, PCIe auto split on, 2026-10-30). [Setup and tuning](GYRO-S-SETUP-20261026.md) |
| `ista-qwen38-27b-gsq-rco-iq3-xxs-65k-mtp` | `ista-iq3`, `iq3`, `gsq` | **The user's preferred model.** Qwen3.8 27B ISTA IQ3_XXS, 65536 / Q4 K/V, MTP2, Sharp v22.5.0 template, vision (CPU projector), reasoning effort xhigh with a 16384-token thinking budget and a stop-and-answer message (2026-11-18); pi maps its `medium` level to `high` for ISTA and allows 24576 output tokens |
| `groot-19b-a3b-q4ks-128k` | `groot`, `groot19` | Groot-19B-A3B-261023 bartowski Q4_K_S (qwen35moe hybrid), llama.cpp, 131072 / Q8 KV, MTP2, fully GPU-resident (`--fit-target 256,256`, `-ub 256`), vision (CPU projector), presence penalty 0. Added 2026-11-18: ~43 tok/s prose, ~65-68 reasoning, ~490 prefill at 43K; gate 33/33, hard 30/30 + 23/24 over 3 seeds (`benchmark-results/groot-20261118/`) |
| `gemma4-26b-vision-tagger` | `tagger`, `gemma4-vision`, `vision-tagger` | Gemma 4 26B-A4B heretic IQ4_XS, 65536 / F16 KV, MTP, thinking on, vision (280–1120 image tokens), no tools; [setup](GEMMA4-SETUP.md) |
| `minicpm5-15b-a25b-q4km-128k` | `minicpm5` | MiniCPM5 15B-A2.5B Q4_K_M, 131072 / Q8_0 KV, DSpark n-max 7, thinking and tools, text only; [benchmarks](benchmark-results/20261203/new-models.md) |

The router serves six canonical profiles, and pi lists all six (pi's default model is Groot since 2026-11-18) (`tools/sync_client_catalogs.py` regenerates pi's `llama-swap` provider from the router config). The two Gemma taggers have no tool calling, so use them in pi for chat and pictures only. Aliases route requests but are not advertised as separate models. Output limits are profile-specific; MiniCPM5 allows up to 16384 output tokens in pi. pi's separate `macbook` provider lists the seven models of the MacBook's own router (`http://192.0.2.103:8080/v1`); five of them carry conservative 32K limits because that router publishes no metadata. LAN API: **`http://192.0.2.122:8080/v1`**.

**Gyro-S** (tuned 2026-10-27): `STRATA_STAGE_TRIM=1` (each card keeps only its own layers' dense weights, which frees about 3.7 GiB of VRAM for experts), layer split 20, `--adapt-async 1`, `STRATA_PF_FUSED=1`, MTP spec 3, RAM headroom 4 GiB, `STRATA_ROUTE_TAIL_SKIP=0` (Strata's default skip got 2 of 44 reasoning checks wrong) and `STRATA_PCIE_AUTO_SPLIT=1` (+8% decode, which wins that back). Prefill went from 109 to 340 tok/s and decode from 14 to about 24 tok/s, with retrieval 12/12 at 16K and 100K. Decode is CPU-bound: all 8 cores are busy while the GPUs wait. It needs most of the RAM: about 2.6 GiB stays available with Chrome and Steam closed, and swap absorbs the rest. To run it without the router, with its logs in the terminal: `./run-gyro-s.sh`.



## Operations

```bash
./status-llm.sh
./stop-llm.sh all
./update-stack.sh --dry-run --no-deps
./update-stack.sh --verify-only
npm test
curl -fsS http://127.0.0.1:8080/v1/models
./run-gyro-s.sh                      # Gyro-S without the router (stops it, restarts it on exit)
```

Router: `http://HOST:8080/v1`; backend ports start at 18100 on loopback. The router is unauthenticated cleartext HTTP on the LAN: do not expose it to the Internet. Workers unload after 15 idle minutes. The router binary is built by `build-router.sh` (pinned source, Go toolchain and binary hashes; `llama-swap/INSTALL-SOURCE.txt`), and the previous binary is kept as `llama-swap/llama-swap-openai.previous`.

`STACK-MANIFEST.sha256` pins the llama.cpp-side artifacts, patches, template and router binary; `STRATA-MANIFEST.sha256` pins the Gyro-S engine, config and model files. `update-stack.sh` does not update Strata. Earlier tuning audits are historical and may describe retired profiles.
**Config backups:** the dated `config.yaml.*` copies live in `llama-swap/backups/`.

**Backups (2026-11-06):** `.pre-*` backups from before the 0.2.9 switch are packed in `backups/pre-v029-backups-20261106.tar.gz` (extract from `~/LLM`). The `*.pre-v029*`, `*.pre-mtpq4*` and `*.pre-lookahead*` rollback files stay in place, and `llama-swap/backups/` is unchanged.
