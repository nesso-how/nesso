import assert from 'node:assert/strict'
import test from 'node:test'
import { resolvePluginEntry, validateExtension } from '../src/module.ts'
import { PluginError } from '../src/runtime.ts'

test('extensions require commands with run callbacks and panels with components', () => {
  const descriptor = { id: 'example', label: { en: 'Example' } }
  validateExtension({
    commands: [{ ...descriptor, run: () => {} }],
    panels: [{ ...descriptor, component: () => null }],
  })
  validateExtension({ panels: [{ ...descriptor, component: () => null }] })
  for (const value of [
    null,
    [{ ...descriptor, run: () => {} }],
    { commands: {} },
    { commands: [null] },
    { commands: [descriptor] },
    { commands: [{ ...descriptor, run: true }] },
    { commands: [{ ...descriptor, component: () => null }] },
    { panels: [{ ...descriptor, component: true }] },
    { panels: [{ ...descriptor, run: () => {} }] },
  ]) {
    assert.throws(() => validateExtension(value), PluginError)
  }
})

test('React imports share one runtime without rewriting strings or bundled commands', async () => {
  const runtime = `data:text/javascript,${encodeURIComponent('export const React={default:{version:"test"},version:"test"};export const JSXRuntime={jsx:()=>null};')}`
  const entry = (code: string) =>
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  const bundled = entry('export const create=()=>({commands:[]});')
  assert.equal(await resolvePluginEntry(bundled, runtime), bundled)
  const url = await resolvePluginEntry(
    entry(`
    import React, {version} from 'react';
    import {jsx} from 'react/jsx-runtime';
    export const literal="from 'react'";
    export const same=React.version===version;
    export const dynamic=()=>import('react');
    export const element=jsx();
  `),
    runtime,
  )
  const module = await import(url)
  assert.equal(module.literal, "from 'react'")
  assert.equal(module.same, true)
  assert.equal((await module.dynamic()).version, 'test')
  assert.equal(module.element, null)
})
