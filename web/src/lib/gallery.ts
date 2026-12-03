/** 美术资源（gkbench.gallery.v1）：gkbench/gallery.py 生成，GET api/site/gallery。
 * 图在 sprites/gallery/ 下，由 gkmas-assets/tools/export_gallery.py 从游戏资源导出 */
import { BASE } from './api'
import type { Bi } from './site'

/** icon：游戏自带的圆形头像（脸居中、带角色色的圈） */
export type GalleryChar = { id: string; name: Bi; stand: boolean; bustup: boolean; icon?: boolean }
/** 一套卡面：偶像卡本身的，或挂在某张偶像卡下的「光景」换装卡面（skin 是换装名）。arts：0 特训前、1 特训后、2 第三张 */
export type GalleryCard = { id: string; card: string; char: string; asset: string; rarity: string; name: Bi; skin?: Bi; arts: number[] }
export type GallerySupport = { id: string; rarity: string; name: Bi; chars: string[] }
/** 衣装、发型：desc 是怎么拿到；skin 是这套衣装来自哪套卡面（GalleryCard.id） */
export type GalleryOutfit = { id: string; char: string; name: Bi; desc: Bi; skin?: string }
export type Gallery = {
  format: string
  source?: { commit?: string; master_date?: string; built?: string }
  characters: GalleryChar[]
  cards: GalleryCard[]
  supports: GallerySupport[]
  costumes: GalleryOutfit[]
  heads: GalleryOutfit[]
}

const G = `${BASE}sprites/gallery/`
/** 图重新导出后改这个：sprites/ 浏览器缓存 7 天，换了版本号才会重新下载（11-19 卡面改回 9:16 / 16:9） */
const V = '?v=2'
export const standUrl = (c: string) => `${G}chr/${c}-full.webp${V}`
export const bustupUrl = (c: string) => `${G}chr/${c}-bustup.webp${V}`
export const iconUrl = (c: string) => `${G}chr/${c}-icon.webp${V}`
export const cardArtUrl = (asset: string, v: number, thumb = false) => `${G}card/${asset}_${v}${thumb ? '-t' : ''}.webp${V}`
export const supportArtUrl = (id: string, thumb = false) => `${G}support/${id}${thumb ? '-t' : ''}.webp${V}`
export const costumeUrl = (id: string) => `${G}cos/${id}.webp${V}`
export const headUrl = (id: string) => `${G}head/${id}.webp${V}`

export const ART_LABEL: Record<number, string> = { 0: '特训前', 1: '特训后', 2: '第三张' }

/** 美术资源的另外几类（gkbench.gallery-extra.v1）：gkbench/gallery.py --extra-out 生成，GET api/site/gallery-extra，切到这几类时才加载。
 * 名片底图 kind：birthday 生日、common 通常背景（Master 成就等）、frame 框（透明叠层）、other 活动纪念；交流背景那类就是剧情背景，在 backgrounds 里标 meishi */
export type MeishiKind = 'birthday' | 'common' | 'frame' | 'other'
export type GalleryMeishi = { id: string; kind: MeishiKind; char?: string; name: Bi }
/** 名片部件：sd Q 版小人、idol 偶像、sign 签名、logo 标志、picto 图标、other 其他、badge P 排名徽章 */
export type PartKind = 'sd' | 'idol' | 'sign' | 'logo' | 'picto' | 'other' | 'badge'
export type GalleryPart = { id: string; kind: PartKind; char?: string; name: Bi }
/** 剧情背景：area 区域；place 地点（中文，没有对应的保留资源名）；time noon / evening / night…；variant 同地点第几版（1 不写）；meishi 也能做名片底图 */
export type BgArea = 'dormitory' | 'school' | 'outschool' | 'hall' | 'other'
export type GalleryBg = { id: string; area: BgArea; place: string; time: string; variant?: number; chars?: string[]; meishi?: boolean }
/** 道具：grow 养成、gasha 扭蛋券与硬币、event 活动道具、story 剧情钥匙；also 共用这张图的其他道具名 */
export type ItemKind = 'grow' | 'gasha' | 'event' | 'story'
export type GalleryItem = { id: string; kind: ItemKind; rarity: string; name: Bi; desc: Bi; char?: string; also?: Bi[] }
export type GalleryExtraData = {
  format: string
  source?: { commit?: string; master_date?: string; built?: string }
  meishi: GalleryMeishi[]
  parts: GalleryPart[]
  backgrounds: GalleryBg[]
  items: GalleryItem[]
}

export const meishiUrl = (id: string, thumb = false) => `${G}meishi/${id}${thumb ? '-t' : ''}.webp${V}`
export const partUrl = (id: string) => `${G}part/${id}.webp${V}`
export const bgUrl = (id: string, thumb = false) => `${G}bg/${id}${thumb ? '-t' : ''}.webp${V}`
export const itemUrl = (id: string) => `${G}item/${id}.webp${V}`
