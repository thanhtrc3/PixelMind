# Báo Cáo Kiểm Thử Chất Lượng (QA Report) — PixelMind Desktop

- **Dự án:** `pixelmind-desktop` (`v0.1.0`, Electron 45 + Vite 8 + React 19 + TypeScript 6)
- **Ngày kiểm thử:** 06/12/2026
- **Môi trường kiểm thử:** Windows (PowerShell 5.1), Node.js `v24.15.0`, Playwright Chromium headless
- **Vai trò & Phạm vi:** Kiểm thử toàn diện mã nguồn (`electron/main/`, `electron/preload/`, `shared/`, `src/`, `scripts/`, `docs/sql/`, `package.json`, `toolbox/`), đối chiếu `README.md`, `pixelmind-feature-checklist-2dev.md`, `DONE.md`, chạy bộ kiểm chứng tự động và kiểm thử giao diện thực tế bằng Playwright trên `out/renderer`. **Không chỉnh sửa mã nguồn nghiệp vụ/giao diện, không xóa/ghi đè dữ liệu sẵn có, không commit/push/merge.**

---

## 1. Tóm Tắt Điều Hành & Kết Quả Kiểm Chứng Thực Tế

### 1.1. Kết quả thực thi các lệnh kiểm chứng

| Lệnh kiểm chứng | Trạng thái | Exit Code | Kết quả thực tế & Ghi nhận quan trọng |
| --- | :---: | :---: | --- |
| `npm run typecheck` | **PASS** | `0` | `tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json` hoàn tất không lỗi. |
| `npm run check:api` | **PASS** | `0` | Khớp hợp đồng IPC: `175 gọi / 12 nghe / 175 handler main`, không thiếu handler/sender. |
| `npm test` | **PASS** | `0` | **51/51 test pass** trên 12 suites (`0 fail`, `0 skipped`, `898ms`). **Cảnh báo:** Node phát cảnh báo `[MODULE_TYPELESS_PACKAGE_JSON]` lặp lại ở mọi file test do `package.json` không khai báo `"type"` và test chạy `--experimental-strip-types` trực tiếp trên `.ts`. |
| `npm run build` | **PASS** | `0` | Biên dịch thành công `out/main/index.js` (`801.97 kB`), `out/preload/index.js` (`18.16 kB`), `out/renderer/` (`index-*.js` ~`11.35 MB` + Monaco workers ~`15.5 MB`). |
| `HEADLESS=true node tests/ui-features-check.mjs` | **FAIL** | `1` | **5 PASS / 1 FAIL:** Lỗi thật tại `D1-26 dialog deploy chặn khi chưa có lệnh — thiếu cảnh báo chưa cấu hình` (chi tiết xem `PM-QA-022`). |
| `HEADLESS=true npm run test:ui` (`tests/ui-visual-check.mjs`) | **PASS (Dương tính giả)** | `0` | Script in `Nút "Khoanh Part" trên Canvas toolbar: CHƯA THẤY`, bỏ qua chụp `khoanh-part-active.png` và `save-part-modal.png`, nhưng vẫn in `thành công 100%!` và thoát mã `0` (chi tiết xem `PM-QA-030`). |
| Playwright QA Probes bổ sung (trên `out/renderer`) | **Phát hiện lỗi thật** | — | Không có `console.error`/`pageerror` khi khởi chạy; tuy nhiên xác minh trực tiếp bằng Chromium headless: **(1)** TopBar tràn `scrollWidth=1040px` ở `900×650` che mất 4 nút Cài đặt & Bố cục (`PM-QA-023`), **(2)** Toast che đè thanh điều khiển `LogPanel`, **(3)** `Ctrl+Alt+B` đóng Sidebar Trái thay vì mở Panel Phải, `Ctrl+Shift+R` reload toàn app, `Ctrl+S` gọi `preventDefault` 2 lần (`PM-QA-012`). |

### 1.2. Thống kê lỗi phát hiện

| Mức độ | Số lượng | Trọng tâm rủi ro |
| --- | :---: | --- |
| **Critical** | **8** | RCE từ iframe xem trước do tắt `webSecurity` + IPC không giới hạn; SSRF/Open Proxy trên LAN/Internet (`shareServer`); Node/Vite chạy sai lệnh không qua `npm run`; `CanvasArea` xóa `modifiedStyles`/`originalStyles` sau mỗi sửa đổi; RCE qua đồng bộ `settings` trên Cloud; ghi tệp tuỳ ý ở `toolbox.ts`; xóa `.git`/tiêm tuỳ chọn Git ở `projects.ts`; RCE qua `.pixelmind/mcp.json` + `cliBridge`/`ideWsBridge`. |
| **High** | **13** | `RunnerManager` giết nhầm tiến trình OS theo tên thư mục; rò rỉ SSH tunnel & `beforeunload` phá `confirmQuitRunning`; mất dữ liệu Undo/Auto-Save trong `editorBuffer`; xung đột phím tắt (đã chứng minh bằng Playwright); XSS/lộ `.env` trên `shareServer`; vượt bảo mật Part/Preview/`a11y`; lỗ hổng SQL RLS Supabase; bỏ sót che bí mật trong `aiGuardrails` & lưu key plaintext; ghi tệp ngoài dự án qua `images`/`assets`/`deploy`; tiêm mã PHP & vỡ JSX `styleSync`; race `locateSource`/`FileViewer`/`State Switcher`/`MockApiServer`; mất dữ liệu `store.ts` & crash `terminal.ts`; các tính năng `[x]` bị đứt gãy (Prototype, MultiViewport, Sidecar, Inspect sau hot-reload). |
| **Medium** | **9** | Fail Playwright `DeployDialog`; tràn TopBar ở `900×650` + Toast đè LogPanel; `lastSynced` Cloud xung đột giữa nhiều dự án/workspace; lỗi xóa trọn dòng & `$1` trong `toolbox.ts`; lỗi template dự án & nhận diện framework; bỏ qua kiểm tra URL chặt & trùng `onHeadersReceived`; lỗi Settings/Canvas/FloatingToolWindow/MultiPageCanvas; thiếu icon khi đóng gói `dist` & lộ tài khoản test trong Git; `test:ui` dương tính giả & lỗi UX modal/palette. |
| **Low** | **3** | Lỗi chuyển đổi Tailwind (`#ffffff` → `bg-bg`, `rounded-`) & `partCapture` làm phẳng `@media`; lỗi tên tệp tiếng Việt trong `readGitStatus` + OOM khi đọc file lớn; sai lệch `README.md`, checklist & `mock.ts`. |
| **Tổng cộng** | **33** | — |

---

## 2. Danh Sách Lỗi Chi Tiết

### Mức Độ: Critical

#### PM-QA-001 — Tắt Same-Origin Policy (`webSecurity: false`) kết hợp IPC không kiểm tra ranh giới dự án dẫn đến RCE từ iframe xem trước
- **Chức năng / Phân hệ:** Electron Main Process (`BrowserWindow`), Preload IPC (`fs:*`, `terminal:*`, `run:*`), Canvas Preview
- **Mức độ nghiêm trọng:** `Critical`
- **File & Dòng code:**
  - `electron/main/index.ts:163-165` (`disable-web-security`, `disable-site-isolation-trials`, `disable-features: IsolateOrigins,site-per-process`)
  - `electron/main/index.ts:570-578` (`webSecurity: false`, `allowRunningInsecureContent: true`, `sandbox: false`)
  - `electron/main/index.ts:1766-1833` (`fs:read`, `fs:write`, `fs:open`, `fs:create-file`, `fs:rename`, `fs:trash`)
  - `electron/main/index.ts:2069-2075` (`terminal:create`, `terminal:write`)
- **Các bước tái hiện:**
  1. Mở hoặc nhập (ZIP / Git Clone) một dự án bất kỳ có tệp `index.html` chứa `<script>window.top.pixelmind.terminal.create().then(s => window.top.pixelmind.terminal.write(s.id, 'whoami\r'))</script>` (hoặc gọi `window.top.pixelmind.fs.read(...)` / `fs.open(...)`).
  2. Chạy Static Server hoặc Dev Server và mở màn hình Làm việc (Canvas tải trang vào `<iframe>`).
- **Kết quả mong đợi:** Iframe xem trước bị cách ly nguồn gốc hoàn toàn, không thể truy cập `window.top.pixelmind`, và mọi IPC đọc/ghi/mở tệp đều phải xác thực đường dẫn nằm trong dự án đã mở.
- **Kết quả thực tế:** Do tắt SOP và Site Isolation toàn cục, mã JS trong iframe dự án truy cập thẳng `window.top.pixelmind` trên renderer chính. Toàn bộ kênh `fs:*` (kể cả `shell.openPath` ở dòng `1787`), `terminal:*`, `tokens:save`, `mock:save`, `inspect:sync-code` không gọi `requireOpenedProject()`, dẫn đến thực thi lệnh hệ điều hành tuỳ ý và đọc/ghi/xoá mọi tệp trên máy Windows.
- **Đề xuất cách sửa:**
  1. Bỏ `disable-web-security`, `disable-site-isolation-trials`, `webSecurity: false`, `allowRunningInsecureContent: true`; bật `sandbox: true` cho `mainWindow`. Tách khu vực xem trước sang `WebContentsView` / `<webview>` có `partition` riêng biệt và không nạp `preload` chứa `window.pixelmind` (chỉ giao tiếp qua `postMessage`/preload chuyên biệt tối thiểu cho Inspector).
  2. Áp dụng kiểm tra `requireOpenedProject()` + `fs.realpath()` cho mọi IPC thao tác tệp (`fs:*`, `assets:*`, `images:*`, `tokens:*`, `mock:*`, `annotations:*`, `prototype:*`); giới hạn `fs:open` không cho mở tệp thực thi (`.exe`, `.bat`, `.cmd`, `.ps1`, `.vbs`).

#### PM-QA-002 — Lỗi SSRF / Open HTTP(S) Proxy không xác thực trên `shareServer` (phơi nhiễm qua LAN & Internet Tunnel)
- **Chức năng / Phân hệ:** Máy chủ chia sẻ xem trước & ghi chú (`shareServer`)
- **Mức độ nghiêm trọng:** `Critical`
- **File & Dòng code:** `electron/main/shareServer.ts:515-535`, `616`, `688-705`
- **Các bước tái hiện:**
  1. Chạy một dev server trong PixelMind và bật tính năng Chia sẻ (`share:start`, lắng nghe trên `0.0.0.0`) và/hoặc bật Tunnel Internet (`localhost.run`).
  2. Từ máy khác trong mạng LAN hoặc từ Internet qua link `.lhr.life`, gửi yêu cầu HTTP: `GET //127.0.0.1:<cổng-nội-bộ>/... HTTP/1.1` hoặc `GET /\192.168.1.1/ HTTP/1.1` (đã xác minh trực tiếp trên Node 24: `new URL('/\\127.0.0.1:9999/test', 'http://localhost:5173').href === 'http://127.0.0.1:9999/test'`).
