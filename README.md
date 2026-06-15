# ♻️ ระบบธนาคารขยะสะสมแต้มและแลกเงิน (Garbage Bank System)

ระบบบริหารธนาคารขยะแบบครบวงจรสำหรับโรงเรียน/องค์กร — รับฝากขยะ คำนวณเงิน/แต้มอัตโนมัติ
ถอนเงิน/แลกของรางวัล พร้อม Dashboard สรุปผล สร้างด้วย **Google Apps Script + Google Sheets**
(ฟรี 100% ไม่ต้องมี server)

---

## ✨ ฟีเจอร์
- **3 บทบาท:** Admin (ดูแลระบบ/ตั้งค่า) · Staff (รับฝาก/จ่ายเงิน/แลกของ) · Member (ดูยอด/ประวัติตนเอง)
- **Member Management:** สมัครสมาชิก + ออกรหัสอัตโนมัติ (M0001...) + ค้นหา/สแกน QR-Barcode + แสดง QR สมาชิก
- **Master Data:** ตั้งประเภทขยะ + เรทราคา (บาท/กก.) และเรทแต้ม (แต้ม/กก.) ปรับตามตลาด
- **รับฝากแบบ Cart:** เลือกสมาชิก → เพิ่มหลายประเภทขยะ → คำนวณยอดรวม Real-time → บันทึกครั้งเดียว
- **ถอน/แลก:** ถอนเงินสด หรือแลกของรางวัล/อุปกรณ์การเรียน (ตัดยอด + บันทึกประวัติ + ตัด stock)
- **Dashboard:** ขยะรีไซเคิลรวม (กก.) · เงินหมุนเวียน · ขยะยอดนิยม · ธุรกรรมล่าสุด
- **Responsive** ใช้ได้ทั้งมือถือ/แท็บเล็ต/คอม

---

## 🗄️ Database Schema (Google Sheets — แต่ละ tab = 1 ตาราง)

### ER Diagram (ความสัมพันธ์)
```
                    ┌──────────────┐
                    │    Users     │  (role: ADMIN/STAFF/MEMBER)
                    │  PK userId   │  ยอดสะสม: balanceAmount, balancePoints
                    │  memberCode  │◄────────────┐
                    └──────┬───────┘             │ (memberCode)
            (memberCode)   │                     │
              ┌────────────┴──────────┐   ┌──────┴───────────┐
              ▼                       ▼   │                  ▼
      ┌───────────────┐      ┌──────────────────┐    ┌──────────────┐
      │   Deposits    │      │   Withdrawals    │    │  (staffId →  │
      │ PK depositId  │      │ PK withdrawalId  │    │   Users)     │
      └──────┬────────┘      │ type: CASH/REWARD│    └──────────────┘
   (depositId)│              └────────┬─────────┘
              ▼                       │ (rewardId, เมื่อ type=REWARD)
      ┌───────────────┐               ▼
      │ DepositItems  │        ┌──────────────┐
      │ PK itemId     │        │   Rewards    │
      │ FK categoryId │───┐    │ PK rewardId  │
      └───────────────┘   │    └──────────────┘
                          ▼
                  ┌──────────────┐
                  │  Categories  │  (เรทราคา/แต้ม ต่อ กก.)
                  │ PK categoryId│
                  └──────────────┘

  Settings (key/value) · Counters (ออก running number)
```

### โครงสร้างตาราง + Data Types
| ตาราง | คอลัมน์ (ชนิดข้อมูล) |
|---|---|
| **Users** | userId(str PK) · role(str) · username(str) · passwordHash(str) · salt(str) · memberCode(str) · fullName(str) · classRoom(str) · phone(str) · balanceAmount(number) · balancePoints(number) · status(str) · createdAt/updatedAt(ISO datetime) |
| **Categories** | categoryId(str PK) · name(str) · pricePerKg(number) · pointPerKg(number) · unit(str) · active(bool) · updatedAt(datetime) |
| **Deposits** | depositId(str PK) · memberCode(str FK) · memberName(str) · staffId(str FK) · staffName(str) · itemCount(int) · totalWeight(number) · totalAmount(number) · totalPoints(number) · note(str) · createdAt(datetime) |
| **DepositItems** | itemId(str PK) · depositId(str FK) · categoryId(str FK) · categoryName(str) · weight(number) · pricePerKg(number) · pointPerKg(number) · amount(number) · points(number) |
| **Withdrawals** | withdrawalId(str PK) · memberCode(str FK) · memberName(str) · staffId(str FK) · staffName(str) · type(CASH/REWARD) · amount(number) · points(number) · rewardName(str) · qty(int) · note(str) · balanceAfterAmount(number) · balanceAfterPoints(number) · createdAt(datetime) |
| **Rewards** | rewardId(str PK) · name(str) · costPoints(number) · costAmount(number) · stock(int, -1=ไม่จำกัด) · active(bool) |
| **PriceHistory** | historyId(str PK) · categoryId(str FK) · categoryName(str) · pricePerKg(number) · pointPerKg(number) · changedBy(str FK) · changedByName(str) · changedAt(datetime) — audit log การปรับเรท |
| **Settings** | key(str) · value(str) |
| **Counters** | name(str) · value(int) — ใช้ออกเลขลำดับ thread-safe |

