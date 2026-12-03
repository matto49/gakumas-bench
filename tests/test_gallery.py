"""图鉴数据：每个角色的立绘、偶像卡卡面（按导出了的图标出有哪几套）、相关支援卡、衣装、发型，中日文；没导出图的不列"""
import json

import pytest

yaml = pytest.importorskip("yaml")
from gkbench.gallery import build  # noqa: E402


def write(dir, name, rows):
    (dir / f"{name}.yaml").write_text(yaml.safe_dump(rows, allow_unicode=True), encoding="utf-8")


def zh(dir, name, rows):
    (dir / f"{name}.json").write_text(json.dumps({"rules": {}, "data": rows}, ensure_ascii=False), encoding="utf-8")


def touch(img, *paths):
    for p in paths:
        f = img / p
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b"x")


@pytest.fixture
def world(tmp_path):
    m, t, img = tmp_path / "m", tmp_path / "t", tmp_path / "img"
    for d in (m, t, img):
        d.mkdir()
    write(m, "Character", [{"id": "shro", "lastName": "篠澤", "firstName": "広"}, {"id": "hski", "lastName": "花海", "firstName": "咲季"},
                           {"id": "nasr", "lastName": "根緒", "firstName": "亜紗里"}])
    write(m, "IdolCard", [
        {"id": "i_card-shro-3-016", "characterId": "shro", "assetId": "cidol-shro-3-016", "name": "みちなるひろがる", "rarity": "IdolCardRarity_Ssr", "order": "2"},
        {"id": "i_card-shro-1-000", "characterId": "shro", "assetId": "cidol-shro-1-000", "name": "学園生活", "rarity": "IdolCardRarity_R", "order": "1"},
        {"id": "i_card-hski-3-001", "characterId": "hski", "assetId": "cidol-hski-3-001", "name": "まだ", "rarity": "IdolCardRarity_Ssr", "order": "3"}])
    write(m, "IdolCardSkin", [
        {"id": "i_card-skin-shro-3-016", "idolCardId": "i_card-shro-3-016", "name": "", "assetId": "cidol-shro-3-016", "order": "20"},
        {"id": "i_card-skin-shro-1-000", "idolCardId": "i_card-shro-1-000", "name": "", "assetId": "cidol-shro-1-000", "order": "10"},
        {"id": "i_card-skin-shro-3-020", "idolCardId": "i_card-shro-3-016", "name": "'25祭", "assetId": "cidol-shro-3-020", "order": "30"},
        {"id": "i_card-skin-hski-3-001", "idolCardId": "i_card-hski-3-001", "name": "", "assetId": "cidol-hski-3-001", "order": "40"}])
    zh(t, "IdolCardSkin", [{"id": "i_card-skin-shro-3-020", "name": "'25祭典"}])
    write(m, "Costume", [
        {"id": "shro-cstm-0119", "characterId": "shro", "name": "古今東西", "description": "【光景】を入手", "targetId": "i_card-skin-shro-3-016", "order": 2},
        {"id": "shro-schl-0000", "characterId": "shro", "name": "制服", "description": "最初から所持", "targetId": "", "order": 1},
        {"id": "shro-cstm-9999", "characterId": "shro", "name": "未実装", "description": "", "targetId": "", "order": 3}])
    write(m, "CostumeHead", [{"id": "costume_head_shro-hair-0001", "characterId": "shro", "name": "いつもの髪型", "description": "最初から所持", "order": 1}])
    zh(t, "Character", [{"id": "shro", "lastName": "篠泽", "firstName": "广"}])
    zh(t, "IdolCard", [{"id": "i_card-shro-3-016", "name": "未知万千 广阔无限"}])
    zh(t, "Costume", [{"id": "shro-cstm-0119", "name": "古今东西", "description": "获得【光景】"}])
    zh(t, "CostumeHead", [{"id": "costume_head_shro-hair-0001", "name": "日常发型", "description": "初始持有"}])
    supports = {"cards": {"s_card-3-0001": {"name": {"ja": "サポ", "zh": "支援"}, "rarity": "SSR", "characters": ["shro", "hski"]},
                          "s_card-1-0002": {"name": {"ja": "なし"}, "rarity": "R", "characters": []}}}
    touch(img, "chr/shro-full.webp", "chr/shro-bustup.webp", "chr/shro-icon.webp", "chr/hski-bustup.webp",
          "card/cidol-shro-3-016_0.webp", "card/cidol-shro-3-016_1.webp", "card/cidol-shro-3-016_2.webp", "card/cidol-shro-1-000_1.webp",
          "card/cidol-shro-3-020_0.webp", "card/cidol-shro-3-020_1.webp",
          "support/s_card-3-0001.webp", "support/s_card-1-0002.webp",
          "cos/shro-cstm-0119.webp", "cos/shro-schl-0000.webp", "head/costume_head_shro-hair-0001.webp")
    return m, t, img, supports


