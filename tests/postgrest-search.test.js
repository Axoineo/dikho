import assert from 'node:assert/strict'
import { test } from 'node:test'
import { containsAny, escapeLike } from '../src/lib/postgrestSearch.js'

test('search text is quoted, so brackets and commas stay part of it', () => {
  assert.equal(containsAny(['company_name', 'email'], 'Kite (Surat), LLP'), 'company_name.ilike."%Kite (Surat), LLP%",email.ilike."%Kite (Surat), LLP%"')
})

test('LIKE wildcards, quotes and backslashes are only characters', () => {
  assert.equal(escapeLike('50%_a\\b'), '50\\%\\_a\\\\b')
  // Escaped once for LIKE, then once more for the quotes around it.
  assert.equal(containsAny(['n'], '50%'), 'n.ilike."%50\\\\%%"')
  assert.equal(containsAny(['n'], 'a"b'), 'n.ilike."%a\\"b%"')
  assert.equal(containsAny(['n'], '"'), 'n.ilike."%\\"%"')
  assert.equal(containsAny(['n'], 'a\\b'), 'n.ilike."%a\\\\\\\\b%"')
})
