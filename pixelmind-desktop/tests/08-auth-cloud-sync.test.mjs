import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseEnvText, readSupabaseConfig } from '../electron/main/supabaseConfig.ts'
import { authErrorMessage, createAuthService } from '../electron/main/auth.ts'
import { canWrite, isCloudRole } from '../shared/cloud.ts'
import { decideMerge, hashPayload, stableStringify, syncDocs } from '../electron/main/cloudSync.ts'
import {
  buildSettingsSnapshot,
  buildTokensSnapshot,
  readSettingsPayload,
  readTokensPayload,
} from '../electron/main/cloudSnapshots.ts'
import { createCloudClient } from '../electron/main/supabaseCloud.ts'
import { DEFAULT_SETTINGS } from '../shared/types.ts'
import { DEFAULT_DESIGN_TOKENS } from '../shared/designTokens.ts'

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

describe('08. Xác thực Supabase Auth, Phân quyền Cloud & Đồng bộ Merge 3 chiều', () => {
  it('supabaseConfig đọc .env chính xác, chặn URL http thường và anonKey quá ngắn', () => {
    const parsed = parseEnvText('# comment\nSUPABASE_URL="https://demo.supabase.co/"\nSUPABASE_ANON_KEY=anon_key_12345678901234567890\n')
    assert.equal(parsed.SUPABASE_URL, 'https://demo.supabase.co/')
    assert.deepEqual(readSupabaseConfig(parsed), {
      url: 'https://demo.supabase.co',
      anonKey: 'anon_key_12345678901234567890',
    })
    assert.equal(readSupabaseConfig({ SUPABASE_URL: 'http://insecure.test', SUPABASE_ANON_KEY: 'a'.repeat(30) }), null)
    assert.equal(readSupabaseConfig({ SUPABASE_URL: 'https://ok.supabase.co', SUPABASE_ANON_KEY: 'short' }), null)
  })

  it('authService xử lý chưa cấu hình, đăng nhập thành công, sai mật khẩu, lỗi mạng và đăng xuất', async () => {
    assert.match(authErrorMessage(400, { error_description: 'Invalid login credentials' }), /email|mật khẩu/i)

    let savedRefresh = null
    const session = {
      load: async () => savedRefresh,
      save: async (v) => {
        savedRefresh = v
      },
    }

    // Chưa cấu hình Supabase → không được tạo phiên giả
    const unconfigured = createAuthService({ config: null, fetchImpl: fetch, session })
    assert.equal(unconfigured.state().status, 'unconfigured')
    const uncfgRes = await unconfigured.signIn('a@b.com', '123456')
    assert.equal(uncfgRes.ok, false)

    // Đăng nhập thành công → lưu refresh token, có access token
    const okAuth = createAuthService({
      config: { url: 'https://demo.supabase.co', anonKey: 'anon-key' },
      session,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            access_token: 'acc_123',
            refresh_token: 'ref_456',
            expires_in: 3600,
            user: { id: 'u1', email: 'dev@pixelmind.local' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    })
    const signed = await okAuth.signIn('dev@pixelmind.local', 'pass123')
    assert.equal(signed.ok, true)
    assert.equal(okAuth.state().status, 'signed-in')
    assert.equal(savedRefresh, 'ref_456')

    await okAuth.signOut()
    assert.equal(okAuth.state().status, 'signed-out')
    assert.equal(savedRefresh, null)

    // Lỗi mạng không lưu phiên
    const netErrAuth = createAuthService({
      config: { url: 'https://demo.supabase.co', anonKey: 'anon-key' },
      session,
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED')
      },
    })
    const netRes = await netErrAuth.signIn('dev@pixelmind.local', 'pass123')
    assert.equal(netRes.ok, false)
    assert.equal(savedRefresh, null)
  })

  it('Phân quyền cloud (owner/editor/viewer), snapshot settings/tokens và merge 3 chiều (push/pull/conflict/noop)', async () => {
    assert.equal(isCloudRole('owner'), true)
    assert.equal(isCloudRole('editor'), true)
    assert.equal(isCloudRole('viewer'), true)
    assert.equal(isCloudRole('admin'), false)
    assert.equal(canWrite('owner'), true)
    assert.equal(canWrite('editor'), true)
    assert.equal(canWrite('viewer'), false)
    assert.equal(canWrite(null), false)

    // Hash bất biến với thứ tự key JSON
    assert.equal(stableStringify({ b: 2, a: 1 }), stableStringify({ a: 1, b: 2 }))
    assert.equal(hashPayload({ b: 2, a: 1 }), hashPayload({ a: 1, b: 2 }))

    // Quyết định merge 3 chiều
    assert.equal(decideMerge({ localHash: 'h1', remoteHash: 'h1', lastSyncedHash: 'h1' }), 'noop')
    assert.equal(decideMerge({ localHash: 'h2', remoteHash: 'h1', lastSyncedHash: 'h1' }), 'push')
    assert.equal(decideMerge({ localHash: 'h1', remoteHash: 'h2', lastSyncedHash: 'h1' }), 'pull')
    assert.equal(decideMerge({ localHash: 'h2', remoteHash: 'h3', lastSyncedHash: 'h1' }), 'conflict')

    // Snapshots giữ dữ liệu hợp lệ và bỏ qua payload sai schema
    const setSnap = buildSettingsSnapshot(DEFAULT_SETTINGS)
    assert.ok(readSettingsPayload(setSnap))
    assert.equal(readSettingsPayload({ schemaVersion: 999 }), null)

    const tokSnap = buildTokensSnapshot(DEFAULT_DESIGN_TOKENS)
    assert.ok(readTokensPayload(tokSnap))
    assert.equal(readTokensPayload('invalid'), null)

    // Chạy syncDocs thực tế: local đổi → phải push đúng lên adapter
    let pushedPayload = null
    let pushedHash = null
    const oldHash = hashPayload({ theme: 'dark' })
    const summary = await syncDocs(
      {
        pull: async () => ({ doc: 'settings', payload: { theme: 'dark' }, updatedAt: '2026-12-06T00:00:00Z' }),
        push: async (_doc, payload) => {
          pushedPayload = payload
        },
      },
      [{ doc: 'settings', payload: { theme: 'light' } }],
      {
        lastSynced: { settings: oldHash },
        onPull: async () => {},
        onPush: async (_doc, hash) => {
          pushedHash = hash
        },
        onConflict: async () => '/tmp/backup.json',
      },
    )
    assert.deepEqual(pushedPayload, { theme: 'light' })
    assert.equal(pushedHash, hashPayload({ theme: 'light' }))
    assert.deepEqual(summary.pushed, ['settings'])

    // CloudClient chặn gọi khi thiếu accessToken
    const client = createCloudClient({
      baseUrl: 'https://demo.supabase.co',
      anonKey: 'anon',
      accessToken: () => null,
      fetchImpl: fetch,
    })
    await assert.rejects(() => client.pull('ws-1', 'settings'))
  })
})
