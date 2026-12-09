// Nạp app PixelMind với thư mục dữ liệu cách ly để kiểm thử tự động (Playwright _electron).
const { app } = require('electron')
if (process.env.PM_TEST_USER_DATA) app.setPath('userData', process.env.PM_TEST_USER_DATA)
require('../out/main/index.js')
