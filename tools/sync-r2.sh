#!/bin/bash
# 把静态图（$GKBENCH_DATA/static/sprites/，含 gallery 九类）增量同步到 Cloudflare R2，网页从 assets.gakumas.wiki 加载。
#
# 用法：tools/sync-r2.sh [-n] [--delete] [--check] [子目录]
#   -n        只列出要传的文件，不真传（dry-run）
#   --delete  R2 上有、本地没有的也删掉（默认只增不删：部署前打开的旧页面可能还在引用旧图）
#   --check   不传，逐个比对本地和 R2 的大小 + MD5（R2 的 ETag），有差异就非零退出
#   子目录    只同步 sprites/ 下这一部分，例如 gallery/meishi
#
# 测试时可设 R2_ENDPOINT 指向本机 rclone serve s3。
# 凭据（不入库、不打印）：优先读环境变量 R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY；
# 没有就从 Bitwarden 条目 $R2_RBW_ITEM（默认 gakumas-wiki-r2）取：用户名 = Access Key ID，密码 = Secret，
# 自定义字段 account_id = Cloudflare 账号 ID。令牌只给这个 bucket 的「对象读写」权限。
#
# 其他约定：
# - 对象键是 sprites/<相对路径>，和同源地址 /sprites/<相对路径> 一一对应；R2 区分大小写，文件名原样上传。
# - 每个对象带 Cache-Control: public, max-age=604800（和 server 的 /sprites/ 路由一样 7 天）；换图靠网页里的 ?v= 版本号。
# - Content-Type 按扩展名（.webp → image/webp，.png → image/png）；macOS 的 ._* / .DS_Store 不传。
# - 比对用 MD5（--checksum）：文件都小于分片阈值，R2 的 ETag 就是 MD5，没变的文件不会重传。
set -euo pipefail

BUCKET=${R2_BUCKET:-gakumas-wiki-assets}
SRC=${SPRITES_DIR:-${GKBENCH_DATA:-$HOME/github/gakumas-bench-data}/static/sprites}
DRY=() DELETE=0 CHECK=0 SUB=
for a in "$@"; do
  case $a in
    -n|--dry-run) DRY=(--dry-run) ;;
    --delete) DELETE=1 ;;
    --check) CHECK=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    -*) echo "不认识的参数：$a"; exit 2 ;;
    *) SUB=${a#/}; SUB=${SUB%/} ;;
  esac
done
command -v rclone >/dev/null || { echo "要先装 rclone：brew install rclone"; exit 1; }
[ -d "$SRC" ] || { echo "找不到 $SRC（设 SPRITES_DIR 或 GKBENCH_DATA）"; exit 1; }

if [ -z "${R2_SECRET_ACCESS_KEY:-}" ]; then
  ITEM=${R2_RBW_ITEM:-gakumas-wiki-r2}
  command -v rbw >/dev/null || { echo "没有 R2_* 环境变量，也没有 rbw"; exit 1; }
  R2_ACCESS_KEY_ID=$(rbw get --field username "$ITEM") || { echo "取不到 Bitwarden 条目 $ITEM 的用户名"; exit 1; }
  R2_SECRET_ACCESS_KEY=$(rbw get "$ITEM") || { echo "取不到 Bitwarden 条目 $ITEM 的密码"; exit 1; }
  R2_ACCOUNT_ID=${R2_ACCOUNT_ID:-$(rbw get --field account_id "$ITEM")} || { echo "Bitwarden 条目 $ITEM 缺 account_id 字段"; exit 1; }
fi
: "${R2_ACCOUNT_ID:?缺 R2_ACCOUNT_ID}" "${R2_ACCESS_KEY_ID:?缺 R2_ACCESS_KEY_ID}"

# rclone 远端全部走环境变量，不写 rclone.conf
export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
  RCLONE_CONFIG_R2_ENDPOINT="${R2_ENDPOINT:-https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com}" \
  RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
  RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true RCLONE_CONFIG=/dev/null
unset R2_SECRET_ACCESS_KEY

FROM=$SRC${SUB:+/$SUB}
TO=r2:$BUCKET/sprites${SUB:+/$SUB}
FILTER=(--exclude '._*' --exclude '.DS_Store' --exclude '**/._*' --exclude '**/.DS_Store')
# 本地 gallery 是指向导出目录的符号链接，要跟进去
COMMON=(--copy-links --fast-list --checkers 32 "${FILTER[@]}")

if [ "$CHECK" = 1 ]; then
  echo "== 比对 $FROM ↔ $TO"
  exec rclone check "$FROM" "$TO" --one-way "${COMMON[@]}"
fi

OP=copy; [ "$DELETE" = 1 ] && OP=sync
echo "== $OP $FROM → $TO ${DRY[*]:-}"
rclone "$OP" "$FROM" "$TO" "${COMMON[@]}" ${DRY[@]+"${DRY[@]}"} \
  --checksum --transfers 16 --stats 10s --stats-one-line --stats-log-level NOTICE \
  --header-upload 'Cache-Control: public, max-age=604800'
