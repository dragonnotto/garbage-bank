/**
 * ============================================================================
 *  ระบบธนาคารขยะสะสมแต้มและแลกเงิน (Garbage Bank System)
 *  ----------------------------------------------------------------------------
 *  Code.gs — จุดเริ่มต้นของ Web App + ค่าคงที่กลางของระบบ
 *
 *  สถาปัตยกรรม:
 *   - Frontend : SPA หน้าเดียว (Index.html) + Bootstrap 5 สลับ section ตาม role
 *   - Backend  : ฟังก์ชัน GAS แยกตามโดเมน (Auth/Members/Categories/Deposits/...)
 *   - Database : Google Sheets (auto-create ด้วย setupDatabase() ใน Database.gs)
 *
 *  วิธีเริ่มใช้งานครั้งแรก:
 *   1) เปิด Editor แล้วเลือกฟังก์ชัน setupDatabase() กด Run (อนุญาตสิทธิ์)
 *   2) Deploy > New deployment > Web app > เปิด URL ที่ได้
 *   3) Login เริ่มต้น: admin / admin1234
 * ============================================================================
 */

/** ค่าคงที่กลางของระบบ (อ้างถึงได้ทุกไฟล์ .gs) */
var CONFIG = {
  APP_NAME: 'ธนาคารขยะ Garbage Bank',
  // ชื่อ property ที่เก็บ Spreadsheet ID (กรณีเป็น standalone script)
  PROP_SPREADSHEET_ID: 'GARBAGE_BANK_SS_ID',
  // อายุ session token (วินาที) — CacheService รองรับสูงสุด 6 ชม.
  SESSION_TTL_SECONDS: 21600,
  // role ที่ระบบรองรับ
  ROLES: { ADMIN: 'ADMIN', STAFF: 'STAFF', MEMBER: 'MEMBER' },
  // บัญชีผู้ดูแลเริ่มต้น (ใช้ครั้งแรก แล้วควรเปลี่ยนรหัสผ่าน)
  DEFAULT_ADMIN: { username: 'admin', password: 'admin1234', fullName: 'ผู้ดูแลระบบ' }
};

/**
 * doGet — จุดเข้า Web App: คืนหน้า SPA หลัก
 * ใช้ include() ฝัง Styles.html / JavaScript.html เข้าไปใน Index.html
 */
function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle(CONFIG.APP_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * include — helper ใช้ใน Index.html เพื่อฝังไฟล์ HTML อื่น (CSS/JS)
 * ตัวอย่างใน Index.html:  <?!= include('Styles'); ?>
 * @param {string} filename ชื่อไฟล์ html (ไม่ต้องใส่ .html)
 * @return {string} เนื้อหา HTML
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * getBootstrapInfo — ข้อมูลเริ่มต้นที่ client เรียกตอนโหลดหน้า
 * (ชื่อแอป ฯลฯ) — ไม่ต้องล็อกอินก็เรียกได้
 */
function getBootstrapInfo() {
  return { appName: CONFIG.APP_NAME };
}
