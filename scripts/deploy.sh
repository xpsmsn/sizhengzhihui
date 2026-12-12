#!/usr/bin/env bash
# 一键部署：备份远端将被覆盖的文件 → 上传工作区受版本管理的文件 → 重建容器 → 冒烟。
# 用法：bash scripts/deploy.sh（Windows 在 Git Bash 下执行）。
# 部署目标只从环境变量或项目根目录 .env 读取，取不到就报错退出，不写死进仓库：
#   DEPLOY_HOST  远端 SSH 目标（user@host）
#   DEPLOY_DIR   远端项目目录（远端 predeploy 备份放在它的上一级目录）
#   SITE_URL     冒烟检查地址（环境变量 DEPLOY_URL 可单独覆盖）
set -euo pipefail

cd "$(dirname "$0")/.."

# 读 .env 里某个键的值：文件不存在或没有该键时返回空；顺带去掉可能的回车符。
env_value() {
  local key="$1"
  [ -f .env ] || return 0
  sed -n "s/^${key}=//p" .env | tail -n 1 | tr -d '\r'
}

HOST="${DEPLOY_HOST:-$(env_value DEPLOY_HOST)}"
DIR="${DEPLOY_DIR:-$(env_value DEPLOY_DIR)}"
URL="${DEPLOY_URL:-$(env_value SITE_URL)}"

missing=""
[ -n "$HOST" ] || missing="$missing DEPLOY_HOST"
[ -n "$DIR" ] || missing="$missing DEPLOY_DIR"
[ -n "$URL" ] || missing="$missing SITE_URL"
if [ -n "$missing" ]; then
  echo "缺少部署目标：$missing" >&2
  echo "请写进环境变量或项目根目录 .env（.env 不入库，真实地址只留在本机）。" >&2
  exit 1
fi
DIR="${DIR%/}"
PREDEPLOY_DIR="${DIR%/*}"

# 已删除但删除尚未提交的文件仍会被 ls-files 列出，tar 会因找不到而中断；只上传磁盘上还存在的文件。
FILES=$(git ls-files -co --exclude-standard | while IFS= read -r f; do [ -e "$f" ] && printf '%s ' "$f"; done)

echo "== 备份远端当前文件 =="
# shellcheck disable=SC2086
ssh -o BatchMode=yes "$HOST" "cd '$DIR' && tar czf '$PREDEPLOY_DIR'/predeploy-\$(date +%Y%m%d-%H%M%S).tgz $FILES 2>/dev/null || true"

echo "== 上传工作区文件（先清远端已删文件，保留 .env 等本地文件） =="
# tar 只覆盖不删除：工作区里已删掉的文件会永远留在远端，把构建搞脏（新旧文件混居）。
# 所以先清掉远端受管理的文件再解包；点开头的本地文件（.env、.claude 等）原样保留。
# shellcheck disable=SC2086
ssh -o BatchMode=yes "$HOST" "cd '$DIR' && find . -mindepth 1 -maxdepth 1 ! -name '.*' ! -name 'content-understanding.md' -exec rm -rf {} +"
tar czf - $FILES | ssh -o BatchMode=yes "$HOST" "tar xzf - -C '$DIR'"

echo "== 重建容器 =="
ssh -o BatchMode=yes "$HOST" "cd '$DIR' && docker compose up -d --build"

echo "== 冒烟 =="
ok=0
for i in 1 2 3; do
  if node -e "fetch('$URL').then(r=>{console.log('GET / →',r.status);process.exit(r.status===200?0:1)}).catch((e)=>{console.error('冒烟失败:',e.message);process.exit(1)})"; then ok=1; break; fi
  echo "第 $i 次冒烟未过，5 秒后重试"
  sleep 5
done
[ "$ok" = 1 ] || { echo "冒烟失败，已停止"; exit 1; }

echo "== 部署完成 =="
