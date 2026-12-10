import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { createServer as createTcpServer } from 'node:net'
import { get as httpGet } from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { detectDotnetProject, detectProject } from '../electron/main/projects.ts'
import {
  RunnerManager,
  buildDotnetEnv,
  detectProjectExeNames,
  isExecutableInsideProject,
  killPort,
  matchesDotnetProjectCommand,
  normalizeDotnetCommand,
  parseDirectSpawn,
  parseListeningPidsFromNetstat,
  resolveScriptCommand,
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

  it('PM-QA-007: dự án .NET trong thư mục chứa khoảng trắng và ký tự & phải quote --project và spawn trực tiếp (không rơi về shell: true)', async () => {
    await withTempDir('pm-dotnet-special-', async (dir) => {
      const subName = 'My & Web  App'
      const subDir = join(dir, subName)
      await fs.mkdir(subDir, { recursive: true })
      await fs.writeFile(
        join(dir, 'Demo.sln'),
        `Microsoft Visual Studio Solution File, Format Version 12.00\nProject("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "WebApp", "${subName}\\WebApp.csproj", "{11111111-1111-1111-1111-111111111111}"\nEndProject\n`,
        'utf8',
      )
      await fs.writeFile(
        join(subDir, 'WebApp.csproj'),
        '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>\n',
        'utf8',
      )

      const dotnet = await detectDotnetProject(dir)
      assert.ok(dotnet)
      const runScript = dotnet.scripts.find((s) => s.name === 'run')
      const watchScript = dotnet.scripts.find((s) => s.name === 'watch')
      assert.ok(runScript && watchScript)
      assert.match(runScript.command, /--project "My & Web  App"/, `lệnh run phải bọc ngoặc kép --project: ${runScript.command}`)
      assert.match(watchScript.command, /--project "My & Web  App"/, `lệnh watch phải bọc ngoặc kép --project: ${watchScript.command}`)

      const normalized = normalizeDotnetCommand(runScript.command, dir)
      const expectedAbs = join(dir, subName)
      assert.ok(normalized.includes(`--project "${expectedAbs}"`), `normalizeDotnetCommand làm hỏng đường dẫn có khoảng trắng kép/&: ${normalized}`)

      const parsed = parseDirectSpawn(normalized)
      assert.ok(parsed, `parseDirectSpawn không được trả null (rơi về shell: true) khi & nằm trong dấu ngoặc kép: ${normalized}`)
      assert.equal(parsed.file, 'dotnet')
      assert.ok(parsed.args.includes(expectedAbs), `args phải giữ nguyên đường dẫn dự án: ${JSON.stringify(parsed.args)}`)

      // Chuỗi shell thật nằm NGOÀI ngoặc kép vẫn phải bị parseDirectSpawn từ chối (trả null)
      assert.equal(parseDirectSpawn('dotnet run && calc.exe'), null)
      assert.equal(parseDirectSpawn('dotnet run --project "Safe" & calc.exe'), null)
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

  it('PM-QA-003: startScript chạy qua npm/pnpm/yarn/bun run, nạp node_modules/.bin kèm cổng ưu tiên và giữ nguyên manager không phải Node', async () => {
    await withTempDir('pm-qa-003-', async (dir) => {
      // Dự án Node không có lockfile và CHỈ có script start (không có dev) phải nhận diện packageManager='npm'
      await withTempDir('pm-qa-003-cra-', async (craDir) => {
        await fs.writeFile(
          join(craDir, 'package.json'),
          JSON.stringify({ name: 'cra-only', scripts: { start: 'react-scripts start' } }),
          'utf8',
        )
        const craProj = await detectProject(craDir)
        assert.equal(craProj.packageManager, 'npm')
        assert.deepEqual(resolveScriptCommand(craProj, 'start'), {
          command: 'npm run start',
          scriptCommand: 'react-scripts start',
        })
      })

      // Kiểm tra resolveScriptCommand cho đủ các package manager
      assert.deepEqual(
        resolveScriptCommand(
          { packageManager: 'npm', scripts: [{ name: 'dev', command: 'vite', kind: 'dev' }] },
          'dev',
        ),
        { command: 'npm run dev', scriptCommand: 'vite' },
      )
      assert.deepEqual(
        resolveScriptCommand(
          { packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'vite', kind: 'dev' }] },
          'dev',
        ),
        { command: 'pnpm run dev', scriptCommand: 'vite' },
      )
      assert.deepEqual(
        resolveScriptCommand(
          { packageManager: 'yarn', scripts: [{ name: 'dev', command: 'next dev', kind: 'dev' }] },
          'dev',
        ),
        { command: 'yarn dev', scriptCommand: 'next dev' },
      )
      assert.deepEqual(
        resolveScriptCommand(
          { packageManager: 'bun', scripts: [{ name: 'dev', command: 'vite', kind: 'dev' }] },
          'dev',
        ),
        { command: 'bun run dev', scriptCommand: 'vite' },
      )
      // direct: true hoặc directCommand vẫn chạy trực tiếp
      assert.deepEqual(
        resolveScriptCommand(
          { packageManager: 'npm', scripts: [{ name: 'custom', command: 'node tool.js', kind: 'other', direct: true }] },
          'custom',
        ),
        { command: 'node tool.js', scriptCommand: 'node tool.js' },
      )
      // Các manager không phải Node giữ nguyên lệnh trực tiếp
      assert.equal(
        resolveScriptCommand(
          { packageManager: 'composer', scripts: [{ name: 'serve', command: 'php artisan serve', kind: 'dev' }] },
          'serve',
        ).command,
        'php artisan serve',
      )
      assert.equal(
        resolveScriptCommand(
          { packageManager: 'mvn', scripts: [{ name: 'run', command: 'mvnw.cmd spring-boot:run', kind: 'dev' }] },
          'run',
        ).command,
        'mvnw.cmd spring-boot:run',
      )
      assert.equal(
        resolveScriptCommand(
          { packageManager: 'gradle', scripts: [{ name: 'run', command: 'gradlew.bat bootRun', kind: 'dev' }] },
          'run',
        ).command,
        'gradlew.bat bootRun',
      )
      assert.equal(
        resolveScriptCommand(
          { packageManager: 'bundle', scripts: [{ name: 'run', command: 'bundle exec rails server', kind: 'dev' }] },
          'run',
        ).command,
        'bundle exec rails server',
      )

      // Dự án PHP thuần không composer.json phải gắn direct: true và vẫn tương thích bản lưu cũ (không có direct)
      await withTempDir('pm-qa-003-php-', async (phpDir) => {
        await fs.writeFile(join(phpDir, 'index.php'), '<?php echo "ok"; ?>', 'utf8')
        const phpProj = await detectProject(phpDir)
        assert.equal(phpProj.scripts[0]?.command, 'php -S localhost:8000')
        assert.equal(phpProj.scripts[0]?.direct, true)
        assert.equal(resolveScriptCommand(phpProj, 'dev').command, 'php -S localhost:8000')
        // Tương thích bản lưu cũ trong store.json chưa có direct: true
        assert.equal(
          resolveScriptCommand(
            { path: phpDir, packageManager: 'none', scripts: [{ name: 'dev', command: 'php -S localhost:8000', kind: 'dev' }] },
            'dev',
          ).command,
          'php -S localhost:8000',
        )
      })

      // Chạy thật startScript với CLI chỉ tồn tại trong node_modules/.bin (không nằm trong PATH toàn cục)
      await fs.writeFile(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'vite-local-demo', scripts: { dev: 'vite' } }),
        'utf8',
      )
      const detected = await detectProject(dir)
      assert.equal(detected.packageManager, 'npm')

      const binDir = join(dir, 'node_modules', '.bin')
      await fs.mkdir(binDir, { recursive: true })
      if (process.platform === 'win32') {
        await fs.writeFile(join(binDir, 'vite.cmd'), '@echo off\r\necho PM_LOCAL_VITE %*\r\n', 'utf8')
      } else {
        const shPath = join(binDir, 'vite')
        await fs.writeFile(shPath, '#!/bin/sh\necho "PM_LOCAL_VITE $*"\n', 'utf8')
        await fs.chmod(shPath, 0o755)
      }

      const probe = createTcpServer()
      await new Promise((res) => probe.listen(0, '127.0.0.1', res))
      const freePort = probe.address().port
      await new Promise((res) => probe.close(res))

      const logs = []
      let resolveExit
      const exited = new Promise((res) => {
        resolveExit = res
      })
      const runner = new RunnerManager(
        (log) => logs.push(log.text),
        (state) => {
          if (state.status === 'exited' || state.status === 'error') resolveExit(state)
        },
      )

      try {
        const state = await runner.startScript(detected, 'dev', undefined, { preferredPort: freePort })
        assert.equal(state.command, `npm run dev -- --port ${freePort}`)
        let timer
        const finalState = await Promise.race([
          exited,
          new Promise((_, rej) => {
            timer = setTimeout(() => rej(new Error('timeout waiting npm run dev')), 15000)
            timer.unref()
          }),
        ])
        clearTimeout(timer)
        assert.equal(finalState.exitCode, 0)
        assert.match(logs.join(''), new RegExp(`PM_LOCAL_VITE\\s+--port\\s+${freePort}`))
      } finally {
        runner.stopAll()
      }
    })
  })

  it('PM-QA-009: không đưa tên thư mục vào detectProjectExeNames, khớp đường dẫn chặt, không giết ứng dụng lạ và hỗ trợ IPv6', async () => {
    // 0. Kiểm tra bộ lọc đường dẫn tránh App/App2 và wildcard [ ]
    assert.equal(isExecutableInsideProject('D:\\App\\bin\\Web.exe', 'D:\\App'), true)
    assert.equal(isExecutableInsideProject('D:\\App2\\bin\\Web.exe', 'D:\\App'), false)
    assert.equal(isExecutableInsideProject('D:\\Work\\[test]\\bin\\Web.exe', 'D:\\Work\\[test]'), true)
    assert.equal(isExecutableInsideProject('D:\\Work\\t\\bin\\Web.exe', 'D:\\Work\\[test]'), false)

    assert.equal(matchesDotnetProjectCommand('dotnet watch --project "D:\\App\\Web.csproj"', 'D:\\App'), true)
    assert.equal(matchesDotnetProjectCommand('dotnet watch --project "D:\\App2\\Web.csproj"', 'D:\\App'), false)
    assert.equal(matchesDotnetProjectCommand('dotnet watch --project "D:\\Work\\[test]\\Web.csproj"', 'D:\\Work\\[test]'), true)
    assert.equal(matchesDotnetProjectCommand('dotnet watch --project "D:\\Work\\t\\Web.csproj"', 'D:\\Work\\[test]'), false)

    // Kiểm tra parseListeningPidsFromNetstat với cả IPv4, IPv6 [::1]/[::], tránh khớp nhầm tiền tố cổng và loại trừ process.pid
    const sampleNetstat = [
      '  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       1111',
      '  TCP    [::1]:5173             [::]:0                 LISTENING       2222',
      '  TCP    [::]:5173              [::]:0                 LISTENING       3333',
      '  TCP    127.0.0.1:15173        0.0.0.0:0              LISTENING       4444',
      '  TCP    127.0.0.1:51730        0.0.0.0:0              LISTENING       5555',
      '  TCP    127.0.0.1:5173         127.0.0.1:60000        ESTABLISHED     6666',
      `  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       ${process.pid}`,
    ].join('\r\n')
    assert.deepEqual([...parseListeningPidsFromNetstat(sampleNetstat, 5173)].sort((a, b) => a - b), [1111, 2222, 3333])

    await withTempDir('pm-qa-009-', async (baseDir) => {
      // 1. Thư mục không phải .NET mang tên ứng dụng hệ thống (vd "code") phải trả mảng rỗng
      const fakeCodeDir = join(baseDir, 'code')
      await fs.mkdir(fakeCodeDir, { recursive: true })
      await fs.writeFile(join(fakeCodeDir, 'index.html'), '<h1>hi</h1>', 'utf8')
      assert.deepEqual(detectProjectExeNames(fakeCodeDir), [])

      // 2. Chạy phiên 1 lắng nghe IPv6 [::1] rồi stop(); xác nhận killPort tắt được IPv6 và launch() KHÔNG giết bystander
      const safeRunDir = join(baseDir, 'pm-qa-009-safe-run')
      await fs.mkdir(safeRunDir, { recursive: true })
      let bystander = null
      let directV6Child = null
      const v6Logs = []
      let resolveV6Url
      const v6Ready = new Promise((res) => {
        resolveV6Url = res
      })
      const v6Runner = new RunnerManager(
        (log) => v6Logs.push(log.text),
        (st) => {
          if (st.url) resolveV6Url(st.url)
        },
      )
      try {
        const serverScript = join(safeRunDir, 'srv.mjs')
        await fs.writeFile(
          serverScript,
          [
            "import { createServer } from 'node:net'",
            'const host = process.argv[2] || "127.0.0.1"',
            'const port = Number(process.argv[3] || 0)',
            'const s = createServer()',
            's.listen(port, host, () => {',
            '  const p = s.address().port',
            '  const shown = host.includes(":") ? `[${host}]` : host',
            '  console.log(`READY http://${shown}:${p}`)',
            '})',
          ].join('\n'),
          'utf8',
        )

        // Kiểm tra trực tiếp killPort() với tiến trình thật lắng nghe trên IPv6 [::1]
        directV6Child = spawn(process.execPath, [serverScript, '::1', '0'], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })
        const directV6Port = await new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('timeout directV6Child start')), 8000)
          timer.unref()
          directV6Child.stdout.on('data', (chunk) => {
            const m = chunk.toString('utf8').match(/READY\s+http:\/\/\[::1\]:(\d+)/)
            if (m) {
              clearTimeout(timer)
              res(Number(m[1]))
            }
          })
          directV6Child.once('exit', (code) => {
            clearTimeout(timer)
            rej(new Error(`directV6Child exited early with ${code}`))
          })
        })
        // allowedPids khác không được giết directV6Child
        killPort(directV6Port, { allowedPids: new Set([999999]) })
        await new Promise((r) => setTimeout(r, 250))
        assert.equal(directV6Child.exitCode, null)
        // allowedPids chứa đúng directV6Child.pid phải giết sạch listener IPv6
        const v6Exited = new Promise((res) => directV6Child.once('exit', () => res(true)))
        killPort(directV6Port, { allowedPids: new Set([directV6Child.pid]) })
        let v6Timer
        await Promise.race([
          v6Exited,
          new Promise((_, rej) => {
            v6Timer = setTimeout(() => rej(new Error('killPort failed to terminate IPv6 listener')), 5000)
            v6Timer.unref()
          }),
        ])
        clearTimeout(v6Timer)

        // Khởi chạy phiên 1 trên IPv6 [::1] qua RunnerManager rồi stop()
        const v6State = await v6Runner.startCommand(
          { id: 'p-v6', path: safeRunDir, packageManager: 'npm' },
          `"${process.execPath}" "${serverScript}" ::1 0`,
        )
        let readyTimer
        const v6Url = await Promise.race([
          v6Ready,
          new Promise((_, rej) => {
            readyTimer = setTimeout(() => rej(new Error(`timeout IPv6 ready: ${v6Logs.join('')}`)), 10000)
            readyTimer.unref()
          }),
        ])
        clearTimeout(readyTimer)
        const v6Port = Number(new URL(v6Url).port)
        assert.equal(await isPortAvailable(v6Port), false)
        v6Runner.stop(v6State.id)
        let freed = false
        for (let i = 0; i < 20; i++) {
          if (await isPortAvailable(v6Port)) {
            freed = true
            break
          }
          await new Promise((r) => setTimeout(r, 100))
        }
        assert.equal(freed, true, 'cổng IPv6 phải được giải phóng sau khi stop()')

        // Khởi chạy tiến trình "người lạ" chiếm đúng cổng v6Port vừa dừng trên cùng dự án p-v6
        bystander = spawn(process.execPath, [serverScript, '127.0.0.1', String(v6Port)], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })
        await new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('timeout bystander start')), 8000)
          timer.unref()
          bystander.stdout.on('data', (chunk) => {
            if (chunk.toString('utf8').includes('READY')) {
              clearTimeout(timer)
              res()
            }
          })
          bystander.once('exit', (code) => {
            clearTimeout(timer)
            rej(new Error(`bystander exited early with ${code}`))
          })
        })

        // Chạy lượt mới trên cùng projectId 'p-v6' — KHÔNG được giết bystander chiếm cổng cũ
        const run2 = await v6Runner.startCommand(
          { id: 'p-v6', path: safeRunDir, packageManager: 'npm' },
          `"${process.execPath}" -e "console.log('run2 ok')"`,
        )
        await new Promise((r) => setTimeout(r, 500))
        assert.equal(bystander.exitCode, null, 'tiến trình lạ đang dùng cổng của phiên cũ đã dừng không được bị giết')
        assert.equal(await isPortAvailable(v6Port), false, 'tiến trình lạ vẫn phải đang lắng nghe cổng')

        v6Runner.stop(run2.id)
        v6Runner.stopAll()
      } finally {
        v6Runner.stopAll()
        for (const proc of [bystander, directV6Child]) {
          if (proc && proc.exitCode === null) {
            try {
              proc.kill('SIGKILL')
            } catch {}
          }
        }
      }
    })
  })
})
