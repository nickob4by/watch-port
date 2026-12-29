import {readFileSync, readdirSync, statSync, writeFileSync, existsSync} from 'node:fs'
import {resolve, dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync, brotliCompressSync} from 'node:zlib'
import {execFileSync} from 'node:child_process'
import {compile} from '../tools/airweb/airweb.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const sizes = buf => ({
  raw: buf.length,
  gzip: gzipSync(buf, {level: 9}).length,
  brotli: brotliCompressSync(buf).length,
})

const addSizes = (a, b) => ({
  raw: a.raw + b.raw,
  gzip: a.gzip + b.gzip,
  brotli: a.brotli + b.brotli,
})

function median(arr) {
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

function p95(arr) {
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]
}

function sumDir(files) {
  let total = {raw: 0, gzip: 0, brotli: 0}
  let lines = 0
  for (const f of files) {
    const buf = readFileSync(f)
    total = addSizes(total, sizes(buf))
    lines += buf.toString('utf8').split(/\r?\n/).length
  }
  return {...total, lines, files: files.length}
}

// 1. Source footprint
const nextSrcFiles = readdirSync(join(root, 'app'))
  .filter(f => /\.(tsx?|css)$/.test(f))
  .map(f => join(root, 'app', f))
const nextSrc = sumDir(nextSrcFiles)
const airSrc = sumDir([join(here, 'site.airweb')])

