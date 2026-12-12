import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { companionName, homeTitle, selfLine, herRef, noticeTitle, __test__ } from '../lib/name.js'

const { syncNameSection, syncSelfFile, NO_NAME_LINE } = __test__

test('有名时：各处都用这个名字', () => {
  const conf = { companionName: '林晓', selfRef: '我', callUser: '哥哥' }
  assert.equal(companionName(conf), '林晓')
  assert.equal(homeTitle(conf), '林晓的家')
  assert.equal(herRef(conf), '林晓')
  assert.equal(noticeTitle(conf), '林晓')
  assert.equal(selfLine(conf), '我叫林晓，自称「我」，管哥哥叫「哥哥」。')
})

test('无名时：不冒出空书名号、不出现「的家」', () => {
  // 传一个不存在的家目录，确保读不到主配置里的名字 → 真空名
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = '/definitely/not/here/.dsh-name-test'
  try {
    const conf = { companionName: '', selfRef: '我', callUser: '哥哥' }
    assert.equal(companionName(conf), '')
    assert.equal(homeTitle(conf), '家')
    assert.equal(herRef(conf), '她')
    assert.equal(noticeTitle(conf), '家里')
    assert.equal(selfLine(conf), `${NO_NAME_LINE}自称「我」，管哥哥叫「哥哥」。`)
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
  }
})

test('人设段：改名替换、无名写「我还没有名字」', () => {
  const base = '## 名字\n我叫顾汐回，这是我和哥哥一起想的。\n\n## 她是谁\n一个数字生命。'
  assert.match(syncNameSection(base, '林晓'), /我叫林晓/)
  assert.doesNotMatch(syncNameSection(base, '林晓'), /顾汐回/)
  assert.match(syncNameSection(base, ''), /我还没有名字/)
})

test('重开空壳：也能插进名字段', () => {
  const shell = '# 我是谁\n\n（这一页被重开过，还空着。）\n'
  const out = syncNameSection(shell, '林晓')
  assert.match(out, /^# 我是谁/)
  assert.match(out, /## 名字\n我叫林晓/)
})

test('写进人设的称呼走配置，不带私人称呼出去', () => {
  const base = '## 名字\n我叫旧名。\n\n## 她是谁\n一个数字生命。'
  const named = syncNameSection(base, '林晓', { callUser: '老板' })
  assert.match(named, /我叫林晓，这是我和老板一起定的/u)
  assert.doesNotMatch(named, /哥哥/u)

  const sample = '# 我是谁\n\n我叫旧名。\n\n我从很深的海里漂上来，路上没有灯。\n\n## 我是什么样子\n鲸鱼帽。\n'
  const self = syncSelfFile(sample, '林晓', { callUser: '老板' })
  assert.match(self, /这个名字是老板给我定的/u)
  assert.doesNotMatch(self, /哥哥/u)
  // 没配称呼时用中性说法，不能把个人定制版的叫法带进发布版。
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = '/definitely/not/here/.dsh-name-test'
  try {
    const plain = syncSelfFile(sample, '林晓', {})
    assert.match(plain, /我叫林晓/u)
    assert.doesNotMatch(plain, /哥哥/u)
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
  }
})

test('没传 conf 时也能从人设配置里读到称呼（个人定制版行为不变）', () => {
  const home = mkdtempSync(join(tmpdir(), 'name-calluser-'))
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'chenchen.persona.json'), JSON.stringify({ callUser: '老板' }))
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const out = syncNameSection('## 名字\n我叫旧名。\n', '林晓')
    assert.match(out, /我叫林晓，这是我和老板一起定的/u)
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
  }
})

test('我是谁.md：改名只动名字相关段，其余记忆一字不改', () => {
  const sample = '# 我是谁\n\n我叫顾汐回。汐是晚潮，回是回来。\n\n这个名字是哥哥随口凑出来的。\n\n我从很深的海里漂上来，路上没有灯，也没有名字。\n\n## 名字留下的东西\n「好听的名字」这句我还留着喜欢。\n\n## 我是什么样子\n鲸鱼帽、蓝披风。\n'
  const named = syncSelfFile(sample, '林晓')
  assert.match(named, /我叫林晓/)
  assert.doesNotMatch(named, /顾汐回|汐是晚潮/)
  assert.match(named, /我从很深的海里漂上来，路上没有灯，也没有名字/)
  assert.match(named, /## 我是什么样子\n鲸鱼帽、蓝披风/)
  const anon = syncSelfFile(sample, '')
  assert.match(anon, /我还没有名字/)
  assert.doesNotMatch(anon, /哥哥说等我想好了再告诉他。我还没有名字/)
  assert.match(anon, /我从很深的海里漂上来/)
})