def test_characters_and_cards(world):
    m, t, img, supports = world
    g = build(m, t, img, supports)
    chars = {c["id"]: c for c in g["characters"]}
    # 没有任何图的角色（nasr）不列；有图的带立绘有无
    assert set(chars) == {"shro", "hski"}
    assert chars["shro"] == {"id": "shro", "name": {"ja": "篠澤広", "zh": "篠泽广"}, "stand": True, "bustup": True, "icon": True}
    assert chars["hski"]["icon"] is False
    assert chars["hski"]["stand"] is False and chars["hski"]["bustup"] is True
    # 一套卡面一条（偶像卡本身的卡面 + 「光景」换装卡面），按卡面表的 order 排
    cards = {c["id"]: c for c in g["cards"]}
    assert cards["i_card-skin-shro-3-016"] == {"id": "i_card-skin-shro-3-016", "card": "i_card-shro-3-016", "char": "shro", "asset": "cidol-shro-3-016",
                                               "rarity": "SSR", "name": {"ja": "みちなるひろがる", "zh": "未知万千 广阔无限"}, "arts": [0, 1, 2]}
    assert cards["i_card-skin-shro-3-020"]["skin"] == {"ja": "'25祭", "zh": "'25祭典"}
    assert cards["i_card-skin-shro-3-020"]["card"] == "i_card-shro-3-016" and cards["i_card-skin-shro-3-020"]["arts"] == [0, 1]
    assert "skin" not in cards["i_card-skin-shro-3-016"]
    assert cards["i_card-skin-shro-1-000"]["arts"] == [1]  # 只导出了特训后
    assert "i_card-skin-hski-3-001" not in cards  # 一张图都没有的不列
    assert [c["id"] for c in g["cards"]] == ["i_card-skin-shro-1-000", "i_card-skin-shro-3-016", "i_card-skin-shro-3-020"]


def test_supports_costumes_heads(world):
    m, t, img, supports = world
    g = build(m, t, img, supports)
    assert g["supports"] == [{"id": "s_card-3-0001", "rarity": "SSR", "name": {"ja": "サポ", "zh": "支援"}, "chars": ["shro", "hski"]},
                             {"id": "s_card-1-0002", "rarity": "R", "name": {"ja": "なし"}, "chars": []}]
    cos = {c["id"]: c for c in g["costumes"]}
    assert set(cos) == {"shro-cstm-0119", "shro-schl-0000"}  # 没导出图的衣装不列
    assert cos["shro-cstm-0119"] == {"id": "shro-cstm-0119", "char": "shro", "name": {"ja": "古今東西", "zh": "古今东西"},
                                     "desc": {"ja": "【光景】を入手", "zh": "获得【光景】"}, "skin": "i_card-skin-shro-3-016"}
    assert "skin" not in cos["shro-schl-0000"]
    assert [c["id"] for c in g["costumes"]] == ["shro-schl-0000", "shro-cstm-0119"]
    assert g["heads"] == [{"id": "costume_head_shro-hair-0001", "char": "shro", "name": {"ja": "いつもの髪型", "zh": "日常发型"},
                           "desc": {"ja": "最初から所持", "zh": "初始持有"}}]


