/**
 * ============================================================================
 *  Reports.gs — Dashboard & รายงานสรุป
 *  ----------------------------------------------------------------------------
 *  dashboardStats() รวมตัวเลขสำคัญสำหรับหน้า Dashboard:
 *   - ยอดรวมขยะรีไซเคิล (กก.), ยอดเงินหมุนเวียน, แต้มที่แจกไปทั้งหมด
 *   - จำนวนสมาชิก/ธุรกรรม
 *   - ขยะประเภทที่รับเข้ามากที่สุด (Top categories by weight)
 *   - ธุรกรรมล่าสุด (ฝาก+ถอนรวมกัน)
 * ============================================================================
 */

/**
 * dashboardStats — ข้อมูลสรุปทั้งระบบ (ADMIN/STAFF)
 * @return {Object}
 */
function dashboardStats(token) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);

  var deposits = getRows_('Deposits');
  var depositItems = getRows_('DepositItems');
  var withdrawals = getRows_('Withdrawals');
  var members = getRows_('Users').filter(function (u) { return u.role === CONFIG.ROLES.MEMBER; });

  // --- ยอดรวม ---
  var totalWeight = 0, totalDepositAmount = 0, totalDepositPoints = 0;
  deposits.forEach(function (d) {
    totalWeight += Number(d.totalWeight) || 0;
    totalDepositAmount += Number(d.totalAmount) || 0;
    totalDepositPoints += Number(d.totalPoints) || 0;
  });

  var totalWithdrawCash = 0, totalWithdrawPoints = 0;
  withdrawals.forEach(function (w) {
    totalWithdrawCash += Number(w.amount) || 0;
    totalWithdrawPoints += Number(w.points) || 0;
  });

  // ยอดสะสมคงเหลือรวมของสมาชิกทุกคน
  var outstandingAmount = 0, outstandingPoints = 0;
  members.forEach(function (m) {
    outstandingAmount += Number(m.balanceAmount) || 0;
    outstandingPoints += Number(m.balancePoints) || 0;
  });

  // --- ขยะยอดนิยม (รวมน้ำหนักตามประเภท) ---
  var byCategory = {};
  depositItems.forEach(function (it) {
    var key = it.categoryName || it.categoryId;
    if (!byCategory[key]) byCategory[key] = { name: key, weight: 0, amount: 0 };
    byCategory[key].weight += Number(it.weight) || 0;
    byCategory[key].amount += Number(it.amount) || 0;
  });
  var topCategories = Object.keys(byCategory)
    .map(function (k) {
      return { name: byCategory[k].name, weight: round2_(byCategory[k].weight), amount: round2_(byCategory[k].amount) };
    })
    .sort(function (a, b) { return b.weight - a.weight; })
    .slice(0, 5);

  // --- ธุรกรรมล่าสุด (รวมฝาก+ถอน) ---
  var recent = [];
  deposits.forEach(function (d) {
    recent.push({
      kind: 'DEPOSIT', id: d.depositId, memberName: d.memberName,
      amount: Number(d.totalAmount) || 0, points: Number(d.totalPoints) || 0,
      detail: 'ฝากขยะ ' + (Number(d.totalWeight) || 0) + ' กก.', createdAt: d.createdAt
    });
  });
  withdrawals.forEach(function (w) {
    recent.push({
      kind: 'WITHDRAW', id: w.withdrawalId, memberName: w.memberName,
      amount: Number(w.amount) || 0, points: Number(w.points) || 0,
      detail: w.type === 'CASH' ? 'ถอนเงินสด' : ('แลก: ' + w.rewardName), createdAt: w.createdAt
    });
  });
  recent.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  recent = recent.slice(0, 10);

  return {
    totalWeight: round2_(totalWeight),
    totalDepositAmount: round2_(totalDepositAmount),
    totalDepositPoints: round2_(totalDepositPoints),
    totalWithdrawCash: round2_(totalWithdrawCash),
    totalWithdrawPoints: round2_(totalWithdrawPoints),
    outstandingAmount: round2_(outstandingAmount),
    outstandingPoints: round2_(outstandingPoints),
    memberCount: members.length,
    depositCount: deposits.length,
    withdrawCount: withdrawals.length,
    topCategories: topCategories,
    recent: recent
  };
}

