import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
const require = createRequire(join(resolve(process.env.DSH_TEST_NODE_MODULES ?? 'node_modules'), '__client__.cjs'))
const { JSDOM } = require('jsdom'), React = require('react'), { createRoot } = require('react-dom/client')
const { act } = React

test('device cells stay inside the sidebar scrollport and shrink with the panel row', async t => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://127.0.0.1:3080' })
  const window = dom.window, document = window.document
  const previous = { window: globalThis.window, document: globalThis.document }
  globalThis.window = window; globalThis.document = document; globalThis.IS_REACT_ACT_ENVIRONMENT = true
  // The component runs its own requestAnimationFrame loop; drive it by hand so the test is about
  // layout, not timing.
  const frames = []
  let clock = 1000
  const requestAnimationFrame = fn => { frames.push(fn); return frames.length }
  const tick = (ms = 16) => { clock += ms; for (const fn of frames.splice(0)) fn(clock) }
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  // jsdom has no layout: give the sidebar column, its scrollport and the panel row real boxes.
  const rects = new WeakMap()
  window.Element.prototype.getBoundingClientRect = function () {
    return rects.get(this) ?? { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => this }
  }
  const place = (element, left, top, width, height) => rects.set(element, { left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => rects.get(element) })
  document.body.innerHTML = '<div id="frame"><div class="sidebar-scroll-region"><div id="port" data-sidebar-scrollport=""><button id="card" type="button"></button></div></div></div>'
  const frame = document.getElementById('frame'), port = document.getElementById('port'), card = document.getElementById('card')
  place(port, 8, 136, 264, 564)
  place(card, 11, 144, 258, 68)

  const status = {
    self: { name: '电脑 A', port: 48792 },
    devices: [], peers: [{ id: 'phone', name: 'phone', online: true, paused: false }],
    requests: [], library: { conflicts: [], pending: [] },
    settings: { revision: 0, values: { deviceName: '电脑 A', syncEnabled: true, discoverable: true, intervalSeconds: 5 } },
  }
  const registrations = [], disposers = []
  let plugin
  const context = vm.createContext({
    window, document, AbortController, Date, Set, console, matchMedia: window.matchMedia,
    requestAnimationFrame, cancelAnimationFrame() {}, performance: { now: () => clock },
    setInterval: () => 1, clearInterval() {},
    fetch: async path => ({ ok: true, json: async () => ({ ok: true, value: path.endsWith('/status') ? status : { sessions: [], waiting: [] } }) }),
  })
  window.__ModuleLoader__ = { load: module => { plugin = module.factory(require) } }
  vm.runInContext(await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'), context)
  const ctx = {
    effect(fn) { disposers.push(fn()) },
    slots: { inject(_, fn) { fn() }, register(meta, component) { registrations.push({ meta, component }); return () => {} } },
    sessions: { async refresh() {} }, workspaces: { async unarchiveSession() {} },
    uiWorkspace: { openSession() {} }, layout: { selectPanel() {} },
  }
  const root = createRoot(card)
  t.after(async () => {
    await act(async () => { root.unmount(); for (const dispose of disposers.reverse()) await dispose() })
    Object.assign(globalThis, previous); delete globalThis.IS_REACT_ACT_ENVIRONMENT; dom.window.close()
  })
  await act(async () => { plugin.apply(ctx) })
  const render = async size => { await act(async () => { root.render(React.createElement(registrations.find(r => r.meta.name === 'sidebar.panellist').component, { size })) }); await act(async () => { await Promise.resolve() }) }
  await render(16)
  const foam = document.querySelector('.thetwo-foam')
  assert.ok(foam, 'the device-cell layer is mounted')
  tick(); tick(); tick()
  assert.equal(foam.style.left, '11px')
  assert.equal(foam.style.top, '212px')
  assert.notEqual(foam.style.visibility, 'hidden')

  // Scrolled away: the row is above the visible scrollport, so the cells must not stay on screen.
  place(card, 11, -100, 258, 68); tick(); tick()
  assert.equal(foam.style.visibility, 'hidden', 'cells hide when the panel row scrolls out of the viewport')

  // Partly scrolled: the cells are cut at the scrollport top, not painted over the fixed header.
  place(card, 11, 60, 258, 68); tick(); tick()
  assert.notEqual(foam.style.visibility, 'hidden')
  assert.match(foam.style.clipPath, /^inset\(\d/, 'the layer is clipped to the scrollport')

  // Back in view, settled. A collapse keeps the row's viewport rect frozen (the column clips the
  // content instead of laying it out), so the loop has to stay awake on the transition flags alone.
  place(card, 11, 144, 258, 68); tick(); tick(); tick()
  const resting = Number.parseFloat(foam.style.height)
  frame.setAttribute('data-animating', ''); frame.setAttribute('data-sidebar-collapsed', '')
  for (let i = 0; i < 10; i++) tick()
  assert.ok(Number.parseFloat(foam.style.height) < resting - 1, 'cells shrink while the panel row still reports its expanded rect')
  assert.ok(Number(foam.style.opacity) < 0.5, 'cells fade out with the collapsing sidebar')
  assert.ok(foam.classList.contains('faint'), 'a faded layer stops taking the pointer')

  // Rail swap: the entry re-renders at the collapsed size and the cells come back at rail scale.
  await render(18)
  for (let i = 0; i < 10; i++) tick()
  assert.ok(Number(foam.style.opacity) > 0.5, 'cells return when the rail settles')
  assert.ok(Number.parseFloat(foam.style.height) < resting, 'rail cells are mini')
})