@pytest.fixture
def extra_world(world):
    m, t, img, _ = world
    write(m, "MeishiBaseAsset", [
        {"id": "shro-birthday-01", "name": "メクルメ", "meishiBaseAssetType": "MeishiBaseAssetType_CommonBackground", "order": 2},
        {"id": "shro-001", "name": "マスターアチーブメント 広", "meishiBaseAssetType": "MeishiBaseAssetType_CommonBackground", "order": 1},
        {"id": "master-ranking-01-shro-01", "name": "フレーム", "meishiBaseAssetType": "MeishiBaseAssetType_Frame", "order": 3},
        {"id": "story-bg-dormitory-shroroom-00-noon", "name": "コミュ背景", "meishiBaseAssetType": "MeishiBaseAssetType_StoryBackground", "order": 4},
        {"id": "all-live-01", "name": "MOIW2025記念", "meishiBaseAssetType": "MeishiBaseAssetType_Other", "order": 5},
        {"id": "hski-birthday-01", "name": "未导出", "meishiBaseAssetType": "MeishiBaseAssetType_CommonBackground", "order": 6}])
    zh(t, "MeishiBaseAsset", [{"id": "all-live-01", "name": "MOIW2025纪念"}])
    write(m, "MeishiIllustrationAsset", [
        {"id": "badge-producerranking_001-shro_01", "type": "MeishiIllustrationType_Badge", "name": "Pランキング", "order": 1},
        {"id": "sd-shro-01", "type": "MeishiIllustrationType_Sdcharacter", "name": "SD 広", "order": 9},
        {"id": "pict-icon-0001", "type": "MeishiIllustrationType_PictoIcon", "name": "ハート", "order": 5}])
    write(m, "Item", [
        {"id": "item_commu-dearness-key-shro", "name": "広との記録の鍵", "assetId": "item_commu-dearness-key-shro", "type": "ItemType_DearnessStoryUnlock",
         "rarity": "ItemRarity_Sr", "characterId": "shro", "description": "鍵", "order": 3},
        {"id": "item_gacha-coin-continuous-001", "name": "コインA", "assetId": "item_gacha-coin-continuous-001", "type": "ItemType_GashaTicket",
         "rarity": "ItemRarity_Ssr", "characterId": "", "description": "", "order": 1},
        {"id": "item_gacha-coin-continuous-002", "name": "コインB", "assetId": "item_gacha-coin-continuous-001", "type": "ItemType_GashaTicket",
         "rarity": "ItemRarity_Ssr", "characterId": "", "description": "", "order": 2},
        {"id": "item-piece-idol_shro-1-000", "name": "広のピース", "assetId": "", "type": "ItemType_IdolCardPiece", "rarity": "ItemRarity_R",
         "characterId": "", "description": "", "order": 0}])
    zh(t, "Item", [{"id": "item_commu-dearness-key-shro", "name": "广的记录之钥", "description": "钥匙"}])
    touch(img, "meishi/shro-birthday-01.webp", "meishi/shro-001.webp", "meishi/master-ranking-01-shro-01.webp",
          "meishi/story-bg-dormitory-shroroom-00-noon.webp", "meishi/all-live-01.webp",
          "part/badge-producerranking_001-shro_01.webp", "part/sd-shro-01.webp", "part/pict-icon-0001.webp",
          "bg/dormitory-shroroom-00-noon.webp", "bg/dormitory-ttmr-hmszroom-01-night.webp", "bg/outschool-kcnahouse-kitchen-00-noon.webp",
          "bg/other-mystery-place-00-evening.webp",
          "item/item_commu-dearness-key-shro.webp", "item/item_gacha-coin-continuous-001.webp")
    return m, t, img


