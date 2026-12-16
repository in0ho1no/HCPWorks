#!/bin/sh

# どこから実行しても同じ結果になるよう、リポジトリのルートへ移動してから確認する。
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo_root=$(git -C "$script_dir" rev-parse --show-toplevel 2>/dev/null)
if [ -z "$repo_root" ]; then
  echo "[エラー] このスクリプトの親ディレクトリが Git リポジトリではないため、確認できません。" >&2
  exit 1
fi
cd "$repo_root" || exit 1

has_problem=0

# 設定が期待値どおりかを確認する。
check() {
  key="$1"
  expected="$2"
  value=$(git config --local --get "$key" 2>/dev/null)

  if [ -z "$value" ]; then
    echo "[未設定] $key -- git-setup/setup.sh を実行してください"
    has_problem=1
  elif [ "$value" = "$expected" ]; then
    echo "[OK] $key = $value"
  else
    echo "[不一致] $key = $value (期待値: $expected)"
    has_problem=1
  fi
}

# 設定が存在しないことを確認する。
check_unset() {
  key="$1"
  value=$(git config --local --get "$key" 2>/dev/null)

  if [ -z "$value" ]; then
    echo "[OK] $key は未設定"
  else
    echo "[不一致] $key = $value (期待値: 未設定)"
    has_problem=1
  fi
}

# フックに実行権限があることを確認する。実行権限のないフックを、Gitは黙って無視する。
check_hooks_executable() {
  for hook in git-setup/hooks/*; do
    [ -f "$hook" ] || continue
    if [ -x "$hook" ]; then
      echo "[OK] $hook は実行できる"
    else
      echo "[不一致] $hook に実行権限がありません -- chmod +x $hook を実行してください"
      has_problem=1
    fi
  done
}

echo "=== Git ローカル設定の確認 ==="
echo ""

check "commit.template" "git-setup/COMMIT_TEMPLATE"
check "core.hooksPath" "git-setup/hooks"
check_hooks_executable
check "fetch.prune" "true"
check_unset "pull.rebase"
check "pull.ff" "only"
check "merge.ff" "false"
check "core.autocrlf" "false"
check "core.safecrlf" "warn"

echo ""
exit "$has_problem"
