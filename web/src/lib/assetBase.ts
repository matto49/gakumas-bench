/** 静态图（sprites/ 及 gallery 各类）的根地址，结尾带 /。
 * 构建时配了 VITE_SPRITES_BASE（线上 https://assets.gakumas.wiki/sprites/，Cloudflare R2，见 docs/operations.md）就走它；
 * 没配（本地开发、回滚）走同源 <base>sprites/，由 server 的 /sprites/ 路由出图。 */
export const spritesBase = (env: string | undefined, base: string): string => {
  const v = env?.trim()
  return v ? v.replace(/\/*$/, '/') : `${base}sprites/`
}
