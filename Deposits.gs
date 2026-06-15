/**
 * ============================================================================
 *  Deposits.gs — ระบบรับฝากขยะ (Deposit System)
 *  ----------------------------------------------------------------------------
 *  รับฝาก 1 ครั้ง = 1 บิล (Deposits) ที่มีหลายรายการขยะ (DepositItems) แบบ cart
 *  เมื่อบันทึก: คำนวณเงิน/แต้มของแต่ละรายการ → รวมยอด → บวกเข้ายอดสะสมสมาชิก
 *  ทั้งหมดทำภายใต้ LockService เพื่อกันการคำนวณ/ตัดยอดชนกัน
 * ============================================================================
 */

/**
 * createDeposit — บันทึกการรับฝากขยะ (หลายรายการในครั้งเดียว)
 * @param {string} token
 * @param {Object} payload {
 *     memberCode : รหัสสมาชิกที่มาฝาก,
 *     items      : [{ categoryId, weight }],  // weight = กก. (> 0)
 *     note       : หมายเหตุ (optional)
 *   }
 * @return {Object} สรุปบิล + ยอดคงเหลือใหม่ของสมาชิก
 */
function createDeposit(token, payload) {
  var session = requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  payload = payload || {};

  var memberCode = String(payload.memberCode || '').trim();
  if (!memberCode) throw new Error('กรุณาเลือกสมาชิกก่อนบันทึกการฝาก');

  var items = payload.items || [];
  if (!items.length) throw new Error('กรุณาเพิ่มรายการขยะอย่างน้อย 1 รายการ');

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // 1) ตรวจสอบสมาชิก
    var member = findOne_('Users', function (u) {
      return u.role === CONFIG.ROLES.MEMBER && String(u.memberCode) === memberCode;
    });
    if (!member) throw new Error('ไม่พบสมาชิกรหัส ' + memberCode);
    if (member.status !== 'ACTIVE') throw new Error('สมาชิกนี้ถูกระงับการใช้งาน');

    // 2) โหลดประเภทขยะทั้งหมดเป็น map (categoryId -> category) เพื่อ lookup เรท
    var catMap = {};
    getRows_('Categories').forEach(function (c) { catMap[String(c.categoryId)] = c; });

    // 3) ตรวจ + คำนวณแต่ละรายการ (ฝั่ง server เป็นแหล่งความจริง ไม่เชื่อค่าจาก client)
    var lineRows = [];
    var totalWeight = 0, totalAmount = 0, totalPoints = 0;

    items.forEach(function (it, idx) {
      var cat = catMap[String(it.categoryId)];
      if (!cat) throw new Error('รายการที่ ' + (idx + 1) + ': ไม่พบประเภทขยะ');
      if (cat.active !== true) throw new Error('ประเภทขยะ "' + cat.name + '" ถูกปิดใช้งาน');

      var weight = Number(it.weight);
      // กันน้ำหนักติดลบ / ศูนย์ / ไม่ใช่ตัวเลข
      if (!isFinite(weight) || weight <= 0) {
        throw new Error('รายการที่ ' + (idx + 1) + ' (' + cat.name + '): น้ำหนักต้องมากกว่า 0');
      }

      var pricePerKg = Number(cat.pricePerKg) || 0;
      var pointPerKg = Number(cat.pointPerKg) || 0;
      var amount = round2_(weight * pricePerKg);
      var points = round2_(weight * pointPerKg);

      totalWeight = round2_(totalWeight + weight);
      totalAmount = round2_(totalAmount + amount);
      totalPoints = round2_(totalPoints + points);

      lineRows.push({
        categoryId: cat.categoryId,
        categoryName: cat.name,
        weight: weight,
        pricePerKg: pricePerKg,
        pointPerKg: pointPerKg,
        amount: amount,
        points: points
      });
    });

    // 4) สร้างหัวบิล
    var depositId = nextSeq_('deposit', 'DP', 5);
    var createdAt = now_();
    insert_('Deposits', {
      depositId: depositId,
      memberCode: member.memberCode,
      memberName: member.fullName,
      staffId: session.userId,
      staffName: session.fullName,
      itemCount: lineRows.length,
      totalWeight: totalWeight,
      totalAmount: totalAmount,
      totalPoints: totalPoints,
      note: String(payload.note || '').trim(),
      createdAt: createdAt
    });

    // 5) บันทึกรายการย่อย
    lineRows.forEach(function (ln) {
      insert_('DepositItems', {
        itemId: nextSeq_('depositItem', 'DI', 6),
        depositId: depositId,
        categoryId: ln.categoryId,
        categoryName: ln.categoryName,
        weight: ln.weight,
        pricePerKg: ln.pricePerKg,
        pointPerKg: ln.pointPerKg,
        amount: ln.amount,
        points: ln.points
      });
    });

    // 6) อัปเดตยอดสะสมของสมาชิก (บวกเข้า)
    var newAmount = round2_((Number(member.balanceAmount) || 0) + totalAmount);
    var newPoints = round2_((Number(member.balancePoints) || 0) + totalPoints);
    updateRow_('Users', member._row, {
      balanceAmount: newAmount,
      balancePoints: newPoints,
      updatedAt: now_()
    });

    return {
      depositId: depositId,
      memberCode: member.memberCode,
      memberName: member.fullName,
      classRoom: member.classRoom,
      staffName: session.fullName,
      createdAt: createdAt,
      itemCount: lineRows.length,
      totalWeight: totalWeight,
      totalAmount: totalAmount,
      totalPoints: totalPoints,
      balanceAmount: newAmount,
      balancePoints: newPoints,
      note: String(payload.note || '').trim(),
      items: lineRows
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * listDeposits — รายการบิลรับฝากล่าสุด (ADMIN/STAFF) — เรียงใหม่สุดก่อน
 * @param {number} [limit=50]
 */
function listDeposits(token, limit) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  limit = Number(limit) || 50;
  return getRows_('Deposits')
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); })
    .slice(0, limit)
    .map(function (d) {
      return {
        depositId: d.depositId, memberCode: d.memberCode, memberName: d.memberName,
        staffName: d.staffName, itemCount: Number(d.itemCount) || 0,
        totalWeight: Number(d.totalWeight) || 0, totalAmount: Number(d.totalAmount) || 0,
        totalPoints: Number(d.totalPoints) || 0, note: d.note, createdAt: d.createdAt
      };
    });
}