def test_extra_meishi_and_parts(extra_world):
    from gkbench.gallery import build_extra
    m, t, img = extra_world
    g = build_extra(m, t, img)
    assert g["format"] == "gkbench.gallery-extra.v1"
    ms = {x["id"]: x for x in g["meishi"]}
    # 名片底图：生日的单独一类、带角色；交流背景那类和剧情背景是同一张图，不在这里重复列；没导出图的不列
    assert set(ms) == {"shro-birthday-01", "shro-001", "master-ranking-01-shro-01", "all-live-01"}
    assert ms["shro-birthday-01"] == {"id": "shro-birthday-01", "kind": "birthday", "char": "shro", "name": {"ja": "メクルメ"}}
    assert ms["shro-001"]["kind"] == "common" and ms["master-ranking-01-shro-01"]["kind"] == "frame"
    assert ms["all-live-01"] == {"id": "all-live-01", "kind": "other", "name": {"ja": "MOIW2025記念", "zh": "MOIW2025纪念"}}
    assert [x["id"] for x in g["meishi"]] == ["shro-birthday-01", "shro-001", "all-live-01", "master-ranking-01-shro-01"]
    # 部件：按种类排（Q 版在前、徽章最后），同种类按 order
    assert [(x["id"], x["kind"]) for x in g["parts"]] == [("sd-shro-01", "sd"), ("pict-icon-0001", "picto"), ("badge-producerranking_001-shro_01", "badge")]
    assert g["parts"][0]["char"] == "shro" and "char" not in g["parts"][1]


def test_extra_backgrounds_and_items(extra_world):
    from gkbench.gallery import build_extra
    m, t, img = extra_world
    g = build_extra(m, t, img)
    bg = {x["id"]: x for x in g["backgrounds"]}
    # 剧情背景：地点译成中文，带角色、时段、能不能做名片底图；不认识的地点保留原文
    assert bg["dormitory-shroroom-00-noon"] == {"id": "dormitory-shroroom-00-noon", "area": "dormitory", "place": "篠泽广的房间", "time": "noon",
                                                "chars": ["shro"], "meishi": True}
    assert bg["dormitory-ttmr-hmszroom-01-night"]["chars"] == ["ttmr", "hmsz"]
    assert bg["dormitory-ttmr-hmszroom-01-night"]["variant"] == 2 and "meishi" not in bg["dormitory-ttmr-hmszroom-01-night"]
    assert bg["outschool-kcnahouse-kitchen-00-noon"]["place"] == "kcna家 · 厨房"  # 没有中文名的角色用编号
    assert bg["other-mystery-place-00-evening"]["place"] == "mystery-place" and bg["other-mystery-place-00-evening"]["time"] == "evening"
    # 道具：一个图一条（共用图的取 order 最前那个，记下另外几个名字）；没有图的（偶像的碎片）不列
    assert g["items"] == [
        {"id": "item_gacha-coin-continuous-001", "kind": "gasha", "rarity": "SSR", "name": {"ja": "コインA"}, "desc": {"ja": ""}, "also": [{"ja": "コインB"}]},
        {"id": "item_commu-dearness-key-shro", "kind": "story", "rarity": "SR", "name": {"ja": "広との記録の鍵", "zh": "广的记录之钥"},
         "desc": {"ja": "鍵", "zh": "钥匙"}, "char": "shro"}]


def test_extra_file_names_match_exactly(extra_world):
    """线上是 Linux，文件名分大小写；macOS 本机不分。主数据 assetId 偶有大写（item_memory-Inherit），
    导出的图是小写：道具按小写找图、id 也写小写；判断图在不在按文件名逐字比，本机生成也不会列出线上 404 的条目"""
    from gkbench.gallery import build_extra
    m, t, img = extra_world
    write(m, "Item", [
        {"id": "item_memory-inherit", "name": "メモリー合成チケット", "assetId": "item_memory-Inherit", "type": "ItemType_Default",
         "rarity": "ItemRarity_Ssr", "characterId": "", "description": "", "order": 1}])
    write(m, "MeishiIllustrationAsset", [
        {"id": "pict-icon-0002", "type": "MeishiIllustrationType_PictoIcon", "name": "スター", "order": 1}])
    touch(img, "item/item_memory-inherit.webp", "part/PICT-icon-0002.webp")
    g = build_extra(m, t, img)
    assert [x["id"] for x in g["items"]] == ["item_memory-inherit"]
    assert g["parts"] == []
