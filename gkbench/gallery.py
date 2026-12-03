"""美术资源（网页 /gallery）：每个角色的立绘、偶像卡卡面、相关支援卡、衣装、发型。

    python -m gkbench.gallery --images $GKBENCH_DATA/static/sprites/gallery \\
        --supports $GKBENCH_DATA/static/supports.json --out $GKBENCH_DATA/static/site/gallery.json

图本身由 digital-hiro-research/gkmas-assets/tools/export_gallery.py 从游戏资源导出到 --images（见那个文件的说明）。
这里读完整主数据（gakumasu-diff）的角色、偶像卡、衣装、发型表，配上汉化数据的中文，只列导出了图的条目：
卡面一套一条（偶像卡本身的和「光景」换装的，skin 是换装名），arts 是导出了哪几张（0 特训前、1 特训后、2 第三张）；衣装的 skin 是它来自哪套卡面（cards 里的 id）。
支援卡的名字、稀有度、卡面上的偶像取自已经生成的 supports.json（gkbench.supports）。需要 pyyaml。

--extra-out 另外生成 gallery-extra.json（GET api/site/gallery-extra，网页切到这几类时才加载）：
名片底图（MeishiBaseAsset）、名片部件（MeishiIllustrationAsset）、剧情背景（2D 交流场景的背景图）、道具图标（Item）。"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
from datetime import date
from pathlib import Path

RARITY = {"IdolCardRarity_Ssr": "SSR", "IdolCardRarity_Sr": "SR", "IdolCardRarity_R": "R"}


def _yaml(master: Path, name: str) -> list[dict]:
    import yaml
    loader = getattr(yaml, "CSafeLoader", yaml.SafeLoader)
    with open(master / f"{name}.yaml", encoding="utf-8") as f:
        return yaml.load(f, Loader=loader) or []


def _zh(translation: Path | None, name: str) -> dict[str, dict]:
    if not translation or not (translation / f"{name}.json").exists():
        return {}
    raw = json.loads((translation / f"{name}.json").read_text(encoding="utf-8"))
    rows = raw["data"] if isinstance(raw, dict) else raw
    return {r["id"]: r for r in rows if isinstance(r, dict) and "id" in r}


def _bi(ja: str, zh: str | None) -> dict:
    return {"ja": ja, "zh": zh} if zh and zh != ja else {"ja": ja}


def _order(r: dict):
    try:
        return int(r.get("order") or 0)
    except (TypeError, ValueError):
        return 0


def build(master: Path, translation: Path | None, images: Path, supports: dict) -> dict:
    have = lambda p: (images / p).exists()  # noqa: E731

    zc = _zh(translation, "Character")
    chars = {}
    for c in _yaml(master, "Character"):
        z = zc.get(c["id"], {})
        chars[c["id"]] = {"id": c["id"], "name": _bi(f'{c.get("lastName", "")}{c.get("firstName", "")}', (z.get("lastName", "") + z.get("firstName", "")) or None),
                          "stand": have(f'chr/{c["id"]}-full.webp'), "bustup": have(f'chr/{c["id"]}-bustup.webp'),
                          "icon": have(f'chr/{c["id"]}-icon.webp')}

    # 卡面：一套一条。偶像卡本身的卡面和「光景」换装卡面（'24祭 等，挂在某张偶像卡下）都在 IdolCardSkin 表里
    zcard, zskin = _zh(translation, "IdolCard"), _zh(translation, "IdolCardSkin")
    idol = {r["id"]: r for r in _yaml(master, "IdolCard")}
    cards = []
    for sk in sorted(_yaml(master, "IdolCardSkin"), key=_order):
        r = idol.get(sk.get("idolCardId"))
        arts = [v for v in (0, 1, 2) if have(f'card/{sk["assetId"]}_{v}.webp')]
        if not r or not arts:
            continue
        c = {"id": sk["id"], "card": r["id"], "char": r["characterId"], "asset": sk["assetId"], "rarity": RARITY.get(r.get("rarity"), r.get("rarity")),
             "name": _bi(r.get("name", ""), zcard.get(r["id"], {}).get("name")), "arts": arts}
        if sk.get("name"):
            c["skin"] = _bi(sk["name"], zskin.get(sk["id"], {}).get("name"))
        cards.append(c)

    sups = [{"id": sid, "rarity": s.get("rarity"), "name": s.get("name", {"ja": sid}), "chars": s.get("characters", [])}
            for sid, s in supports.get("cards", {}).items() if have(f"support/{sid}.webp")]
    # 新卡在前：s_card-<稀有度>-<编号>，按稀有度、编号倒序
    sups.sort(key=lambda s: tuple(-int(x) for x in re.findall(r"\d+", s["id"])))

    def outfits(table: str, folder: str) -> list[dict]:
        z = _zh(translation, table)
        out = []
        for r in sorted(_yaml(master, table), key=_order):
            if not have(f'{folder}/{r["id"]}.webp'):
                continue
            zr = z.get(r["id"], {})
            o = {"id": r["id"], "char": r.get("characterId"), "name": _bi(r.get("name", ""), zr.get("name")),
                 "desc": _bi(r.get("description", ""), zr.get("description"))}
            if (r.get("targetId") or "").startswith("i_card-skin-"):  # 这套衣装来自哪套卡面（对应 cards 里的 id）
                o["skin"] = r["targetId"]
            out.append(o)
        return out

    costumes, heads = outfits("Costume", "cos"), outfits("CostumeHead", "head")
    used = {c["char"] for c in cards} | {c["char"] for c in costumes} | {c["char"] for c in heads} | {k for k, v in chars.items() if v["stand"] or v["bustup"]}
    return {
        "format": "gkbench.gallery.v1",
        "characters": [c for k, c in chars.items() if k in used],
        "cards": cards, "supports": sups, "costumes": costumes, "heads": heads,
    }


MEISHI_KIND = {"MeishiBaseAssetType_CommonBackground": "common", "MeishiBaseAssetType_Frame": "frame",
               "MeishiBaseAssetType_StoryBackground": "story", "MeishiBaseAssetType_Other": "other"}
# 部件的种类，按这个顺序排：好看的在前，数量最多的 P 排名徽章放最后
PART_KIND = {"MeishiIllustrationType_Sdcharacter": "sd", "MeishiIllustrationType_Idol": "idol", "MeishiIllustrationType_IdolSign": "sign",
             "MeishiIllustrationType_Logo": "logo", "MeishiIllustrationType_PictoIcon": "picto", "MeishiIllustrationType_Other": "other",
             "MeishiIllustrationType_Badge": "badge"}
ITEM_KIND = {"ItemType_GashaTicket": "gasha", "ItemType_Coin": "gasha", "ItemType_ExchangeTicket": "gasha",
             "ItemType_Medal": "event", "ItemType_DearnessStoryUnlock": "story", "ItemType_StoryUnlockKey": "story"}  # 其余都算养成道具 grow
ITEM_RARITY = {"ItemRarity_Ssr": "SSR", "ItemRarity_Sr": "SR", "ItemRarity_R": "R"}

# 剧情背景的地点：资源名里的英文 → 中文。<角色>room、<角色>house-… 按规则拼，这里没有的保留原文
BG_PLACE = {
    # 宿舍
    "common-space": "公共空间", "corridor": "走廊", "entrance": "玄关", "gate": "大门", "laundry": "洗衣房", "rooftop": "屋顶",
    # 会场
    "inside-hall": "会场内", "outstage": "户外舞台",
    # 学园
    "busstop": "公交站", "cafeteria": "食堂", "classroom": "教室", "councilroom": "学生会室", "courtyard-bench": "中庭长椅", "ground": "操场",
    "ground-audience-seats": "操场看台", "library": "图书馆", "lockerroom": "更衣室", "nurseoffice": "保健室", "pclassroom": "制作人科教室",
    "pool": "泳池", "principal": "校长室", "recordingstudio": "录音室", "sportshall": "体育馆", "store": "小卖部", "teachersroom": "教师办公室",
    "tearoom": "茶室",
    # 校外
    "aquarium": "水族馆", "arcade-street": "商店街", "cafe": "咖啡厅", "cafe-seat": "咖啡厅座位", "cakeshop-in": "蛋糕店", "cakeshop-kitchen": "蛋糕店后厨",
    "forest": "森林", "forest-river": "林间溪流", "gamecenter-in": "游戏厅（店内）", "gamecenter-out": "游戏厅（店外）", "karaoke-in": "卡拉 OK（包厢）",
    "karaoke-out": "卡拉 OK（店外）", "maidcafe": "女仆咖啡厅", "maidcafe-seat": "女仆咖啡厅座位", "mall-cinema": "商场影院", "mall-entrance": "商场入口",
    "mall-passage": "商场通道", "park": "公园", "proom": "制作人室", "residential-area": "住宅区", "spa-resort": "温泉度假村",
    "sports-facilities": "运动设施", "sports-facilities-batting-coat": "运动设施 · 击球场", "sports-facilities-food-coat": "运动设施 · 美食区",
    "sports-facilities-futsal-coat": "运动设施 · 五人制足球场", "station": "车站", "summer-festival": "夏日祭", "themepark-gate": "游乐园大门",
    "themepark-in": "游乐园", "themepark-outstage": "游乐园户外舞台", "themepark-picnicarea": "游乐园野餐区", "townstreet": "街道", "train": "电车",
    # 其他
    "airport": "机场", "anime-goods-shop": "动漫周边店", "audition-nia": "N.I.A 试镜会场", "autograph-session": "签售会", "beachhouse": "海之家",
    "black": "黑底", "city": "市区", "city-library": "市立图书馆", "city-park": "市民公园", "coffee-shop": "咖啡店", "convenience-store": "便利店",
    "conveyor-belt-sushi-restaurant": "回转寿司店", "discount-store": "折扣店", "dream": "梦境", "event-space": "活动场地", "fashion-city": "时尚街区",
    "hiroshima-city": "广岛市区", "hospital-room": "病房", "hotelroom": "酒店房间", "japanese-inn": "日式旅馆", "kotone-home": "琴音家",
    "kyoto-souvenirshop": "京都特产店", "kyoto-street": "京都街道", "livehouse": "Livehouse", "negative": "心象（阴）", "observation-deck": "观景台",
    "osaka-street": "大阪街道", "positive": "心象（晴）", "public-dining-hall": "大众食堂", "ramen-shop": "拉面店", "rest-space": "休息区",
    "restaurant": "餐厅", "river": "河边", "sea": "海边", "shrine": "神社", "skaterink": "溜冰场", "skiresort": "滑雪场", "sky": "天空",
    "summerstage": "夏日舞台", "sunflower-field": "向日葵花田", "supermarket-in": "超市", "stella-burger": "Stella Burger", "temple-inside": "寺院内", "tourist-spot-seaside": "海滨景点",
    "traditional-japanese-restaurant": "日式料亭", "tropical-sea": "南国海滩", "waitingroom-nia": "N.I.A 候场室",
    # 角色家里（<角色>house-…）的房间
    "out": "外观", "diningroom": "餐厅", "greenhouse": "温室", "kitchen": "厨房", "reception-room": "会客室",
}
# 有固定说法的地名前缀：十王事务所（十王星南家）、极月学园、莉波老家
BG_PREFIX = {"juoproduction-": "十王事务所", "gokugetsugakuen-": "极月学园", "rinami-home-": "莉波老家"}
BG_SUB = {"corridor": "走廊", "dance-lesson-room": "舞蹈教室", "exterior": "外观", "lobby": "大厅", "president-office": "社长室", "room": "房间",
          "countryside": "乡间", "living": "客厅", "square": "广场", "station": "车站", "yard": "院子"}
BG_AREA = ("dormitory", "school", "outschool", "hall", "other")


def _char_tag(s: str) -> str | None:
    """资源名里的角色编号（四个字母，如 shro）"""
    return s if re.fullmatch(r"[a-z]{4}", s) else None


def bg_place(place: str, cname) -> tuple[str, list[str]]:
    """剧情背景的地点 → (中文, 涉及的角色)。cname(编号) 给角色中文名，没有就用编号"""
    if m := re.fullmatch(r"([a-z]{4})(?:-([a-z]{4}))?room", place):
        cs = [c for c in m.groups() if c]
        return "、".join(cname(c) for c in cs) + "的房间", cs
    if m := re.fullmatch(r"([a-z]{4})house-(.+)", place):
        c, rest = m[1], m[2]
        if (r := re.fullmatch(r"([a-z]{4})room", rest)) and r[1] != c:  # 别人家里的另一位角色的房间（kcnahouse-hkneroom）
            return f"{cname(c)}家 · {cname(r[1])}的房间", [c, r[1]]
        sub = "自己的房间" if rest == f"{c}room" else BG_PLACE.get(rest, rest)
        return f"{cname(c)}家 · {sub}", [c]
    for pre, zh in BG_PREFIX.items():
        if place.startswith(pre):
            rest = place[len(pre):]
            return f"{zh} · {BG_SUB.get(rest, rest)}", []
    if m := re.fullmatch(r"howling-over-the-world-(.+)", place):
        return "Howling over the World · " + {"base": "基地", "space": "空间", "street": "街道"}.get(m[1], m[1]), []
    if m := re.fullmatch(r"hanami-training-center-(.+)", place):
        return "花海训练中心 · " + {"in": "室内", "out": "外观", "trainingroom": "训练室"}.get(m[1], m[1]), []
    if m := re.fullmatch(r"animate-(in|out)", place):
        return "animate（" + ("店内" if m[1] == "in" else "店外") + "）", []
    return BG_PLACE.get(place, place), []


def build_extra(master: Path, translation: Path | None, images: Path) -> dict:
    # 判断图在不在按文件名逐字比：线上 Linux 分大小写，macOS 本机不分，用 exists() 在本机会列出线上 404 的条目
    names: dict[str, set[str]] = {}

    def have(p: str) -> bool:
        d, _, f = p.rpartition("/")
        if d not in names:
            names[d] = {x.name for x in (images / d).iterdir()} if (images / d).is_dir() else set()
        return f in names[d]

    zc = _zh(translation, "Character")
    jc = {c["id"]: f'{c.get("lastName", "")}{c.get("firstName", "")}' for c in _yaml(master, "Character")}
    cname = lambda c: (zc.get(c, {}).get("lastName", "") + zc.get(c, {}).get("firstName", "")) or jc.get(c) or c  # noqa: E731
    known = set(jc)

    def char_of(id_: str) -> str | None:
        return next((t for t in re.split(r"[-_]", id_) if t in known), None)

    # 名片底图。交流背景那类（story-bg-<剧情背景>）和剧情背景是同一张图，只在剧情背景里列，标上「可做名片」
    zb = _zh(translation, "MeishiBaseAsset")
    meishi, story = [], set()
    for r in sorted(_yaml(master, "MeishiBaseAsset"), key=_order):
        kind = MEISHI_KIND.get(r.get("meishiBaseAssetType"), "other")
        if kind == "story":
            story.add(r["id"].removeprefix("story-bg-"))
            continue
        if not have(f'meishi/{r["id"]}.webp'):
            continue
        if kind == "common" and "-birthday-" in r["id"]:
            kind = "birthday"
        x = {"id": r["id"], "kind": kind}
        if c := char_of(r["id"]):
            x["char"] = c
        x["name"] = _bi(r.get("name", ""), zb.get(r["id"], {}).get("name"))
        meishi.append(x)
    order = ["birthday", "common", "other", "frame"]  # 生日的原画在前，透明的框最后
    meishi.sort(key=lambda x: order.index(x["kind"]))  # 稳定排序：同类里保持 order

    zi = _zh(translation, "MeishiIllustrationAsset")
    pk = list(PART_KIND.values())
    parts = []
    for r in sorted(_yaml(master, "MeishiIllustrationAsset"), key=_order):
        if not have(f'part/{r["id"]}.webp'):
            continue
        x = {"id": r["id"], "kind": PART_KIND.get(r.get("type"), "other")}
        if c := char_of(r["id"]):
            x["char"] = c
        x["name"] = _bi(r.get("name", ""), zi.get(r["id"], {}).get("name"))
        parts.append(x)
    parts.sort(key=lambda x: pk.index(x["kind"]))

    # 剧情背景：没有主数据表，按导出的图列。名字 <区域>-<地点>-<编号>-<时段>
    bgs = []
    for f in sorted((images / "bg").glob("*.webp")) if (images / "bg").exists() else []:
        id_ = f.stem
        m = re.fullmatch(r"([a-z]+)-(.+)-(\d\d)-([a-z]+)", id_)
        if not m or id_.endswith("-t"):
            continue
        area, place, var, time = m[1], m[2], int(m[3]), m[4]
        zh, cs = bg_place(place, cname)
        x = {"id": id_, "area": area if area in BG_AREA else "other", "place": zh, "time": time}
        if var:
            x["variant"] = var + 1
        if cs:
            x["chars"] = cs
        if id_ in story:
            x["meishi"] = True
        bgs.append(x)
    ak = list(BG_AREA)
    bgs.sort(key=lambda x: (ak.index(x["area"]), x["id"]))

    # 道具：一张图一条。偶像的碎片（IdolCardPiece）资源名是空的，游戏里用卡面现拼，这里没有
    zt = _zh(translation, "Item")
    items: dict[str, dict] = {}
    for r in sorted(_yaml(master, "Item"), key=_order):
        a = (r.get("assetId") or "").lower()  # 资源包名和导出的图都是小写，主数据偶有大写（item_memory-Inherit）
        if not a or not have(f"item/{a}.webp"):
            continue
        name = _bi(r.get("name", ""), zt.get(r["id"], {}).get("name"))
        if a in items:
            if name != items[a]["name"]:
                items[a].setdefault("also", []).append(name)
            continue
        x = {"id": a, "kind": ITEM_KIND.get(r.get("type"), "grow"), "rarity": ITEM_RARITY.get(r.get("rarity"), ""), "name": name,
             "desc": _bi(r.get("description", ""), zt.get(r["id"], {}).get("description"))}
        if r.get("characterId"):
            x["char"] = r["characterId"]
        items[a] = x
    return {"format": "gkbench.gallery-extra.v1", "meishi": meishi, "parts": parts, "backgrounds": bgs, "items": list(items.values())}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--master", type=Path, default=Path.home() / "github/_ext/gakumasu-diff")
    ap.add_argument("--translation", type=Path, default=Path.home() / "github/_ext/gakumas-master-translation/data")
    ap.add_argument("--images", type=Path, required=True, help="export_gallery.py 的输出目录")
    ap.add_argument("--supports", type=Path, required=True, help="gkbench.supports 生成的 supports.json")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--extra-out", type=Path, help="另外生成 gallery-extra.json（名片底图、名片部件、剧情背景、道具图标）")
    a = ap.parse_args()
    g = build(a.master, a.translation, a.images, json.loads(a.supports.read_text(encoding="utf-8")))
    commit = subprocess.run(["git", "-C", str(a.master), "log", "-1", "--format=%h %cs"], capture_output=True, text=True).stdout.split()
    g["source"] = {"master": "gakumasu-diff", "commit": commit[0] if commit else None, "master_date": commit[1] if len(commit) > 1 else None,
                   "built": date.today().isoformat()}
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(g, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f'角色 {len(g["characters"])}、偶像卡 {len(g["cards"])}、支援卡 {len(g["supports"])}、衣装 {len(g["costumes"])}、发型 {len(g["heads"])} → {a.out}')
    if a.extra_out:
        x = build_extra(a.master, a.translation, a.images)
        x["source"] = g["source"]
        a.extra_out.parent.mkdir(parents=True, exist_ok=True)
        a.extra_out.write_text(json.dumps(x, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f'名片底图 {len(x["meishi"])}、名片部件 {len(x["parts"])}、剧情背景 {len(x["backgrounds"])}、道具 {len(x["items"])} → {a.extra_out}')


if __name__ == "__main__":
    main()
