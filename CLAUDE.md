# CLAUDE.md — โปรเจกต์ garbage-bank (ธนาคารขยะ)

คำแนะนำสำหรับ Claude Code เมื่อทำงานในโฟลเดอร์นี้

## ภาพรวม
ระบบธนาคารขยะสะสมแต้ม/แลกเงิน สำหรับโรงเรียน/องค์กร — **Google Apps Script (GAS) + Google Sheets** เป็น DB
(ฟรี, offline จาก server ตัวเอง, deploy เป็น Web App). 3 role: ADMIN/STAFF/MEMBER.
อ่าน `README.md` สำหรับ schema + ER + วิธี deploy ก่อนเสมอ.

## clasp (deploy ผ่าน CLI) — ตั้งค่าแล้ว 2026-06-16
- **scriptId:** `1o67ZcLlnaxSSAQ00fOg3R7rAotLvT08kHGmSFRyvAOaJN6BFixfn7tdN` (อยู่ใน `.clasp.json`) · บัญชี beer832@gmail.com
- **คำสั่งหลัก:** `clasp push -f` (ส่งโค้ดขึ้น) · `clasp pull` (ดึงลง) · `clasp open-script` (เปิด editor) · `clasp create-deployment` (deploy web app)
- ⚠️ **clasp 3.x เปลี่ยนชื่อคำสั่ง:** `create-script`(=create) · `create-deployment`(=deploy) · `show-authorized-user`(เช็ค login, ไม่มี `login --status`) · `show-file-status`(=status) · `run-function`(=run)
- ⚠️ **`clasp create --type webapp` ใช้ไม่ได้** ("Invalid container file type") → ใช้ `--type standalone` (เว็บแอปไปกำหนดตอน deploy)
- ⚠️⚠️ **`clasp create` เขียนทับ `appsscript.json` เดิม** ด้วย default (timeZone America/New_York, ลบ webapp config ทิ้ง) → **สำรองก่อนเสมอ** (`cp appsscript.json appsscript.json.bak`) แล้วกู้คืนหลัง create
- **`.claspignore`:** ใช้ pattern `**/**` แล้ว `!*.gs` `!*.html` `!appsscript.json` → push เฉพาะไฟล์โค้ด (กัน README.md/CLAUDE.md/.bak หลุดขึ้นคลาวด์)
- **login เป็น interactive** (`clasp login` เปิด browser) — ต้องให้พี่เบียร์รันเอง · credential เก็บที่ `~/.clasprc.json`

## Stack & สถาปัตยกรรม
- Frontend: SPA หน้าเดียว (`doGet` คืน `Index.html`) + Bootstrap 5 + bootstrap-icons (CDN) · qrcodejs · html5-qrcode
- Backend: ฟังก์ชัน GAS แยกตามโดเมน (Auth/Members/Categories/Deposits/Withdrawals/Rewards/Users/Reports)
- DB: Google Sheets 9 tab (Users/Categories/Deposits/DepositItems/Withdrawals/Rewards/**PriceHistory**/Settings/Counters)
- client เรียก server ผ่าน `google.script.run` (ห่อเป็น Promise = `api()` ใน JavaScript.html)

## คำสั่ง/ขั้นตอนสำคัญ
- **ติดตั้งครั้งแรก:** รัน `setupDatabase()` ใน editor (สร้าง Sheet + seed admin/ประเภทขยะ) — idempotent เรียกซ้ำได้
- **ทดสอบ logic:** รัน `runSelfTest()` (SelfTest.gs) ดูผลใน Logs — ครอบคลุม คำนวณ/ตัดยอด/กันค่าผิด
- **Deploy:** Deploy > New deployment > Web app. **แก้โค้ดแล้วต้อง Manage deployments > New version** ไม่งั้น URL รันโค้ดเก่า
- login เริ่มต้น: `admin / admin1234`

## ⚠️ บทเรียนเทคนิค GAS + Sheets
- **ไฟล์ .gs แชร์ global scope กันหมด** (ไม่มี import) — ค่าคงที่ `CONFIG`/`SCHEMA` ประกาศที่เดียวเรียกได้ทุกไฟล์
- **HTML แยกไฟล์** ฝังด้วย `<?!= include('ชื่อไฟล์'); ?>` (Code.gs มี `include()`); ใน GAS editor ไฟล์ HTML ไม่ต้องใส่ `.html`
- **DB pattern:** generic CRUD ใน Database.gs map header→object ด้วย `SCHEMA[name]` — เพิ่ม/สลับคอลัมน์ได้โดยโค้ดไม่พัง; ทุก object มี `_row` (เลขแถวจริง) ไว้ update/delete
- **Concurrency:** ทุกการเขียนยอด/ออกเลข ครอบ `LockService.getScriptLock()` + `waitLock()` กันชน (สำคัญมากกับ deposit/withdraw/nextSeq)
- **Session:** เก็บใน `CacheService` (TTL สูงสุด 6 ชม. = 21600s) key `sess_<uuid>`; client เก็บ token ใน localStorage แนบทุก call; `requireAuth_` ต่ออายุ sliding ทุกครั้ง — **CacheService อาจ evict** ถ้าต้องการ persist ยาวให้ย้ายไป Sheet/PropertiesService
- **รหัสผ่าน:** `Utilities.computeDigest(SHA_256, password+':'+salt)` → base64; salt = `Utilities.getUuid()`; **ห้ามส่ง passwordHash/salt ไป client** (ใช้ `publicUser_()` กรองเสมอ)
- **standalone vs bound:** `getSpreadsheet_()` รองรับทั้งสอง — standalone อ่าน Spreadsheet ID จาก ScriptProperties (`setupDatabase` สร้าง Sheet ใหม่ให้ + เก็บ id)
- **วันเวลา:** เก็บเป็น ISO string (`new Date().toISOString()`) — sort ด้วย string เทียบได้ตรง
- **ตัวเลขเงิน:** ปัด 2 ตำแหน่งด้วย `round2_()` ทุกการคำนวณ เลี่ยง floating point สะสม
- **client ส่งค่ามาไม่เชื่อถือ:** server คำนวณ amount/points จากเรทใน DB เองเสมอ (ไม่ใช้ค่าที่ client ส่ง)
- **html5-qrcode:** ต้อง `stop()` ก่อนปิด modal ไม่งั้นกล้องค้าง (มี `closeScanner()`)
- **ปุ่ม onclick ส่ง object:** ใช้ `JSON.stringify(obj)` ใน attribute (ระวัง quote — ใช้ single quote ครอบ attribute)