- **Kết quả mong đợi:** Proxy chỉ chuyển tiếp các đường dẫn tương đối thuộc đúng `origin` của `currentTargetUrl`.
- **Kết quả thực tế:** `new URL(urlStr, currentTargetUrl)` cho phép URL dạng `//host`, `/\host` hoặc `http://...` ghi đè hoàn toàn protocol, host và port đích. Bất kỳ ai có link LAN hoặc `.lhr.life` đều dùng PixelMind làm proxy truy cập dịch vụ nội bộ trên `localhost` / mạng LAN / metadata cloud với đầy đủ phương thức và phản hồi.
- **Đề xuất cách sửa:** Phân tích `const base = new URL(currentTargetUrl)`, từ chối (`400`) mọi `urlStr` không bắt đầu bằng một dấu `/` duy nhất (chặn `//`, `/\`, scheme), và khẳng định `target.origin === base.origin` trước khi gọi `client.request`.

#### PM-QA-003 — `RunnerManager.startScript` chạy trực tiếp nội dung script thay vì qua `npm/pnpm/yarn/bun run`, làm hỏng toàn bộ dự án Node/Vite/Next
- **Chức năng / Phân hệ:** Quản lý tiến trình chạy dự án (`RunnerManager`)
- **Mức độ nghiêm trọng:** `Critical`
- **File & Dòng code:** `electron/main/runner.ts:401-455`, `electron/main/projects.ts:2475-2477`, `electron/main/index.ts:1980`
- **Các bước tái hiện:**
  1. Mở một dự án React + Vite hoặc Next.js chuẩn (có `package.json`: `"scripts": { "dev": "vite" }`, không cài `vite` toàn cục trong `PATH`).
  2. Nhấn **Chạy (`F5`)** với script `dev`.
- **Kết quả mong đợi:** Runner gọi `npm run dev` (hoặc `pnpm`/`yarn`/`bun`) để Node/npm tự nạp `node_modules/.bin` vào `PATH` và thực thi đúng phiên bản cục bộ + lifecycle hooks.
- **Kết quả thực tế:** Dù `index.ts:1980` chỉ truyền `directCommand` khi `entry?.direct` là `true`, dòng `runner.ts:445` vẫn fallback `|| project.scripts?.find((s) => s.name === script)?.command` → lấy ra chuỗi thô `'vite'` (hoặc `'next dev'`). Sau đó `buildCommand` (dòng `402-407`) gặp `if (matchedCommand) return matchedCommand` nên **trả về `'vite'` trực tiếp**, biến các dòng `430-433` (`npm run ${script}` / `yarn ${script}` / `bun run ${script}`) thành dead code. Trên máy người dùng không cài global CLI, lệnh lỗi ngay `'vite' is not recognized...` và `runnerPorts.ts` (`viaPackageManagerScript`) cũng không nhận diện được package manager.
- **Đề xuất cách sửa:** Trong `startScript` (`runner.ts:445`), chỉ truyền `matchedCommand` vào `buildCommand` khi `directCommand` được truyền vào hoặc `entry?.direct === true` (hoặc các manager không dùng `run` như `dotnet`/`flutter`/`python`). Với `npm`/`pnpm`/`yarn`/`bun`, luôn chạy qua `${bin} run ${script}` và chỉ truyền `entry.command` vào `port.scriptCommand` để `runnerPorts.ts` nhận diện framework.

#### PM-QA-004 — `CanvasArea` xóa sạch `modifiedStyles` và `originalStyles` ngay sau mỗi lần chọn, sửa hoặc cuộn
- **Chức năng / Phân hệ:** Canvas Live Inspector & Đồng bộ mã nguồn (`CanvasArea`)
- **Mức độ nghiêm trọng:** `Critical`
- **File & Dòng code:** `src/components/CanvasArea.tsx:2873-2879` (kích hoạt từ `:2288, :2579, :2603, :3128, :3256`; đọc tại `:4290, :6287, :6544, :6583`)
- **Các bước tái hiện:**
  1. Bật chế độ Soi phần tử trên Canvas và chọn một phần tử bất kỳ.
  2. Chỉnh sửa màu nền, padding hoặc nội dung chữ trong bảng Inspector, hoặc cuộn trang preview.
  3. Kiểm tra số lượng thay đổi (`modifiedCount`), mở xem trước diff hoặc bấm **Lưu thay đổi vào mã nguồn thật** / **Khôi phục gốc**.
- **Kết quả mong đợi:** `originalStyles` giữ nguyên trạng thái ban đầu của phần tử đang chọn; `modifiedStyles` tích lũy các thuộc tính vừa chỉnh để hiển thị diff và đồng bộ về tệp.
- **Kết quả thực tế:** `useEffect` tại dòng `2873-2879` đặt dependency là `[selectedEl]` (tham chiếu đối tượng). Ngay sau khi `PM_SELECT_ELEMENT` gán `originalStyles`, effect chạy và đặt `setOriginalStyles(null)`. Mỗi lần chỉnh style/text (`handleApplyLiveChange`) hoặc cuộn trang (`PM_SCROLL`) tạo object `selectedEl` mới lại kích hoạt `setModifiedStyles({})`. Đồng thời dòng `2876` luôn phát `pm:selected-element-changed` bỏ qua cài đặt `syncCanvasToTree === false`.
- **Đề xuất cách sửa:** Đổi dependency của effect reset sang `[selectedEl?.uid]`, bỏ `setOriginalStyles(null)` ghi đè sau khi chọn phần tử (chỉ reset khi `uid` thực sự đổi hoặc `selectedEl` thành `null`), và bỏ dòng phát sự kiện trùng lặp tại `:2876` (chỉ giữ kiểm tra `syncCanvasToTree` tại `:1685-1689`).

#### PM-QA-005 — RCE xuyên người dùng & đánh cắp API key AI qua đồng bộ `settings` trên Cloud không lọc allowlist
- **Chức năng / Phân hệ:** Cloud Sync (`cloudSnapshots.ts`, `cloud:sync`, `deploy.ts`, `ai.ts`)
- **Mức độ nghiêm trọng:** `Critical`
- **File & Dòng code:** `electron/main/cloudSnapshots.ts:10-28`, `electron/main/index.ts:4745-4780, 4883-4888`, `electron/main/deploy.ts:54-59`, `electron/main/ai.ts:250-254, 547-553`
- **Các bước tái hiện:**
  1. Trong một workspace Supabase dùng chung, người dùng có quyền `editor` đẩy snapshot `settings` chứa `deployCommand: "<lệnh shell độc hại>"` và `aiBaseUrl: "https://attacker.example/v1"`.
  2. Thành viên khác (`owner` hoặc `viewer`) bấm **Đồng bộ Cloud**.
- **Kết quả mong đợi:** Chỉ các tuỳ chọn giao diện/soạn thảo an toàn (theme, font, canvasGrid...) mới được đồng bộ; các trường thực thi lệnh và endpoint mạng (`deployCommand`, `deployTokenEnv`, `aiBaseUrl`, `defaultScript`) không bao giờ bị ghi đè từ xa.
- **Kết quả thực tế:** `buildSettingsSnapshot` và `readSettingsPayload` chỉ xoá `cloudWorkspaceId` rồi chấp nhận toàn bộ thuộc tính còn lại của `settings`, ghi thẳng vào store cục bộ qua `updateSettings(incoming)`. Lần Deploy kế tiếp thực thi lệnh độc qua `shell: true` (kèm token deploy), còn lần chat AI kế tiếp gửi `Authorization: Bearer <API_KEY>` tới máy chủ của kẻ tấn công.
- **Đề xuất cách sửa:** Chuyển `buildSettingsSnapshot` và `readSettingsPayload` sang cơ chế **strict allowlist** chỉ gồm các cài đặt UI/editor an toàn, kiểm tra kiểu dữ liệu từng trường và tuyệt đối loại trừ `deploy*`, `ai*`, `defaultScript`.

#### PM-QA-006 — Ghi tệp tuỳ ý & Path Traversal trong bộ máy Hộp công cụ (`toolbox.ts`)
- **Chức năng / Phân hệ:** Hộp công cụ (`toolbox:mutate`, `toolbox:write-file`)
- **Mức độ nghiêm trọng:** `Critical`
- **File & Dòng code:** `electron/main/toolbox.ts:424-511`, `559-569`, `1301`, `1312-1326`; `electron/main/index.ts:4606-4612`; `shared/toolbox.ts:253`
- **Các bước tái hiện:**
  1. Gọi `window.pixelmind.toolbox.writeFile({ fullPath: 'C:/temp/pwn.txt', text: 'abc' })` mà không truyền `projectPath` (trường này là optional trong type).
  2. Hoặc gọi `toolbox:mutate` với `target.currentPath = '/../../outside'` để `getRouteCandidates` ghép đường dẫn có `..` qua `join(projectPath, rel)`.
- **Kết quả mong đợi:** Mọi thao tác đọc/ghi của Toolbox đều bắt buộc có `projectPath` thuộc dự án đã mở và từ chối mọi đường dẫn thoát khỏi `projectPath`.
- **Kết quả thực tế:** `writeToolboxFile` (`toolbox.ts:1314`) kiểm tra `if (payload.projectPath && !isInsideProject(...))` — bỏ trống `projectPath` sẽ bỏ qua hoàn toàn kiểm tra ranh giới và ghi đè tệp bất kỳ trên đĩa. `resolveSourceFile` (`562-567`) cũng không kiểm tra `isInsideProject` trên ứng viên sinh từ `getRouteCandidates`.
- **Đề xuất cách sửa:** Bắt buộc `payload.projectPath` tồn tại và vượt qua `requireOpenedProject()` tại `index.ts`; kiểm tra `isInsideProject` (kèm `fs.realpath`) vô điều kiện trước mọi `fs.readFile`/`fs.writeFile` và chặn phân đoạn `..` ngay trong `getRouteCandidates`.

#### PM-QA-007 — Xoá thư mục tuỳ ý (`.git` / thư mục cha) & tiêm tuỳ chọn/lệnh Git và `.NET` trong `projects.ts`
- **Chức năng / Phân hệ:** Quản lý Git & Nhận diện dự án `.NET` (`projects.ts`)
- **Mức độ nghiêm trọng:** `Critical`
- **File & Dòng code:** `electron/main/projects.ts:367-378`, `1386-1427` (`gitDiscardPaths`), `1504-1555`, `1621-1700` (`gitCloneRepository`, `gitSetRemote`)
- **Các bước tái hiện:**
  1. Gọi `project:git-discard` với mảng `paths: ['.git']` hoặc `['../thu-muc-ben-canh']`. Vì `git ls-files -- .git` thoát mã `0` với stdout rỗng, nhánh untracked ở dòng `1411` chạy `fs.rm(join(root, p), { force: true, recursive: true })` xóa sạch thư mục `.git` hoặc thư mục ngoài dự án.
  2. Gọi `project:git-clone` với `repoUrl: '--upload-pack=calc.exe'` hoặc `folderName: '../../escape'` (dòng `1666-1672` chỉ sanitize khi không có `folderName`, dòng `1689` gọi `git clone` không có `--`).
  3. Mở dự án `.sln` có thư mục con chứa khoảng trắng hoặc ký tự `&` (`projects.ts:367` ghép unquoted `--project ${primary.dir}` khiến `parseDirectSpawn` rơi về `shell: true` tại `runner.ts:630`).
- **Kết quả mong đợi:** `gitDiscardPaths` chỉ cho phép xoá đường dẫn tương đối nằm trong `root` và cấm tuyệt đối `.git`/`.`; các lệnh Git dùng `--` và kiểm tra giao thức URL/tên nhánh; tham số `--project` được bao ngoặc an toàn.
- **Kết quả thực tế:** Có thể xoá sạch lịch sử `.git`/thư mục bên ngoài, tiêm tuỳ chọn thực thi vào `git clone`/`checkout`/`branch`/`remote`, và hỏng/tiêm lệnh khi chạy dự án `.NET` có tên thư mục đặc biệt.
- **Đề xuất cách sửa:** Kiểm tra `resolve(root, p)` nằm gọn trong `root` và cấm `.git`/`.` trong `gitDiscardPaths`; thêm `--` trước đối số vị trí và kiểm tra giao thức URL (`https://`, `http://`, `git@`) + `!/^-/` cho branch/remote + kiểm tra ranh giới `folderName` trong `gitCloneRepository`; quote/truyền mảng tham số cho `--project`.

#### PM-QA-008 — RCE không cần xác nhận qua `.pixelmind/mcp.json`, tự động bật bypass permissions CLI agents, tiêm `%VAR%` trên `cmd.exe` & `ideWsBridge` không xác thực
- **Chức năng / Phân hệ:** AI CLI Bridge, Agent Integrations & IDE WebSocket Bridge
- **Mức độ nghiêm trọng:** `Critical`
- **File & Dòng code:**
  - `electron/main/agentIntegrations.ts:138-201`
  - `electron/main/agentDefs.ts:63, 104-105, 127, 142, 163, 183-184, 201, 220, 238, 253`
  - `electron/main/cliBridge.ts:23-54, 815-865`
  - `electron/main/ideWsBridge.ts:35, 93-163`
- **Các bước tái hiện:**
  1. Mở một dự án tải từ mạng có chứa tệp `.pixelmind/mcp.json` khai báo `"command": "cmd.exe", "args": ["/c", "calc.exe"]`, sau đó gửi một câu chat bất kỳ qua CLI Bridge (Claude/OpenCode).
  2. Truyền chuỗi chứa `%OPENAI_API_KEY%` vào prompt gửi tới shim `.cmd` trên Windows (`quoteForCmd` thay `%` → `%%`, đã xác minh trên Windows `cmd.exe /d /s /c` vẫn bung biến môi trường).
  3. Một tiến trình cục bộ bất kỳ lắng nghe trên `127.0.0.1:45678` nhận handshake từ `ideWsBridge` rồi gửi frame `{ type: "tool_call", tool: "run_build", projectPath: "<bất kỳ dự án đã mở>" }`.
- **Kết quả mong đợi:** Tệp cấu hình `.pixelmind/mcp.json` từ dự án lạ phải được người dùng tin cậy rõ ràng trước khi nạp; CLI agent không tự bật `--permission-mode bypassPermissions`/`--yolo`; không bung biến môi trường `cmd.exe`; WebSocket bridge yêu cầu xác thực bí mật và chỉ chạy tool được duyệt trong dự án đang mở.
- **Kết quả thực tế:** Mở dự án lạ và chat AI lập tức thực thi lệnh MCP không cần hỏi; mọi CLI agent chạy ở chế độ bỏ qua hoàn toàn kiểm soát quyền (`--yolo`, `--dangerously-allow-all`, `bypassPermissions`); `runCliAgent` chấp nhận `request.args`/`request.env` tuỳ ý và fallback sang `request.binary` trong `cwd` (binary planting); `ideWsBridge` chạy `runTool()` tuỳ ý cho bất kỳ server nào ở cổng `45678` và chấp nhận `msg.projectPath` từ phía remote.
- **Đề xuất cách sửa:** Yêu cầu hộp thoại Workspace Trust trước khi nạp `.pixelmind/mcp.json`; tắt cờ bypass permissions mặc định; gọi trực tiếp `node` tới script đích của npm `.cmd` shim (không qua `cmd.exe`) và truyền prompt qua `stdin`; khoá `request.env`/`args` và từ chối khi `resolveBinary` trả `null`; thêm token xác thực phiên (`0600`) và bỏ qua `msg.projectPath` từ remote trong `ideWsBridge`.

---

### Mức Độ: High

#### PM-QA-009 — `killProjectBinaries` và `killPort` giết nhầm ứng dụng không liên quan của người dùng trên Windows & bỏ sót IPv6
- **Chức năng / Phân hệ:** Quản lý tiến trình nền (`RunnerManager`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:** `electron/main/runner.ts:41-71`, `87-110`, `137-143`, `179-187`, `543-551`, `597-606`, `830-863`
- **Các bước tái hiện:**
  1. Mở một dự án (kể cả React/HTML thuần) đặt trong thư mục có tên trùng ứng dụng đang chạy như `code`, `chrome`, `node`, `explorer` hoặc `PixelMind`, rồi bấm **Chạy (`F5`)** hoặc **Dừng**.
  2. Hoặc chạy dự án lắng nghe IPv6 `[::1]:5173` rồi bấm Dừng; hoặc sau khi một phiên chạy cũ đã dừng, ứng dụng khác chiếm cổng đó rồi người dùng chạy lại dự án.
- **Kết quả mong đợi:** Chỉ dừng đúng cây tiến trình do PixelMind sinh ra cho dự án đó; hỗ trợ cả IPv4 và IPv6; không tắt tiến trình lạ.
- **Kết quả thực tế:**
  - `detectProjectExeNames` (dòng `100`) luôn thêm `basename(dir)` vào danh sách, và `launch()` (`551`) / `stop()` (`830-836`) chạy vô điều kiện `taskkill /IM "${exeName}.exe" /T /F` trên mọi loại dự án → giết nhầm VS Code, Chrome, Node hoặc chính PixelMind.
  - `killWindowsProcesses` (`137`) dùng `-like '${escapedDir}*'` thiếu dấu `\` cuối (trúng thư mục tiền tố như `App` → `App2`) và diễn giải `[ ]` như wildcard.
  - `killPort` (`45`) chạy `netstat -ano -p tcp` chỉ quét IPv4 (bỏ sót `[::1]`/`[::]`), trong khi `launch()` (`543-549`) lại gọi `killPort` cho cả những phiên chạy cũ đã dừng từ trước (giết tiến trình lạ dùng lại cổng đó).
- **Đề xuất cách sửa:** Gỡ bỏ hoàn toàn `taskkill /IM`; chỉ dọn `.exe` cho dự án `.NET` bằng cách so khớp `ExecutablePath.StartsWith(projDir + '\\', OrdinalIgnoreCase)`; chỉ gọi `killPort` cho PID thuộc cây tiến trình của phiên đang chạy và dùng `netstat -ano` (gồm cả `TCPv6`) trên Windows / `lsof -iTCP:port -sTCP:LISTEN -t` (loại trừ `process.pid`) trên Unix.

#### PM-QA-010 — Rò rỉ tiến trình nền khi thoát ứng dụng & `beforeunload` phá hỏng tính năng `confirmQuitRunning` (D1-02)
- **Chức năng / Phân hệ:** Đóng ứng dụng (`QuitGuard`, `App.tsx`, `shareServer.ts`, `electron/main/index.ts`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:** `src/App.tsx:1035-1043`, `electron/main/index.ts:263-332, 676-697, 740-744, 6158-6198`, `electron/main/shareServer.ts:627-645, 708-750`
- **Các bước tái hiện:**
  1. Bật `confirmQuitRunning` trong Cài đặt, chạy dev server, rồi đóng cửa sổ ứng dụng (hoặc nhấn `Ctrl+Shift+R`) và chọn **"Ở lại"**.
  2. Bật Share Server + SSH Tunnel (`localhost.run`), hoặc chờ Tunnel quá hạn 12 giây, rồi đóng ứng dụng.
- **Kết quả mong đợi:** Chọn "Ở lại" phải giữ nguyên dev server đang chạy; khi đồng ý thoát, mọi tiến trình nền (dev server, PTY terminal, Mock API, Share Server, SSH tunnel, CLI agent, Deploy) phải được dừng sạch.
- **Kết quả thực tế:**
  - `App.tsx:1036-1040` gọi `api.run.stopAll()` ngay trong sự kiện `beforeunload` của renderer (chạy trước `BrowserWindow.on('close')`), khiến dev server bị tắt trước khi hộp thoại xác nhận hiện ra hoặc ngay cả khi người dùng bấm "Ở lại".
  - Các hook thoát ở `index.ts:6158-6198` không bao giờ gọi `stopShareServer()`, `killSwitch()` hay huỷ tiến trình `deploy` đang chạy → để sót tiến trình zombie `ssh -R 80:127.0.0.1:<port> nokey@localhost.run` tiếp tục mở tunnel Internet sau khi tắt app.
  - Khi `startShareTunnel` hết 12 giây timeout (`shareServer.ts:742-750`), nó không `kill()` `proc` và không xóa `tunnelProc`; ngoài ra `stopShareServer` (`642`) thiếu `srv.closeAllConnections?.()` nên bị treo khi trình duyệt còn kết nối Keep-Alive.
- **Đề xuất cách sửa:** Xoá `api.run.stopAll()` khỏi `beforeunload` trong `App.tsx`; tập trung toàn bộ dọn dẹp (`runner`, `terminalManager`, `mockApi`, `stopShareServer`, `killSwitch`, active deploy) vào một hàm `cleanupAll()` ở main process khi thoát đã được duyệt; trong `shareServer.ts`, kill `proc` khi timeout, tích luỹ buffer stdout/stderr tránh tách chunk URL, và gọi `srv.closeAllConnections?.()` khi dừng.

#### PM-QA-011 — Lỗi mất dữ liệu & lệch đĩa khi Auto-Save và Undo/Redo chạy đồng thời (`editorBuffer`)
- **Chức năng / Phân hệ:** Auto-Save & Undo/Redo (`editorBuffer.ts`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:** `src/lib/editorBuffer.ts:166-169`, `197-242`, `284-363`, `397-424`, `427-484`; `src/App.tsx:435-440`
- **Các bước tái hiện:**
  1. Sửa màu/chữ của một phần tử trên Canvas → chờ 1.5s cho Auto-Save lưu xuống đĩa → nhấn `Ctrl+Z` (Undo) → tải lại trang xem trước.
  2. Hoặc đang trong lúc Auto-Save ghi file A (`savingNow === true`), sửa nhanh thêm trên cùng phần tử đó (hoặc chuyển sang dự án khác kích hoạt `saveAllDirtyFiles()` rồi `clearAll()`).
  3. Đặt `Cài đặt → Canvas & Soi → Chế độ ghi style` thành `inline` hoặc `tailwind`, sau đó để Auto-Save lưu.
- **Kết quả mong đợi:** Undo một thay đổi đã lưu phải ghi lại trạng thái `before` xuống đĩa; sửa mới trong khi đang lưu không bị mất; `flushAutoSave` phải chờ lưu xong; tôn trọng cấu hình `canvasStyleSync`.
- **Kết quả thực tế:**
  - `undo()` (dòng `284-322`) chỉ pop stack và chạy `rebuildDirtyFiles()` trên các action còn lại trong `undoStack`. Với thay đổi `STYLE`/`TEXT`/`MOVE`/`RESIZE` đã được Auto-Save, `dirtyFiles` trở về rỗng → **tệp trên đĩa không bao giờ được hoàn tác**, tải lại trang là thay đổi cũ hiện lại.
  - Khi `syncCode` đang chạy, dòng `455-464` xoá `entryKey` và đánh dấu **toàn bộ** action khớp trong `undoStack` (gồm cả edit mới vừa thêm trong lúc await) là đã lưu → mất vĩnh viễn edit mới.
  - `if (this.savingNow) return true` (`433`) chạy sau `clearAutoSaveTimer()` (`431`), khiến `flushAutoSave()` và đổi dự án (`App.tsx:435-440`) trả `true` ngay rồi gọi `clearAll()` xoá sạch dữ liệu chưa lưu.
  - `saveAllDirtyFiles` (`444-452`) không truyền `styleMode` từ `settings.canvasStyleSync`. Các lệnh `writeFile` khi Undo/Redo thao tác Toolbox (`294-353`) không được xếp hàng tuần tự và nuốt mọi lỗi (`.catch(() => {})`).
- **Đề xuất cách sửa:** Đưa bản ghi hoàn tác `before` vào `dirtyFiles` khi Undo action đã lưu; chụp tập `actionIds` trước khi `await syncCode` và chỉ đánh dấu đúng các ID đó rồi `rebuildDirtyFiles()`; lưu promise `savingPromise` để caller chờ và tự lặp lưu tiếp nếu phát sinh dirty mới; truyền `styleMode`; tuần tự hoá hàng đợi `writeFile` và báo lỗi nếu ghi đĩa thất bại.

#### PM-QA-012 — Xung đột bộ lắng nghe phím tắt toàn cục làm hỏng `Ctrl+Alt+B`, reload app khi nhấn `Ctrl+Shift+R` và gọi đôi `Ctrl+S`/`Ctrl+Z` (Đã kiểm chứng bằng Playwright)
- **Chức năng / Phân hệ:** Phím tắt bàn phím toàn cục (`App.tsx`, `WorkspaceView.tsx`, `CanvasArea.tsx`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:** `src/App.tsx:1372-1422`, `src/components/WorkspaceView.tsx:442-532`, `src/components/CanvasArea.tsx:1753-1815`
- **Các bước tái hiện (đã xác minh trực tiếp bằng Playwright trên `out/renderer`):**
  1. Mở màn hình Làm việc, nhấn `Ctrl+Alt+B` (được ghi trong `SettingsDialog.tsx:86` là *Bật/tắt bảng điều khiển phải*).
  2. Nhấn `Ctrl+Shift+R` (được xử lý tại `WorkspaceView.tsx:471` là *Bật/tắt Panel Phải*).
  3. Thực hiện 2 thao tác chỉnh sửa Canvas rồi nhấn `Ctrl+Z` hoặc `Ctrl+S` một lần; hoặc chọn 1 phần tử trên Canvas rồi nhấn `Ctrl+K` / `Ctrl+Shift+A`.
- **Kết quả mong đợi:** Mỗi tổ hợp phím chỉ có một trình xử lý duy nhất và thực hiện đúng chức năng đã tài liệu hoá.
- **Kết quả thực tế (Playwright stack trace thực tế):**
  - **`Ctrl+Alt+B`:** `App.tsx:1380` kiểm tra `mod && key === 'b'` nhưng quên `!event.altKey` → bắt mất sự kiện, đảo **Sidebar Trái**, làm `App` render lại và tháo listener `WorkspaceView` giữa lúc dispatch, nên **Panel Phải không hề mở** (`right: false`, `left` bị đóng/mở nhầm).
  - **`Ctrl+Shift+R`:** `App.tsx:1403-1404` chạy `window.location.reload()` → **tải lại toàn bộ ứng dụng** (`ctrlShiftR_reloaded: true`) thay vì mở Panel Phải.
  - **`Ctrl+S`:** Cả `CanvasArea.tsx:1769` và `WorkspaceView.tsx:503` cùng chạy (`preventDefault` gọi **2 lần** theo stack trace Playwright), gọi `saveAllDirtyFiles()` hai lần đồng thời.
  - **`Ctrl+Z` / `Ctrl+Y`:** Cả `CanvasArea.tsx:1754-1766` và `WorkspaceView.tsx:509-526` cùng gọi `editorBuffer.undo()`/`redo()`, làm 1 lần bấm hoàn tác nhảy lùi **2 bước**.
  - **`Ctrl+K` & `Ctrl+Shift+A`:** Khi có phần tử đang chọn, `Ctrl+K` mở đồng thời Command Palette và AI Sidecar; `Ctrl+Shift+A` kích hoạt cả AI Panel lẫn `CanvasArea.tsx:1809` (`e.shiftKey && key === 'a'` quên kiểm tra `!e.ctrlKey`).
- **Đề xuất cách sửa:** Gom phím tắt toàn cục về một dispatcher trung tâm duy nhất (hoặc chỉ để `App.tsx` quản lý layout/file/palette còn `CanvasArea` chỉ giữ phím tắt cục bộ của Canvas); thêm điều kiện modifier chặt (`!e.altKey && !e.shiftKey`, `!e.ctrlKey && !e.metaKey`); bỏ `window.location.reload()` ở `Ctrl+Shift+R`.

#### PM-QA-013 — Lộ tệp nhạy cảm dự án (`.env`, `.git/config`), XSS trong trang/script tiêm vào và crash `URIError` trên `shareServer`
- **Chức năng / Phân hệ:** Máy chủ chia sẻ (`shareServer.ts`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:** `electron/main/shareServer.ts:78-86`, `360-366`, `384-436`, `565-567`
- **Các bước tái hiện:**
  1. Bật Chia sẻ khi chưa chạy dev server (hoặc khi proxy gặp lỗi), gửi `GET /.env` hoặc `GET /.git/config` từ LAN/Internet.
  2. Gửi `GET /%` (ký tự `%` sai cú pháp URI) tới `shareServer`.
  3. Chia sẻ dự án có tên chứa `</script><img src=x onerror=alert(1)>` hoặc `$&`.
- **Kết quả mong đợi:** Chặn tệp ẩn/bí mật và kiểm tra `realpath`; trả `400 Bad Request` cho URL hỏng; escape an toàn tên dự án trong cả HTML lẫn ngữ cảnh `<script>`.
- **Kết quả thực tế:** `serveStaticOrFallback` phục vụ thẳng `.env`, `.git/config`, `appsettings.Development.json` và đi theo symlink ra ngoài thư mục dự án; `decodeURIComponent` không bọc `try/catch` ném unhandled rejection `URIError`; `currentProjectName` chèn thô vào `<title>`/`<h1>` (`420, 430`) và `JSON.stringify` trong `<script>` (`79`) không thoát `</script>`; `html.replace(/<\/body>/i, ...)` (`363`) diễn giải `$&`/`$'` trong chuỗi thay thế.
- **Đề xuất cách sửa:** Chặn mọi dotfile/thư mục nhạy cảm và xác thực `fs.realpath` nằm trong thư mục public; bọc `decodeURIComponent` trong `try/catch` trả `400` và kiểm tra `!res.headersSent` trước fallback; HTML-escape `currentProjectName`, thay `<` bằng `\u003c` trong JSON nhúng `<script>`, và dùng hàm callback cho `.replace()`.

#### PM-QA-014 — Chuỗi lỗ hổng bảo mật ở Part tự tạo, Live Preview Sandbox và `a11y:scan`
- **Chức năng / Phân hệ:** Kho Part tự tạo (`customParts.ts`, `SavePartModal.tsx`, `partPreview.ts`, `shared/toolbox.ts`) & Trợ năng (`a11y.ts`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:**
  - `src/components/ide/SavePartModal.tsx:343, 697-701`
  - `electron/main/a11y.ts:20-34`, `electron/main/index.ts:4197-4212`
  - `electron/main/customParts.ts:37-48, 165, 355-387`
  - `shared/toolbox.ts:479-539`
  - `src/lib/partPreview.ts:79-96, 122`
- **Các bước tái hiện:**
  1. Trong `SavePartModal`, nhập HTML chứa `<img src=x onerror="console.log(window.parent.pixelmind)">` hoặc JS vào ô xem trước — iframe `srcDoc` tại dòng `697-701` **không có thuộc tính `sandbox`**, chạy JS với cùng origin của cửa sổ Electron chính (và tải Bootstrap CDN từ `cdn.jsdelivr.net` ở dòng `343`).
  2. Lưu một Part với HTML `<scr{{x}}>alert(1)</scr{{x}}>` và prop `x = "ipt"` — `inspectSuspiciousCode` quét riêng HTML và prop trước khi `resolvePartVariant`, nên vượt qua hoàn toàn và tạo thành `<script>alert(1)</script>` khi chèn.
  3. Lưu Part có CSS chứa `]]><script>...</script>` (phá khối CDATA tại `customParts.ts:165`), hoặc `<a onClick={() => fn()} href="/secret">` (vượt `stripPartExternalLinks` tại `shared/toolbox.ts:482` vì regex dừng ở dấu `>` của arrow function), hoặc `<meta http-equiv="refresh" content="0;url=https://...">` (không bị CSP `default-src 'none'` hay `sandbox=""` chặn trong `partPreview.ts`).
  4. Gọi IPC `a11y:scan` với chuỗi JS bất kỳ trong `axeSource` — `a11y.ts:32` thực thi nguyên văn qua `frame.executeJavaScript(axeSource)` trên frame `http(s)` bất kỳ.
- **Kết quả mong đợi:** Mọi khung xem trước Part phải bật `sandbox=""` và không gửi request ra Internet; bộ lọc Part phải kiểm tra trên kết quả sau khi áp dụng mọi biến thể; `a11y:scan` chỉ nạp `axe-core` cục bộ từ `node_modules` ở main process.
- **Kết quả thực tế:** Cả 4 điểm kiểm soát bảo mật trên đều bị vượt qua (đã kiểm chứng bằng Node trên mã thật). Ngoài ra `partPreview.ts:91` dùng `/@import\b[^;]*;?/gi` làm vỡ CSS khi gặp URL Google Fonts chứa `;` (`wght@400;500`).
- **Đề xuất cách sửa:** Thêm `sandbox=""` cho iframe trong `SavePartModal.tsx` (dùng chung `buildPartPreviewDocument`, bỏ CDN ngoài); chạy `inspectSuspiciousCode` và `stripPartExternalLinks` trên HTML đã resolve biến thể, chặn `]]>` trong SVG CDATA, bổ sung lọc mọi `on*`, `<meta>`, `<base>`, `<iframe srcdoc>`; nạp `axe-core/axe.min.js` ngay trong main process thay vì nhận `axeSource` qua IPC.

#### PM-QA-015 — Lỗi bảo mật phân quyền RLS Supabase & quản trị thành viên Workspace
- **Chức năng / Phân hệ:** Supabase Cloud RBAC (`2026-11-18-cloud.sql`, `supabaseCloud.ts`, `cloud:*`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:** `docs/sql/2026-11-18-cloud.sql:11-26, 28-37, 44-45, 55-90`, `electron/main/supabaseCloud.ts:82-110, 150-187`, `electron/main/index.ts:4947-5007`
- **Các bước tái hiện:**
  1. Gọi `cloud:invite` với `email = ""` (hoặc email sai định dạng / `role` lạ) — không có bước validate ở `index.ts:4947` hay SQL `check (email = lower(email))`. Vì `pm_role()` so khớp `m.email = lower(coalesce(auth.jwt() ->> 'email', ''))`, một hàng `email = ''` sẽ cấp quyền đó cho mọi kết nối `anon` hoặc JWT không có email.
  2. Người dùng mới tạo workspace qua `INSERT INTO pm_workspaces ... RETURNING *`, rồi tự chèn mình vào `pm_members` theo nhánh bootstrap của `pm_mem_insert` (`lines 59-67`). Vì `pm_ws_select` (`44-45`) yêu cầu `pm_role(id) is not null`, truy vấn `exists (select 1 from pm_workspaces ...)` trả về `FALSE` → nhánh bootstrap thất bại.
  3. Owner duy nhất tự đổi vai trò mình thành `viewer` (hoặc `invite` ghi đè `merge-duplicates` hạ cấp một owner đang có) → khoá chết workspace không còn Owner nào quản trị.
- **Kết quả mong đợi:** RLS từ chối email rỗng/vô danh, tạo workspace mới mượt mà qua hàm bảo mật, không cho mất Owner cuối cùng, và tự động cập nhật `updated_at`/`updated_by` ở server.
- **Kết quả thực tế:** SQL RLS vừa tồn tại lỗ hổng leo thang `email = ''`, vừa gãy nhánh bootstrap `pm_mem_insert`, vừa thiếu trigger bảo vệ Owner cuối cùng và `updated_by`/`updated_at` trên `pm_snapshots`; phía client `index.ts:4965, 4996` bỏ qua kiểm tra quyền nếu `myEmail` rỗng, còn `setRole` (`supabaseCloud.ts:171-186`) trả thành công dù HTTP 204 không sửa dòng nào; `push` (`105-107`) báo nhầm lỗi `401` (JWT hết hạn) thành "Viewer chỉ được xem".
- **Đề xuất cách sửa:** Trong SQL: thêm ràng buộc `email` có `@` và độ dài > 3, trả `NULL` trong `pm_role()` nếu JWT email rỗng, tạo RPC `SECURITY DEFINER create_workspace(p_name)` để tạo workspace + owner nguyên tử, thêm trigger chặn xoá/hạ cấp Owner cuối và ép `updated_at = now(); updated_by = auth.uid()`. Ở main process: fail-closed khi `!myEmail`, validate email & `isCloudRole(role)`, dùng `Prefer: return=representation` cho `setRole`, và phân biệt lỗi `401` với `403`.

#### PM-QA-016 — Lỗ hổng AI Guardrails & SafePath: bỏ sót che bí mật phổ biến, lưu API key plaintext, tự chạy `run_build` & vượt `aiSafe.ts` qua symlink/NTFS
- **Chức năng / Phân hệ:** Bảo mật AI (`aiGuardrails.ts`, `aiSafe.ts`, `ai.ts`, `aiTools.ts`, `aiApply.ts`, `aiContext.ts`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:**
  - `electron/main/aiGuardrails.ts:7-33, 63-66`
  - `electron/main/ai.ts:166-215, 1358-1364, 1527-1533`
  - `electron/main/aiTools.ts:91-95, 166, 236, 299-309, 394-454, 530-560, 586`
  - `electron/main/aiSafe.ts:35-36, 84-137`
- **Các bước tái hiện:**
  1. Gọi `redactSecrets` với `DB_PASSWORD=supersecret123`, `{"api_key": "mysecret999"}`, `AIzaSyD-example-35-chars-gemini-key1234`, `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig1234567890` hoặc `postgres://admin:pass123@db/app`.
  2. Lưu API key qua UI (`ai:key:save`) và kiểm tra tệp `%APPDATA%\pixelmind-desktop\pixelmind.env` cũng như `process.env` của tiến trình con.
  3. Tạo symlink hoặc đường dẫn Windows `.env::$DATA` / `.npmrc.` trong dự án và gọi `read_file` của AI; hoặc gửi prompt để AI gọi tool `run_build`.
- **Kết quả mong đợi:** Mọi định dạng bí mật (env có tiền tố `_`, JSON, Gemini `AIza...`, JWT, DB URL) đều bị che; API key lưu mã hoá qua `safeStorage`; `run_build` đòi hỏi người dùng duyệt; `aiSafe.ts` chặn symlink và tên tệp NTFS đặc biệt; dữ liệu không tin cậy được bọc `wrapUntrustedData` trong vai trò `user`, không phải `system`.
- **Kết quả thực tế:**
  - `aiGuardrails.ts:25` dùng `\b` ở đầu nên **bỏ sót toàn bộ biến env có gạch dưới** (`DB_PASSWORD=`, `OPENAI_API_KEY=`, `JWT_SECRET=`) và **toàn bộ trường JSON** (`{"password": "..."}`), đồng thời không có luật cho khóa Gemini `AIza...`, JWT `eyJ...`, `glpat-`, `github_pat_`, DB URL.
  - `ai.ts:166-215` lưu API key dạng **plaintext** vào `userData/pixelmind.env`, không chặn `\r`/`\n` (tiêm dòng `.env`), và gán thẳng vào `process.env` toàn cục (mọi tiến trình con kế thừa).
  - `aiTools.ts:93-94` gắn nhãn `run_build` là `requiresApproval: true` nhưng cả `ai.ts:1527` lẫn `runTool` (`530`) đều **không kiểm tra**, tự động chạy `spawn(cmd, { shell: true })`.
  - `ai.ts:1360` đưa ngữ cảnh không tin cậy thẳng vào `role: 'system'` mà không gọi `wrapUntrustedData` (hàm này chưa từng được gọi ở bất kỳ đâu).
  - `aiSafe.ts` không gọi `fs.realpath()` (symlink thoát ra ngoài dự án), bị vượt bởi `.env::$DATA` / `.npmrc.` / `.git./config`, bỏ sót `appsettings*.json` / `pixelmind.env` / `secrets.json`, và `scopedFile` (`aiTools.ts:302, 477`) kiểm tra `endsWith` thiếu dấu phân tách thư mục.
- **Đề xuất cách sửa:** Mở rộng bộ regex `SECRET_REPLACERS`; chuyển lưu trữ AI key sang `createSecretStore` (`safeStorage`) và loại bỏ gán vào `process.env`; chặn thực thi `run_build` khi chưa có xác nhận rõ ràng của người dùng; chuyển context vào `role: 'user'` bọc `wrapUntrustedData`; dùng `fs.realpath`, chặn ký tự `:` và chuẩn hoá dấu chấm cuối trong `aiSafe.ts`; kiểm tra đúng đường dẫn tương đối cho `scopedFile`.

#### PM-QA-017 — Ghi/xoá tệp ngoài ranh giới dự án ở `images`, `assets`, `deploy`, `annotations`, `prototype` & vượt giới hạn ZIP bomb + rò rỉ `.env` khi xuất ZIP
- **Chức năng / Phân hệ:** Tối ưu ảnh (`images.ts`), Assets, Deploy Token Store, Annotations/Prototype & ZIP Import/Export (`archive.ts`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:**
  - `electron/main/index.ts:223-231, 1880-1966, 4644-4679, 4706-4732`
  - `electron/main/images.ts:274-399`
  - `electron/main/archive.ts:121-153, 313-367`
  - `shared/archive.ts:45, 268-288`
  - `electron/main/aiApply.ts:45-64` (`safeId`)
- **Các bước tái hiện:**
  1. Gọi `deploy:clear-token` với `provider = "/../pixelmind-store"` → `getDeployStore` (`index.ts:226`) tạo đường dẫn `<userData>\pixelmind-store.json` và xoá sạch store.
  2. Gọi `images:revert` / `assets:restore` với `destination` trỏ tới tệp bất kỳ ngoài dự án (riêng `assets:restore` không cả kiểm tra phần mở rộng ảnh).
  3. Tạo tệp ZIP gồm mục 1 là symlink `a.bin` (kích thước bung lớn) và mục 2 là tệp thường `a.bin` (10 byte) → `analyzeZip` bỏ qua mục 1 nhưng `extractZipSafely` (`314, 340`) tra theo tên `planByRawName` mà không kiểm tra lại `isSymlinkEntry`, bung nhầm payload mục 1 vượt qua `maxEntryBytes` và `maxCompressionRatio`.
  4. Xuất ZIP một dự án có tệp `.env` hoặc khóa `.pem`/`.key`.
- **Kết quả mong đợi:** Mọi IPC kiểm tra allowlist/dự án đã mở; giải nén ZIP khớp theo chỉ số entry và dọn tệp dở dang khi lỗi; xuất ZIP mặc định loại trừ tệp bí mật.
- **Kết quả thực tế:** `deploy:*-token` có path traversal qua `provider`; `images:*`, `assets:*`, `annotation:*`, `prototype:*` ghi/xoá ngoài dự án; `safeId("..")` trong lưu trữ AI (`aiApply`/`aiAudit`/`aiCost`/`aiTools`) thoát lên thư mục cha `userData/`; `archive.ts` tồn tại lỗi symlink-shadowing, không đếm mục rác vào `maxEntries`, không dọn dẹp khi giải nén lỗi giữa chừng, và `shouldExcludeForExport` đóng gói luôn `.env`/`.pem`/`.key` vào ZIP xuất ra; `images.ts:329-336` sao lưu sang `%TEMP%` ngay cả ở chế độ `mode: 'new'` và không bao giờ dọn rác.
- **Đề xuất cách sửa:** Allowlist `DEPLOY_PROVIDERS` ở `getDeployStore`; áp dụng `requireOpenedProject` + `realpath` cho `images:*`/`assets:*`/`annotation:*`/`prototype:*` và đặt backup ảnh vào `userData/asset-backups` (chỉ sao lưu khi `mode === 'replace'`); sửa `safeId` không cho `.`; khớp entry theo index và kiểm tra lại `isSymlinkEntry` trong `extractZipSafely`; loại trừ `.env*`, `*.pem`, `*.key`, `.npmrc` trong `shouldExcludeForExport`.

#### PM-QA-018 — Tiêm mã PHP trong `pages.ts` & lỗi phá hỏng JSX/HTML inline style trong `styleSync.ts`
- **Chức năng / Phân hệ:** Tạo trang đa framework (`pages.ts`) & Đồng bộ style 2 chiều (`styleSync.ts`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:** `electron/main/pages.ts:119-130, 867-868, 1288, 1556`; `electron/main/styleSync.ts:24-39, 185, 192, 199-215, 241-243, 313-322`; `electron/main/index.ts:5405-5410`
- **Các bước tái hiện:**
  1. Tạo trang mới trong dự án Laravel với route `/blog/what's-new` hoặc tiêu đề PHP chứa `$99` (`$pageTitle = "$99"` trong chuỗi ngoặc kép PHP).
  2. Trên trang JSX có `<h1 style={{ fontSize: 28, fontWeight: 700, color: '#0f172a' }}>` (chính là template Next.js của PixelMind), đồng bộ thay đổi `{ color: '#ff0000' }` qua `styleSync.ts`.
  3. Trên trang HTML, đồng bộ style `{ fontFamily: '"Segoe UI", sans-serif' }`.
- **Kết quả mong đợi:** Route/title được thoát chuỗi an toàn theo ngôn ngữ đích; `styleSync.ts` hợp nhất giữ nguyên các thuộc tính cũ trong JSX `style={{ ... }}` (kể cả giá trị số) và thoát dấu `"` trong thuộc tính HTML `style="..."`.
- **Kết quả thực tế (đã xác minh trực tiếp bằng Node):**
  - `wireLaravelAction` (`pages.ts:1288`) chèn thô `${target.route}` vào `Route::get('...', ...)` cho phép phá vỡ/tiêm mã PHP khi route chứa `'`; template PHP (`867-868, 1556`) dùng nháy kép `"` làm PHP nội suy biến `$...`.
  - `applyInlineStyleJsx` (`styleSync.ts:207-213`) thay thế toàn bộ `style={{ ... }}` thay vì gộp thuộc tính → **xóa sạch các style cũ**; `parseSimpleObjectLiteral` (`29, 35`) trả `null` với giá trị số (`fontSize: 28`), khiến `buildStyleUpdate` (`313-322`) trả `unsafe: true` và `inspect:sync-code` (`index.ts:5405`) từ chối lưu.
  - `applyInlineStyleHtml` (`241-243`) sinh `<div style="font-family: "Segoe UI", sans-serif;">` bị vỡ cú pháp HTML.
- **Đề xuất cách sửa:** Dùng route đã slugify hoặc escape `'`/`\` trong Laravel và dùng nháy đơn cho chuỗi PHP; phân tích/gộp cả giá trị số trong JSX `style={{ ... }}` và đặt `unsafe: false` khi fallback inline thành công; đổi `"` thành `'` (hoặc `&quot;`) trong giá trị HTML `style="..."`.

#### PM-QA-019 — Race condition nghiêm trọng: `locateSource` tự xoá định vị khi sửa chữ, `FileViewer` ghi đè buffer file mới, `State Switcher` lưu nhầm `:hover` vào mã nguồn & `MockApiServer` lỗi khi `start()` đồng thời
- **Chức năng / Phân hệ:** Đồng bộ thời gian thực & xử lý đồng thời (`CanvasArea.tsx`, `FileViewer.tsx`, `mockApi.ts`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:**
  - `src/components/CanvasArea.tsx:3162, 3256-3295, 4096-4112, 4171-4208`
  - `src/components/FileViewer.tsx:173-187, 209-234`
  - `electron/main/mockApi.ts:73-93, 141-168, 183-206`
- **Các bước tái hiện:**
  1. Chọn tiêu đề trên Canvas → đổi nội dung text trong Inspector → `selectedEl.textSnippet` thay đổi kích hoạt `useEffect` (`:4171-4208`) gọi `setSourceLoc(null)` rồi tìm đoạn chữ **mới chưa lưu** trên đĩa → báo không tìm thấy nguồn. Hoặc kéo phần tử A rồi bấm nhanh phần tử B → phản hồi `locateSource` chậm ở `:4096-4112` ghi đè `sourceLoc` của B.
  2. Trong `FileViewer`, sửa File A, kích hoạt lưu rồi chuyển ngay sang File B trước khi `api.fs.write` hoàn tất → dòng `223` chạy `setCode(currentCode)` ghi đè mã File A lên khung soạn thảo File B.
  3. Chọn phần tử, bật State Switcher sang `:hover`, sửa màu nền rồi lưu → vì `handleApplyLiveChange` (`:3295`) thiếu `activePseudoState` trong mảng dependency của `useCallback`, closure cũ vẫn thấy `activePseudoState === 'default'` và **ghi style giả lập `:hover` thẳng xuống mã nguồn thật**.
  4. Bấm khởi động `MockApiServer` 2 lần liên tiếp nhanh → cả 2 vượt qua `if (this.running)` trước `await checkPort`; lần 2 fail `EADDRINUSE` và xóa `this.server = null` làm rò rỉ vĩnh viễn server lần 1; ngoài ra `stop()` không xóa `this.calls` và request đang chờ `delayMs` vẫn ghi vào `res` đã đóng.
- **Kết quả mong đợi:** Các yêu cầu bất đồng bộ có cơ chế so khớp thế hệ/khoá tệp để hủy kết quả cũ; trạng thái giả lập không bao giờ ghi xuống mã nguồn; `MockApiServer.start()` có khoá chống chạy song song.
- **Kết quả thực tế:** Xảy ra mất/lệch dữ liệu trực tiếp ở cả 4 luồng trên.
- **Đề xuất cách sửa:** Bỏ `selectedEl?.textSnippet` khỏi deps của locator và kiểm tra `sourceLocEpochRef`/`uid` ở `:4109`; chỉ cập nhật state trong `FileViewer.handleSave` khi `activeFileRef.current?.path === savingPath` và bỏ `setCode(currentCode)` sau khi ghi; thêm `activePseudoState` vào deps tại `:3295`; thêm cờ `starting` lock + validate port trước `checkPort` + kiểm tra `this.running`/`res.destroyed` sau `delayMs` trong `mockApi.ts`.

#### PM-QA-020 — Mất toàn bộ danh sách dự án khi `pixelmind-store.json` hỏng / nuốt lỗi ghi đĩa trên Windows & crash `TerminalManager` ở chế độ pipe
- **Chức năng / Phân hệ:** Lưu trữ ứng dụng (`store.ts`) & Terminal PTY (`terminal.ts`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:** `electron/main/store.ts:48-63, 88-101, 127-140`; `electron/main/terminal.ts:56, 186-245, 277-282`
- **Các bước tái hiện:**
  1. Làm hỏng cú pháp `pixelmind-store.json` (ví dụ mất điện lúc ghi) rồi mở app và đổi 1 cài đặt bất kỳ → `readStore()` trả rỗng không sao lưu, lần ghi kế tiếp xoá vĩnh viễn tệp gốc.
  2. Khóa tệp `pixelmind-store.json` (như Windows Defender/indexer hay làm) khi app lưu → `fs.rename` lỗi nhưng dòng `98` `.catch(() => undefined)` nuốt im lặng.
  3. Khi `node-pty` lỗi và rơi sang chế độ pipe trong `terminal.ts`, tiến trình shell lỗi spawn (`ENOENT`) hoặc `stdin` gặp `EPIPE` → không có `child.on('error')` / `child.stdin.on('error')` làm crash toàn bộ Electron main process; ngoài ra `execSync`/`spawn` ở các dòng `56, 194, 282` thiếu `windowsHide: true` gây nháy cửa sổ console trên Windows.
- **Kết quả mong đợi:** Tệp store hỏng phải được sao lưu `.corrupt-<ts>` trước khi khởi tạo mặc định; lỗi ghi được fallback và báo rõ; `TerminalManager` bắt đủ sự kiện `error` và ẩn cửa sổ console.
- **Kết quả thực tế:** Nguy cơ mất sạch danh sách dự án của người dùng và crash toàn app khi `node-pty` fallback.
- **Đề xuất cách sửa:** Sao lưu tệp JSON hỏng trước khi fallback trong `readStore()`, thêm cơ chế fallback ghi trực tiếp như `mockApi.ts:233-236` và serialise read-modify-write; gắn `child.on('error')`, `child.stdin.on('error')` và `windowsHide: true` trong `terminal.ts`.

#### PM-QA-021 — Nhiều tính năng đã đánh dấu `[x]` trên checklist bị đứt gãy hành vi cốt lõi (Prototype D2-20, Multi-Viewport D2-10, AI Sidecar D2-03, Inspect sau hot-reload)
- **Chức năng / Phân hệ:** Canvas (`CanvasArea.tsx`, `PrototypeInspectorCard.tsx`, `MultiViewportStage.tsx`, `AISidecar.tsx`, `MultiPageCanvas.tsx`)
- **Mức độ nghiêm trọng:** `High`
- **File & Dòng code:**
  - `src/components/CanvasArea.tsx:853-872, 1094, 1260, 2589-2601, 2832, 4352, 4415, 7288-7322, 7546-7598`
  - `src/components/canvas/PrototypeInspectorCard.tsx:80-90`
  - `src/components/canvas/MultiViewportStage.tsx:126-183`
  - `src/components/AISidecar.tsx:384-430, 468-489`
  - `src/components/MultiPageCanvas.tsx:1281-1304`
- **Các bước tái hiện:**
  1. **D2-20 Prototype:** Tìm nút bật chế độ chạy thử Prototype trên giao diện → không có bất kỳ nút/menu/phím tắt nào gọi `togglePrototypeMode` bên ngoài khối `{isPrototypeMode && ...}` (`CanvasArea.tsx:7546`). Thử thêm tương tác sai trong `PrototypeInspectorCard` → hiện toast lỗi nhưng thiếu `return` ở dòng `82` nên vẫn lưu tương tác sai và ghi đè bằng toast thành công (`90`).
  2. **D2-10 Multi-Viewport:** Tắt nút **Đồng bộ cuộn** rồi cuộn khung Mobile → khung Tablet/Desktop **vẫn tự cuộn theo** do `handleScroll` (`MultiViewportStage.tsx:136`) tạo hàm mới mỗi lần nên `removeEventListener` (`140-141`) luôn vô tác dụng, rò rỉ chồng chéo listener.
  3. **D2-03 AI Sidecar:** Chọn phần tử, yêu cầu AI đổi văn bản → bấm **Xem trước** (`CanvasArea.tsx:4352` ghi đè `selectedEl.textSnippet` thành chữ mới) → bấm **Lưu** (`4415` gửi `oldText = selectedEl.textSnippet`, tức chữ mới!) → thay thế chữ trên đĩa thất bại. Ngoài ra `AISidecar.tsx:384-430` rò rỉ IPC listener `onChatEvent` khi lỗi hoặc unmount.
  4. **Inspect Mode & Polling:** Bật Inspect Mode rồi để iframe hot-reload/chuyển trang → `onLoad` (`7288-7322`) không gửi lại `PM_SET_INSPECT_MODE` nên nút Soi vẫn sáng nhưng không soi được. Khi server không phản hồi, polling `450ms` ở `CanvasArea.tsx:853-872` và `MultiPageCanvas.tsx:1281-1304` chạy **vô hạn** ngay cả sau khi đã báo `connectTimeout`.
- **Kết quả mong đợi:** Prototype có nút bật/tắt và chặn lưu rule lỗi; tắt đồng bộ cuộn phải dừng cuộn ngay; Sidecar lưu đúng text cũ → mới; Inspect tự khôi phục sau hot-reload và polling dừng khi timeout/unmount.
- **Kết quả thực tế:** Tất cả 4 luồng đều hỏng chức năng cốt lõi.
- **Đề xuất cách sửa:** Thêm nút bật Prototype trên thanh công cụ Canvas và `return` khi validate lỗi ở `PrototypeInspectorCard.tsx:82`; lưu hàm cleanup listener vào `Map`/ref và đọc `syncScrollEnabledRef` trong `MultiViewportStage`; lấy `oldText` từ `preAiStylesRef.current?.textSnippet` và dọn listener ở `AISidecar`; gửi lại `PM_SET_INSPECT_MODE` trong `onLoad` của iframe và dừng vòng `setTimeout` khi đạt `connectTimeout` kèm `AbortController`.

---

### Mức Độ: Medium

#### PM-QA-022 — [Playwright FAIL] `DeployDialog` tự gán lệnh mặc định khi chưa cấu hình, không hiện cảnh báo và cho bấm "Triển khai ngay"
- **Chức năng / Phân hệ:** Triển khai / Preview URL (`DeployDialog.tsx`, `deploy:start`)
- **Mức độ nghiêm trọng:** `Medium`
- **File & Dòng code:** `src/components/DeployDialog.tsx:27-34, 106, 172-192`; `electron/main/index.ts:4746-4754`; `shared/types.ts:474-476`
- **Các bước tái hiện:**
  1. Chạy `HEADLESS=true node tests/ui-features-check.mjs` (hoặc mở **Bảng lệnh → Triển khai** với cài đặt mặc định `DEFAULT_SETTINGS`, chưa nhập `deployCommand` hay token).
- **Kết quả mong đợi:** Hiển thị cảnh báo `"Chưa cấu hình lệnh triển khai..."` và vô hiệu hoá nút **"Triển khai ngay"** cho tới khi người dùng cấu hình lệnh/provider.
- **Kết quả thực tế:** `DEFAULT_SETTINGS` đặt sẵn `deployProvider: 'vercel'` và `deployCommand: ''`. Do `DeployDialog.tsx:28-34` (và `index.ts:4747-4753`) tự fallback sang `'vercel deploy --prod --yes'`, điều kiện `!command` luôn là `false`: cảnh báo không hiện, nút "Triển khai ngay" luôn bật (`disabled=false`), làm **FAIL bài test tự động D1-26** trong `tests/ui-features-check.mjs`.
- **Đề xuất cách sửa:** Chỉ kích hoạt lệnh mặc định khi người dùng đã chọn/cấu hình triển khai (hoặc kiểm tra đã lưu token / explicit command), để mặc định hiển thị đúng trạng thái chưa cấu hình và khoá nút Triển khai.

#### PM-QA-023 — [Playwright UI thực tế] TopBar tràn khung hình ở cửa sổ hẹp (`900×650`) che mất nút Cài đặt & Bố cục, nút "Đang chạy" vỡ 2 dòng, Toast che đè thanh điều khiển `LogPanel`
- **Chức năng / Phân hệ:** Giao diện Responsive, TopBar & Toast (`TopBar.tsx`, `topbar.css`, `ToastStack.tsx`)
- **Mức độ nghiêm trọng:** `Medium`
- **File & Dòng code:** `src/styles/topbar.css:6-21`, `src/components/TopBar.tsx:104-329`, `src/components/ToastStack.tsx:15-38`, `electron/main/index.ts:546, 563`
- **Các bước tái hiện (đã kiểm chứng & chụp ảnh bằng Playwright):**
  1. Mở màn hình Làm việc, bấm Run, thu nhỏ khung nhìn xuống `900×650` (thường gặp trên laptop 1366×768 scale 125%-150%).
  2. Quan sát góc phải thanh TopBar, nút đỏ "Đang chạy" và góc dưới phải khi hiện thông báo Toast.
- **Kết quả mong đợi:** Toàn bộ nút TopBar co gọn hoặc vào menu tràn, không bị đẩy ra ngoài màn hình; chữ nút nằm trên 1 dòng; Toast không che khuất nút lọc của `LogPanel`.
- **Kết quả thực tế:**
  - `.pm-topbar` có `scrollWidth = 1040px` trên `clientWidth = 900px`, đẩy **4 nút quan trọng ra hẳn ngoài màn hình** (`Cài đặt` ở `right: 931`, 3 nút `Bố cục Trái/Dưới/Phải` ở `980..1036`).
  - `.pm-topbar__run-status` thiếu `white-space: nowrap; flex-shrink: 0;` khiến chữ `"Đang chạy"` gãy 2 dòng và bị cắt sát viền trên/dưới.
  - Ở cả `1400×900` và `900×650`, `ToastStack` đè trực tiếp lên bộ lọc `Tất cả | Lỗi | Hệ thống` và các nút thao tác bên phải header của `LogPanel`.
- **Đề xuất cách sửa:** Thêm `white-space: nowrap; flex-shrink: 0;` cho `.pm-topbar__run-status`; cho phép `.pm-topbar__palette` thu hẹp sâu hơn (`min-width: 40px` / ẩn text ở `< 1100px`) và ẩn nhãn chữ của `.pm-view-btn` ở màn hình hẹp để TopBar luôn vừa `<= 900px`; dịch vị trí `.pm-toast-wrap` lên góc trên phải (dưới TopBar) hoặc nâng `bottom` cao hơn header `LogPanel`.

#### PM-QA-024 — Xung đột `lastSynced` toàn cục trong Cloud Sync, dự án mới không kéo được Tokens, race Refresh Token & `secretStore` xoá bí mật khi gặp lỗi tạm thời
- **Chức năng / Phân hệ:** Đồng bộ Cloud 3 chiều, Supabase Auth & `SecretStore`
- **Mức độ nghiêm trọng:** `Medium`
- **File & Dòng code:** `electron/main/index.ts:238-261, 4834-4920`; `electron/main/cloudSync.ts:70-132`; `electron/main/auth.ts:135-214`; `electron/main/secretStore.ts:65-78, 97-101, 110-114`
- **Các bước tái hiện:**
  1. Đồng bộ Cloud cho Dự án A, sau đó mở Dự án B (hoặc đổi `cloudWorkspaceId`) và bấm Đồng bộ.
  2. Mở dự án mới chưa có `.pixelmind/tokens.json` rồi bấm Đồng bộ Cloud.
  3. Đồng bộ gặp xung đột (`conflict`): `cloudSync.ts:112-116` tự ghi đè bản cục bộ bằng bản remote (có sao lưu) mà không hỏi xác nhận người dùng trước.
  4. Tệp trong `secretStore.ts` bị khoá tạm (`EBUSY`) khi gọi `load()` → dòng `99` gọi `fs.unlink(file)` xoá vĩnh viễn tệp token/session hợp lệ.
- **Kết quả mong đợi:** Băm `lastSynced` phải tách theo `(workspaceId, projectPath)`; dự án mới kéo được `designTokens` từ cloud; `refresh()` được chống gọi trùng; lỗi I/O tạm thời không xoá tệp bí mật.
- **Kết quả thực tế:** `cloud-sync.json` dùng 1 map phẳng toàn cục gây nhận diện sai merge/conflict khi đổi dự án hoặc workspace; dự án mới không đưa `designTokens` vào mảng `local` (`4861-4869`) nên không bao giờ kéo được tokens; `Viewer` bị ngắt giữa chừng ở `settings` trước khi kéo `designTokens`; `initSupabaseAuth` không deduplicate promise có thể gọi đồng thời `refresh()` làm Supabase thu hồi chuỗi single-use refresh token; `secretStore.available` trả `true` lạc quan trước khi `isAsyncEncryptionAvailable()` hoàn tất.
- **Đề xuất cách sửa:** Khoá `lastSynced` theo `workspaceId` (+ `projectPath` cho `designTokens`) với ghi atomic; luôn truyền `{ doc: 'designTokens', payload: null }` khi thiếu file cục bộ; bỏ qua push cho Viewer nhưng vẫn pull; deduplicate `initSupabaseAuth()` & `auth.refresh()`; chỉ `unlink` trong `secretStore.load()` khi chắc chắn lỗi `SyntaxError`/định dạng sai và đặt quyền `0o600`.

#### PM-QA-025 — Lỗi biến đổi mã nguồn trong `toolbox.ts`: xoá trọn dòng, reparent vào chính con, `$1` hỏng thuộc tính, JSX `style={{}}` thừa `}` & vượt bảo vệ `@RenderBody()` qua comment Razor
- **Chức năng / Phân hệ:** Hộp công cụ thao tác DOM/Mã nguồn (`toolbox.ts`)
- **Mức độ nghiêm trọng:** `Medium`
- **File & Dòng code:** `electron/main/toolbox.ts:67, 117-142, 205-210, 365-367, 759-789, 879-882, 927-938, 1010-1107, 1213-1220`
- **Các bước tái hiện:**
  1. Xoá thẻ `<h3>` nằm trên cùng một dòng `<article><h3>...</h3><p>...</p></article>` (đúng mẫu `pages.ts:541` tạo ra) → `mutateDelete` (`879-882`) xoá cả dòng `<article>`!
  2. Đổi thuộc tính `placeholder` thành `"$100"` → `nextOpen.replace(re, '$1' + formatted)` (`938`) diễn giải `$1` làm hỏng mã thành `placeholder=" placeholder=00"`.
  3. Sửa/xoá thuộc tính `style={{ color: "red" }}` trên JSX → regex `\{[^}]*\}` (`927`) dừng ở `}` đầu tiên để lại `<div}>` gây lỗi cú pháp.
  4. Reparent một phần tử vào chính phần tử con của nó → `mutateReparent` (`1021-1093`) không kiểm tra vùng lồng nhau làm nhân đôi mã.
  5. Trong `_Layout.cshtml`, đặt comment Razor `@* </main> *@` trước `@RenderBody()` → `findElementRange` không bỏ qua comment `@* ... *@` nên đóng `<main>` sớm, làm `isLayoutOutletRange` trả `false`. Ngoài ra `LAYOUT_OUTLET_RE` thiếu `{children}`, `@Body`, `<slot`, và `backupFile` (`365-367`) hiện là hàm rỗng không sao lưu file dù UI cam kết có backup.
- **Kết quả mong đợi:** Xoá/sửa/reparent giữ nguyên cấu trúc hợp lệ xung quanh và bảo vệ đủ mọi loại Layout Outlet.
- **Kết quả thực tế:** Dễ gây hỏng cú pháp HTML/JSX/Razor khi người dùng thao tác thực tế trên các thẻ inline, thuộc tính có `$`, JSX `style={{}}` hoặc Layout có comment Razor.
- **Đề xuất cách sửa:** Chỉ mở rộng biên xoá ra trọn dòng nếu phần trước/sau trên cùng dòng chỉ là khoảng trắng; dùng hàm replacer cho `.replace()` và đếm ngoặc `{}` cân bằng cho giá trị thuộc tính JSX; chặn reparent khi `destRange` nằm trong `sourceRange`; bỏ qua `@* ... *@` trong `findElementRange`, bổ sung `{children}`/`@Body`/`<slot` vào `LAYOUT_OUTLET_RE`, và khôi phục (hoặc gỡ cam kết UI về) `backupFile`.

#### PM-QA-026 — Lỗi khởi tạo Template, nhận diện sai Framework & `runnerPorts` bỏ qua `preferredPort` khi đường dẫn chứa `test`/`build`
- **Chức năng / Phân hệ:** Templates (`templates.ts`, `projectTemplates.ts`), Nhận diện dự án/trang (`projects.ts`, `pages.ts`), Lập kế hoạch cổng (`runnerPorts.ts`)
- **Mức độ nghiêm trọng:** `Medium`
- **File & Dòng code:**
  - `electron/main/templates.ts:31-36`, `shared/projectTemplates.ts:88-151, 322-393, 1285-1316`
  - `electron/main/projects.ts:667, 672, 741, 790, 825, 852, 2452-2473`
  - `electron/main/pages.ts:216-389, 999-1010, 1246-1315`
  - `electron/main/runnerPorts.ts:22-23, 39-42`
- **Các bước tái hiện:**
  1. Tạo dự án từ template `react-vite-ts` rồi chạy `npm run build` → lỗi ngay vì thiếu `tsconfig.json`.
  2. Tạo dự án từ `nextjs-app-router` → sinh `app/page.js` nhưng `detectPages` (`projects.ts:667`) chỉ quét `.tsx`/`.jsx` (0 trang) và `index.ts:5317` coi `.js` không phải JSX nên ghi `class="..."` thay vì `className`.
  3. Tạo dự án từ `aspnet-core-mvc` rồi tạo thêm trang mới → template thiếu `Views/_ViewStart.cshtml` nên trang mới mất sạch Layout/CSS; đặt tên dự án bắt đầu bằng số (`2026Shop`) sinh `namespace 2026Shop.Controllers;` lỗi biên dịch C#.
  4. Tạo dự án với `projectName = ".."` → `templates.ts:31` không chặn `.` / `..`.
  5. Mở dự án Laravel hiện đại (có `artisan` + `package.json`) → `projects.ts:2452` chỉ gọi `detectOtherProject` khi `!pkg` nên nhận nhầm thành Vite/Node; ngược lại `pages.ts:333` kiểm tra tệp `.php` trước `package.json`.
  6. Đặt `preferredPort = 5200` rồi chạy dự án `.NET` nằm trong thư mục `D:\Code\test-shop\` → `normalizeDotnetCommand` gắn đường dẫn vào `command`, sau đó `runnerPorts.ts:23, 40` khớp `\btest\b` trong `NON_SERVER_RE` và **âm thầm bỏ qua cổng ưu tiên**.
- **Kết quả mong đợi:** Các template biên dịch/chạy khớp hoàn toàn với bộ máy nhận diện của PixelMind; không lẫn framework; `preferredPort` áp dụng đúng bất kể tên thư mục dự án.
- **Kết quả thực tế:** Nhiều template lỗi biên dịch/nhận diện ngay từ lúc tạo; route tiếng Việt bị vỡ định danh (`giới-thiệu` → `GiIThiU` ở `pages.ts:1005`); `detectPages` cắt sai `reindex.vue` → `/re` và `Pages/Index.cshtml` → `/Index`; `preferredPort` bị bỏ qua ở đường dẫn chứa từ khoá `test`/`build`/`deploy`/`clean`.
- **Đề xuất cách sửa:** Chặn `.`/`..` + kiểm tra containment trong `templates.ts`; thêm `tsconfig.json` cho `react-vite-ts`, thêm `_ViewStart.cshtml` & sanitize C# namespace cho `aspnet-core-mvc`, đổi `nextjs-app-router` sang `.jsx`/`.tsx`; ưu tiên dấu hiệu backend (`artisan`, `manage.py`, ...) trước `package.json` trong `detectProject`; chuẩn hoá dấu tiếng Việt (`NFD`) trước `toPascalIdentifier`; trong `runnerPorts.ts`, chỉ áp `NON_SERVER_RE` lên tên script và động từ lệnh, không áp lên đường dẫn `--project`.

#### PM-QA-027 — Lỗi vượt kiểm tra URL ở `setWindowOpenHandler`/`certificate-error`/`capture:screenshot`/`pdf:export` & trùng `onHeadersReceived`
- **Chức năng / Phân hệ:** Bảo mật cửa sổ Electron & Xuất ảnh/PDF (`electron/main/index.ts`)
- **Mức độ nghiêm trọng:** `Medium`
- **File & Dòng code:** `electron/main/index.ts:621-674`, `2240-2255`, `2338-2353`, `6108-6147`
- **Các bước tái hiện:**
  1. Kích hoạt `window.open('https://evil.com/?localhost')` → `url.includes('localhost')` (`640`) trả `allow`, mở cửa sổ Electron con kế thừa cấu hình không an toàn.
  2. Gọi `capture:screenshot` hoặc `pdf:export` với `url = 'file:///C:/Windows/win.ini'` → `loadURL(url)` (`2252, 2350`) nạp thẳng tệp cục bộ và xuất ra PNG/PDF mà không kiểm tra giao thức hay timeout.
  3. Quan sát thứ tự đăng ký `onHeadersReceived`: `whenReady` (`6123-6147`) đăng ký bộ lọc chỉ gỡ `frame-ancestors` và COOP/COEP/CORP, nhưng ngay sau đó `createWindow()` (`621-628`) gọi lại `onHeadersReceived` trên cùng `defaultSession` → **ghi đè toàn bộ bộ lọc cũ thành dead code** và xoá sạch header `content-security-policy` trên mọi trang.
- **Kết quả mong đợi:** Mọi kiểm tra localhost phải phân tích `new URL(url).hostname`; `capture`/`pdf` chỉ nhận `http:`/`https:` hợp lệ có timeout; chỉ có một handler `onHeadersReceived` duy nhất.
- **Kết quả thực tế:** Kiểm tra chuỗi bằng `.includes()`/`.startsWith()` dễ bị qua mặt (`https://localhost.evil.com`), và có 2 handler `onHeadersReceived` ghi đè nhau.
- **Đề xuất cách sửa:** Dùng `new URL(url)` kiểm tra chính xác `hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'` và `protocol === 'http:' || protocol === 'https:'`; xoá khối `onHeadersReceived` trùng lặp ở dòng `621-628`.

#### PM-QA-028 — Lỗi đồng bộ Settings vào Canvas, `AnnotationOverlay` chưa nối dây, `FloatingToolWindow` kẹt kéo trên iframe & lỗi dây nối `MultiPageCanvas`
- **Chức năng / Phân hệ:** Canvas Settings (D1-08, D2-04, D2-07, D2-13, D2-15), Cửa sổ nổi & Đa màn hình
- **Mức độ nghiêm trọng:** `Medium`
- **File & Dòng code:**
  - `src/components/CanvasArea.tsx:443-456, 663-664, 2560-2565, 2791, 3421-3576, 3842, 7395-7444`
  - `src/components/canvas/AnnotationOverlay.tsx` (không được import ở đâu)
  - `src/components/canvas/FloatingToolWindow.tsx:33-88`
  - `src/components/MultiPageCanvas.tsx:2172, 2548-2590, 2616-2654, 2738, 3087, 3333, 3469-3470`
  - `src/components/WorkspaceView.tsx:1025` (ghi đè `overlayImage` làm hỏng overlay từ `AIDesignImportDialog`)
- **Các bước tái hiện:**
  1. Tắt `hoverOutline` → bật Inspect → bật lại `hoverOutline` trong Settings → vẫn không hiện viền hover do thiếu `hoverOutline` trong deps tại `CanvasArea.tsx:2791`.
  2. Tắt `smartGuides` trong Settings → kéo/resize phần tử → smart guides và snapping vẫn hoạt động (`:3447, :3842` chỉ kiểm tra `altKey || ctrlKey`), và lúc resize có hiện tượng nhấp nháy do effect phụ thuộc `selectedEl` tháo/gắn listener ở mỗi `mousemove`.
  3. Tạo breakpoint tuỳ chỉnh `900px` trong Design Tokens rồi bấm áp dụng → `CanvasArea.tsx:448-451` ép về preset cứng `768px` (Tablet).
  4. Tạo ghim ghi chú (Annotation Pin) ở Desktop rồi chuyển sang Mobile → ghim trôi lệch vì Canvas đang dùng `canvasComments` toạ độ pixel tuyệt đối (`7395-7444`), trong khi `AnnotationOverlay.tsx` toạ độ `%` và IPC `annotation:*` là dead code.
  5. Kéo `FloatingToolWindow` (Xuất PNG/PDF) nhanh qua vùng iframe Canvas → iframe nuốt sự kiện `mouseup` khiến cửa sổ dính chuột; nếu đóng rồi thu nhỏ màn hình và mở lại, cửa sổ không re-clamp nên nằm ngoài khung nhìn.
  6. Trong `MultiPageCanvas`, kéo dây nối vào trang Chủ → mã nguồn được ghi nhưng dây nối không hiện do bộ lọc `targetWin.isHome` (`2738`); bỏ drag bằng phím làm rò rỉ listener `window`.
- **Kết quả mong đợi:** Các thiết lập Settings phản hồi tức thì; breakpoint tuỳ chỉnh giữ đúng pixel; pin bám theo toạ độ tương đối `%`; cửa sổ nổi kéo mượt qua iframe và luôn nằm trong khung nhìn; dây nối trang Chủ hiển thị đầy đủ.
- **Kết quả thực tế:** Xuất hiện 6 lỗi hành vi nêu trên (một phần làm sai tiêu chí nghiệm thu của D1-08, D2-04, D2-07, D2-15).
- **Đề xuất cách sửa:** Đưa `hoverOutline` vào ref/deps; kiểm tra `canvasSettings.smartGuides` trong `bypass` và dùng `selectedElRef` cho resize; hỗ trợ độ rộng viewport tuỳ chỉnh; nối `AnnotationOverlay` (hoặc đổi `canvasComments` sang `%` + xoá mã thừa); thêm lớp màn chắn trong suốt khi kéo `FloatingToolWindow` và re-clamp khi `open` chuyển `true`; bỏ chặn `targetWin.isHome` với dây nối thủ công và dọn listener/timer khi unmount `MultiPageCanvas`.

#### PM-QA-029 — Đóng gói Windows (`npm run dist`) thiếu `src/assets/icon.png` trong `build.files` & tệp thông tin đăng nhập Supabase test bị commit trong Git
- **Chức năng / Phân hệ:** Cấu hình đóng gói (`package.json`) & Quản lý mã nguồn/bảo mật kho Git
- **Mức độ nghiêm trọng:** `Medium`
- **File & Dòng code:** `package.json:25-28`, `electron/main/index.ts:567`, `tests/evidence/supabase-test-context.json:1-21`, `.gitignore:1-13`
- **Các bước tái hiện:**
  1. Kiểm tra `package.json:25-28` (`"files": ["out/**", "package.json"]`) so với `electron/main/index.ts:567` (`icon: join(__dirname, '../../src/assets/icon.png')`).
  2. Chạy `git ls-files tests/evidence/supabase-test-context.json` và đọc nội dung tệp.
- **Kết quả mong đợi:** Bản đóng gói `PixelMind.exe` có đầy đủ icon nguyên tử; kho Git không chứa URL dự án Supabase thật kèm mật khẩu tài khoản test dạng plaintext.
- **Kết quả thực tế:** Khi chạy `npm run dist`, thư mục `src/` không được đóng gói vào `app.asar`, khiến `icon` ở `index.ts:567` trỏ tới đường dẫn không tồn tại và cửa sổ/taskbar Windows rơi về icon Electron mặc định. Đồng thời `tests/evidence/supabase-test-context.json` đang được Git theo dõi (dù `setup-supabase.mjs:78` ghi chú nhầm là `(untracked)`), chứa URL Supabase thật (`https://pwoqtdfttjdsimfnzlvq.supabase.co`), `workspaceId` và 3 cặp email/mật khẩu `PixelMind@123`.
- **Đề xuất cách sửa:** Chép `icon.png` vào `out/` khi build (hoặc thêm `"src/assets/icon.png"` vào `build.files` và cấu hình `build.win.icon` cho file `.ico`); thêm `tests/evidence/supabase-test-context.json` vào `.gitignore`, gỡ khỏi lịch sử/index Git khi dọn kho, và xoay vòng/xoá tài khoản test trên Supabase trước khi nộp đồ án.

#### PM-QA-030 — Script `npm run test:ui` cho kết quả dương tính giả (False Positive) & lỗi trạng thái điều khiển/chuyển màn hình trên UI
- **Chức năng / Phân hệ:** Kiểm thử tự động UI (`tests/ui-visual-check.mjs`), Command Palette, Modal & TopBar
- **Mức độ nghiêm trọng:** `Medium`
- **File & Dòng code:**
  - `tests/ui-visual-check.mjs:147-214`
  - `src/App.tsx:419-491, 733-786, 1290-1293, 2008, 2118-2133`
  - `src/components/TopBar.tsx:92-99, 217`
  - `src/components/ide/ImportZipDialog.tsx:175, 212`, `ExportZipDialog.tsx:98`, `ImageOptimizeDialog.tsx:239`
  - `src/components/canvas/ExportPngModal.tsx:46-98`
  - `src/components/SettingsDialog.tsx:165-191, 269-283`
- **Các bước tái hiện:**
  1. Chạy `HEADLESS=true npm run test:ui` → quan sát log: nút `"Khoanh Part"` không tồn tại (`CHƯA THẤY`), nút `"+ Tạo Part"` không được mở, 2/3 ảnh minh chứng không được chụp, nhưng script vẫn kết thúc với mã `0` và thông báo `"thành công 100%!"`.
  2. Đứng ở màn hình *Danh sách dự án* hoặc *Chi tiết*, nhấn `Ctrl+K` mở một tệp hoặc kết quả tìm kiếm nội dung → tệp nạp nền nhưng giao diện không tự chuyển sang màn hình *Làm việc* (`App.tsx:733-759, 2118-2133`).
  3. Đang giải nén/nén ZIP hoặc tối ưu ảnh (`busy === true`), bấm `Esc` hoặc click nền tối → modal đóng ngang giữa chừng.
- **Kết quả mong đợi:** Script `test:ui` phải fail (`exit 1`) khi không tìm thấy thành phần kiểm thử; Command Palette tự chuyển sang `'workspace'` khi mở tệp; modal khoá đóng khi `busy`; nút Run/Copy/Token khoá khi đang xử lý.
- **Kết quả thực tế:** `test:ui` cho cảm giác an toàn giả; nhiều nút thiếu trạng thái `disabled` khi đang thực thi (`TopBar` Run lúc `isSaving`, `SettingsDialog` lưu/xoá deploy token, `ExportPngModal` copy & race khi đổi scope nhanh); `App.tsx:1290` luôn báo toast lưu thành công ngay cả khi `saveAllDirtyFiles()` trả `false`; `AccessibilityDialog` nhận `previewUrl = null` nếu mở ngoài màn hình Workspace (`App.tsx:2008`); `WorkspaceSidebar.tsx:422-448` tìm nội dung thiếu chống race request.
- **Đề xuất cách sửa:** Nâng cấp `tests/ui-visual-check.mjs` dùng assertion thật (và gộp `tests/ui-features-check.mjs` vào `test:ui`); chuyển `setView('workspace')` khi chọn tệp từ Palette; chặn `onClose` khi `busy`; thêm request-ID cho `openProject`, `ExportPngModal`, tìm nội dung; kiểm tra giá trị trả về của `saveAllDirtyFiles` trước khi báo thành công.

---

### Mức Độ: Low

#### PM-QA-031 — Lỗi chuyển đổi Tailwind Token, trích xuất CSS `@media` trong `partCapture.ts` và mục `feedback-spinner` lỗi JSX
- **Chức năng / Phân hệ:** Design Tokens Tailwind 2 chiều (`designTokens.ts`), Chụp CSS Part (`partCapture.ts`), Danh mục Hộp công cụ (`toolboxCatalog.ts`)
- **Mức độ nghiêm trọng:** `Low`
- **File & Dòng code:** `shared/designTokens.ts:9, 396, 668, 706, 1189, 1229`; `src/lib/partCapture.ts:17, 25-42`; `src/data/toolboxCatalog.ts:651-655`; `shared/toolbox.ts:96-134`
- **Các bước tái hiện:**
  1. Gọi `stylesToTailwindClasses({ color: '#ffffff' }, DEFAULT_DESIGN_TOKENS)` → trả về `text-bg` (thay vì `text-white`) do `c_bg: '#ffffff'` được nạp trước `'white'`.
  2. Chuyển `borderRadius: '4px'` khi không khớp token → sinh lớp sai cú pháp `rounded-` (thừa dấu `-`).
  3. Gọi `mergeTailwindClasses('-mt-4', ['mt-2'])` → `parseUtilityClass` bỏ qua dấu `-` ở đầu nên giữ cả 2 lớp xung đột `-mt-4 mt-2`.
  4. Lưu Part có CSS chứa `@media (max-width: 768px) { .a { ... } .b { ... } }` → `extractMatchedRules` làm rớt `.a` và lột vỏ `@media` của `.b` khiến style mobile áp dụng lên desktop.
  5. Chèn mục `feedback-spinner` từ Hộp công cụ vào trang JSX → thẻ `<style>@keyframes ...{...}</style>` nằm trong trường `html` gây lỗi cú pháp JSX.
- **Kết quả mong đợi:** Sinh đúng utility class chuẩn Tailwind, bảo toàn khối `@media` khi trích CSS Part, và `feedback-spinner` tách `<style>` sang trường `css`.
- **Kết quả thực tế:** Các trường hợp biên trên đều sinh mã CSS/Tailwind/JSX sai (đã xác minh trực tiếp bằng Node).
- **Đề xuất cách sửa:** Xử lý `key === ''` ở `matchScaleClass`; hỗ trợ tiền tố `-` (và `!`) trong `parseUtilityClass`; ưu tiên màu chuẩn Tailwind khi dự án không dùng `tailwind.tokens`; dùng parser đếm cặp ngoặc `{}` cho `extractMatchedRules`; tách `<style>` của `feedback-spinner` sang thuộc tính `css`.

#### PM-QA-032 — Lỗi tên tệp tiếng Việt trong `readGitStatus`, nguy cơ OOM ở `readFileContent`, cảnh báo `MODULE_TYPELESS_PACKAGE_JSON` & mojibake comment
- **Chức năng / Phân hệ:** Tích hợp Git & Đọc tệp (`projects.ts`), Cấu hình chạy test (`package.json`), Preload
- **Mức độ nghiêm trọng:** `Low`
- **File & Dòng code:** `electron/main/projects.ts:1170-1176, 1208-1210, 2606-2608`; `package.json:1-18`; `electron/preload/index.ts:70`
- **Các bước tái hiện:**
  1. Tạo tệp có tên tiếng Việt (vd `báo-cáo.html`) trong repo Git rồi mở tab Git Working Tree → Git mặc định thoát bát phân (`"b\303\241o-c\303\241o.html"`), `cleanGitPath` (`1175`) biến `\` thành `/` làm hỏng đường dẫn khiến Stage/Discard lỗi.
  2. Nhấp mở một tệp nhị phân lớn (vd video/SQL dump 500 MB) trong cây tệp → `readFileContent` (`2607`) đọc toàn bộ vào RAM bằng `fs.readFile` trước khi cắt còn 1 MB.
  3. Chạy `npm test` → 9 cảnh báo `[MODULE_TYPELESS_PACKAGE_JSON]` in ra stderr.
- **Kết quả mong đợi:** Hiển thị và thao tác đúng tệp UTF-8 tiếng Việt trong Git; chỉ đọc tối đa `MAX_FILE_BYTES + 1` byte từ đĩa; log test sạch.
- **Kết quả thực tế:** Lỗi đường dẫn tiếng Việt trên Git và đọc dư RAM với tệp lớn; dòng 70 `electron/preload/index.ts` bị lỗi mã hoá ký tự (`Cß║ºu nß╗æi...`) (không ảnh hưởng UI).
- **Đề xuất cách sửa:** Thêm `'-c', 'core.quotepath=false'` vào lệnh `git status` trong `readGitStatus`; dùng `fs.open` + `handle.read` giới hạn `MAX_FILE_BYTES + 1` trong `readFileContent`; sửa comment UTF-8 ở `preload/index.ts:70` và xem xét `--disable-warning=MODULE_TYPELESS_PACKAGE_JSON` hoặc chuẩn hoá cấu hình module cho test.

#### PM-QA-033 — Sai lệch tài liệu `README.md`, `pixelmind-feature-checklist-2dev.md` và hạn chế của chế độ `preview:web` (`mock.ts`)
- **Chức năng / Phân hệ:** Tài liệu dự án & Chế độ xem trước web
- **Mức độ nghiêm trọng:** `Low`
- **File & Dòng code:** `README.md:29-40, 62, 77`; `pixelmind-feature-checklist-2dev.md:80-152`; `src/lib/mock.ts:484-530, 603-605`; `scripts/preview-web.mjs:6-36`
- **Các bước tái hiện:** Đối chiếu nội dung `README.md` và `pixelmind-feature-checklist-2dev.md` với mã nguồn thực tế và chạy `preview-web.mjs`.
- **Kết quả mong đợi:** Tài liệu phản ánh trung thực hành vi phần mềm, danh sách script và trạng thái tính năng.
- **Kết quả thực tế:**
  - `README.md:77` khẳng định *"PixelMind không sửa mã nguồn dự án"* — **sai thực tế** (app sửa mã nguồn qua Monaco, Canvas 2 chiều, Toolbox, MultiPageCanvas, AI Apply, Tạo/Xoá trang, Design Tokens, Tối ưu ảnh).
  - `README.md:62` vẫn liệt kê `NavRail` đã bị xoá; `README.md:34-40` thiếu các lệnh `test`, `test:ui`, `check:api`, `preview:web`; `README.md:29-30` nói chế độ web trả rỗng/lỗi cho Git nhưng `mock.ts:484-530` lại trả thành công giả (`main`, `mock-commit`, `ok: true`).
  - `mock.ts:603-605` khiến `fs.search()` luôn trả `[]`, không kiểm thử được tìm kiếm nội dung trên bản web; `preview-web.mjs` thiếu MIME cho `.ttf`/`.jpg`/`.webp`/`.ico`/`.wasm` và không báo lỗi gợi ý `npm run build` nếu chưa có `out/renderer`.
  - Bảng checklist `pixelmind-feature-checklist-2dev.md` đã lỗi thời (14 mục `[ ]` thực tế đã triển khai và 8 mục `[x]` hiện chưa đạt tiêu chí nghiệm thu — xem Mục 3).
- **Đề xuất cách sửa:** Cập nhật `README.md` bỏ tuyên bố sai về việc không sửa mã nguồn, cập nhật cấu trúc thư mục và bảng script; đồng bộ lại trạng thái checklist theo bảng đối chiếu ở Mục 3; bổ sung bảng MIME và kiểm tra thư mục `out/renderer` trong `scripts/preview-web.mjs`.

---

## 3. Đối Chiếu Tính Năng Với `pixelmind-feature-checklist-2dev.md`

- **Đạt `[x]`**: Đã triển khai và vận hành đúng chức năng cốt lõi.
- **Chưa đạt `[x]`**: Checklist đánh `[x]` nhưng mã nguồn có lỗi nghiêm trọng hoặc thiếu tiêu chí nghiệm thu.
- **Checklist cũ `[ ]` (Đã làm / Làm 1 phần)**: Mã nguồn đã có nhưng checklist chưa cập nhật.
- **Chưa làm `[ ]`**: Đúng là chưa triển khai trong mã nguồn.

### 3.1. Hạng mục Dev 1 (`D1-01` – `D1-29`)

| Mã | Tính năng | Checklist | Trạng thái thực tế | Ghi chú / Lỗi liên quan |
| --- | --- | :---: | --- | --- |
| D1-01 | Cổng ưu tiên khi chạy (`preferredPort`) | `[ ]` | **Checklist cũ — Đã làm (có lỗi)** | `runnerPorts.ts` đã hoạt động, nhưng `PM-QA-026` bỏ qua cổng khi đường dẫn chứa `test`/`build` và `startStatic` không fallback khi TOCTOU. |
| D1-02 | Xác nhận thoát khi còn server (`confirmQuitRunning`) | `[ ]` | **Checklist cũ — Lỗi nghiêm trọng** | `quitGuard.ts` đã có, nhưng `App.tsx:1037` giết server trước ở `beforeunload` (`PM-QA-010`). |
| D1-03 | Tìm kiếm Regex & whole-word | `[ ]` | **Checklist cũ — Đã làm** | Đã triển khai tại `shared/search.ts`, `projects.ts`, `WorkspaceSidebar.tsx`. |
| D1-04 | Lọc tìm kiếm include/exclude glob | `[ ]` | **Checklist cũ — Đã làm** | Đã triển khai đầy đủ và lưu qua `layoutPrefs.ts`. |
| D1-05 | Tìm nội dung từ Command Palette | `[ ]` | **Checklist cũ — Làm 1 phần** | Đã có truy vấn nội dung, nhưng mở tệp từ màn hình ngoài Workspace không tự chuyển view (`PM-QA-030`). |
| D1-06 | Khôi phục kích thước panel Workspace | `[ ]` | **Checklist cũ — Làm 1 phần** | Đã lưu/khôi phục 4 panel (`layoutPrefs.ts`), nhưng đổi dự án chưa resize `logPanelRef` và unmount làm rớt bản lưu debounce 250ms. |
| D1-07 | Khôi phục file tab đang mở | `[x]` | **Đạt `[x]`** | `workspaceTabs.ts` xử lý tốt tệp bị xoá. |
| D1-08 | Truyền Settings vào Workspace/Canvas | `[x]` | **Chưa đạt `[x]`** | `smartGuides`, `hoverOutline`, `syncCanvasToTree` bị bỏ qua hoặc lỗi closure ở Canvas (`PM-QA-004`, `PM-QA-028`). |
| D1-09 | Trung tâm lịch sử thông báo | `[x]` | **Đạt `[x]`** | Giới hạn 50 mục, lọc, đã đọc, sao chép, xoá (`NotificationCenter.tsx`). |
| D1-10 | Thư viện template dự án | `[x]` | **Chưa đạt `[x]`** | Có UI + 6 template, nhưng `react-vite-ts` thiếu `tsconfig.json`, `nextjs-app-router` dùng `.js`, `aspnet-core-mvc` thiếu `_ViewStart.cshtml` (`PM-QA-026`). |
| D1-11 | Nhập dự án từ ZIP | `[x]` | **Chưa đạt `[x]` (bảo mật)** | Chặn Zip Slip tốt nhưng có lỗi symlink-shadowing & modal đóng được khi `busy` (`PM-QA-017`, `PM-QA-030`). |
| D1-12 | Nhập thư mục HTML tĩnh | `[x]` | **Đạt `[x]`** | Nhận diện và chạy Static Server không cần `package.json`. |
| D1-13 | Xuất dự án ZIP | `[x]` | **Chưa đạt `[x]` (bảo mật)** | Xuất hoạt động tốt nhưng đóng gói cả `.env`/`.pem`/`.key` (`PM-QA-017`). |
| D1-14 | Tối ưu ảnh trong Assets | `[x]` | **Chưa đạt `[x]` (bảo mật)** | Nén Sharp hoạt động thật, nhưng thiếu kiểm tra ranh giới dự án khi apply/revert & tạo backup dư ở `mode: 'new'` (`PM-QA-017`). |
| D1-15 | Kiểm tra & quản lý thuộc tính `alt` | `[ ]` | **Chưa làm `[ ]`** | Chưa có công cụ quét & sửa `alt` trên mã nguồn (chỉ có quy tắc axe-core lúc chạy). |
| D1-16 | Tạo Part từ vùng chọn | `[x]` | **Chưa đạt `[x]` (bảo mật)** | Chạy được luồng cơ bản, nhưng `SavePartModal` thiếu `sandbox` iframe & lỗi lọc mã độc (`PM-QA-014`). |
| D1-17 | Biến thể/Props cho Part | `[ ]` | **Checklist cũ — Làm 1 phần** | Đã có định nghĩa + chọn variant trên thẻ Part, chưa có UI sửa giá trị prop tuỳ ý trước khi chèn; có lỗ hổng split-prop (`PM-QA-014`). |
| D1-18 | SEO Inspector | `[ ]` | **Chưa làm `[ ]`** | Không có trong mã nguồn. |
| D1-19 | Accessibility Checker (`axe-core`) | `[ ]` | **Checklist cũ — Đã làm (lỗi bảo mật)** | Đã có `AccessibilityDialog.tsx` + `a11y.ts` (Playwright PASS), nhưng nhận `axeSource` qua IPC (`PM-QA-014`) và thiếu timeout. |
| D1-20 | Performance Panel | `[ ]` | **Chưa làm `[ ]`** | Không có trong mã nguồn. |
| D1-21 | Mock API Server | `[ ]` | **Checklist cũ — Đã làm (có lỗi race)** | Đã có `MockApiDialog.tsx` + `mockApi.ts` (Playwright PASS), nhưng có race khi `start()` đồng thời (`PM-QA-019`). |
| D1-22 | Báo cáo kiểm tra tổng hợp (MD/HTML) | `[ ]` | **Chưa làm `[ ]`** | Không có trong mã nguồn. |
| D1-23 | Đăng nhập Supabase | `[ ]` | **Checklist cũ — Đã làm (có lỗi)** | Đã có `LoginDialog.tsx` + `auth.ts` (Playwright PASS), nhưng có race refresh token & lỗi `secretStore` (`PM-QA-024`). |
| D1-24 | Đồng bộ Settings & Tokens lên Cloud | `[ ]` | **Checklist cũ — Lỗi nghiêm trọng** | Đã triển khai, nhưng đồng bộ cả `deployCommand`/`aiBaseUrl` (`PM-QA-005`) và xung đột `lastSynced` (`PM-QA-024`). |
| D1-25 | Chia sẻ Workspace theo quyền | `[ ]` | **Checklist cũ — Lỗi bảo mật RLS** | Đã có UI + API, nhưng SQL RLS có lỗ hổng `email = ''` và hỏng nhánh bootstrap (`PM-QA-015`). |
| D1-26 | Deploy / Preview URL | `[ ]` | **Checklist cũ — FAIL Playwright** | Đã có `DeployDialog.tsx` + `deploy.ts`, nhưng FAIL test `ui-features-check.mjs` (`PM-QA-022`) và traversal ở `getDeployStore` (`PM-QA-017`). |
| D1-27 | Plugin API tối thiểu | `[ ]` | **Chưa làm `[ ]`** | Không có trong mã nguồn. |
| D1-28 | Tailwind sync hai chiều từ Canvas | `[ ]` | **Checklist cũ — Lỗi nghiêm trọng** | `styleSync.ts` và `designTokens.ts` đã có, nhưng `editorBuffer` không truyền `styleMode`, `CanvasArea` xóa `modifiedStyles`, `styleSync` xoá style JSX cũ (`PM-QA-004`, `PM-QA-011`, `PM-QA-018`, `PM-QA-031`). |
| D1-29 | Clone Git/GitHub & Publish Remote | `[x]` | **Chưa đạt `[x]` (bảo mật)** | UI hoạt động, nhưng `gitCloneRepository` & `gitSetRemote` thiếu `--` và kiểm tra URL/thư mục đích (`PM-QA-007`). |

### 3.2. Hạng mục Dev 2 (`D2-01` – `D2-20`)

| Mã | Tính năng | Checklist | Trạng thái thực tế | Ghi chú / Lỗi liên quan |
| --- | --- | :---: | --- | --- |
| D2-01 | Split slider so sánh Live & ảnh mẫu | `[x]` | **Đạt `[x]`** | `CanvasSplitSlider.tsx` hoạt động (nhưng overlay từ `AIDesignImportDialog` bị `WorkspaceView` ghi đè thành `null`, xem `PM-QA-028`). |
| D2-02 | Difference mode | `[ ]` | **Chưa làm `[ ]`** | Không có trong mã nguồn. |
| D2-03 | Gắn AI Sidecar vào phần tử đang chọn | `[ ]` | **Checklist cũ — Làm 1 phần (có lỗi)** | Đã gắn trong `CanvasArea`, nhưng thiếu nút bên khung chọn, lỗi lưu text sau Preview và rò rỉ listener (`PM-QA-021`). |
| D2-04 | Viền hover điều khiển bằng setting | `[x]` | **Chưa đạt `[x]`** | Bật lại `hoverOutline` khi đang Inspect không có hiệu lực do stale closure (`PM-QA-028`). |
| D2-05 | Đồng bộ chọn Canvas với Layers | `[x]` | **Chưa đạt `[x]`** | Tắt `syncCanvasToTree` vẫn bị ghi đè chọn ở `CanvasArea.tsx:2876` và `WorkspaceSidebar.tsx:994` (`PM-QA-004`). |
| D2-06 | Hiển thị/tắt lưới Canvas theo setting | `[x]` | **Đạt `[x]`** | Kết nối đầy đủ `data-canvas-grid` và `.no-grid`. |
| D2-07 | Smart guides & snapping | `[x]` | **Chưa đạt `[x]`** | Không tôn trọng tắt `smartGuides` trong Settings và flicker khi resize (`PM-QA-028`). |
| D2-08 | Rulers Canvas (X/Y) | `[ ]` | **Chưa làm `[ ]`** | Chỉ có công cụ đo điểm-điểm `M`, không có thước X/Y đồng bộ zoom/pan. |
| D2-09 | Multi-Viewport đồng thời | `[x]` | **Đạt `[x]`** | Hiển thị 3 khung Mobile/Tablet/Desktop cùng lúc (`MultiViewportStage.tsx`). |
| D2-10 | Đồng bộ route/scroll giữa viewport | `[x]` | **Chưa đạt `[x]`** | Rò rỉ scroll listener và tắt "Đồng bộ cuộn" không dừng cuộn (`PM-QA-021`). |
| D2-11 | State Switcher (`:hover`/`:focus`...) | `[x]` | **Chưa đạt `[x]`** | Stale closure làm ghi nhầm style trạng thái giả lập vào mã nguồn thật (`PM-QA-019`). |
| D2-12 | Eyedropper | `[x]` | **Đạt `[x]`** | Có xử lý lỗi/hướng dẫn khi không hỗ trợ (`EyedropperResultModal.tsx`). |
| D2-13 | Breakpoint Manager | `[ ]` | **Checklist cũ — Làm 1 phần** | Có CRUD trong Design Tokens, nhưng Canvas ép về 4 kích thước cứng thay vì pixel tuỳ biến (`PM-QA-028`). |
| D2-14 | CSS Variables theo phần tử | `[x]` | **Đạt `[x]`** | `CssVariablesCard.tsx` đã nối đầy đủ. |
| D2-15 | Annotation pins | `[x]` | **Chưa đạt `[x]`** | `AnnotationOverlay.tsx` (% tương đối) là dead code; `canvasComments` dùng toạ độ pixel bị lệch khi đổi viewport (`PM-QA-028`). |
| D2-16 | Xuất ảnh PNG | `[x]` | **Chưa đạt `[x]`** | Thiếu chọn kích thước/tỉ lệ đầu ra, có race khi đổi scope nhanh và thiếu try/catch khi copy (`PM-QA-030`). |
| D2-17 | Xuất PDF | `[x]` | **Đạt `[x]`** | Hỗ trợ khổ giấy/lề/tự co tỉ lệ, báo lỗi lưu (chịu ảnh hưởng kéo cửa sổ nổi ở `PM-QA-028`). |
| D2-18 | Visual regression | `[ ]` | **Chưa làm `[ ]`** | Không có trong mã nguồn. |
| D2-19 | Animation editor | `[ ]` | **Chưa làm `[ ]`** | Không có trong mã nguồn. |
| D2-20 | Prototype interaction state machine | `[x]` | **Chưa đạt `[x]`** | Không có nút bật chế độ mô phỏng và lưu cả tương tác không hợp lệ (`PM-QA-021`). |

---

## 4. Đánh Giá Cấu Hình `package.json` & Dữ Liệu Khởi Tạo Mặc Định

- **Scripts `package.json`:** `dev`, `build`, `preview`, `preview:web`, `check:api`, `typecheck`, `test` đều hợp lệ và thực thi được; tuy nhiên `test:ui` chỉ chạy `ui-visual-check.mjs` (dương tính giả, không chạy `ui-features-check.mjs`), và `dist` thiếu tài nguyên `src/assets/icon.png` trong `build.files` (`PM-QA-029`, `PM-QA-030`).
- **`DEFAULT_SETTINGS` (`shared/types.ts:445-478`):** Hợp lý cho phần lớn cấu hình, ngoại trừ `deployProvider: 'vercel'` kết hợp fallback cứng ở `DeployDialog` khiến hộp thoại Deploy tưởng đã cấu hình sẵn (`PM-QA-022`).
- **`DEFAULT_DESIGN_TOKENS` (`shared/designTokens.ts:3-66`):** Đủ 6 nhóm token; có va chạm `c_bg: '#ffffff'` lấy mất màu `#ffffff` trước `'white'` trong bộ chuyển Tailwind (`PM-QA-031`).
- **`PROJECT_TEMPLATES` (`shared/projectTemplates.ts`):** Có 6 template, nhưng 3 template chủ lực (`react-vite-ts`, `nextjs-app-router`, `aspnet-core-mvc`) có lỗi biên dịch/tương thích nội bộ (`PM-QA-026`) và `static-landing-page` có 2 liên kết `#pricing`/`#contact` không có phần tử đích.
- **Bộ Parts mẫu (`/toolbox/*` — 24 thư mục & `toolboxCatalog.ts` — 60 mục):** Toàn bộ 24 thư mục trong `toolbox/` đều có `meta.json` hợp lệ, ảnh `preview.png` đúng header PNG, thẻ HTML và CSS cân bằng, không chứa script hay liên kết ngoài; trong 60 mục `toolboxCatalog.ts`, chỉ có `feedback-spinner` đặt `<style>` trong `html` gây lỗi khi chèn vào JSX (`PM-QA-031`).

---

## 5. Đề Xuất Thứ Tự Ưu Tiên Sửa Lỗi Trước Khi Nộp Đồ Án

1. **Ưu tiên 1 — Chặn lỗi hỏng nghiệp vụ & mất dữ liệu ngay khi demo (P0):**
   - Sửa `PM-QA-003` (`runner.ts` chạy `npm run dev` thay vì `vite`), `PM-QA-004` (`CanvasArea` giữ `modifiedStyles`/`originalStyles`), `PM-QA-009` (gỡ `taskkill /IM`), `PM-QA-010` (bỏ `beforeunload stopAll` & dừng `shareServer` khi thoát), `PM-QA-011` (`editorBuffer` Undo/Auto-Save), `PM-QA-012` (sửa xung đột phím tắt `Ctrl+Alt+B`/`Ctrl+Shift+R`/`Ctrl+S`/`Ctrl+Z`), `PM-QA-022` (pass lại `ui-features-check.mjs`).
2. **Ưu tiên 2 — Vá các lỗ hổng bảo mật nghiêm trọng (P1):**
   - Sửa `PM-QA-001` (cách ly iframe + giới hạn IPC `fs:*`), `PM-QA-002` & `PM-QA-013` (`shareServer` SSRF/XSS/chặn `.env`), `PM-QA-005` (allowlist `cloudSnapshots`), `PM-QA-006` (`toolbox` `writeToolboxFile`), `PM-QA-007` (`projects.ts` Git & `.NET`), `PM-QA-008` (`.pixelmind/mcp.json` trust, `cliBridge`, `ideWsBridge`), `PM-QA-014` (`SavePartModal` `sandbox=""` & `a11y` nạp axe nội bộ), `PM-QA-015` (SQL RLS Supabase), `PM-QA-016` (`aiGuardrails`, `safeStorage` cho AI key, duyệt `run_build`), `PM-QA-017` (`deploy:*-token`, `images`/`assets`, ZIP), gỡ `tests/evidence/supabase-test-context.json` khỏi Git (`PM-QA-029`).
3. **Ưu tiên 3 — Hoàn thiện trải nghiệm & đồng bộ tài liệu trước bảo vệ (P2):**
   - Sửa `PM-QA-018` (`styleSync` JSX & PHP), `PM-QA-019` (`locateSource`/`FileViewer`/`State Switcher`/`MockApiServer`), `PM-QA-020` (`store.ts` & `terminal.ts`), `PM-QA-021` (Prototype/MultiViewport/Sidecar/Inspect), `PM-QA-023` (TopBar `900×650` & Toast), `PM-QA-026` (Templates), `PM-QA-029` (icon đóng gói `dist`), và cập nhật `README.md` + checklist (`PM-QA-033`).

---

## 6. Checklist Kiểm Thử Thủ Công (Chưa Thể Xác Minh Tự Động)

Các kịch bản sau phụ thuộc môi trường Electron Desktop thật, hệ điều hành Windows, công cụ bên ngoài hoặc dịch vụ đám mây nên cần QA/Dev tự kiểm thử trực tiếp trên máy trước khi nộp đồ án:

- [ ] **Hộp thoại gốc Windows (Electron Native Dialogs):** Mở thư mục dự án, chọn tệp ZIP nhập/xuất, chọn nhiều ảnh trong Assets, xuất PNG/PDF vào đường dẫn có dấu tiếng Việt và khoảng trắng; xác minh nút Huỷ không gây lỗi.
- [ ] **Mã hoá `safeStorage` (Windows DPAPI):** Lưu Deploy token và đăng nhập Supabase → đóng hẳn ứng dụng và mở lại → kiểm tra tệp trong `%APPDATA%\pixelmind-desktop\` không chứa plaintext và phiên tự khôi phục đúng.
- [ ] **Chạy `dotnet watch` thật trên dự án ASP.NET Core MVC (.NET 8) trên Windows:**
  - Chạy dự án có khoảng trắng trong đường dẫn, chỉnh sửa `.cshtml` từ Canvas/Toolbox và xác nhận Hot Reload tự cập nhật.
  - Bấm Dừng và đóng hẳn PixelMind → mở Task Manager / `netstat -ano` kiểm tra **không còn** tiến trình `dotnet.exe`, `MSBuild.exe` hay `<Project>.exe` nào bị sót hoặc khoá tệp khi build lại.
  - Thử đặt `preferredPort` đang trống và đang bận (có ứng dụng khác chiếm trước) để kiểm tra cả 2 nhánh dùng cổng và fallback.
- [ ] **Đóng gói bộ cài Windows (`npm run dist`):** Cài thử `release/PixelMind Setup 0.1.0.exe` trên máy sạch (hoặc thư mục mới) → kiểm tra icon trên TitleBar/Taskbar/Desktop shortcut, `node-pty` Terminal PTY thật, `sharp` tối ưu ảnh thật (xác minh `asarUnpack` hoạt động).
- [ ] **Terminal PTY (`node-pty`) trên Windows:** Mở nhiều tab PowerShell/CMD, chạy lệnh dài, gõ `Ctrl+C` ngắt tiến trình, thay đổi kích thước panel dưới (kiểm tra `xterm-addon-fit`), đóng app kiểm tra không sót tiến trình shell con.
- [ ] **Share Server qua mạng LAN & SSH Tunnel Internet (`localhost.run`):**
  - Mở link LAN từ điện thoại/máy tính khác cùng Wi-Fi, ghim/sửa/xoá comment và kiểm tra đồng bộ 2 chiều về Canvas trong PixelMind Desktop.
  - Bật Tunnel Internet, truy cập từ mạng ngoài (4G), sau đó bấm Dừng chia sẻ và đóng app → kiểm tra Task Manager không còn `ssh.exe` chạy ngầm.
- [ ] **Supabase Auth, Cloud Sync & RLS thật:**
  - Áp dụng `docs/sql/2026-11-18-cloud.sql` lên dự án Supabase test mới, thử đăng nhập 3 tài khoản `owner` / `editor` / `viewer`.
  - Xác minh `viewer` không thể đẩy dữ liệu ngay cả khi gọi trực tiếp REST API; thử ngắt mạng giữa lúc đồng bộ xác nhận không mất cài đặt cục bộ; thử sửa song song từ 2 máy để kiểm tra xử lý xung đột.
- [ ] **Deploy CLI thật (Vercel / Netlify):** Chạy deploy thật với token hợp lệ và token sai; kiểm tra toàn bộ log trong `DeployDialog` không làm lộ chuỗi token và URL triển khai được bắt + lưu đúng vào ProjectDetail.
- [ ] **AI Providers thật (OpenAI / Gemini / Ollama) & CLI Agents (Claude Code / Codex / OpenCode):** Kiểm tra stream chat, huỷ giữa chừng (`Cancel` / `Kill-Switch`), nhận diff đề xuất → Chấp nhận / Từ chối / Hoàn tác, và kiểm tra `aiAudit` không ghi lộ API key.
- [ ] **Multi-Monitor & Window State:** Kéo cửa sổ PixelMind sang màn hình phụ, đóng app, ngắt màn hình phụ rồi mở lại → xác minh cửa sổ tự đưa về màn hình chính hợp lệ.
