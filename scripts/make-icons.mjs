// Draws the app icons. Run `node scripts/make-icons.mjs` after changing the
// colour or the drawing; commit the files it writes in public/.
import { mkdir, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const GREEN = '#065f46' // same as theme_color in vite.config.ts
const WHITE = '#ffffff'

// A shopping bag, drawn on a 512 grid. The bag stays inside the middle 60%
// so Android can crop the maskable icon to any shape without cutting it.
const bag = `
  <path d="M176 208h160l16 176a16 16 0 0 1-16 17H176a16 16 0 0 1-16-17z" fill="${WHITE}"/>
  <path d="M208 224v-24a48 48 0 0 1 96 0v24" fill="none" stroke="${WHITE}" stroke-width="22" stroke-linecap="round"/>
`

const full = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${GREEN}"/>${bag}</svg>`

// Browser-tab icon: the same drawing with rounded corners.
const rounded = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="${GREEN}"/>${bag}</svg>`

const png = (size) => sharp(Buffer.from(full)).resize(size, size).png().toBuffer()

await mkdir('public/icons', { recursive: true })
await writeFile('public/icons/icon-192.png', await png(192))
await writeFile('public/icons/icon-512.png', await png(512))
await writeFile('public/icons/maskable-512.png', await png(512))
await writeFile('public/icons/apple-touch-icon.png', await png(180))
await writeFile('public/favicon.svg', rounded)
console.log('icons written')