## ขอบเขตที่ทำเสร็จ
Auth/RBAC · Members + QR · Categories (master) · Deposit cart + real-time · Withdraw (เงิน/แลกของ) · Rewards · Users (admin, กัน lockout) · Dashboard · Member self-view · SelfTest
· **รายงาน+กราฟ Chart.js (line/doughnut) + Export CSV** · **สลิปใบเสร็จรับฝาก (พิมพ์ได้)** · **เปลี่ยนรหัสผ่านใน UI** · **ประวัติราคา (PriceHistory audit)**

## ⚠️ บทเรียนเทคนิคชุดที่ 2 (ฟีเจอร์รายงาน/สลิป/รหัสผ่าน/ราคา)
- **เพิ่มตารางใหม่:** แค่เพิ่ม key ใน `SCHEMA` (Database.gs) แล้วรัน `setupDatabase()` ซ้ำ (idempotent สร้าง sheet ที่ขาดให้) — ไม่กระทบข้อมูลเดิม
- **PriceHistory:** บันทึกใน `saveCategory` เฉพาะตอน "เรทเปลี่ยนจริง" (เทียบ `Number(old)!==new` เลี่ยง log ซ้ำตอนแก้แค่ชื่อ) + บันทึกราคาตั้งต้นตอนสร้างใหม่ · `recordPriceHistory_()` ใช้ session จาก `requireRole_` เก็บผู้แก้
- **Export CSV ภาษาไทย:** ต้องนำหน้าด้วย BOM `'﻿'` ไม่งั้น Excel เปิดเป็น mojibake · escape เซลล์ที่มี `, " \n` ด้วยการครอบ `"`+แทน `"`→`""` (`csvCell_`) · server คืน `{filename, content}` ให้ client สร้าง `Blob`+`URL.createObjectURL`+`<a download>` (GAS ส่งไฟล์ตรงไม่ได้ใน Web App)
- **Chart.js:** โหลด `chart.umd.min.js` · **ต้อง `chart.destroy()` ก่อนวาดใหม่** ทุกครั้ง (เก็บ instance ใน `rpCharts.{daily,cat}`) ไม่งั้น canvas ซ้อน/หน่วง · ฟอนต์ไทยตั้ง `font.family:'Sarabun'` · `maintainAspectRatio:false` + กำหนด height ที่ `<canvas>`
- **พิมพ์สลิปเฉพาะส่วน (ไม่ใช้ iframe):** `@media print { body.printing-slip * { visibility:hidden } #slipModal, #slipModal * { visibility:visible } }` + `display:block !important` ทับ modal · toggle class `printing-slip` ก่อน `window.print()` แล้วลบออก · ใช้ `visibility` (ไม่ใช่ `display:none`) เพื่อคงเลย์เอาต์ขณะพิมพ์ · backdrop เป็นลูก body จึงถูกซ่อนอัตโนมัติ
- **changeMyPassword มีใน backend อยู่แล้ว** ตั้งแต่เฟสแรก — เฟสนี้แค่เพิ่ม UI (dropdown ที่ชื่อผู้ใช้ + modal ยืนยัน 2 ครั้ง ฝั่ง client เช็ค match + ยาว ≥6 ก่อนส่ง)
- **เสิร์ฟสลิปทันทีหลังฝาก:** ให้ `createDeposit` return เพิ่ม `staffName/createdAt/classRoom/note/items` ครบ เพื่อ render สลิปได้เลยไม่ต้อง query ซ้ำ
- **ทดสอบ logic .gs นอก GAS:** copy เป็น `.js` แล้ว `node --check` (syntax) · รัน logic จริงได้ด้วย `vm.createContext` + stub `getRows_/insert_/updateRow_/nextSeq_/requireRole_/round2_` เป็น in-memory array (เร็ว ไม่ต้องเปิด GAS)

## ส่วนขยายในอนาคต (ถ้าต้องการ)
- Export PDF (เพิ่มจาก CSV) · แจ้งเตือน LINE Notify · ย้าย session ไปเก็บถาวร (Sheet/PropertiesService)
- ราคาตามช่วงเวลาแบบ "คิดราคาย้อนหลังตามวันที่ทำรายการ" (ตอนนี้ PriceHistory เป็น audit log; deposit ใช้เรทปัจจุบัน snapshot ลง DepositItems แล้ว)
