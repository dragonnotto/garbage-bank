/**
 * ============================================================================
 *  SelfTest.gs — ทดสอบ logic หลักโดยไม่ต้องผ่าน UI
 *  ----------------------------------------------------------------------------
 *  รัน runSelfTest() จาก Editor เพื่อตรวจว่า:
 *    - สมัครสมาชิก / ออกรหัสอัตโนมัติ ทำงาน
 *    - รับฝากหลายรายการ → คำนวณเงิน/แต้ม + บวกยอดสะสมถูกต้อง
 *    - ป้องกันน้ำหนักติดลบ
 *    - ถอนเงิน/แลกของ ตัดยอดถูกต้อง + กันถอนเกินยอด
 *    - dashboardStats รวมตัวเลขได้
 *
 *  หมายเหตุ: เทสต์จะสร้างข้อมูลจริงในชีต (สมาชิก/ธุรกรรมทดสอบ) สามารถลบทิ้งภายหลังได้
 * ============================================================================
 */

function runSelfTest() {
  setupDatabase(); // กันกรณียังไม่ได้ติดตั้ง
  var log = [];
  var pass = 0, fail = 0;

  function check(name, cond) {
    if (cond) { pass++; log.push('✅ ' + name); }
    else { fail++; log.push('❌ ' + name); }
  }
  function expectThrow(name, fn) {
    try { fn(); fail++; log.push('❌ ' + name + ' (ควร throw แต่ไม่ throw)'); }
    catch (e) { pass++; log.push('✅ ' + name + ' → ' + e.message); }
  }

  // ใช้ session admin จริงผ่าน login
  var auth = login(CONFIG.DEFAULT_ADMIN.username, CONFIG.DEFAULT_ADMIN.password);
  var token = auth.token;
  check('login admin ได้ token', !!token);

  // 1) สร้างประเภทขยะทดสอบ (เรท 10 บาท/แต้ม ต่อ กก.)
  var cat = saveCategory(token, { name: 'TEST-พลาสติก ' + Date.now(), pricePerKg: 10, pointPerKg: 10 });
  check('สร้างประเภทขยะได้', !!cat.categoryId);

  // 2) สมัครสมาชิก (auto member code)
  var m = createMember(token, { fullName: 'นักเรียนทดสอบ ' + Date.now(), classRoom: 'ป.6/1' });
  check('สมัครสมาชิก + ออกรหัส', !!m.memberCode);
  check('ยอดเริ่มต้น = 0', m.balanceAmount === 0 && m.balancePoints === 0);

  // 3) รับฝาก 2 รายการ: 2.5 กก. + 1.5 กก. = 4 กก. → 40 บาท / 40 แต้ม
  var dep = createDeposit(token, {
    memberCode: m.memberCode,
    items: [
      { categoryId: cat.categoryId, weight: 2.5 },
      { categoryId: cat.categoryId, weight: 1.5 }
    ],
    note: 'self-test'
  });
  check('รับฝากรวมน้ำหนัก = 4', dep.totalWeight === 4);
  check('คำนวณเงิน = 40', dep.totalAmount === 40);
  check('คำนวณแต้ม = 40', dep.totalPoints === 40);
  check('ยอดสะสมเงินใหม่ = 40', dep.balanceAmount === 40);

  // 4) กันน้ำหนักติดลบ/ศูนย์
  expectThrow('กันน้ำหนักติดลบ', function () {
    createDeposit(token, { memberCode: m.memberCode, items: [{ categoryId: cat.categoryId, weight: -5 }] });
  });
  expectThrow('กันน้ำหนัก 0', function () {
    createDeposit(token, { memberCode: m.memberCode, items: [{ categoryId: cat.categoryId, weight: 0 }] });
  });

  // 5) ถอนเงิน 30 บาท → เหลือ 10
  var wd = createWithdrawal(token, { memberCode: m.memberCode, type: 'CASH', amount: 30 });
  check('ถอนเงินแล้วเหลือ 10', wd.balanceAmount === 10);

  // 6) กันถอนเกินยอด (เหลือ 10 แต่ขอถอน 999)
  expectThrow('กันถอนเกินยอด', function () {
    createWithdrawal(token, { memberCode: m.memberCode, type: 'CASH', amount: 999 });
  });

  // 7) แลกของรางวัล (ต้นทุน 20 แต้ม) → แต้มเหลือ 40-20 = 20
  var rw = saveReward(token, { name: 'TEST-สมุด ' + Date.now(), costPoints: 20, costAmount: 0, stock: 5 });
  var redeem = createWithdrawal(token, { memberCode: m.memberCode, type: 'REWARD', rewardId: rw.rewardId, qty: 1 });
  check('แลกของแล้วแต้มเหลือ 20', redeem.balancePoints === 20);

  // 8) dashboard รวมได้
  var stats = dashboardStats(token);
  check('dashboard มี totalWeight ≥ 4', stats.totalWeight >= 4);
  check('dashboard นับสมาชิก ≥ 1', stats.memberCount >= 1);

  // 9) ประวัติราคา: สร้างใหม่บันทึก 1 จุด, แก้เรทบันทึกเพิ่ม, แก้เฉพาะชื่อไม่บันทึกซ้ำ
  var hist0 = listPriceHistory(token, cat.categoryId);
  check('price history มีจุดเริ่ม 1 รายการ', hist0.length === 1 && hist0[0].pricePerKg === 10);
  saveCategory(token, { categoryId: cat.categoryId, name: cat.name, pricePerKg: 12, pointPerKg: 10 });
  var hist1 = listPriceHistory(token, cat.categoryId);
  check('แก้เรทแล้วประวัติเพิ่มเป็น 2', hist1.length === 2 && hist1[0].pricePerKg === 12);
  saveCategory(token, { categoryId: cat.categoryId, name: cat.name + ' (แก้ชื่อ)', pricePerKg: 12, pointPerKg: 10 });
  check('แก้เฉพาะชื่อไม่บันทึกประวัติซ้ำ', listPriceHistory(token, cat.categoryId).length === 2);

  // 10) รายงานสรุปตามช่วงวันที่ + export CSV
  var rep = reportSummary(token, '', '');
  check('reportSummary มี totals.weight ≥ 4', rep.totals.weight >= 4);
  check('reportSummary daily เป็น array', Array.isArray(rep.daily));
  var csv = exportCsv(token, 'deposits', '', '');
  check('exportCsv คืนไฟล์ .csv', /\.csv$/.test(csv.filename));
  check('exportCsv มี BOM นำหน้า', csv.content.charCodeAt(0) === 0xFEFF);

  log.push('');
  log.push('สรุป: ผ่าน ' + pass + ' / ล้มเหลว ' + fail);
  var result = log.join('\n');
  Logger.log(result);
  return result;
}
