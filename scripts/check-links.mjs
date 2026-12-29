// Checks every external link in docs/*.md and writes a Markdown report.
// Finds dead links, and domains that were taken over (gambling, parked, for sale),
// which a status-code check alone reports as healthy.
//
// Usage: node scripts/check-links.mjs [docsDir] [reportFile]
// Also writes [reportFile].issue.md, shortened to fit in a GitHub issue.
// Exits non-zero only if the check itself could not run properly.

import fs from 'node:fs'
import path from 'node:path'

const docsDir = process.argv[2] ?? 'docs'
const reportFile = process.argv[3] ?? 'link-report.md'

const HOSTS_AT_ONCE = 80
const PER_HOST = 3
const TIMEOUT_MS = 10_000
const MAX_BYTES = 100_000
const MAX_REPORT_CHARS = 60_000 // GitHub issue bodies are capped at 65,536

const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
  'accept-language': 'en'
}

// Matched against the page title and description only: many legitimate projects
// have gambling sponsors in their footer.
const SPAM_TEXT = /casino|казино|カジノ|sòng bạc|cá cược|togel|\bgacor\b|slot online|online slots?|\bpokies\b|sportsbook|sports betting|1xbet|\bjudi\b|bandar (link|judi|togel)|link slot|slot (resmi|gacor)|\bslot88\b|buy this (expired )?domain|domain (name |\S+\.\w+ )?is for sale|is for sale on (spaceship|porkbun|dan\.com|sedo)|domain default page|most relevant links on all topics/i
const SPAM_HOST = /casino|togel|(^|\.)ww\d+\.|(^|\.)(expireddomains|hugedomains|sedo|sedoparking|dan|afternic|domyassignments)\.com$/i

function collectLinks() {
  const links = new Map()
  for (const file of fs.readdirSync(docsDir).filter(f => f.endsWith('.md')).sort()) {
    fs.readFileSync(path.join(docsDir, file), 'utf8').split('\n').forEach((line, i) => {
      for (const [, url] of line.matchAll(/\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)/g)) {
        if (!links.has(url)) links.set(url, [])
        links.get(url).push(`${file}:${i + 1}`)
      }
    })
  }
  return links
}

async function readStart(res) {
  if (!res.body || !/html/i.test(res.headers.get('content-type') ?? '')) {
    await res.body?.cancel()
    return ''
  }
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  for await (const chunk of res.body) {
    text += decoder.decode(chunk, { stream: true })
    bytes += chunk.length
    if (bytes >= MAX_BYTES) break
  }
  return text
}

function titleAndDescription(html) {
  const title = html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? ''
  const tag = html.match(/<meta[^>]*name=["']?description["']?[^>]*>/i)?.[0] ?? ''
  const description = tag.match(/content=(["'])(.*?)\1/is)?.[2] ?? ''
  return { title: title.trim(), text: `${title} ${description}` }
}

const hostOf = url => new URL(url).hostname.replace(/^www\./, '')
// "savee.it" and "savee.com" share a name, so that move is not worth a review.
const nameOf = host => host.split('.').slice(-2)[0]

async function attempt(url) {
  const res = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) })
  const finalUrl = res.url || url
  const { title, text } = titleAndDescription(await readStart(res).catch(() => ''))
  const from = hostOf(url)
  const to = hostOf(finalUrl)

  if ((from !== to && SPAM_HOST.test(new URL(finalUrl).hostname)) || SPAM_TEXT.test(text)) {
    return { kind: 'hijacked', detail: `${to}: ${title}` }
  }
  if (res.status === 404 || res.status === 410) return { kind: 'dead', detail: `HTTP ${res.status}` }
  if (res.status >= 500) return { kind: 'unreachable', detail: `HTTP ${res.status}` }
  if (res.status >= 400) return { kind: 'blocked', detail: `HTTP ${res.status}` }
  if (nameOf(from) !== nameOf(to)) return { kind: 'moved', detail: to }
  return { kind: 'ok' }
}

async function check(url) {
  let result
  for (let tries = 0; tries < 2; tries++) {
    try {
      result = await attempt(url)
    } catch (err) {
      const code = err.cause?.code ?? err.name
      result = { kind: code === 'ENOTFOUND' ? 'dead' : 'unreachable', detail: code === 'ENOTFOUND' ? 'domain not found' : code }
    }
    if (result.kind !== 'unreachable' && result.detail !== 'domain not found') break
  }
  return result
}

async function runPool(items, size, worker) {
  const queue = [...items]
  await Promise.all(Array.from({ length: size }, async () => {
    while (queue.length) await worker(queue.shift())
  }))
}

// Page titles come from untrusted sites. A code span keeps them from
// mentioning people or injecting Markdown into the issue.
const code = text => `\`${text.replace(/[`\s]+/g, ' ').trim().slice(0, 120)}\``

