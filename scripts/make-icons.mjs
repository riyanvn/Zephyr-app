// Builds the Zypher logo, app icons and favicon from the bird illustration.
// Run `node scripts/make-icons.mjs` after changing the image; commit the files
// it writes in public/.
import { mkdir, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const SOURCE = 'docs/superpowers/assets/zypher-logo.jpg'
const WHITE = '#FFFFFF'

// The photo's paper is a very light grey; lift it to pure white so the square
// around the bird has no visible edge, then cut the empty margin.
const bird = await sharp(SOURCE).linear(1.016, 0).toBuffer()
const trimmed = await sharp(bird).trim({ background: WHITE, threshold: 12 }).png().toBuffer()

/** A white square of `size` with the bird centred, taking `scale` of the width. */
async function icon(size, scale) {
  const inner = Math.round(size * scale)
  const fitted = await sharp(trimmed)
    .resize(inner, inner, { fit: 'contain', background: WHITE })
    .toBuffer()
  return sharp({ create: { width: size, height: size, channels: 3, background: WHITE } })
    .composite([{ input: fitted }])
    .png({ compressionLevel: 9 })
    .toBuffer()
}

await mkdir('public/icons', { recursive: true })
// Shown at 32px in the header; 96px is sharp at 3x.
await writeFile('public/logo.png', await icon(96, 0.92))
// Shown large on the log in and sign up pages.
await writeFile('public/logo-large.webp', await sharp(await icon(640, 0.98)).webp({ quality: 90 }).toBuffer())
await writeFile('public/favicon.png', await icon(64, 0.98))
await writeFile('public/icons/icon-192.png', await icon(192, 0.88))
await writeFile('public/icons/icon-512.png', await icon(512, 0.88))
// Android may crop a maskable icon to a circle: keep beak and tail well inside.
await writeFile('public/icons/maskable-512.png', await icon(512, 0.62))
await writeFile('public/icons/apple-touch-icon.png', await icon(180, 0.86))
console.log('icons written')
