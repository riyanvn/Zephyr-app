// Draws the Zephyr app icons. Run `node scripts/make-icons.mjs` after changing
// the colour or the drawing; commit the files it writes in public/.
import { mkdir, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const FOREST = '#1B4332' // same as theme_color in vite.config.ts
const LINEN = '#FBF9F4'
const HARVEST_GOLD = '#E9C46A'

// Botanical leaf + gentle breeze arc drawn on a 512 grid, kept inside the
// middle 60% safe zone so Android can crop the maskable icon cleanly.
const emblem = `
  <path d="M162 322c4-112 72-180 184-188-8 106-66 172-162 178" fill="${LINEN}"/>
  <path d="M158 338c38-58 92-104 156-132" fill="none" stroke="${FOREST}" stroke-width="18" stroke-linecap="round"/>
  <path d="M148 360c44 16 116 12 184-26" fill="none" stroke="${HARVEST_GOLD}" stroke-width="20" stroke-linecap="round"/>
`

const full = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${FOREST}"/>${emblem}</svg>`

// Browser-tab icon: the same drawing with rounded corners.
const rounded = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="${FOREST}"/>${emblem}</svg>`

const png = (size) => sharp(Buffer.from(full)).resize(size, size).png().toBuffer()

await mkdir('public/icons', { recursive: true })
await writeFile('public/icons/icon-192.png', await png(192))
await writeFile('public/icons/icon-512.png', await png(512))
await writeFile('public/icons/maskable-512.png', await png(512))
await writeFile('public/icons/apple-touch-icon.png', await png(180))
await writeFile('public/favicon.svg', rounded)
console.log('icons written')
