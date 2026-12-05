import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  RunnerManager,
  buildDotnetEnv,
  detectProjectExeNames,
  normalizeDotnetCommand,
  parseDirectSpawn,
} from '../electron/main/runner.ts'

test('normalizeDotnetCommand gắn --project tuyệt đối cho dotnet watch/run để nhận diện tiến trình theo dự án', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-dotnet-cmd '))
  const csproj = join(dir, 'ShopApp.csproj')
  await fs.writeFile(csproj, '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>\n', 'utf8')

  try {
    const watchCmd = normalizeDotnetCommand('dotnet watch run', dir)
    assert.equal(watchCmd, `dotnet watch --non-interactive --project "${csproj}" run --no-launch-browser`)

    const runCmd = normalizeDotnetCommand('dotnet run', dir)
    assert.equal(runCmd, `dotnet run --project "${csproj}" --no-launch-browser`)

    const relCmd = normalizeDotnetCommand('dotnet watch --non-interactive run --project WebSub', dir)
    assert.equal(
      relCmd,
      `dotnet watch --non-interactive run --project "${join(dir, 'WebSub')}" --no-launch-browser`,
    )

    assert.equal(normalizeDotnetCommand('npm run dev', dir), 'npm run dev')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('parseDirectSpawn chạy thẳng dotnet không qua cmd.exe và rơi về shell khi có toán tử shell', () => {
  const direct = parseDirectSpawn(
    'dotnet watch --non-interactive --project "D:\\My Projects\\ToanVanShop\\ToanVanShop.csproj" run --no-launch-browser --urls http://localhost:5000',
  )
  assert.deepEqual(direct, {
    file: 'dotnet',
    args: [
      'watch',
      '--non-interactive',
      '--project',
      'D:\\My Projects\\ToanVanShop\\ToanVanShop.csproj',
      'run',
      '--no-launch-browser',
      '--urls',
      'http://localhost:5000',
    ],
  })

  assert.equal(parseDirectSpawn('dotnet build && dotnet run'), null)
  assert.equal(parseDirectSpawn('npm run dev'), null)
})

test('buildDotnetEnv tắt build-server chạy ngầm cho lệnh dotnet và rỗng với runner khác', () => {
  const env = buildDotnetEnv('dotnet watch --non-interactive run')
  assert.equal(env.MSBUILDDISABLENODEREUSE, '1')
  assert.equal(env.DOTNET_CLI_DO_NOT_USE_MSBUILD_SERVER, '1')
  assert.equal(env.UseSharedCompilation, 'false')
  assert.deepEqual(buildDotnetEnv('npm run dev'), {})
})

test('detectProjectExeNames gom tên thư mục, .csproj và AssemblyName', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-dotnet-exe-'))
  await fs.writeFile(
    join(dir, 'WebPortal.csproj'),
    '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><AssemblyName>CustomHost</AssemblyName></PropertyGroup></Project>',
    'utf8',
  )

  try {
    const names = detectProjectExeNames(dir)
    assert.ok(names.includes('WebPortal'))
    assert.ok(names.includes('CustomHost'))
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('RunnerManager.stopAll vẫn dừng sạch tiến trình dù callback cửa sổ ném lỗi Object has been destroyed', async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'pm-runner-stop-'))
  await fs.writeFile(join(dir, 'index.html'), '<h1>Hi</h1>', 'utf8')
  let failCallbacks = false

  const manager = new RunnerManager(
    () => {
      if (failCallbacks) throw new TypeError('Object has been destroyed')
    },
    () => {
      if (failCallbacks) throw new TypeError('Object has been destroyed')
    },
  )

  try {
    const state = await manager.startStatic({ id: 'proj-1', path: dir })
    assert.equal(state.status, 'running')
    assert.ok(state.url)

    failCallbacks = true
    assert.doesNotThrow(() => manager.stopAll())
    assert.equal(manager.stateOfProject('proj-1'), null)
    const after = manager.list().find((s) => s.id === state.id)
    assert.equal(after?.status, 'stopped')
  } finally {
    manager.stopAll()
    await fs.rm(dir, { recursive: true, force: true })
  }
})
