import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import yazl from 'yazl'
import {
  detectCommonRoot,
  sanitizeEntryName,
  shouldExcludeForExport,
  stripRootFolder,
} from '../shared/archive.ts'
import {
  exportProjectToZip,
  extractZipSafely,
  formatBytes,
  inspectZipFile,
} from '../electron/main/archive.ts'
import { matchMockRoute, normalizeMockConfig, normalizeMockPath } from '../shared/mockApi.ts'
import { MockApiServer, readMockConfig, writeMockConfig } from '../electron/main/mockApi.ts'
import { deployErrorMessage, idleDeployState, parseDeployUrl, redactSecrets } from '../shared/deploy.ts'
import * as deployShared from '../shared/deploy.ts'
import { runDeployCommand } from '../electron/main/deploy.ts'
import { createSecretStore } from '../electron/main/secretStore.ts'

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

async function createMaliciousZipSlip(zipPath, placeholderName, maliciousName, content) {
  assert.equal(placeholderName.length, maliciousName.length, 'tên thay thế phải cùng độ dài byte')
  const raw = await new Promise((resolveDone, rejectDone) => {
    const zip = new yazl.ZipFile()
    zip.addBuffer(Buffer.from(content, 'utf8'), placeholderName)
    zip.end()
    const chunks = []
    zip.outputStream.on('data', (c) => chunks.push(c))
    zip.outputStream.on('error', rejectDone)
    zip.outputStream.on('end', () => resolveDone(Buffer.concat(chunks)))
  })
  // Vá trực tiếp tên entry trong local header và central directory thành "../escaped.txt"
  const patched = Buffer.from(raw)
  const needle = Buffer.from(placeholderName, 'utf8')
  const replacement = Buffer.from(maliciousName, 'utf8')
  let idx = 0
  while ((idx = patched.indexOf(needle, idx)) !== -1) {
    replacement.copy(patched, idx)
    idx += replacement.length
  }
  await fs.writeFile(zipPath, patched)
}