/* ----------------------------------------------------------------------------
 *  รายงานเชิงลึก + กราฟ (หน้า "รายงาน")
 * ------------------------------------------------------------------------- */

/**
 * dayKey_ — ตัด ISO datetime ให้เหลือวันที่ (YYYY-MM-DD) ใช้เป็นคีย์รายวัน
 */
function dayKey_(iso) {
  var s = String(iso || '');
  return s.length >= 10 ? s.slice(0, 10) : s;
}

/**
 * inRange_ — เช็คว่า createdAt อยู่ในช่วง [from, to] (รวมปลายทั้งสอง)
 * from/to เป็น 'YYYY-MM-DD' (ว่าง = ไม่จำกัดด้านนั้น) เทียบแบบ string ได้เพราะ ISO
 */
function inRange_(iso, from, to) {
  var day = dayKey_(iso);
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

/**
 * reportSummary — ข้อมูลสรุปตามช่วงวันที่ สำหรับวาดกราฟในหน้ารายงาน (ADMIN/STAFF)
 * @param {string} from 'YYYY-MM-DD' (optional)
 * @param {string} to   'YYYY-MM-DD' (optional)
 * @return {Object} { range, totals, daily[], byCategory[] }
 */
function reportSummary(token, from, to) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  from = from ? String(from).slice(0, 10) : '';
  to = to ? String(to).slice(0, 10) : '';

  var deposits = getRows_('Deposits').filter(function (d) { return inRange_(d.createdAt, from, to); });
  var withdrawals = getRows_('Withdrawals').filter(function (w) { return inRange_(w.createdAt, from, to); });
  var depositIds = {};
  deposits.forEach(function (d) { depositIds[String(d.depositId)] = true; });
  var depositItems = getRows_('DepositItems').filter(function (i) { return depositIds[String(i.depositId)]; });

  // --- สรุปรายวัน (ฝาก: น้ำหนัก+เงิน, ถอน: เงินสด) ---
  var dayMap = {};
  function ensureDay(k) {
    if (!dayMap[k]) dayMap[k] = { date: k, weight: 0, depositAmount: 0, withdrawCash: 0, depositCount: 0 };
    return dayMap[k];
  }
  deposits.forEach(function (d) {
    var row = ensureDay(dayKey_(d.createdAt));
    row.weight += Number(d.totalWeight) || 0;
    row.depositAmount += Number(d.totalAmount) || 0;
    row.depositCount += 1;
  });
  withdrawals.forEach(function (w) {
    var row = ensureDay(dayKey_(w.createdAt));
    row.withdrawCash += Number(w.amount) || 0;
  });
  var daily = Object.keys(dayMap).sort().map(function (k) {
    var r = dayMap[k];
    return {
      date: k, weight: round2_(r.weight), depositAmount: round2_(r.depositAmount),
      withdrawCash: round2_(r.withdrawCash), depositCount: r.depositCount
    };
  });

  // --- สัดส่วนตามประเภทขยะ (น้ำหนัก + เงิน) ---
  var catMap = {};
  depositItems.forEach(function (it) {
    var key = it.categoryName || it.categoryId;
    if (!catMap[key]) catMap[key] = { name: key, weight: 0, amount: 0 };
    catMap[key].weight += Number(it.weight) || 0;
    catMap[key].amount += Number(it.amount) || 0;
  });
  var byCategory = Object.keys(catMap).map(function (k) {
    return { name: catMap[k].name, weight: round2_(catMap[k].weight), amount: round2_(catMap[k].amount) };
  }).sort(function (a, b) { return b.weight - a.weight; });

  // --- ยอดรวมในช่วง ---
  var totals = { weight: 0, depositAmount: 0, depositPoints: 0, withdrawCash: 0, withdrawPoints: 0,
                 depositCount: deposits.length, withdrawCount: withdrawals.length };
  deposits.forEach(function (d) {
    totals.weight += Number(d.totalWeight) || 0;
    totals.depositAmount += Number(d.totalAmount) || 0;
    totals.depositPoints += Number(d.totalPoints) || 0;
  });
  withdrawals.forEach(function (w) {
    totals.withdrawCash += Number(w.amount) || 0;
    totals.withdrawPoints += Number(w.points) || 0;
  });
  Object.keys(totals).forEach(function (k) {
    if (k !== 'depositCount' && k !== 'withdrawCount') totals[k] = round2_(totals[k]);
  });

  return { range: { from: from, to: to }, totals: totals, daily: daily, byCategory: byCategory };
}

