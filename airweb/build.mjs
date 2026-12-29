import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {compile, syncAssets} from '../tools/airweb/airweb.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const publicDir = resolve(root, 'public')
const srcPath = resolve(here, 'site.airweb')
const outDir = resolve(here, 'dist')
const outPath = resolve(outDir, 'index.html')

mkdirSync(outDir, {recursive: true})
const t0 = performance.now()
const source = readFileSync(srcPath, 'utf8')
const html = compile(source, {baseDir: here, relativeAssets: true})
writeFileSync(outPath, html)
const elapsed = performance.now() - t0
const synced = syncAssets(publicDir, outDir)

console.log(`Built ${outPath} (${Buffer.byteLength(html)} bytes) in ${elapsed.toFixed(2)} ms${synced ? ` (synced ${synced} media files)` : ''}`)