describe('07. Bảo mật nén/giải nén ZIP, Mock API Server & Deploy Runner + SecretStore', () => {
  it('ZIP sanitizer chặn Zip Slip (..), ổ đĩa/UNC, ADS (:), ký tự điều khiển và lọc thư mục khi xuất', () => {
    assert.equal(sanitizeEntryName('src/app.ts').ok, true)
    assert.equal(sanitizeEntryName('../evil.txt').ok, false)
    assert.equal(sanitizeEntryName('C:\\Windows\\system32\\a.dll').ok, false)
    assert.equal(sanitizeEntryName('\\\\server\\share\\file.txt').ok, false)
    assert.equal(sanitizeEntryName('file.txt:stream').ok, false)
    assert.equal(sanitizeEntryName('bad\x01name.txt').ok, false)

    assert.equal(detectCommonRoot(['proj/index.html', 'proj/src/a.ts']), 'proj')
    assert.equal(stripRootFolder('proj/src/a.ts', 'proj'), 'src/a.ts')

    assert.equal(shouldExcludeForExport('node_modules/pkg/index.js', false), true)
    assert.equal(shouldExcludeForExport('.git/HEAD', false), true)
    assert.equal(shouldExcludeForExport('.git/HEAD', true), false)
    assert.equal(shouldExcludeForExport('src/App.tsx', false), false)
    assert.match(formatBytes(2048), /KB|KiB/i)
  })

  it('ZIP thật: export → inspect → extract an toàn; từ chối ZIP hỏng và ZIP chứa Zip Slip traversal', async () => {
    await withTempDir('pm-zip-', async (dir) => {
      const srcDir = join(dir, 'my-proj')
      await fs.mkdir(join(srcDir, 'src'), { recursive: true })
      await fs.mkdir(join(srcDir, 'node_modules', 'dep'), { recursive: true })
      await fs.writeFile(join(srcDir, 'index.html'), '<h1>Hello ZIP</h1>', 'utf8')
      await fs.writeFile(join(srcDir, 'src', 'main.ts'), 'export const v = 1\n', 'utf8')
      await fs.writeFile(join(srcDir, 'node_modules', 'dep', 'x.js'), 'ignored', 'utf8')

      const exportedZip = join(dir, 'out.zip')
      const exp = await exportProjectToZip({ root: srcDir, zipPath: exportedZip, includeGit: false })
      assert.equal(exp.ok, true)

      const info = await inspectZipFile(exportedZip)
      assert.equal(info.ok, true)
      assert.equal(info.fileCount, 2)

      const extractDir = join(dir, 'extracted')
      const ext = await extractZipSafely(exportedZip, extractDir)
      assert.equal(ext.ok, true)
      assert.match(await fs.readFile(join(extractDir, 'index.html'), 'utf8'), /Hello ZIP/)

      // ZIP hỏng phải bị từ chối
      const corruptZip = join(dir, 'corrupt.zip')
      await fs.writeFile(corruptZip, 'not-a-valid-zip', 'utf8')
      const corruptInfo = await inspectZipFile(corruptZip)
      assert.equal(corruptInfo.ok, false)

      // ZIP chứa đường dẫn traversal (Zip Slip) thực sự trong binary phải bị chặn hoàn toàn, không tạo tệp ngoài targetDir
      const slipZip = join(dir, 'slip.zip')
      await createMaliciousZipSlip(slipZip, 'xx/escaped.txt', '../escaped.txt', 'pwned')
      const slipTarget = join(dir, 'slip-out')
      const slipRes = await extractZipSafely(slipZip, slipTarget)
      assert.equal(slipRes.ok, false)
      await assert.rejects(() => fs.access(join(dir, 'escaped.txt')))
    })
  })

  it('MockApiServer chạy HTTP thật: khớp route/method/status/CORS, lưu đọc cấu hình và dừng sạch', async () => {
    assert.equal(normalizeMockPath('api/users/'), '/api/users')
    const cfgCheck = normalizeMockConfig({
      port: 0,
      routes: [
        { id: 'r1', method: 'GET', path: '/api/users', status: 200, delayMs: 0, enabled: true, body: '{"id":42,"name":"An"}' },
        { id: 'r2', method: 'POST', path: '/api/orders', status: 201, delayMs: 0, enabled: true, body: '{"created":true}' },
      ],
    })
    assert.equal(cfgCheck.errors.length, 0)
    assert.ok(matchMockRoute(cfgCheck.config.routes, 'GET', '/api/users'))
    assert.equal(matchMockRoute(cfgCheck.config.routes, 'DELETE', '/api/users'), null)

    await withTempDir('pm-mock-', async (dir) => {
      await writeMockConfig(dir, cfgCheck.config)
      const loaded = await readMockConfig(dir)
      assert.equal(loaded?.routes.length, 2)

      const server = new MockApiServer()
      try {
        const started = await server.start(cfgCheck.config, dir)
        assert.equal(started.running, true)
        assert.ok(started.url)

        const getRes = await fetch(`${started.url}/api/users`)
        assert.equal(getRes.status, 200)
        assert.equal((await getRes.json()).name, 'An')

        const postRes = await fetch(`${started.url}/api/orders`, { method: 'POST', body: '{}' })
        assert.equal(postRes.status, 201)

        const notFound = await fetch(`${started.url}/api/unknown`)
        assert.equal(notFound.status, 404)
      } finally {
        await server.stop()
      }
    })
  })

  it('Deploy runner che secret trong log/lỗi, bắt URL triển khai và SecretStore mã hoá/giải mã bền vững', async () => {
    assert.equal(parseDeployUrl('Deployed to https://demo-app.vercel.app successfully!'), 'https://demo-app.vercel.app')
    assert.equal(parseDeployUrl('no url here'), null)
    assert.equal(redactSecrets('token=my_super_secret_token_99', ['my_super_secret_token_99']).includes('my_super_secret_token_99'), false)
    assert.match(deployErrorMessage(2, 'build failed'), /2/)
    assert.equal(idleDeployState().status, 'idle')

    await withTempDir('pm-deploy-', async (dir) => {
      const secret = 'tok_live_secret_value_abc123'
      const logs = []
      const ok = await runDeployCommand({
        command: `node -e "console.log('using ${secret}'); console.log('Live: https://shop.netlify.app')"`,
        cwd: dir,
        secrets: [secret],
        onLog: (l) => logs.push(l.text),
      })
      assert.equal(ok.ok, true)
      assert.equal(ok.url, 'https://shop.netlify.app')
      assert.equal(logs.join('\n').includes(secret), false, 'log deploy tuyệt đối không được lộ secret')

      const fail = await runDeployCommand({
        command: `node -e "console.error('boom ${secret}'); process.exit(3)"`,
        cwd: dir,
        secrets: [secret],
      })
      assert.equal(fail.ok, false)
      assert.equal((fail.error || '').includes(secret), false, 'thông báo lỗi tuyệt đối không được lộ secret')

      // SecretStore với async safeStorage codec
      const storeFile = join(dir, 'secret.json')
      const store = createSecretStore(storeFile, {
        isAsyncEncryptionAvailable: async () => true,
        encryptStringAsync: async (v) => Buffer.from(`enc:${v}`, 'utf8'),
        decryptStringAsync: async (buf) => ({ result: buf.toString('utf8').replace(/^enc:/, '') }),
      })
      assert.equal(await store.isAvailable(), true)
      await store.save('my-token-xyz')
      const rawOnDisk = await fs.readFile(storeFile, 'utf8')
      assert.equal(rawOnDisk.includes('my-token-xyz'), false, 'tệp trên đĩa không được lưu plaintext token')
      assert.equal(await store.load(), 'my-token-xyz')
      await store.save(null)
      assert.equal(await store.load(), null)

      // PM-QA-005: sanitizeDeployTokenEnv chỉ nhận tên biến môi trường hợp lệ
      assert.equal(typeof deployShared.sanitizeDeployTokenEnv, 'function')
      assert.equal(deployShared.sanitizeDeployTokenEnv('MY_CUSTOM_TOKEN', 'vercel'), 'MY_CUSTOM_TOKEN')
      assert.equal(deployShared.sanitizeDeployTokenEnv('BAD=NAME', 'vercel'), 'VERCEL_TOKEN')
      assert.equal(deployShared.sanitizeDeployTokenEnv('', 'netlify'), 'NETLIFY_AUTH_TOKEN')

      // PM-QA-024: SecretStore.available không trả true lạc quan trước khi isAsyncEncryptionAvailable hoàn tất
      const unavailStore = createSecretStore(join(dir, 'unavail.json'), {
        isAsyncEncryptionAvailable: async () => false,
      })
      assert.equal(unavailStore.available, false, 'không được trả true lạc quan trước khi async check xong')
      assert.equal(await unavailStore.isAvailable(), false)

      // PM-QA-024: lỗi đọc tạm thời (không phải JSON hỏng) không được unlink tệp bí mật, còn JSON hỏng mới dọn
      const corruptFile = join(dir, 'corrupt-secret.json')
      await fs.writeFile(corruptFile, '{not-valid-json', 'utf8')
      const corruptStore = createSecretStore(corruptFile, {
        isEncryptionAvailable: () => true,
        encryptString: (v) => Buffer.from(v),
        decryptString: (b) => b.toString('utf8'),
      })
      assert.equal(await corruptStore.load(), null)
      await assert.rejects(() => fs.access(corruptFile), 'file JSON hỏng phải được dọn dẹp')

      // Khi file hợp lệ nhưng gặp lỗi tạm thời (EBUSY/keychain locked) tuyệt đối không được xoá file bí mật
      const validSecretFile = join(dir, 'valid-secret.json')
      let failOnce = true
      const resilientStore = createSecretStore(validSecretFile, {
        isEncryptionAvailable: () => true,
        encryptString: (v) => Buffer.from(`enc:${v}`, 'utf8'),
        decryptString: (b) => {
          if (failOnce) {
            failOnce = false
            throw Object.assign(new Error('Keychain locked'), { code: 'EBUSY' })
          }
          return b.toString('utf8').replace(/^enc:/, '')
        },
      })
      await resilientStore.save('keep-me-safe')
      assert.equal(await resilientStore.load(), null, 'lần đọc gặp lỗi tạm thời trả null')
      await fs.access(validSecretFile) // tệp hợp lệ vẫn còn nguyên trên đĩa
      assert.equal(await resilientStore.load(), 'keep-me-safe', 'lần đọc sau khi hết lỗi vẫn giải mã được secret')
    })
  })
})