// 2. Output payload (HTML + JS + CSS, excluding shared public/ videos/posters)
const nextHtmlPath = join(root, '.next', 'server', 'app', 'index.html')
if (!existsSync(nextHtmlPath)) {
  throw new Error('Missing .next/server/app/index.html — run npm run build first')
}
const nextHtmlBuf = readFileSync(nextHtmlPath)
const nextHtmlStr = nextHtmlBuf.toString('utf8')
const assetMatches = [...new Set([...nextHtmlStr.matchAll(/\/_next\/(static\/[^"'\\?\s]+)/g)].map(m => m[1]))]
const nextJsFiles = assetMatches.filter(a => a.endsWith('.js')).map(a => join(root, '.next', a)).filter(existsSync)
const nextCssFiles = assetMatches.filter(a => a.endsWith('.css')).map(a => join(root, '.next', a)).filter(existsSync)

const nextHtmlSize = sizes(nextHtmlBuf)
const nextJsSize = nextJsFiles.reduce((acc, f) => addSizes(acc, sizes(readFileSync(f))), {raw: 0, gzip: 0, brotli: 0})
const nextCssSize = nextCssFiles.reduce((acc, f) => addSizes(acc, sizes(readFileSync(f))), {raw: 0, gzip: 0, brotli: 0})
const nextTotal = addSizes(addSizes(nextHtmlSize, nextJsSize), nextCssSize)

const airHtmlPath = join(here, 'dist', 'index.html')
const airSource = readFileSync(join(here, 'site.airweb'), 'utf8')
const airHtmlBuf = Buffer.from(compile(airSource, {baseDir: here}))
writeFileSync(airHtmlPath, airHtmlBuf)
const airTotal = sizes(airHtmlBuf)

// 3. Build timings
const warmSamples = Array.from({length: 21}, () => {
  const t0 = performance.now()
  compile(airSource, {baseDir: here})
  return performance.now() - t0
})

const coldSamples = Array.from({length: 5}, () => {
  const t0 = performance.now()
  execFileSync(process.execPath, [join(here, 'build.mjs')], {stdio: 'ignore'})
  return performance.now() - t0
})

// 4. Dependencies
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const nextDeps = Object.keys(pkg.dependencies || {})
const nextDevDeps = Object.keys(pkg.devDependencies || {})
let nodeModulesCount = 0
try {
  for (const entry of readdirSync(join(root, 'node_modules'))) {
    if (entry.startsWith('.')) continue
    if (entry.startsWith('@')) {
      nodeModulesCount += readdirSync(join(root, 'node_modules', entry)).length
    } else {
      nodeModulesCount++
    }
  }
} catch {}

// 5. Shared media payload (informational)
const publicFiles = readdirSync(join(root, 'public'))
const mediaBytes = publicFiles.reduce((sum, f) => sum + statSync(join(root, 'public', f)).size, 0)

const pct = (before, after) => (((before - after) / before) * 100).toFixed(1) + '%'

const report = {
  timestamp: new Date().toISOString(),
  node: process.version,
  source: {
    nextjs: nextSrc,
    airweb: airSrc,
  },
  output: {
    nextjs: {
      html: nextHtmlSize,
      js: {...nextJsSize, fileCount: nextJsFiles.length},
      css: {...nextCssSize, fileCount: nextCssFiles.length},
      total: nextTotal,
      assetRequests: 1 + nextJsFiles.length + nextCssFiles.length,
    },
    airweb: {
      total: airTotal,
      assetRequests: 1,
    },
    reduction: {
      raw: pct(nextTotal.raw, airTotal.raw),
      gzip: pct(nextTotal.gzip, airTotal.gzip),
      brotli: pct(nextTotal.brotli, airTotal.brotli),
    },
  },
  compileMs: {
    airwebWarmMedian: Number(median(warmSamples).toFixed(3)),
    airwebWarmP95: Number(p95(warmSamples).toFixed(3)),
    airwebColdCliMedian: Number(median(coldSamples).toFixed(1)),
  },
  dependencies: {
    nextjsRuntimeDeps: nextDeps,
    nextjsDevDeps: nextDevDeps,
    nodeModulesPackages: nodeModulesCount,
    airwebRuntimeDeps: [],
  },
  sharedMedia: {
    fileCount: publicFiles.length,
    bytes: mediaBytes,
  },
}

const fmtKB = b => (b / 1024).toFixed(2) + ' KB'
console.log('\n=== Time Kept: Next.js (Before) vs Air Web (After) ===\n')
console.log(`Source files:     Next.js ${nextSrc.files} files (${fmtKB(nextSrc.raw)}, ${nextSrc.lines} lines) -> Air Web ${airSrc.files} file (${fmtKB(airSrc.raw)}, ${airSrc.lines} lines)`)
console.log(`App requests:     Next.js ${report.output.nextjs.assetRequests} (1 HTML + ${nextJsFiles.length} JS + ${nextCssFiles.length} CSS) -> Air Web 1 (single HTML)`)
console.log(`App payload raw:  ${fmtKB(nextTotal.raw)} -> ${fmtKB(airTotal.raw)} (${report.output.reduction.raw} smaller)`)
console.log(`  Next.js HTML:   ${fmtKB(nextHtmlSize.raw)} | gzip ${fmtKB(nextHtmlSize.gzip)} | br ${fmtKB(nextHtmlSize.brotli)}`)
console.log(`  Next.js JS:     ${fmtKB(nextJsSize.raw)} | gzip ${fmtKB(nextJsSize.gzip)} | br ${fmtKB(nextJsSize.brotli)} (${nextJsFiles.length} chunks)`)
console.log(`  Next.js CSS:    ${fmtKB(nextCssSize.raw)} | gzip ${fmtKB(nextCssSize.gzip)} | br ${fmtKB(nextCssSize.brotli)} (${nextCssFiles.length} files)`)
console.log(`App payload gzip: ${fmtKB(nextTotal.gzip)} -> ${fmtKB(airTotal.gzip)} (${report.output.reduction.gzip} smaller)`)
console.log(`App payload br:   ${fmtKB(nextTotal.brotli)} -> ${fmtKB(airTotal.brotli)} (${report.output.reduction.brotli} smaller)`)
console.log(`Air Web compile:  ${report.compileMs.airwebWarmMedian} ms warm median (p95 ${report.compileMs.airwebWarmP95} ms), ${report.compileMs.airwebColdCliMedian} ms cold CLI`)
console.log(`Runtime deps:     ${nextDeps.length} (${nextDeps.join(', ')}) [${nodeModulesCount} pkgs in node_modules] -> 0`)
console.log(`Shared media:     ${publicFiles.length} files (${(mediaBytes / 1024 / 1024).toFixed(2)} MB, unchanged)\n`)

writeFileSync(join(here, 'bench-results.json'), JSON.stringify(report, null, 2) + '\n')
console.log('Saved airweb/bench-results.json')