/**
 * getDepositDetail — รายละเอียดบิล 1 ใบ พร้อมรายการย่อย
 */
function getDepositDetail(token, depositId) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  var head = findOne_('Deposits', function (d) { return String(d.depositId) === String(depositId); });
  if (!head) throw new Error('ไม่พบบิลรับฝาก');
  var items = getRows_('DepositItems').filter(function (i) { return String(i.depositId) === String(depositId); });
  return { head: head, items: items };
}

/**
 * getMemberHistory — ประวัติฝาก+ถอนของสมาชิก 1 คน (ใช้หน้า member self-view ด้วย)
 * @param {string} memberCode
 * @return {{member, deposits, withdrawals}}
 */
function getMemberHistory(token, memberCode) {
  var session = requireAuth_(token);
  var code = String(memberCode || '').trim();

  // MEMBER ดูได้เฉพาะของตัวเอง / STAFF-ADMIN ดูได้ทุกคน
  if (session.role === CONFIG.ROLES.MEMBER) {
    code = session.memberCode;
  }
  if (!code) throw new Error('กรุณาระบุรหัสสมาชิก');

  var member = findOne_('Users', function (u) {
    return u.role === CONFIG.ROLES.MEMBER && String(u.memberCode) === code;
  });
  if (!member) throw new Error('ไม่พบสมาชิก');

  var deposits = getRows_('Deposits')
    .filter(function (d) { return String(d.memberCode) === code; })
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });

  var withdrawals = getRows_('Withdrawals')
    .filter(function (w) { return String(w.memberCode) === code; })
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });

  return {
    member: publicUser_(member),
    deposits: deposits,
    withdrawals: withdrawals
  };
}

/** round2_ — ปัดทศนิยม 2 ตำแหน่ง (เลี่ยงปัญหา floating point สะสม) */
function round2_(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}
