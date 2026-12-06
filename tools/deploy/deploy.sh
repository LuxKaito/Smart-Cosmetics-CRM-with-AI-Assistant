#!/usr/bin/env bash
# MỘT LỆNH đưa mã mới từ máy LOCAL lên máy chủ rồi build và bật lại. Chạy trong Git Bash, từ gốc repo backend:
#
#   bash tools/deploy/deploy.sh                 cả ba repo
#   bash tools/deploy/deploy.sh backend         chỉ backend
#   bash tools/deploy/deploy.sh frontend        chỉ frontend
#   bash tools/deploy/deploy.sh chatbot         chỉ chatbot
#   bash tools/deploy/deploy.sh --no-backup ... bỏ bước sao lưu database trên máy chủ
#
# Đưa lên đúng commit đang ở HEAD của từng repo (backend / frontend: nhánh develop/v2 hoặc main; chatbot: main). Thay đổi
# CHƯA commit không được đưa lên: script báo và dừng. Mã đi thẳng qua SSH tới máy chủ (không qua GitHub).
#
# Máy chủ lấy từ "Host luxberry" trong ~/.ssh/config (máy đang tắt thì bật bằng tools/deploy/server.sh start).
# Đổi máy chủ hoặc khoá: DEPLOY_HOST=deploy@<máy chủ>  DEPLOY_KEY=~/.ssh/<khoá>
set -euo pipefail
# shellcheck source=tools/deploy/_lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

DEPLOY_HOST="${DEPLOY_HOST:-luxberry}"
DEPLOY_KEY="${DEPLOY_KEY:-}"
REMOTE_ROOT=/opt/luxberry

UPDATE_ARGS=()
STAGES=()
for arg in "$@"; do
  case "$arg" in
    --no-backup) UPDATE_ARGS+=("$arg") ;;
    backend | frontend | chatbot) STAGES+=("$arg") ;;
    all) STAGES=(backend chatbot frontend) ;;
    -h | --help)
      awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    *) die "Tham số không hợp lệ: $arg (backend | frontend | chatbot | all | --no-backup)" ;;
  esac
done
[ "${#STAGES[@]}" -gt 0 ] || STAGES=(backend chatbot frontend)

SSH_OPTS=(-o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30)
if [ -n "$DEPLOY_KEY" ]; then
  [ -f "$DEPLOY_KEY" ] || die "Không thấy khoá SSH $DEPLOY_KEY."
  SSH_OPTS+=(-i "$DEPLOY_KEY")
fi
export GIT_SSH_COMMAND="ssh ${SSH_OPTS[*]}"
remote() { ssh "${SSH_OPTS[@]}" "$DEPLOY_HOST" "$@"; }
remote true 2> /dev/null || die "Không SSH được tới $DEPLOY_HOST. Máy chủ đã bật chưa? (bash tools/deploy/server.sh start)"

repo_dir() {
  case "$1" in
    backend) echo "$BACKEND_DIR" ;;
    frontend) echo "$FRONTEND_DIR" ;;
    chatbot) echo "$CHATBOT_DIR" ;;
  esac
}

# Tệp Git LFS (model của chatbot) không đi theo `git push` tới máy chủ: chép những tệp có nội dung khác.
push_lfs_files() {
  local dir="$1" changed=() line oid file
  while read -r line; do
    oid="${line%% *}"
    file="${line#* [-*] }"
    [ -f "$dir/$file" ] || continue
    # < /dev/null: ssh không được đọc stdin, nếu không nó nuốt hết danh sách tệp của vòng lặp sau tệp đầu tiên.
    if [ "$(remote "sha256sum '$REMOTE_ROOT/chatbot/$file' 2>/dev/null | cut -d' ' -f1" < /dev/null)" != "$oid" ]; then
      changed+=("$file")
    fi
  done < <(git -C "$dir" lfs ls-files -l 2> /dev/null || true)
  [ "${#changed[@]}" -gt 0 ] || return 0
  log "chatbot: chép ${#changed[@]} tệp model (Git LFS)"
  (cd "$dir" && tar cf - "${changed[@]}") | remote "cd $REMOTE_ROOT/chatbot && tar xf -"
}

for stage in "${STAGES[@]}"; do
  dir="$(repo_dir "$stage")"
  [ -d "$dir/.git" ] || die "Không thấy repo $stage ở $dir."
  if [ -n "$(git -C "$dir" status --porcelain --untracked-files=no)" ]; then
    die "$stage còn thay đổi chưa commit ($dir). Commit (hoặc bỏ) rồi chạy lại."
  fi
  log "$stage: đưa $(git -C "$dir" log -1 --format='%h %s' | cut -c1-70) lên máy chủ"
  if [ "$stage" = chatbot ]; then
    # Tệp model (Git LFS) trên máy chủ là tệp thật, còn git chỉ giữ con trỏ: đánh dấu skip-worktree để git không coi là
    # "đã sửa" và từ chối nhận mã mới (receive.denyCurrentBranch=updateInstead cần cây làm việc sạch).
    remote "cd $REMOTE_ROOT/chatbot && git ls-files ':(attr:filter=lfs)' | xargs -r git update-index --skip-worktree"
  fi
  # --no-verify: bỏ hook pre-push của Git LFS (máy chủ không phải máy chủ LFS).
  git -C "$dir" push --quiet --force --no-verify "$DEPLOY_HOST:$REMOTE_ROOT/$stage" HEAD:deploy
  if [ "$stage" = chatbot ]; then push_lfs_files "$dir"; fi
done

log "máy chủ: build và bật lại (${STAGES[*]})"
remote "bash $REMOTE_ROOT/backend/tools/deploy/update.sh ${UPDATE_ARGS[*]:-} ${STAGES[*]}"
