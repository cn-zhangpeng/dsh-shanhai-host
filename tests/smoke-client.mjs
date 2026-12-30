/**
 * Client 半区冒烟测试：伪造 window.__ModuleLoader__ 与 react，装载 client.js，
 * 验证 apply 装配（侧边栏入口 + main 面板 + locale 注册）与组件导出。
 * 运行：node tests/smoke-client.mjs
 */

import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

let captured = null
globalThis.window = {
  __ModuleLoader__: {
    load(def) {
      captured = def
    },
  },
}

function createElement(tag, props, ...kids) {
  return { tag, props, kids: kids.filter((kid) => kid !== null && kid !== undefined && kid !== false) }
}
const FakeReact = new Proxy(
  { createElement },
  {
    get(target, prop) {
      if (prop in target) return target[prop]
      if (prop === 'useState') return (init) => [typeof init === 'function' ? init() : init, () => {}]
      if (prop === 'useRef') return (init) => ({ current: init })
      if (prop === 'useEffect' || prop === 'useCallback' || prop === 'useMemo') return (fn) => fn
      return () => ({})
    },
  },
)

const injectors = []
const registeredLocale = []
let boundLocale = null

const ctx = {
  get: () => undefined,
  effect(fn) {
    fn()
  },
  slots: {
    inject(name, fn) {
      injectors.push({ name, fn })
    },
    register(spec, render) {
      return { spec, render }
    },
  },
  locale: {
    register(ns, dict) {
      registeredLocale.push({ ns, dict })
    },
    bind(ns) {
      boundLocale = ns
      const dict = registeredLocale.find((item) => item.ns === ns)?.dict || {}
      return (key) => dict?.zh?.[key] ?? dict?.en?.[key] ?? key
    },
  },
}

await import(pathToFileURL(path.join(import.meta.dirname, '..', 'client.js')).href)

assert.ok(captured, 'ModuleLoader.load 被调用')
assert.equal(captured.id, 'dsh-shanhai-host')

const mod = captured.factory((name) => {
  if (name === 'react') return FakeReact
  throw new Error(`unexpected require: ${name}`)
})

assert.deepEqual(mod.inject, ['slots', 'locale'])
assert.equal(typeof mod.apply, 'function')
assert.equal(typeof mod.HostManagerPage, 'function')
assert.equal(typeof mod.HostIcon, 'function')
console.log('  ok 模块工厂导出完整（apply / HostManagerPage / HostIcon）')

mod.apply(ctx)

assert.equal(registeredLocale.length, 1, 'locale 注册了一次')
assert.equal(registeredLocale[0].ns, 'dsh-shanhai-host')
assert.equal(boundLocale, 'dsh-shanhai-host')
assert.ok(registeredLocale[0].dict.zh['sidebar.label'], '中文词条存在')
assert.ok(registeredLocale[0].dict.en['sidebar.label'], '英文词条存在')
console.log('  ok locale 注册（zh + en）')

const names = injectors.map((item) => item.name)
assert.ok(names.includes('sidebar.panellist'), '注入侧边栏入口')
assert.ok(names.includes('main'), '注入 main 面板')

for (const item of injectors) {
  const { spec, render } = item.fn()
  assert.ok(spec, `${item.name}: register 返回 spec`)
  const element = render({ size: 18, active: true })
  assert.ok(element && element.tag, `${item.name}: 渲染函数返回元素`)
  if (item.name === 'main') {
    assert.equal(spec.key, 'shanhai-host', 'main 面板 key 是 shanhai-host')
  }
}
console.log('  ok 注入器执行（侧边栏图标 / 主面板渲染）')

const label = ctx.locale.bind('dsh-shanhai-host')('sidebar.label')
assert.equal(label, '主机管理')
console.log(`  ok 侧边栏标签：「${label}」`)

console.log('\nsmoke-client 全部通过')
