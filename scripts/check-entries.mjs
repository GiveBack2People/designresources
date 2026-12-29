// Checks the resources a change adds to docs/*.md against the rules in CONTRIBUTING.md:
// no duplicates, tracking codes, search links or paid-only entries.
// Entries that were already there are left alone.
//
// Usage: node scripts/check-entries.mjs [baseRef]   (default: origin/main)
// Exits 1 if an added entry breaks a rule.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const base = process.argv[2] ?? 'origin/main'

const NOT_RESOURCES = new Set(['index.md', 'contributing.md', 'credits.md', 'sources.md'])
// Highlights pages: they repeat entries from the category pages on purpose.
const HIGHLIGHTS = new Set(['top-hubs.md', 'marketplaces.md'])

const TRACKING = /^(utm_\w+|igshid|igsh|fbclid|gclid|msclkid|srsltid|mc_[ce]id|_ga|_gl|tracking_source|ref|ref_|ref_src|referrer|referral\w*|refcode|aff|aff_?id|affiliate\w*|via|pli)$/i
const SEARCH_KEY = /^(q|s|query|search\w*|keywords?|term)$/i
const SEARCH_ENGINE = /^((www\.)?(google|bing|yandex)\.[a-z.]+|(www\.)?duckduckgo\.com|search\.yahoo\.com)$/i
const PAID = /\bnot free\b|\bpaid\b|\bpremium\b|\bsubscription\b|\bpurchase\b|\bbuy\b|[$€£]\s?[1-9]/i
const HAS_FREE = /\b(free|freemium|freebies?|open[- ]source)\b/i

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

function soundsPaidOnly(text) {
  return PAID.test(text) && !HAS_FREE.test(text.replace(/\bnot free\b/gi, ''))
}

function isTracking(key, value, host) {
  if (TRACKING.test(key)) return true
  if (key === 'si') return /(^|\.)(youtube\.com|youtu\.be|spotify\.com)$/.test(host)
  if (key === 'tag') return /(^|\.)amazon\./.test(host)
  return key === 's' && value === '09' // added by Twitter share links
}

function trackingKeys(url) {
  return [...url.searchParams].filter(([key, value]) => isTracking(key, value, url.hostname)).map(([key]) => key)
}

function isSearch(url) {
  if (SEARCH_ENGINE.test(url.hostname) && url.pathname.startsWith('/search')) return true
  if ([...url.searchParams].some(([key, value]) => SEARCH_KEY.test(key) && value && value !== '09')) return true
  if (/(^|\.)unsplash\.com$/.test(url.hostname) && /\/s\//.test(url.pathname)) return true
  return /\/search\/[^/]/i.test(url.pathname) || (/\/search\/?$/i.test(url.pathname) && url.search.length > 1)
}

// Two links are the same resource if only the protocol, "www.", tracking codes,
// letter case or a trailing slash differ.
function keyOf(url) {
  const copy = new URL(url)
  for (const key of trackingKeys(copy)) copy.searchParams.delete(key)
  const route = /^#!?\//.test(copy.hash) ? copy.hash : ''
  return `${copy.hostname.replace(/^www\./, '')}${copy.pathname.replace(/\/+$/, '')}${copy.search}${route}`.toLowerCase()
}

function parse(page, text) {
  const lines = text.split(/\r?\n/)
  return lines.map((line, i) => {
    const isRow = /^\s*\|/.test(line)
    const isHeader = isRow && /^\s*\|[\s:|-]+$/.test(lines[i + 1] ?? '')
    const isDivider = isRow && /^\s*\|[\s:|-]+$/.test(line)
    const links = [...line.matchAll(/\]\(\s*<?(https?:\/\/(?:[^()\s>]|\([^()\s]*\))+)/gi)].flatMap(([, raw]) => {
      try {
        const url = new URL(raw)
        return [{ raw, url, key: keyOf(url) }]
      } catch {
        return []
      }
    })
    return { page, number: i + 1, line, links, isEntry: isRow && !isHeader && !isDivider }
  })
}

const isPage = name => name.endsWith('.md') && !NOT_RESOURCES.has(name)

function countBy(items) {
  const counts = new Map()
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1)
  return counts
}

const now = fs.readdirSync('docs').filter(isPage).flatMap(name => parse(name, fs.readFileSync(`docs/${name}`, 'utf8')))
const before = git('ls-tree', '--name-only', base, 'docs/')
  .split('\n').map(file => file.replace('docs/', '')).filter(isPage)
  .flatMap(name => parse(name, git('show', `${base}:docs/${name}`)))

const oldLines = countBy(before.map(({ page, line }) => `${page}\n${line}`))
const oldUrls = new Set(before.flatMap(({ links }) => links.map(link => link.raw)))
const oldKeys = countBy(before.flatMap(({ links }) => links.map(link => link.key)))
const newKeys = countBy(now.flatMap(({ links }) => links.map(link => link.key)))

const added = now.filter(({ page, line }) => {
  const id = `${page}\n${line}`
  const left = oldLines.get(id) ?? 0
  if (left > 0) oldLines.set(id, left - 1)
  return left === 0
})

const problems = []
let checked = 0

for (const entry of added) {
  const { page, number, line, links, isEntry } = entry
  const report = message => problems.push({ page, number, message })

  if (isEntry && !/^\s*\|\s*\[[^\]]+\]\(\s*https?:\/\/[^\s]+\)\s*\|\s*[^\s|]/i.test(line)) {
    report('Use the table format: | [Name](https://example.com) | Description |')
    continue
  }
  if (links.length) checked++

  for (const { raw, url, key } of links) {
    const duplicate = newKeys.get(key) > (oldKeys.get(key) ?? 0) && now.find(other =>
      other !== entry &&
      other.links.some(link => link.key === key) &&
      (other.page === page || (!HIGHLIGHTS.has(page) && !HIGHLIGHTS.has(other.page))))
    if (duplicate) report(`Duplicate: this resource is already listed in docs/${duplicate.page}, line ${duplicate.number}.`)

    if (oldUrls.has(raw)) continue

    if (url.protocol !== 'https:') report('Use an https:// link.')

    const tracking = trackingKeys(url)
    if (tracking.length) {
      const clean = new URL(url)
      for (const name of tracking) clean.searchParams.delete(name)
      report(`Tracking code (${tracking.join(', ')}): use ${clean} instead.`)
    }
    if (isSearch(url)) report('Search link: link to the main page of the site, not to search results.')
    if (page !== 'marketplaces.md' && soundsPaidOnly(line)) {
      report('Looks paid-only: say what is free in the description, or read the Creative Marketplaces rule in CONTRIBUTING.md.')
    }
  }
}

if (process.env.GITHUB_ACTIONS) {
  // Contributors control this text, so escape what GitHub would read as a command.
  const escape = text => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
  const property = text => escape(text).replace(/:/g, '%3A').replace(/,/g, '%2C')
  for (const { page, number, message } of problems) {
    console.log(`::error file=${property(`docs/${page}`)},line=${number}::${escape(message)}`)
  }
} else {
  for (const { page, number, message } of problems) console.log(`docs/${page}:${number}  ${message}`)
}

console.log(`Checked ${checked} added or changed entries: ${problems.length} problem${problems.length === 1 ? '' : 's'}.`)
if (process.env.GITHUB_STEP_SUMMARY && problems.length) {
  const rows = problems.map(({ page, number, message }) => `- \`docs/${page}:${number}\` \`${message.replace(/[`\s]+/g, ' ')}\``)
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Entries to fix (${problems.length})\n\n${rows.join('\n')}\n`)
}
process.exitCode = problems.length ? 1 : 0
