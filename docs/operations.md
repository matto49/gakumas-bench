# 运维手册

本机开发、命令行、服务器接口、数据生成和线上部署。面向维护者；只想交算法看 [README](../README.md) 和 [evaluation.md](evaluation.md)。

## 组成

| 目录 | 技术 | 内容 |
|---|---|---|
| `server/` | Go + Gin | 服务器：接口、令牌、上传核对、托管对局、保密种子评测（`tseeds.go` 生成种子）、存档下载与上传、排行榜；`cmd/catalog` 生成卡牌目录。路由在 `routes.go`（Gin），接口函数仍是 `(w, r, 用户)` 写法；运行目录和排行结果按文件修改时间缓存（`runcache.go`），启动后后台预热各集合默认排行。每局摘要导入 SQLite（`episodedb.go`，`$DATA/cache/episodes.sqlite`，纯 Go 驱动 modernc.org/sqlite）：运行目录里的文件仍是正本，按修改时间和大小同步；排行只取要用的列，存档按题号查；删掉库会自动重建 |
| `web/` | Vite + React + TypeScript + Tailwind + TanStack Query | 网页：介绍、排行、运行详情、单局复盘、两算法对比、我的。取数据一律 `useApi(地址)`（`lib/hooks.ts`，底下是 TanStack Query：同一地址全站共用缓存，30 秒内不重取）；改了数据用 `invalidateApi(前缀)`（`lib/query.ts`）让相关缓存作废。除首页外各页面单独打包、打开时才下载（`main.tsx` 的 lazy 路由） |
| `gkbench/` | Python | 和 GKMS 引擎打交道的部分（GKMS、UINet 本身是 Python 库）：审查存档（`save.py`）、题库、裁判、世界采样、算法、本地跑分、客户端、引擎子进程 |
| `docs/format.md` | | 数据格式 |
| `PRODUCT.md` | | 产品定位（impeccable 用） |

题库、种子、运行结果、令牌都在仓库外的 `$GKBENCH_DATA`（默认 `~/github/gakumas-bench-data`，线上 `/srv/gkbench-data`）。

## 依赖

**只想交自己的算法（托管评测）**：Python 3.10+，装本包就行，不需要 GKMS：

    pip install "gkbench @ git+https://github.com/matto49/gakumas-bench"

见下面「接自己的算法」。下面这些是跑本地裁判、内置算法（贪心 / PIMC / UINet / 理论上限）和服务器要的：

- GKMSProject 克隆（`GKMS_ROOT`，默认 `~/github/_ext/GKMSProject`，要 `GakumasCLI`、`GKMSUINet`）和编好的原生核心：

      cd $GKMS_ROOT/GakumasCLI/native
      clang++ -O3 -ffp-contract=off -std=c++17 -Wno-unused-function -Wno-misleading-indentation -shared -fPIC -pthread \
          -o build/libgkmscore.dylib api.cpp          # Linux：sh build.sh，产物移到 build/libgkmscore.so

- UINet 公开仓库（`GKMS_UINET_REPO`，默认 `~/github/_ext/GKMSUINet`，MIT）。
- Python 3.12+：`uv venv .venv && uv pip install --python .venv/bin/python -e '.[gkms,test]'`
- Go 1.25+，Node 22+ 和 pnpm。