/**
 * exportCsv — สร้างไฟล์ CSV ของธุรกรรมในช่วงวันที่ (ADMIN/STAFF)
 * คืน string เนื้อหา CSV (UTF-8 + BOM ให้ Excel อ่านภาษาไทยถูก) ให้ client ดาวน์โหลดเอง
 * @param {string} type 'deposits' | 'withdrawals'
 * @param {string} from 'YYYY-MM-DD' (optional)
 * @param {string} to   'YYYY-MM-DD' (optional)
 * @return {{filename, content}}
 */
function exportCsv(token, type, from, to) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  type = String(type || 'deposits');
  from = from ? String(from).slice(0, 10) : '';
  to = to ? String(to).slice(0, 10) : '';

  var headers, rows;
  if (type === 'withdrawals') {
    headers = ['เลขที่', 'วันเวลา', 'รหัสสมาชิก', 'ชื่อสมาชิก', 'ประเภท', 'เงิน(บาท)', 'แต้ม', 'ของรางวัล', 'จำนวน', 'เจ้าหน้าที่', 'หมายเหตุ'];
    rows = getRows_('Withdrawals')
      .filter(function (w) { return inRange_(w.createdAt, from, to); })
      .sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); })
      .map(function (w) {
        return [w.withdrawalId, w.createdAt, w.memberCode, w.memberName,
          (w.type === 'CASH' ? 'ถอนเงินสด' : 'แลกของรางวัล'),
          Number(w.amount) || 0, Number(w.points) || 0, w.rewardName || '',
          Number(w.qty) || 0, w.staffName || '', w.note || ''];
      });
  } else {
    headers = ['เลขที่บิล', 'วันเวลา', 'รหัสสมาชิก', 'ชื่อสมาชิก', 'จำนวนรายการ', 'น้ำหนัก(กก.)', 'เงิน(บาท)', 'แต้ม', 'เจ้าหน้าที่', 'หมายเหตุ'];
    rows = getRows_('Deposits')
      .filter(function (d) { return inRange_(d.createdAt, from, to); })
      .sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); })
      .map(function (d) {
        return [d.depositId, d.createdAt, d.memberCode, d.memberName,
          Number(d.itemCount) || 0, Number(d.totalWeight) || 0, Number(d.totalAmount) || 0,
          Number(d.totalPoints) || 0, d.staffName || '', d.note || ''];
      });
  }

  var lines = [headers].concat(rows).map(function (r) {
    return r.map(csvCell_).join(',');
  });
  // ﻿ = BOM ให้ Excel เปิดด้วย encoding UTF-8 (ไทยไม่เพี้ยน)
  var content = '﻿' + lines.join('\r\n');
  var stamp = (from || 'all') + '_' + (to || 'all');
  return { filename: 'garbage-bank_' + type + '_' + stamp + '.csv', content: content };
}

/**
 * csvCell_ — escape ค่า 1 เซลล์ตามมาตรฐาน CSV (ครอบ quote เมื่อมี , " หรือขึ้นบรรทัด)
 */
function csvCell_(v) {
  var s = (v == null) ? '' : String(v);
  if (/[",\r\n]/.test(s)) {
    s = '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}
