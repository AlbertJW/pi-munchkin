#!/usr/bin/env bash
set -Eeuo pipefail

# Transactionally update the shared llama.cpp CUDA runtime.
# The active build is never modified in place, and updates are refused while a
# llama-server is running. Automatic latest-version timers are intentionally
# not installed: reproducibility is more important for a long-running server.

BASE_DIR="${BASE_DIR:-$HOME/LLM}"
LLAMA_DIR="${LLAMA_DIR:-$BASE_DIR/llama.cpp}"
BUILD_DIR="${BUILD_DIR:-$LLAMA_DIR/build}"
CUDA_ARCH="${CUDA_ARCH:-61}"
BUILD_JOBS="${BUILD_JOBS:-8}"
LOCK_FILE="${LOCK_FILE:-$BASE_DIR/.update-llama-cpp.lock}"
ALLOW_CPU_ONLY="${ALLOW_CPU_ONLY:-0}"
LOCAL_PATCHES=(
  "${REQUIRED_TOOL_PATCH:-$BASE_DIR/patches/llama.cpp-required-tool-call.patch}"
  "${NAMED_TOOL_PATCH:-$BASE_DIR/patches/llama.cpp-openai-named-tool.patch}"
)
# b12613 (2026-11-21), for Inkling 2 Mini; previous pin b12490 (ad9d9e8f5).
RUNTIME_REV="${RUNTIME_REV:-362ac929749d56e433878585a8506f24968698b4}"
RUNTIME_REMOTE="${RUNTIME_REMOTE:-https://github.com/ggml-org/llama.cpp.git}"

NO_DEPS=0
# Kept for compatibility with update-stack.sh; this script only builds llama.cpp.
BUILD_ONLY=0
OFFLINE=0
for arg in "$@"; do
  case "$arg" in
    --no-deps) NO_DEPS=1 ;;
    --build-only) BUILD_ONLY=1 ;;
    --offline) OFFLINE=1 ;;
    --force-model-download) printf '%s\n' '--force-model-download is unsupported; the model is locally manifest-pinned.' >&2; exit 2 ;;
    -h|--help)
      cat <<EOF
Usage: $0 [--no-deps] [--build-only] [--offline]

Safely updates and builds the shared llama.cpp runtime for CUDA sm_$CUDA_ARCH.

Environment overrides:
  BUILD_JOBS=N          Parallel compilation jobs (default: $BUILD_JOBS)
  ALLOW_CPU_ONLY=1      Permit deploying a build with no CUDA device
  --offline              Use the locally cached pinned commit; never contact Git remotes
  BASE_DIR, LLAMA_DIR, BUILD_DIR, CUDA_ARCH, RUNTIME_REV, RUNTIME_REMOTE
EOF
      exit 0
      ;;
    --install-timer)
      printf 'Automatic latest-version updates are disabled for long-run reliability. Run this updater manually.\n' >&2
      exit 2
      ;;
    *)
      printf 'Unknown argument: %s\n' "$arg" >&2
      exit 2
      ;;
  esac
done

[[ "$BUILD_JOBS" =~ ^[1-9][0-9]*$ ]] || { printf 'BUILD_JOBS must be a positive integer.\n' >&2; exit 2; }
mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
flock -n 9 || { printf 'Another update is already running: %s\n' "$LOCK_FILE" >&2; exit 1; }

log() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\n\033[1;33mWARN: %s\033[0m\n' "$*" >&2; }
have() { command -v "$1" >/dev/null 2>&1; }

apply_local_patches() {
  local source_dir="$1" patch
  for patch in "${LOCAL_PATCHES[@]}"; do
    [[ -f "$patch" ]] || { printf 'Required local patch is missing: %s\n' "$patch" >&2; exit 1; }
    if git -C "$source_dir" apply --check "$patch"; then
      git -C "$source_dir" apply "$patch"
      log "Applied local runtime patch: $(basename "$patch")"
    elif git -C "$source_dir" apply --reverse --check "$patch"; then
      log "Local runtime behavior is already present upstream: $(basename "$patch")"
    else
      printf 'Local runtime patch no longer applies cleanly: %s\n' "$patch" >&2
      exit 1
    fi
  done
}

if pgrep -u "$USER" -x llama-server >/dev/null 2>&1; then
  printf 'Refusing to update while llama-server is running. Use %s/stop-llm.sh first.\n' "$BASE_DIR" >&2
  exit 1
fi

install_deps() {
  log "Installing required build tools (not performing a distribution upgrade)"
  sudo apt-get update
  sudo apt-get install -y \
    git cmake build-essential ccache curl ca-certificates pkg-config \
    libcurl4-openssl-dev python3 python3-pip

  if [[ "${SKIP_DEVICE_CHECK:-0}" != 1 && "$ALLOW_CPU_ONLY" != 1 ]]; then
    have nvidia-smi || { printf 'nvidia-smi is required for the CUDA build.\n' >&2; exit 1; }
    if ! nvidia-smi >/dev/null 2>&1; then
      printf 'The NVIDIA driver is not operational. Reboot after driver upgrades, then retry.\n' >&2
      exit 1
    fi
    if ! have nvcc; then
      log "Installing CUDA compiler toolkit"
      sudo apt-get install -y nvidia-cuda-toolkit
    fi
  fi
}

sync_source() {
  log "Synchronizing llama.cpp source"
  if [[ -d "$LLAMA_DIR/.git" ]]; then
    git -C "$LLAMA_DIR" diff --quiet && git -C "$LLAMA_DIR" diff --cached --quiet || {
      printf 'llama.cpp has local tracked changes; refusing to overwrite them.\n' >&2
      exit 1
    }
    # The runtime is pinned. Do not refresh the entire upstream history when
    # the required object is already cached locally.
    if ! git -C "$LLAMA_DIR" cat-file -e "${RUNTIME_REV}^{commit}" 2>/dev/null; then
      (( OFFLINE == 0 )) || {
        printf 'Pinned revision is not cached locally and --offline was requested: %s\n' "$RUNTIME_REV" >&2
        exit 1
      }
      git -C "$LLAMA_DIR" fetch --no-tags "$RUNTIME_REMOTE" "$RUNTIME_REV"
    else
      log "Pinned revision is already cached locally; skipping remote fetch"
    fi
  else
    (( OFFLINE == 0 )) || {
      printf 'llama.cpp is not cloned and --offline was requested: %s\n' "$LLAMA_DIR" >&2
      exit 1
    }
    [[ ! -e "$LLAMA_DIR" ]] || {
      printf 'LLAMA_DIR exists but is not a git checkout: %s\n' "$LLAMA_DIR" >&2
      exit 1
    }
    git clone --no-tags "$RUNTIME_REMOTE" "$LLAMA_DIR"
    git -C "$LLAMA_DIR" fetch --no-tags "$RUNTIME_REMOTE" "$RUNTIME_REV"
  fi
  git -C "$LLAMA_DIR" cat-file -e "${RUNTIME_REV}^{commit}" || {
    printf 'Pinned runtime revision is unavailable: %s\n' "$RUNTIME_REV" >&2
    exit 1
  }
}

build_transactionally() {
  local staging_build="${BUILD_DIR}.staging.$$"
  local staging_source="${LLAMA_DIR}.runtime.$$"
  local previous_build="${BUILD_DIR}.previous"
  local server_help
  local -a cmake_args=(
    -S "$staging_source" -B "$staging_build"
    -DCMAKE_BUILD_TYPE=Release
    -DLLAMA_CURL=ON
    -DGGML_NATIVE=ON
    -DGGML_CUDA_FA_ALL_QUANTS=ON
    -DCMAKE_BUILD_RPATH_USE_ORIGIN=ON
  )

  # A killed run can leave worktree metadata behind even after its directory
  # disappears. Remove the registered worktree before reusing its path.
  git -C "$LLAMA_DIR" worktree remove --force "$staging_source" >/dev/null 2>&1 || true
  git -C "$LLAMA_DIR" worktree prune
  rm -rf -- "$staging_build" "$staging_source"
  git -C "$LLAMA_DIR" worktree add --detach "$staging_source" "$RUNTIME_REV"
  apply_local_patches "$staging_source"
  trap 'rm -rf -- "${BUILD_DIR}.staging.$$"; git -C "$LLAMA_DIR" worktree remove --force "${LLAMA_DIR}.runtime.$$" >/dev/null 2>&1 || true' EXIT

  if have nvidia-smi && have nvcc; then
    log "Configuring CUDA build for sm_$CUDA_ARCH"
    cmake_args+=(-DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES="$CUDA_ARCH")
  elif [[ "$ALLOW_CPU_ONLY" == 1 ]]; then
    warn "Building CPU-only because ALLOW_CPU_ONLY=1"
  else
    printf 'CUDA compiler or NVIDIA driver missing; refusing CPU-only deployment.\n' >&2
    exit 1
  fi

  if have ccache; then
    cmake_args+=(
      -DCMAKE_C_COMPILER_LAUNCHER=ccache
      -DCMAKE_CXX_COMPILER_LAUNCHER=ccache
    )
    log "Using ccache for repeat-build acceleration"
  fi

  cmake "${cmake_args[@]}"
  cmake --build "$staging_build" --config Release -j"$BUILD_JOBS"
  "$staging_build/bin/llama-server" --version
  server_help="$("$staging_build/bin/llama-server" --help 2>&1)"
  grep -q -- '--cache-reuse' <<<"$server_help" || {
    printf 'New llama-server build does not support --cache-reuse; keeping the existing build.\n' >&2
    exit 1
  }

  if [[ "${SKIP_DEVICE_CHECK:-0}" != 1 && "$ALLOW_CPU_ONLY" != 1 ]]; then
    device_list="$("$staging_build/bin/llama-server" --list-devices 2>&1)" || {
      printf '%s\n' "$device_list" >&2
      printf 'New build cannot initialize CUDA; keeping the existing build.\n' >&2
      exit 1
    }
    grep -Eq '^  CUDA[0-9]+:' <<<"$device_list" || {
      printf '%s\n' "$device_list" >&2
      printf 'New build has no CUDA device; keeping the existing build.\n' >&2
      exit 1
    }
  fi

  # The local behavior patch is confined to the temporary worktree.
  git -C "$LLAMA_DIR" worktree remove --force "$staging_source"

  log "Deploying validated build atomically"
  if [[ -e "$previous_build" ]]; then
    mv -- "$previous_build" "${previous_build}.$(date +%Y%m%d-%H%M%S).$$"
  fi
  if [[ -d "$BUILD_DIR" ]]; then
    mv -- "$BUILD_DIR" "$previous_build"
  fi
  if ! mv -- "$staging_build" "$BUILD_DIR"; then
    warn "Deployment rename failed; restoring the previous build"
    [[ ! -d "$previous_build" ]] || mv -- "$previous_build" "$BUILD_DIR"
    exit 1
  fi
  trap - EXIT
}


(( NO_DEPS == 1 )) || install_deps
sync_source
build_transactionally

log "Runtime update complete"
printf 'Build: %s\n' "$BUILD_DIR"