## 命令

    # 题库（题模板 + 私有种子）
    .venv/bin/python -m gkbench problems list
    .venv/bin/python -m gkbench problems import-loadouts <开局配置目录> --set hif --random-seeds 4
    .venv/bin/python -m gkbench problems import-gkms <GKMS bench problems.jsonl> --set gkms480
    .venv/bin/python -m gkbench problems import-saves <存档>... --set my-set

    # 本地跑固定种子题
    .venv/bin/python -m gkbench run --set hif --algo uinet
    .venv/bin/python -m gkbench run --set hif --algo pimc:worlds=16,mode=vote --budget 2 --label pimc-vote-16w-2s
    .venv/bin/python -m gkbench run --set hif --algo oracle:seconds=30 --label oracle-30s
    .venv/bin/python -m gkbench report $GKBENCH_DATA/runs/<运行>... --base greedy
    .venv/bin/python -m gkbench show $GKBENCH_DATA/runs/<运行> <题名或编号> --seed 0

    # 交成绩
    .venv/bin/python -m gkbench upload $GKBENCH_DATA/runs/<运行>                     # 整次运行（self）
    .venv/bin/python -m gkbench upload-saves my.gksave.jsonl --label my-algo        # 存档里的答（只要路线，self）
    .venv/bin/python -m gkbench hosted --set hif --algo uinet                   # 固定种子托管跑（hosted）
    .venv/bin/python -m gkbench eval --set hif --algo uinet --parallel 3             # 保密种子：缺省按核心题单（hif 120 题 × 8），没有核心题单时每题 32 个（hosted）
    .venv/bin/python -m gkbench eval --resume <评测编号> --algo uinet                  # 中断后接着跑

    # 审查存档
    .venv/bin/python -m gkbench save export --set hif --runs $GKBENCH_DATA/runs/* --out hif.gksave.jsonl
    .venv/bin/python -m gkbench save check hif.gksave.jsonl                   # 第 5 章核对 + 重放每条答
    .venv/bin/python -m gkbench save make 改好的.gksave.json --name 题名            # 自己出题：重算编号，生成可上传的题模板

    .venv/bin/python -m pytest -q tests

账号：网页上「用 GitHub 登录」（推荐，第一次登录自动建账号，用户名取 GitHub 名，只读公开信息），或者用用户名 + 密码注册（没有邮箱，忘了密码找不回；GitHub 账号也能在「我的」页补设密码）。命令行用的令牌在「我的」页自己生成、吊销，存到 `~/.config/gkbench/token`（600）；服务器地址 `GKBENCH_SERVER`，默认 `https://gakumas.wiki`。

## 服务器接口

| 接口 | 说明 |
|---|---|
| `GET /api/sets`、`/api/sets/{set}/problems` | 题集；题模板（存档原样）+ 名字、题族、标签、固定种子的公开信息 |
| `GET /api/sets/{set}/seeds` | 开发集种子（题集公开时不要令牌） |
| `GET /api/saves/{AS-编号}` | 一个存档（题模板或固定种子题），默认附上服务器上所有的答 |
| `GET /api/sets/{set}/saves?fixed=1&answers=1` | 整套题，JSON Lines |
| `POST /api/saves` | 上传存档里的答，后台逐条重放核对，`GET /api/jobs/{job}` 查进度 |
| `POST /api/runs` | 上传整次本地运行（run.json + episodes.jsonl.zst） |
| `POST /api/episodes`、`/api/episodes/{局}/step`、`/worlds`、`DELETE /api/episodes/{局}` | 固定种子托管对局 |
| `POST /api/evals`、`GET /api/evals/{编号}`、`POST /api/evals/{编号}/episodes` | 保密种子评测（`seeds` 可选，只跑每题前几个） |
| `GET /api/leaderboard?set=&kind=fixed\|template&base=&group=` | 排行榜 |
| `GET /api/runs`、`/api/runs/{run}`、`/api/runs/{run}/episodes/{id}/{seed}` | 运行、一局（测试集的逐步记录只给登录用户） |

## 服务器和网页

    # 本地开发
    cd server && go run .                 # 127.0.0.1:19150；引擎子进程默认 ../.venv/bin/python -m gkbench.worker
    cd web && pnpm install && pnpm dev    # http://127.0.0.1:5180/gkbench/，接口转给 Go

    # 管理
    gkbench-server add-token <名字> <令牌文件>      # 不走 GitHub、直接发命令行令牌（只写进文件）

    # GitHub 登录（server/auth.go）：在 GitHub 建 OAuth App，回调填 <对外地址>/api/auth/github/callback，
    # 服务器环境变量 GKBENCH_GITHUB_CLIENT_ID、GKBENCH_GITHUB_CLIENT_SECRET、GKBENCH_PUBLIC_URL。
    # 账号存 private/users.json（GitHub id -> 用户名），要把 GitHub 账号绑到已有用户名就预先写一条 {"<id>": {"user": "<名字>"}}
    # 密码账号（server/password.go）存 private/accounts.json（bcrypt）；有人忘了密码，删掉他那条的 hash，他用 GitHub 或令牌登录后重设
    # 防刷：同一 IP 每小时最多注册 5 个；同一 IP + 用户名 15 分钟内输错 8 次就要等（按 nginx 的 X-Real-IP）
    gkbench-server public-seeds <题集> on|off     # 开发集种子（和固定种子题存档）公开下载；测试集永不公开

    # 强度榜（网页 /tiers）：「六维强度榜」数据包（gkms.strength.video.v1）导入成 $GKBENCH_DATA/static/tiers/<id>.json
    # 和目录 index.json，接口 api/tiers/<id>。只放汇总，逐份的牌组和支援卡不出数据包（gkbench/tierboard.py）
    .venv/bin/python -m gkbench.tierboard <数据包目录> --id hif-koinsho-202611 --title "H.I.F 模式 · 好印象 强度榜" \
        --author <作者> --video <原视频> --out $GKBENCH_DATA/static/tiers
    # 支援卡缩略图（support-<编号>.webp）：gkmas-assets/tools/export_support_icons.py，导出后拷到 $GKBENCH_DATA/static/sprites/

    # 支援卡目录（网页「卡牌图鉴 · 支援卡」，接口 api/supports）：GKMS 的主数据没有支援卡技能和事件，
    # 改读完整主数据 gakumasu-diff（git clone https://github.com/vertesan/gakumasu-diff，YAML），中文取汉化数据；要 pyyaml
    .venv/bin/python -m gkbench.supports --master <gakumasu-diff> --translation <汉化数据>/data --out $GKBENCH_DATA/static/supports.json
    # 新支援卡的缩略图：gkmas-assets/tools/export_support_icons.py <gakumasu-diff>/SupportCard.yaml（清单旧了先 refresh_android_manifest.py）

    # 首页「现在」：生日和新卡由 gkbench.homedata 从 gakumasu-diff 的 git 历史算（要完整历史，先 git fetch --unshallow）；
    # 卡池、活动手写 $GKBENCH_DATA/static/site/now.json，站内更新手写 static/site/updates.json（接口 api/site/<名>）
    .venv/bin/python -m gkbench.homedata --out $GKBENCH_DATA/static/site/home.json
    # 新偶像的卡没有缩略图时：gkmas-assets/tools/export_bench_icons.py <只含新卡编号的 catalog.json>，转 96px webp 存 sprites/idol-<编号>.webp

    # 美术资源（网页 /gallery，数据 api/site/gallery）：立绘、偶像卡卡面（含「光景」换装卡面）、支援卡卡面、衣装、发型；
    # 另外几类在 api/site/gallery-extra（网页切过去才加载）：名片底图、名片部件、剧情背景、道具图标。
    # 先从游戏资源导图（偶像这类约 1,900 个资源包、180 MB；另外几类约 1,740 个、85 MB；已导出的跳过）：
    #   (gkmas-assets venv) python tools/export_gallery.py $GKBENCH_DATA/static/sprites/gallery   # --only meishi,part,bg,item 只导另外几类
    # 再生成目录（只列导出了图的条目；支援卡名字取 supports.json）：
    .venv/bin/python -m gkbench.gallery --images $GKBENCH_DATA/static/sprites/gallery --supports $GKBENCH_DATA/static/supports.json \
        --out $GKBENCH_DATA/static/site/gallery.json --extra-out $GKBENCH_DATA/static/site/gallery-extra.json

    # 配置强度榜（网页 /usage，接口 api/usage/<模式>）：排行榜前 100 名记录里各卡出现的比例，只放比例和统计量
    .venv/bin/python -m gkbench.usage <数据包目录> --tierboard $GKBENCH_DATA/static/tiers/<id>.json --out $GKBENCH_DATA/static/usage/hif.json

    # 卡牌目录和小图（主数据或素材更新后重跑）。GKMS 上游的主数据先于引擎更新时，可以只取它的表、不动裁判用的克隆：
    #   git -C <GKMS> fetch && git -C <GKMS> archive origin/main GakumasCLI/ro/master/tables | tar -x -C $GKBENCH_DATA/master-snap/gkms-<提交>
    #   再把 -master 指到这份快照；新卡缺图时先 export_card_icons.py --out=<目录> <资源名>…，把目录加进 -cards
    cd server && go run ./cmd/catalog -master $GKMS_ROOT/GakumasCLI/ro/master/tables \
        -cards <素材>/skill_cards,<补的卡面目录> -drinks <素材>/drinks -supports $GKBENCH_DATA/static/supports.json -out $GKBENCH_DATA/static
    # -supports：给支援卡发的 P 道具标 src=support（P 道具另有 exam = 考试里有效果，取主数据 isExamEffect）；竞技场选道具只列偶像卡自带的
    # 和 exam + support 的。所以先生成 supports.json（下面「支援卡目录」）再生成卡牌目录；不给 -supports 时竞技场不按这两项筛。
    # 解锁 P 等级（unlock）取 ProduceCard.unlockProducerLevel；换卡（话题沸腾、脚光这 31 张）自己没有这一项，等级在 ProduceCardConversion
    # 的条件里（cd_producer_level-075 = 75 级），原来那张的编号记在 from。旧目录没有这两项时图鉴会把换卡写成「初始」，所以改完要重跑一次。
    # 技能卡每档带 nodup（主数据 noDeckDuplication，不可重复）：竞技场一份回忆里不让重复放、主副都放时标「不进卡组」；旧目录没有这一项时页面当可重复。
    # 新卡没图时：从游戏资源导出（digital-hiro-research/gkmas-assets/tools/export_card_icons.py <资源名>…），
    # 把导出目录加进 -cards；已有的小图不会重做。
    # 回忆能力的图标（memicon-*，游戏里的彩色方底 + 效果图案合成）：gkmas-assets/tools/export_memory_icons.py，
    # 导出到 export/memory_icons，第一次生成时把它加进 -cards。
    # 只更新文字（效果、定制方向）时可以不带 -cards / -drinks：-out 下已有的小图照用。
    # 中文目录：加 -zh <汉化数据目录>，另出 catalog.zh.json（网页右上角「日 / 中」切到中文时读它，接口 api/catalog?lang=zh）。
    # 汉化数据用学マス汉化插件那份：git clone https://github.com/imas-tools/gakumas-master-translation，-zh 指它的 data/
    # （插件 gakumas-local/local-files/masterTrans 是同一种格式）。做法照插件：按表的 primaryKeys 找到同一行，只换文字，
    # 汉化留空或对不上的保留日文；生成时会打印每张表命中多少行（cmd/catalog/zh.go）。上线时两份 json 一起放 $GKBENCH_DATA/static/。
    # 每档强化带体力消耗（up[档].stamina，先扣元气；force_stamina 直接扣体力，效果文字里本来就写「体力消費N」），不少卡强化只改体力消耗。
    # 目录里每张卡带它自己的定制方向（custom：各方向各档的 P 点和效果）；主数据没有定制的说明文字，
    # 数值类的按效果类型拼（cmd/catalog 的 growValueText），加 / 换效果的用那条效果自己的说明。
    # 偶像卡带角色（chara）、实装顺序（rel：主数据 order 换算，越大越新）和实装日期（date：viewStartTime，初始卡等没有）；
    # 顶层 charas 是有偶像卡的角色（按 Character.order）；回忆带所属剧本（scen：produceGroupIds → ProduceGroup.type）。
    # 网页卡牌图鉴的「实装日期」排序、按偶像 / 按剧本筛选靠这几项，旧目录没有时按编号排、不出剧本筛选。
    # 偶像卡带特训（limit，IdolCardLevelLimitStatusUp / IdolCardLevelLimitProduceSkill，到这张卡的 maxIdolCardLevelLimitRank 为止）和
    # 才能开花（potential，IdolCardPotential / IdolCardPotentialProduceSkill）每一阶段新加的量；params / growth / stamina 仍是原值（特训 0、才能开花 0）。

线上 nginx 的 hiro 站点（443 那个 server 块）开了 gzip（JSON / JS / CSS），卡牌目录约 1 MB → 100 KB。

    # 旧数据（v1）转换
    .venv/bin/python -m gkbench.migrate [--dry-run]

### 偶像卡攻略看板数据

单卡攻略页顶上的看板（推荐牌组、技能卡分差）读 `api/guides/insights-<模式>`，不在攻略包里（攻略包是给数字小广的契约，不含整副牌组和分差）。每次换了排行榜抓取、重打攻略包时一起重算，抓取目录和攻略包 `sources.ranking[0].fetch` 一致：

    python -m gkbench.guide_insights <gakumas-bench-data>/private/ranking-decoded/<抓取> <hajime|nia|hif> insights-<模式>.json --fetched <抓取日期>
    rsync -a insights-*.json ycy:/srv/gkbench-data/static/guides/

偶像之路的定制统计（单卡攻略页偶像之路一栏的「定制优先级」、卡牌弹窗定制方向的「选 X%」和「推荐定制」）从各塔的完整编成算，换了偶像之路数据就重算（另出 pooled：全部偶像卡合起来的每张技能卡统计，某张偶像卡没人带这张技能卡时兜底）：

    python -m gkbench.guide_insights <放 idolroad-decks-*.json 的目录> idolroad insights-idolroad.json
    rsync -a insights-idolroad.json ycy:/srv/gkbench-data/static/guides/

H.I.F / N.I.A / 初的 `insights-<模式>.json` 里，排行榜记录的 `deck_cards[].customizes` 有值时也会带上 `custom`（强度榜单卡页、攻略看板的推荐牌组下面就会出现定制优先级）；现在的 `rec_*.json` 解码时没带定制，要先改 `ranking_decode.py`。

口径写在 `gkbench/guide_insights.py` 开头：分差 = 带这张卡的平均分 − 不带的平均分（占平均分的比例），附标准误，只算带的比例在 10%–90% 的卡；网页上两倍标准误以内的不列。是排行榜上的相关，不是因果。

## 历史运行的展示名与说明

前端从 `api/site/run-presentations` 读取站方维护的展示清单。每条记录按完整运行编号、提交账号和题集匹配。排行榜仍从原始运行计算成绩，详情页也可以展开原始提交说明。

站方确认 [示例清单](../examples/run-presentations.json) 后，可在首次配置时从仓库根目录执行以下命令。已有清单时，将新条目合并进现有的 `profiles` 和 `runs`。

    mkdir -p "$GKBENCH_DATA/static/site"
    cp -n examples/run-presentations.json "$GKBENCH_DATA/static/site/run-presentations.json"

`profiles` 定义显示名、中英文说明、提交人和源码链接。`runs` 把完整运行编号关联到题集和说明。可选的 `alias_of` 指向清单中同作者、同题集的对应运行。示例包含 18 条 GHL 历史记录和 3 条 Sense 正式评测。两条 B3 历史成绩分别链接到同一题集的 B1。

## 线上部署

线上部署（ycy）：`GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -o gkbench-server ./server`，放 `/opt/gkbench/bin/`；`web/dist` 用 `tools/deploy-web.sh [提交]` 部署到 `/opt/gkbench/web/dist`（干净 worktree 构建，保留旧版本的 hash 分片，免得部署前打开的页面切路由时 404）；Python 部分放 `/opt/gkbench/app`（自带 `.venv`）；systemd `gkbench.service`（`Environment=` 里带空格的值要加引号），nginx 站点 `/etc/nginx/sites-available/gakumas-wiki`（`gakumas.wiki`，certbot 证书）整站转到 127.0.0.1:19150，`www.gakumas.wiki` 301 到不带 www 的地址；systemd 里 `GKBENCH_PUBLIC_URL=https://gakumas.wiki`（GitHub 登录回调、命令行登录链接都用它，GitHub OAuth App 的回调地址要跟着改）。旧地址（2026-11-20 迁走）：`hiro.matto.top/gkbench/` 和更早的 `api.matto.top/gkbench/` 的网页 301 跳到 `gakumas.wiki` 同一路径；`/gkbench/api/`、`/gkbench/install.sh`、`/gkbench/install.ps1`、`/gkbench/cli/` 继续转发，给还没换默认地址的老客户端（命令行、`gkbench.client`、数字小广下载攻略包）用。

静态图走 Cloudflare R2（`sprites/` 和 gallery 九类，约 6,570 个文件、285 MB；ycy 香港出口带宽小，图都从这里走会拖慢整站）：

- **地址**：bucket `gakumas-wiki-assets`，对象键 `sprites/<相对路径>`，和同源 `/sprites/<相对路径>` 一一对应；自定义域名 `assets.gakumas.wiki`，所以 `gakumas.wiki` 要托管在 Cloudflare DNS（主站 `@`、`www` 记录仍指 ycy，**不开代理**，灰云）。不用 `r2.dev` 公共地址：限速，也不走缓存。
- **网页怎么用**：构建时读 `VITE_SPRITES_BASE`（`web/.env.production` 里写 `https://assets.gakumas.wiki/sprites/`，跟着提交走），所有图片地址都由 `web/src/lib/api.ts` 的 `SPRITES` 拼出来，别再手写 `${BASE}sprites/`。没配时走同源 `/sprites/`，本地开发和回滚都这样。server 的 `/sprites/` 路由和 ycy 上的 `$GKBENCH_DATA/static/sprites/` 保留不删，部署前打开的旧页面、回滚都靠它。
- **回滚**：`VITE_SPRITES_BASE= tools/deploy-web.sh`（空值也会盖过 `.env.production`），图片立刻回到 ycy，R2 不用动。
- **CORS**：bucket 的 CORS 允许 `https://gakumas.wiki`（本地调试再加 `http://localhost:5173`），方法 GET、HEAD，头 `*`，`MaxAgeSeconds` 86400。现在页面只用 `<img>` 显示，不读像素（截图导入只读玩家自己的截图），没有 CORS 也能显示；配上是为了以后 `fetch` 或画进 canvas 时不出错。`deploy-web.sh` 部署后带 `Origin` 头抽查 `rank-s.webp`，没有 `Access-Control-Allow-Origin` 会报错。
- **缓存**：每个对象上传时带 `Cache-Control: public, max-age=604800`（7 天，和原来一样），换图靠网页里的 `?v=` 版本号。Cloudflare 缓存规则：主机名等于 `assets.gakumas.wiki` → 可缓存，边缘 TTL 30 天，浏览器 TTL 沿用源站；带 `?v=` 的地址照常按完整 URL 缓存。边缘命中就不算 R2 的 Class B 读次数。
- **同步**：图更新后（`export_gallery.py`、新卡小图、头图等）跑 `tools/sync-r2.sh`，只传有变化的文件（比 MD5），默认只增不删；`-n` 先看要传什么，`--check` 逐个比对本地和 R2，`--delete` 才删 R2 上多出来的，后面可跟子目录只同步一部分（如 `gallery/meishi`）。源目录默认 `$GKBENCH_DATA/static/sprites`（本机的 `gallery` 是指向 `gkmas-assets/export/gallery` 的符号链接，脚本会跟进去），macOS 的 `._*`、`.DS_Store` 不传。要装 `rclone`（`brew install rclone`）。ycy 上的那份也照旧 rsync 一份，回滚时用。
- **凭据**：R2 API 令牌只给这个 bucket 的「对象读写」，存在 Bitwarden 条目 `gakumas-wiki-r2`（用户名 = Access Key ID，密码 = Secret Access Key，自定义字段 `account_id` = Cloudflare 账号 ID），脚本用 `rbw` 取，也可以用环境变量 `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`。不写 `rclone.conf`，不进仓库。
- **上线后核对**：R2 区分大小写，Mac 本机不区分，文件名错了本地看不出来（2026-12-03 素材 json 出过一次）。全量上传后跑 `tools/sync-r2.sh --check`，再按 gallery 的 json 抽查线上地址都是 200。

服务器上的 GKMS 和 UINet：`GKMS_ROOT=/opt/gkbench/GKMSProject`（2026-11-23 起 rev383 `a9ba6865`，考试规则 67；提交号写在目录里的 `GKMS_COMMIT`），只放 `GakumasCLI`、`GKMSUINet` 两个目录，用 `git archive <提交> GakumasCLI GKMSUINet` 打包传上去，原生核心在服务器上 `sh GakumasCLI/native/build.sh` 编，产物移到 `GakumasCLI/native/build/libgkmscore.so`。升级时旧目录改名 `GKMSProject.bak-<日期>-rules<旧规则号>` 留着，回滚就改回来重启。出牌助手和内置 UINet 算法用的 UINet 是公开仓库 GKMSUINet（MIT）的 Ver2.1-Kummertranen `1fc5037`，放在 `/opt/gkbench/GKMSUINet`（`UINET_COMMIT` 记提交），systemd 里 `GKMS_UINET_REPO=/opt/gkbench/GKMSUINet`；numpy、onnxruntime 已在 `/opt/gkbench/app/.venv`。传大文件用 `git archive -o 文件` 再 scp，管道直连 `ssh … tar -x` 曾卡住不结束。Python 部分（`/opt/gkbench/app/gkbench`）用 `rsync -rc --exclude __pycache__` 更新，先 `cp -a` 备份成 `gkbench.bak-<提交>-pre`。

换规则后重算旧成绩（2026-11-30 第一次做，规则 55 / 59 / 65 → 67）：排行只拿同一规则版本的成绩比，升级裁判后旧运行没有分母。做法是把服务器的 `problems/`、`runs/`、`private/seeds/` 同步到本机一个单独的数据目录（如 `~/github/gakumas-bench-data-v67`），`GKMS_ROOT` 指向新规则的 GKMS，然后
`python -m gkbench.rerules --out <数据目录>/runs --jobs 8 --log rescore-log.jsonl <旧运行目录…>`：每个旧运行照记下的路线在新裁判上重打，生成 `<旧名>-r<规则号>`，表头沿用旧的（时间也不变，所以同一算法后来在新规则下真跑的运行仍然优先），`rescore` 记来源、几局照原路线打完、几局中途走不通（看画面的算法后半由贪心补完，看牌序的和上限在真局面上搜）。服务器排行看到 `rescore.from_run` 就不再显示那个旧运行，删掉新运行旧行就回来。重算完再 `python -m gkbench.bestknown --set <集合> --all-runs` 重建上限：候选路线取这个集合所有当前规则版本的运行（不只上限运行），比值不会超过 100%。新运行用 rsync 传到服务器 `runs/`。

竞技场模拟（网页 /contest，接口 `server/contest.go`）：用 GKMS 作者提供的竞技场模拟运行包，作者保留所有权利，**包不进本仓库**，放在私有仓库 `matto49/gakumas-bench-private` 的 `contest/` 和服务器 `/opt/gkbench/GKMSContest/`（目录结构原样，`PACKAGE` 记版本）。服务器上在包根 `sh GKMSContest/native/build.sh` 编原生库；systemd 加 `GKBENCH_CONTEST_ROOT=/opt/gkbench/GKMSContest`、`GKBENCH_CONTEST_PYTHON=/opt/gkbench/app/.venv/bin/python`（包要 Python 3.12 / 3.13，只用标准库）。没配这两个变量时竞技场接口回 503，其他页面不受影响。每个模拟任务开一个子进程（nice 10、2 个进程、超时 120 秒），全站同时一个，任务目录 `$GKBENCH_DATA/contest/jobs/`，7 天后清理。新赛季：作者发新包后，私有仓库里整个替换 `contest/` 并改 `PACKAGE`，服务器上把旧目录改名 `GKMSContest.bak-<日期>` 留着、放新包、重编原生库，再用包里 `example/job.json` 直接跑一次核对；回滚就把目录改回来（Go 按文件修改时间重读赛季表，不用重启）。

作者的包还没跟上新赛季时，可以自己补那一季（2026-12-06 第一次：包 `a92240a rev480 S56`，补 S57）：从 vertesan/gakumasu-diff 取 `PvpRateConfig.yaml`，把新赛季那一条原样转成 JSON（字段和包里 `GKMSContest/master/contest.json` 一一对应，先拿包里已有的一季验证转出来 0 差异），用私有仓库 `contest/add_season.py <contest.json> <season.json>` 插进去（插在上一季后面、保持原格式、不覆盖已有的）。补之前查新赛季引用的舞台道具、得分曲线在包的主数据表（`GakumasCLI/ro/master/tables/`，行在 `decoded` 下）里都有，没有就不能补、只能等作者的包。`PACKAGE` 后面注明「+S57（…补）」但保留 `rev<N>`（服务器靠它定局数上限），包根写 `LOCAL_CHANGES.md` 记来源，原文件留 `contest.json.orig`。先在服务器 `/opt/gkbench/staging/` 里编库、对新赛季三个舞台各跑一次再切。新赛季的舞台道具如果是新的，网页卡牌目录（`catalog.json`）要照下面「卡牌目录和小图」重跑才有图标和说明，否则页面上显示道具 id；不影响模拟。

赛季数据自动更新（`server/contest_master.go`）：包里带 `GKMSContest/contest/master_live.py` 时（和 GKMS 网站同一个生成器），服务器启动 2 分钟后、之后每 6 小时看一次公开的主数据镜像 vertesan/gakumasu-diff；镜像有比包里数据新的提交，就只下要用的 YAML（赛季表、官方 AI 表、引擎主数据里变了的表，平时约 0.3 MB），用包里的生成器生成到 `$GKBENCH_DATA/contest/master-live.<代号>`，读回检查通过后 `master-live.current` 指过去；赛季表接口和之后的模拟都用它，新赛季不用等换包。换下的旧数据 2 小时后删。换了更新的包，或包的引擎主数据变了，自动更新的那份就不用了，下次检查再按新包生成。服务器要有 `git`（只取提交和目录，存在 `$GKBENCH_DATA/contest/gakumasu-diff.git`）；`GKBENCH_CONTEST_AUTOUPDATE=off` 关掉。包里没有生成器时什么都不做。现在用的是哪份数据看 `/api/contest/seasons` 的 `master`，舞台一览页也写着；生成失败的原因在服务日志和 `master.message`。

竞技场「从截图导入」（编辑器右上角按钮，也可以把截图拖进编成区或直接粘贴）：识别全部在玩家浏览器里跑，截图不上传，服务器只给三样静态文件。代码在 `web/src/lib/screenshot/`（核心）和 `web/src/components/contest/ScreenshotImport.tsx`（核对面板），点了按钮才动态加载，首屏包里没有。

- **数字识别模型**：`$GKBENCH_DATA/static/models/en_PP-OCRv3_rec_infer.onnx`（PaddleOCR 的英文识别模型，Apache-2.0，取自 `rapidocr_onnxruntime` 1.4.4 包里那份，8,967,018 字节，sha256 `ef7abd8b…b5d9ea`），路由 `/models/*`，缓存 30 天。文件名就是版本：换模型时用新文件名，同时改 `web/src/lib/screenshot/index.ts` 的 `OCR_MODEL_URL`，不要原地覆盖。
- **卡面特征索引**：`$GKBENCH_DATA/static/catalog.icons.json`（约 1.1 MB，gzip 后约 480 KB），路由 `/api/catalog/icons`，和卡牌目录一样 `public, no-cache`（每次带 ETag 问一下，没变回 304）。生成（要 ffmpeg / ffprobe；`--variants` 必须给 `cmd/catalog` 的 `-cards` 素材目录，按角色分图的卡要靠它，不给的话技能卡认对率从 99.7% 掉到 92%）：

      cd web && node scripts/screenshot/build-icon-index.mjs --catalog $GKBENCH_DATA/static/catalog.json \
          --sprites $GKBENCH_DATA/static/sprites --variants <素材>/skill_cards[,<补的卡面目录>] \
          --out $GKBENCH_DATA/static/catalog.icons.json

- **onnxruntime 的 wasm**：随网页构建走（`assets/ort-wasm-simd-threaded-<hash>.wasm`，14.8 MB，`immutable` 长缓存），`deploy-web.sh` 会一起带上。线上 nginx 的 `gzip_types` 目前没有 `application/wasm`，加上以后 wasm 传输从 14.8 MB 降到 3.8 MB（模型文件压不了多少，不用加）：`gzip_types … application/wasm;` 后 `nginx -t && systemctl reload nginx`。玩家第一次导入要下载约 13 MB（没开 wasm 压缩时约 25 MB），之后走浏览器缓存。
- **新卡上线后**：先照上面「卡牌目录和小图」重跑 `cmd/catalog`（新卡缺图时把导出的卡面目录加进 `-cards`），再用同一组素材目录重跑 `build-icon-index.mjs`，把新的 `catalog.icons.json` 放进 `$GKBENCH_DATA/static/`，不用重启、不用重新构建网页。索引里没有的卡在核对面板里标红（认不出），玩家可以自己补。
- **改识别代码后**：本机测试台 `cd web && CATALOG=… ICON_INDEX=… SEASONS=… OCR_MODEL=… node scripts/screenshot/eval.mjs`（截图和标注只在本机，见脚本开头），结果不能比上一次差。

竞技场的编成码用统合码 GKMSCode（`Gkmscode` 开头，和 GKMS 网站通用）：满编的编成一百来个字符，以前的 GC1 要六百左右；抄错一个字会认出来。接口 `POST /api/contest/code`（`server/contest_code.go`，编码、解码都走它，每个地址每分钟 60 次），由单独的子进程 `python -B -m gkbench.codes` 做，第一次用到才起，只用标准库；命令默认取 `GKBENCH_WORKER` 的解释器，要换用 `GKBENCH_CODES`。模块和字典在 `gkbench/vendor/GKMSCode`（更新办法见 `gkbench/vendor/README.md`）。

- 分享链接 `/contest?c=<码>`；结果分享 `/contest?r=<码>`，局数和几个统计值写在码的备注里，校验连备注一起算。
- 码里只有最终三维和体力：没有编成名，也不分主、副回忆各自的数值。
- 以前的 `GC1` 编成码、`GS1` 结果链接照样能打开，不再生成。`GC1` 仍在浏览器本机用（保存的编成、历史记录）。
- 上线顺序：先更新 Python 部分和服务器，再部署网页；反过来的话那段时间「复制编成码」会报错。

竞技场的缓存（刷新、改回来都不用重来）：

- 同样的编成、舞台、局数在同一版模拟数据下跑过，提交时直接给那次的结果（`contestKey`，接口回 `cached: true`），不排队、不算提交次数；种子是固定的，重跑也是一样的分数。结果随任务目录留 7 天，重启后从 `state.json` 的 `key` 认回来；换包或赛季数据更新后自动失效。
- 浏览器里：编成、最近一次模拟存 localStorage，关了标签页再打开还在；开着的弹窗、贴了一半的字、核对到一半的截图、滚到的位置存 sessionStorage（`web/src/lib/keep.ts`），刷新后接着来，在站内离开这一页就清掉。

竞技场「导入编成码或链接」里也收 gktools（Gakumas Tools，gktools.ris.moe）模拟器的链接，`/contest?<gktools 链接的查询串>` 打开时也会导入（接口 `POST /api/contest/import`，`server/contest_import.go`，换算在 `server/gktools/`）。链接里是 gktools 自己的编号，先换成名字，再按日文名在卡牌目录里找；定制按目录里 `custom.dirs[].kind`（`cmd/catalog` 生成）配，旧目录没有这一项时只能按顺序配，有几张卡会配错，所以上线时要重跑一次 `cmd/catalog`。

- **gktools 的编号表**：仓库带一份快照 `server/gktools/ids.json`（gakumas-tools 的 `packages/gakumas-data`，BSD-3，许可见同目录 `LICENSE.txt`，只留编号和名字），编进服务器。链接里有快照没有的编号时，服务器去 `raw.githubusercontent.com` 取新的 CSV（十分钟最多一次，走环境变量里的代理），存到 `$GKBENCH_DATA/contest/gktools_ids.json`，以后先读它；取不到就照样用手上的表，没认出的卡在页面上列出来。
- **更新仓库快照**（可选，服务器会自己取）：`cd server && go run ./cmd/gktools-ids -csv <gakumas-tools>/packages/gakumas-data/csv -source "<gakumas-tools 提交> <日期>"`。