> **ความสัมพันธ์หลัก:** Deposits 1—N DepositItems · Categories 1—N DepositItems · Users(MEMBER) 1—N Deposits/Withdrawals
> ยอดสะสม (`balanceAmount`/`balancePoints`) เก็บไว้บน Users และอัปเดตทุกธุรกรรมภายใต้ `LockService`

---

## 🚀 วิธีติดตั้ง & Deploy

### วิธี A — วางโค้ดเอง (ง่ายสุด ไม่ต้องลงอะไร)
1. เปิด https://script.google.com → **New project**
2. สร้างไฟล์ให้ครบตามนี้ แล้วคัดลอกเนื้อหาจากโฟลเดอร์นี้ไปวาง:
   - ไฟล์ **Script (.gs):** `Code` `Database` `Auth` `Members` `Categories` `Deposits` `Withdrawals` `Rewards` `Users` `Reports` `SelfTest`
   - ไฟล์ **HTML:** `Index` `Styles` `JavaScript` (กด ➕ > HTML)
   - แก้ **appsscript.json:** เปิด ⚙️ Project Settings > ติ๊ก "Show appsscript.json" แล้ววางเนื้อหา
3. เลือกฟังก์ชัน **`setupDatabase`** ในแถบบน → กด **Run** → อนุญาตสิทธิ์ (ครั้งแรก)
   - จะสร้าง Google Sheet ฐานข้อมูลอัตโนมัติ + ใส่ admin + ประเภทขยะตัวอย่าง
   - ดู URL ของ Sheet ได้ใน **View > Logs** (Execution log)
4. กด **Deploy > New deployment > Web app**
   - Execute as: **Me** · Who has access: **Anyone** (หรือ Anyone with Google account ตามต้องการ)
5. เปิด **Web app URL** ที่ได้ → Login: **admin / admin1234**

### วิธี B — ใช้ clasp (สำหรับ dev)
```bash
npm install -g @google/clasp
clasp login
clasp create --type webapp --title "Garbage Bank"   # หรือ clasp clone <scriptId>
clasp push                                            # อัปโค้ดทั้งโฟลเดอร์ขึ้น GAS
# จากนั้นเข้า editor รัน setupDatabase() แล้ว Deploy ตามวิธี A ข้อ 3-5
```

> ⚠️ ถ้าแก้โค้ดแล้ว Deploy ใหม่ ให้ใช้ **Deploy > Manage deployments > (ดินสอ) > Version: New version**
> ไม่งั้น URL เดิมจะยังรันโค้ดเวอร์ชันเก่า

---

## 🧪 ทดสอบระบบ (Verify)
- รันฟังก์ชัน **`runSelfTest()`** ใน Editor → ดูผลใน Logs (ตรวจการคำนวณ/ตัดยอด/กันค่าผิดโดยไม่ต้องเปิดหน้าเว็บ)
- ทดสอบผ่าน UI: เพิ่มประเภทขยะ → สมัครสมาชิก → รับฝาก (หลายรายการ) → เช็คยอด → ถอน/แลก → ดู Dashboard
- เปิด Google Sheet ตรวจว่าข้อมูลถูกบันทึก + ยอดสะสมตรงกับที่หน้าจอแสดง

---

## 🔐 บัญชีเริ่มต้น
| บทบาท | username | password |
|---|---|---|
| ADMIN | `admin` | `admin1234` |

> เปลี่ยนรหัสผ่านได้ทันทีหลังเข้าระบบ (ฟังก์ชัน `changeMyPassword`) และควรเพิ่มบัญชี STAFF สำหรับเจ้าหน้าที่จริง

---

## 🛡️ การป้องกันข้อผิดพลาด (Data Validation)
- **น้ำหนักติดลบ/ศูนย์:** ตรวจทั้งฝั่ง client (`min=0`) และ server (`weight > 0`) ก่อนบันทึก
- **ถอนเกินยอด:** server ตรวจ `amount ≤ balanceAmount` / `points ≤ balancePoints` ภายใต้ Lock (กัน double-spend)
- **เรท/ต้นทุนติดลบ:** บล็อกค่าติดลบและค่าที่ไม่ใช่ตัวเลข
- **ลบประเภทขยะที่มีประวัติ:** ใช้ soft-delete (ปิดใช้งาน) แทนการลบจริง รักษาความถูกต้องของประวัติ
- **กัน lockout:** ห้ามลด/ระงับ ADMIN คนสุดท้าย
- **ความปลอดภัย:** รหัสผ่าน SHA-256 + salt · ไม่ส่ง hash/salt ไป client · ตรวจสิทธิ์ (role) ทุกฟังก์ชันที่เขียนข้อมูล

---

## 📁 โครงสร้างไฟล์
```
garbage-bank/
├── appsscript.json     manifest
├── Code.gs             entry (doGet/include) + CONFIG
├── Database.gs         schema + setupDatabase + generic CRUD + nextSeq
├── Auth.gs             login/session/hash + guard
├── Members.gs          สมาชิก
├── Categories.gs       ประเภทขยะ + เรท
├── Deposits.gs         รับฝาก (cart) + ประวัติ
├── Withdrawals.gs      ถอน/แลก
├── Rewards.gs          ของรางวัล
├── Users.gs            ผู้ใช้ระบบ (admin)
├── Reports.gs          dashboard
├── SelfTest.gs         runSelfTest()
├── Index.html          โครง SPA
├── Styles.html         CSS ธีม
└── JavaScript.html     ตรรกะ client
```
