import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { createServer as createTcpServer } from 'node:net'
import { get as httpGet } from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  RunnerManager,
  buildDotnetEnv,
  detectProjectExeNames,
  normalizeDotnetCommand,
  parseDirectSpawn,
} from '../electron/main/runner.ts'
import {
  appliesToRun,
  buildPortInjection,
  isPortAvailable,
  normalizePreferredPort,
  planPort,
} from '../electron/main/runnerPorts.ts'
import { decideQuit } from '../electron/main/quitGuard.ts'
import { parseRunError } from '../src/lib/errorParser.ts'

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

describe('03. Vòng đời Runner, dọn tiến trình .NET, lập kế hoạch cổng & Quit Guard', () => {
  it('chuẩn hóa lệnh dotnet với --project tuyệt đối, chạy trực tiếp không qua cmd.exe và tắt build-server', async () => {
    await withTempDir('pm-run-dotnet ', async (dir) => {
      const csproj = join(dir, 'StoreWeb.csproj')
      await fs.writeFile(
        csproj,
        '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><AssemblyName>StoreHost</AssemblyName></PropertyGroup></Project>',
        'utf8',
      )

      const watchCmd = normalizeDotnetCommand('dotnet watch run', dir)
      assert.equal(watchCmd, `dotnet watch --non-interactive --project "${csproj}" run --no-launch-browser`)

      const runCmd = normalizeDotnetCommand('dotnet run', dir)
      assert.equal(runCmd, `dotnet run --project "${csproj}" --no-launch-browser`)

      const relCmd = normalizeDotnetCommand('dotnet watch --non-interactive run --project SubWeb', dir)
      assert.equal(relCmd, `dotnet watch --non-interactive run --project "${join(dir, 'SubWeb')}" --no-launch-browser`)

      const parsed = parseDirectSpawn(`${watchCmd} --urls http://localhost:5050`)
      assert.ok(parsed)
      assert.equal(parsed.file, 'dotnet')
      assert.ok(parsed.args.includes(csproj))
      assert.ok(parsed.args.includes('http://localhost:5050'))

      assert.equal(parseDirectSpawn('dotnet build && dotnet run'), null)
      assert.equal(parseDirectSpawn('npm run dev'), null)

      const env = buildDotnetEnv(watchCmd)
      assert.equal(env.MSBUILDDISABLENODEREUSE, '1')
      assert.equal(env.DOTNET_CLI_DO_NOT_USE_MSBUILD_SERVER, '1')
      assert.equal(env.UseSharedCompilation, 'false')
      assert.deepEqual(buildDotnetEnv('vite'), {})

      const exeNames = detectProjectExeNames(dir)
      assert.ok(exeNames.includes('StoreWeb'))
      assert.ok(exeNames.includes('StoreHost'))
    })
  })

  it('RunnerManager static server phục vụ tệp thật, chặn traversal 403 và vẫn dừng sạch khi callback UI ném lỗi', async () => {
    await withTempDir('pm-run-static-', async (dir) => {
      await fs.writeFile(join(dir, 'index.html'), '<h1>Static OK</h1>', 'utf8')
      await fs.writeFile(join(dir, 'style.css'), 'body{color:#111}', 'utf8')
      let destroyWindow = false

      const runner = new RunnerManager(
        () => {
          if (destroyWindow) throw new TypeError('Object has been destroyed')
        },
        () => {
          if (destroyWindow) throw new TypeError('Object has been destroyed')
        },
      )

      try {
        const state = await runner.startStatic({ id: 'p-static', path: dir })
        assert.equal(state.status, 'running')
        assert.ok(state.url)

        const homeRes = await fetch(state.url)
        assert.equal(homeRes.status, 200)
        assert.match(await homeRes.text(), /Static OK/)

        const cssRes = await fetch(`${state.url}/style.css`)
        assert.equal(cssRes.status, 200)
        assert.match(cssRes.headers.get('content-type') || '', /text\/css/)

        // Path traversal gửi trực tiếp qua HTTP raw (không qua chuẩn hoá URL của fetch) phải bị chặn bằng 403
        const port = Number(new URL(state.url).port)
        const travStatus = await new Promise((resolveStatus, rejectStatus) => {
          const req = httpGet({ host: '127.0.0.1', port, path: '/%2e%2e/%2e%2e/windows/win.ini' }, (res) => {
            res.resume()
            resolveStatus(res.statusCode)
          })
          req.on('error', rejectStatus)
        })
        assert.equal(travStatus, 403)

        // Giả lập cửa sổ đã bị hủy trước khi gọi stopAll
        destroyWindow = true
        assert.doesNotThrow(() => runner.stopAll())
        assert.equal(runner.stateOfProject('p-static'), null)

        // Sau khi dừng, cổng phải đóng hẳn
        await assert.rejects(() => fetch(state.url))
      } finally {
        runner.stopAll()
      }
    })
  })

  it('runnerPorts chuẩn hóa cổng, chèn cờ đúng từng framework và tự fallback khi cổng đang bận thật', async () => {
    assert.equal(normalizePreferredPort(0), null)
    assert.equal(normalizePreferredPort(-5), null)
    assert.equal(normalizePreferredPort(70000), null)
    assert.equal(normalizePreferredPort('5173'), 5173)
    assert.equal(normalizePreferredPort('abc'), null)

    assert.equal(appliesToRun('dev', 'npm run dev'), true)
    assert.equal(appliesToRun('build', 'npm run build'), false)
    assert.equal(appliesToRun('test', 'dotnet test'), false)

    assert.match(buildPortInjection('dotnet watch run', 'dotnet', '', 5055).command, /--urls http:\/\/localhost:5055/)
    assert.match(buildPortInjection('npm run dev', 'npm', 'vite', 4173).command, /-- --port 4173/)
    assert.match(buildPortInjection('yarn dev', 'yarn', 'next dev', 3100).command, /yarn dev --port 3100/)
    assert.match(buildPortInjection('flutter run -d chrome', 'flutter', '', 8081).command, /--web-port=8081/)
    assert.match(buildPortInjection('php artisan serve', 'composer', '', 8090).command, /--port=8090/)
    assert.match(buildPortInjection('python manage.py runserver', 'python', '', 8001).command, /runserver 8001/)

    // Chiếm thật 1 cổng TCP rồi kiểm tra isPortAvailable & planPort
    const blocker = createTcpServer()
    await new Promise((res) => blocker.listen(0, '127.0.0.1', res))
    const addr = blocker.address()
    const busyPort = typeof addr === 'object' && addr ? addr.port : 0
    try {
      assert.equal(await isPortAvailable(busyPort), false)
      const plan = await planPort({
        preferredPort: busyPort,
        manager: 'dotnet',
        script: 'watch',
        command: 'dotnet watch run',
      })
      assert.equal(plan.portFallback, true)
      assert.equal(plan.appliedPort, null)
    } finally {
      await new Promise((res) => blocker.close(res))
    }
  })

  it('quitGuard xử lý đúng đủ 5 nhánh quyết định thoát ứng dụng', async () => {
    const disabled = await decideQuit({
      readConfirmSetting: async () => false,
      countRunning: () => 2,
      confirmExit: async () => {
        throw new Error('không được hỏi khi tắt confirmQuitRunning')
      },
    })
    assert.deepEqual(disabled, { allow: true, reason: 'setting-disabled', runningCount: 2 })

    const idle = await decideQuit({
      readConfirmSetting: async () => true,
      countRunning: () => 0,
      confirmExit: async () => false,
    })
    assert.equal(idle.allow, true)
    assert.equal(idle.reason, 'no-running-processes')

    const stayed = await decideQuit({
      readConfirmSetting: async () => true,
      countRunning: () => 1,
      confirmExit: async () => false,
    })
    assert.equal(stayed.allow, false)
    assert.equal(stayed.reason, 'user-cancelled')

    const confirmed = await decideQuit({
      readConfirmSetting: async () => true,
      countRunning: () => 1,
      confirmExit: async () => true,
    })
    assert.equal(confirmed.allow, true)
    assert.equal(confirmed.reason, 'user-confirmed')

    const failed = await decideQuit({
      readConfirmSetting: async () => true,
      countRunning: () => 1,
      confirmExit: async () => {
        throw new Error('dialog crash')
      },
    })
    assert.equal(failed.allow, false)
    assert.equal(failed.reason, 'confirm-failed')
  })

  it('parseRunError nhận diện lỗi TypeScript, .NET CS, EADDRINUSE và trả null với log sạch', () => {
    const mk = (text, stream = 'stderr') => [{ runId: 'r1', stream, text, at: Date.now() }]
    const clean = parseRunError(mk('Now listening on: http://localhost:5000', 'stdout'))
    assert.equal(clean, null)

    const portErr = parseRunError(mk('Error: listen EADDRINUSE: address already in use :::5000'))
    assert.ok(portErr)
    assert.match(portErr.title + portErr.summary, /cổng|5000|EADDRINUSE/i)

    const csErr = parseRunError(mk('Controllers/HomeController.cs(14,9): error CS1002: ; expected'))
    assert.ok(csErr)
    assert.match(csErr.file || '', /HomeController\.cs/)
    assert.equal(csErr.line, 14)

    const tsErr = parseRunError(mk("src/App.tsx(22,5): error TS2322: Type 'string' is not assignable to type 'number'."))
    assert.ok(tsErr)
    assert.match(tsErr.file || '', /App\.tsx/)
  })
})