function buildReport(results, links) {
  const of = kind => results.filter(r => r.kind === kind)
  const list = kind => of(kind)
    .map(r => `- [ ] ${code(links.get(r.url).join(', '))} <${r.url}> → ${code(r.detail)}`)
    .join('\n')
  const folded = (summary, kind) => of(kind).length
    ? `<details><summary>${summary} (${of(kind).length})</summary>\n\n${list(kind)}\n\n</details>\n`
    : ''

  return [
    `Checked **${results.length}** links on ${new Date().toISOString().slice(0, 10)}. ${of('blocked').length} sites refused automated checks and are not listed.\n`,
    `## Possibly hijacked (${of('hijacked').length})\n\nThese pages look like gambling, spam or a parked domain. Remove these first.\n\n${list('hijacked') || 'None found.'}\n`,
    `## Dead (${of('dead').length})\n\n${list('dead') || 'None found.'}\n`,
    folded('Redirects to a different domain: check it is still the same resource', 'moved'),
    folded('Could not be reached: may be temporary', 'unreachable')
  ].filter(Boolean).join('\n')
}

function shorten(report) {
  if (report.length <= MAX_REPORT_CHARS) return report
  const cut = report.slice(0, report.lastIndexOf('\n', MAX_REPORT_CHARS))
  const open = cut.split('<details>').length > cut.split('</details>').length
  return `${cut}\n${open ? '\n</details>\n' : ''}\n_Report shortened. The full version is in the summary of the latest workflow run._\n`
}

const links = collectLinks()
if (links.size === 0) {
  console.error(`No links found in ${docsDir}.`)
  process.exit(1)
}

const byHost = new Map()
for (const url of links.keys()) {
  const host = hostOf(url)
  if (!byHost.has(host)) byHost.set(host, [])
  byHost.get(host).push(url)
}

const results = []
await runPool(byHost.values(), HOSTS_AT_ONCE, urls =>
  runPool(urls, PER_HOST, async url => results.push({ url, ...(await check(url)) })))
results.sort((a, b) => links.get(a.url)[0].localeCompare(links.get(b.url)[0], 'en', { numeric: true }))

const counts = {}
for (const { kind } of results) counts[kind] = (counts[kind] ?? 0) + 1
console.log(`Checked ${results.length} links:`, counts)

// If most links fail, the network is the problem, not the links.
const failed = (counts.dead ?? 0) + (counts.unreachable ?? 0)
if (results.length > 50 && failed > results.length / 2) {
  console.error('More than half of all links failed. Not writing a report.')
  process.exit(1)
}

const report = buildReport(results, links)
fs.writeFileSync(reportFile, report)
fs.writeFileSync(reportFile.replace(/\.md$/, '.issue.md'), shorten(report))
const problems = (counts.hijacked ?? 0) + (counts.dead ?? 0)
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `problems=${problems}\n`)
process.exit(0) // do not wait for idle keep-alive connections
