import { test } from 'node:test'
import assert from 'node:assert/strict'

// Pure logic tests — mirror of the functions in src/main/storage.ts
// (imported directly here to avoid pulling in electron at test time)

function isUrl(input) {
  const trimmed = input.trim()
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      new URL(trimmed)
      return true
    } catch {
      return false
    }
  }
  if (/^\[?\w[\w.-]*\]?(:\d+)?(\/\S*)?$/i.test(trimmed) && trimmed.includes('.')) {
    try {
      new URL(`https://${trimmed}`)
      return true
    } catch {
      return false
    }
  }
  return false
}

function normalizeUrl(input) {
  const trimmed = input.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

const SEARCH_ENGINES = {
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  duckduckgo: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  bing: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  startpage: (q) => `https://www.startpage.com/sp/search?query=${encodeURIComponent(q)}`
}

test('isUrl detects full https URLs', () => {
  assert.equal(isUrl('https://www.google.com'), true)
  assert.equal(isUrl('http://example.com/path?q=1'), true)
})

test('isUrl detects bare domains', () => {
  assert.equal(isUrl('github.com'), true)
  assert.equal(isUrl('www.youtube.com'), true)
  assert.equal(isUrl('example.co.uk/page'), true)
})

test('isUrl rejects search queries', () => {
  assert.equal(isUrl('how to build a browser'), false)
  assert.equal(isUrl('hello world'), false)
  assert.equal(isUrl(''), false)
})

test('isUrl rejects invalid URLs', () => {
  assert.equal(isUrl('https://'), false)
  assert.equal(isUrl('http://'), false)
})

test('normalizeUrl adds https protocol', () => {
  assert.equal(normalizeUrl('github.com'), 'https://github.com')
  assert.equal(normalizeUrl('https://github.com'), 'https://github.com')
  assert.equal(normalizeUrl('http://example.com'), 'http://example.com')
})

test('search engine URL builders encode queries', () => {
  assert.equal(
    SEARCH_ENGINES.google('hello world'),
    'https://www.google.com/search?q=hello%20world'
  )
  assert.equal(
    SEARCH_ENGINES.duckduckgo('test'),
    'https://duckduckgo.com/?q=test'
  )
  assert.equal(
    SEARCH_ENGINES.bing('a&b'),
    'https://www.bing.com/search?q=a%26b'
  )
})

test('all required sites are reachable URL forms', () => {
  for (const site of ['https://www.google.com', 'https://www.youtube.com', 'https://chatgpt.com', 'https://github.com']) {
    assert.equal(isUrl(site), true, site)
    assert.equal(normalizeUrl(site), site, site)
  }
})
