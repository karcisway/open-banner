import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { repoRoot, validateAd } from '../lib.mjs'

const port = 22000 + (process.pid % 1000)
const baseUrl = `http://localhost:${port}`
const server = spawn(process.execPath, ['server.mjs', `--port=${port}`], {
  cwd: repoRoot,
  stdio: ['ignore', 'pipe', 'pipe'],
})

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (server.exitCode != null) throw new Error(`bridge exited early with code ${server.exitCode}`)
    try {
      const response = await fetch(baseUrl + '/api/templates')
      if (response.ok) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('bridge did not become ready')
}

try {
  await waitForServer()
  const result = await validateAd(path.join(repoRoot, 'test', 'fixtures', 'motion-overlap'), { baseUrl })
  assert.equal(result.pass, true)
  assert.equal(result.summary.motionOverlapCount, 0)
  assert.equal(result.summary.tooCloseCount, 0)
  assert.equal(result.summary.textFrameMarginCount, 0)
  assert.ok(result.summary.transitionIgnoredPairCount > 0)
  assert.equal(result.summary.croppedCount, 0)
  assert.equal(result.issues.some((issue) => issue.type === 'text-overlap' && issue.phase !== 'motion'), false)
  console.log('browser quality regression passed: active-transition overlap was ignored')
} finally {
  try { await fetch(baseUrl + '/__openbanner_shutdown', { method: 'POST' }) } catch {}
  if (server.exitCode == null) server.kill()
}
