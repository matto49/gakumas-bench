// 静态图根地址（src/lib/assetBase.ts）：构建时配了 VITE_SPRITES_BASE 就走它（Cloudflare R2），没配走同源 sprites/。
// 跑法：cd web && pnpm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spritesBase } from '../src/lib/assetBase.ts'

test('没配 VITE_SPRITES_BASE 时走同源 sprites/（本地开发、回滚）', () => {
  assert.equal(spritesBase(undefined, '/'), '/sprites/')
  assert.equal(spritesBase('', '/'), '/sprites/')
  assert.equal(spritesBase('  ', '/sub/'), '/sub/sprites/')
})

test('配了就用它，结尾补且只补一个斜杠', () => {
  assert.equal(spritesBase('https://assets.gakumas.wiki/sprites/', '/'), 'https://assets.gakumas.wiki/sprites/')
  assert.equal(spritesBase('https://assets.gakumas.wiki/sprites', '/'), 'https://assets.gakumas.wiki/sprites/')
  assert.equal(spritesBase(' https://assets.gakumas.wiki/sprites// ', '/'), 'https://assets.gakumas.wiki/sprites/')
})
