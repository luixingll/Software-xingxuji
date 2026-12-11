import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import postcss from 'postcss'
import { categoryModules } from '../src/lib/categories.js'
import { recordColumns } from '../src/repository/cloud/columns.js'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const css = file => postcss.parse(read('src/' + file))
const migrations = new URL('../supabase/migrations/', import.meta.url)
const cloudSql = readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()
  .map(name => readFileSync(new URL(name, migrations), 'utf8')).join('\n')

test('正文行高沿用 1.6，紧凑页标题沿用 1.2', () => {
  for (const [file, selector, ratio] of [
    ['style.css', 'body', 1.6], ['beauty.css', '.compact-heading h1', 1.2],
  ]) {
    let value
    css(file).walkRules(rule => {
      if (!rule.selectors.includes(selector)) return
      rule.walkDecls(decl => {
        if (decl.prop === 'line-height') value = Number(decl.value)
        if (decl.prop === 'font') value = Number(decl.value.match(/\/\s*([\d.]+)/)?.[1])
      })
    })
    assert.equal(value, ratio, selector)
  }
})

test('美化主题在浅色和深色下定义同一组调色板 token', () => {
  const palette = selector => {
    const tokens = new Set()
    css('beauty.css').walkRules(selector, rule => {
      rule.walkDecls(/^--/, decl => {
        if (/^#[a-f\d]{3,8}$/i.test(decl.value)) tokens.add(decl.prop)
      })
    })
    return [...tokens].sort()
  }
  const light = palette(':root')
  for (const token of ['--canvas', '--text', '--accent', '--accent-soft', '--surface', '--line']) {
    assert.ok(light.includes(token), token)
  }
  assert.deepEqual(palette(':root[data-theme="dark"]'), light)
})

test('分类的模块、预设名称和顺序与最后一版云初始化函数一致', () => {
  const functions = [...cloudSql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.initialize_category_defaults\b[\s\S]*?\$\$;/gi)]
  const definition = functions.at(-1)?.[0] || ''
  const rows = [...definition.matchAll(/\('([a-z]+)',\s*array\[([^\]]+)\]\)/gi)]
  const catalog = Object.fromEntries(rows.map(([, module, labels]) => [
    module, [...labels.matchAll(/'([^']+)'/g)].map(match => match[1]),
  ]))
  assert.deepEqual(catalog, categoryModules)
})

test('分类读写的字段名在 SQLite、云迁移与客户端投影中一致', () => {
  const db = new DatabaseSync(':memory:')
  try {
    const sql = read('src/repository/local/migrations/005_categories.sql')
    db.exec(sql.match(/create table if not exists categories\s*\([\s\S]+?\);/i)[0])
    const fields = db.prepare('pragma table_info(categories)').all().map(column => column.name)
    const projection = read('src/repository/categories.ts').match(/const selectFields\s*=\s*'([^']+)'/)[1].split(',')
    assert.deepEqual(fields.filter(name => name !== 'profile_id'), projection)
    const cloudTable = cloudSql.match(/create table public\.categories\s*\(([\s\S]+?)\n\);/i)[1]
    for (const name of ['user_id', ...projection]) {
      assert.match(cloudTable, new RegExp('(?:^|,)\\s*' + name + '\\s+(uuid|text|integer|bigint)\\b', 'im'))
    }
    for (const [,table] of cloudSql.matchAll(/alter table public\.(\w+) add column category_id text/gi)) {
      if (table === 'essay_record') continue // 单独加载完整随笔行，不经过 recordColumns。
      assert.ok(recordColumns[table]?.split(',').includes('category_id'), table)
    }
  } finally { db.close() }
})
