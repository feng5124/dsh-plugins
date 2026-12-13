/**
 * Release guard: the files that ship with this package must not carry personal
 * data (a real mailbox, a real home directory, or a machine-specific path).
 *
 * Why this exists: an earlier release shipped the author's own allowlist
 * address and a drive-letter path, so every install inherited them. The check
 * is deliberately generic — it holds no personal value of its own, so the
 * script can be published alongside the package it guards.
 *
 * Run: node scripts/check-release.mjs   （在包根目录；`prepublishOnly` 也会跑）
 */
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Resolve against the package root, not the caller's cwd: `prepublishOnly` runs
// from the package directory but a manual run may not.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const files = pkg.files ?? []

/**
 * Values that are legitimate in a published package: documentation
 * placeholders, RFC 2606 reserved domains, and public mail-provider hostnames.
 */
const allowedAddresses = [
  /@example\.(com|org|net)$/i,
  /@(?:x|a|b|c)\.com$/i,
  /@smart-mail\.test$/i,
  /@(?:evil|trusted)\.(?:com|example)$/i,
  /@company\.com$/i, // the panel's placeholder textarea example
  /@trusted-domain\.com$/i,
  /^(?:imap|smtp|pop)\.(?:qq|163|126|gmail|office365)\.com$/i,
  // A placeholder NAME at a big provider is still a placeholder; a mailbox is
  // a real-looking local part, so nothing else is allowed there.
  /^(?:user|me|someone|you|abc|test|nobody)@(?:qq|163|126|gmail|outlook)\.com$/i,
]

/**
 * Reviewed example paths used in documentation and UI hints. Each one is a
 * made-up location, never a directory that exists on the maintainer's machine.
 * Matched on whole path segments so `E:\work\inbox-private` is still a finding.
 */
const allowedPaths = [
  'D:\\my project',
  'D:\\示例工作区',
  'E:\\...',
  'E:\\work\\inbox',
  'E:\\示例工作区',
  'E:/x',
]

/** A hit is allowed when it is exactly a reviewed example, one of its
 * sub-paths, or the example cut short at a space (the matcher stops at
 * whitespace, so `D:\my project` arrives as `D:\my`). Prefix-only matches such
 * as `E:\work\inbox-private` are still findings. */
const isAllowedPath = (value) => {
  const single = value.replace(/\\{2}/g, '\\')
  return allowedPaths.some((sample) =>
    single === sample
    || single.startsWith(`${sample}\\`)
    || single.startsWith(`${sample}/`)
    || sample.startsWith(`${single} `),
  )
}

/**
 * Standalone integer ranges that are never a QQ number or a mobile number: the
 * byte/time constants this package uses in config and code.
 */
const allowedNumbers = new Set([
  '12000', '30000', '60000', '65536', '1048576', '2097152', '12345',
])

/** The guard itself carries the allow-list literals above; scanning it is noise. */
const SELF = path.join('scripts', 'check-release.mjs')

const rules = [
  // A real-looking mailbox anywhere other than the allowed placeholders.
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi, why: 'email address', allow: allowedAddresses },
  // A China mainland mobile number standing on its own.
  { re: /(?<!\d)1[3-9]\d{9}(?!\d)/g, why: 'phone number' },
  // A bare 5–10 digit number: the shape of a QQ number, an account id, or a
  // session counter. Constants the package legitimately uses are exempted.
  // Matched with the dot/path guards so version numbers and ports stay out.
  { re: /(?<![\d.])[1-9]\d{4,9}(?![\d.])/g, why: 'bare numeric id', allowNumber: true },
  // A DSH session or account id copied from a real profile.
  { re: /\bsession-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, why: 'real session id', allow: [/session-00000000-/i] },
  { re: /\bacct-[a-z0-9]{6,}-[a-z0-9]{3,}\b/g, why: 'real account id' },
  // A drive-letter absolute path. Uppercase drive + a separator, and not the
  // tail of a URL or a regex literal (`http://`, `e:\s` never match).
  { re: /(?<![A-Za-z0-9+.:/\\])[A-Z]:[\\/]{1,2}[^\s'"`)\]}]*/g, why: 'absolute path', allowPath: true },
  // A home directory on any platform.
  { re: /(?<![\w./])\/(?:home|Users)\/[A-Za-z0-9._-]+\//g, why: 'home directory' },
  // Credential-shaped material.
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, why: 'github token' },
  { re: /\bnpm_[A-Za-z0-9]{30,}\b/g, why: 'npm token' },
  { re: /\bsk-[A-Za-z0-9_-]{20,}\b/g, why: 'api key' },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, why: 'private key' },
]

const allowedBy = (rule, value) => {
  if (rule.allowPath === true) return isAllowedPath(value)
  if (rule.allowNumber === true) return allowedNumbers.has(value)
  return rule.allow?.some((pattern) => pattern.test(value)) === true
}

const violations = []
const targets = [...new Set(files.flatMap((pattern) => globSync(pattern, { cwd: ROOT })))]
for (const file of targets) {
  if (file === SELF) continue
  let text
  try { text = readFileSync(path.join(ROOT, file), 'utf8') } catch { continue } // 二进制（图标）跳过
  for (const rule of rules) {
    for (const match of text.matchAll(new RegExp(rule.re.source, rule.re.flags))) {
      const value = match[0].trim()
      if (allowedBy(rule, value)) continue
      violations.push(`${file}: ${rule.why} → ${value.slice(0, 80)}`)
    }
  }
}

if (violations.length > 0) {
  console.error('RELEASE BLOCKED — personal data in publishable files:')
  for (const violation of [...new Set(violations)]) console.error(`  - ${violation}`)
  process.exit(1)
}
console.log(`release check OK (${targets.length} files scanned over ${files.length} patterns)`)
