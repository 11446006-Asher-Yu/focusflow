import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PORTRAIT_ATLASES } from './dialoguePortraits.js'

test('all dialogue poses have native high-resolution artwork with transparency', () => {
  for (const [actor, portrait] of Object.entries(PORTRAIT_ATLASES)) {
    for (const pose of Object.keys(portrait.frames)) {
      const key = `${actor}-${pose}`
      const asset = readFileSync(new URL(`./dialogue-art/closeups/${key}.webp`, import.meta.url))
      assert.equal(asset.toString('ascii', 8, 16), 'WEBPVP8L', key)
      const metadata = asset.readUInt32LE(21)
      const width = (metadata & 0x3fff) + 1
      const height = ((metadata >>> 14) & 0x3fff) + 1
      assert.ok(width >= 1024 && height >= 1500, `${key} is only ${width}×${height}`)
      assert.equal((metadata >>> 28) & 1, 1, `${key} needs its transparent background`)
    }
  }
})
