/**
 * ============================================================================
 *  Withdrawals.gs — ระบบถอนยอดสะสม / แลกของรางวัล
 *  ----------------------------------------------------------------------------
 *  ประเภทธุรกรรม (type):
 *    - CASH   : ถอนเป็นเงินสด → ตัด balanceAmount ตามจำนวนที่ถอน
 *    - REWARD : แลกของรางวัล/อุปกรณ์ → ตัด balancePoints (หรือ balanceAmount)
 *               ตามต้นทุนของรางวัล × จำนวน และตัด stock ของรางวัล
 *
 *  ป้องกัน double-spend ด้วย LockService + ตรวจยอดคงเหลือก่อนตัดเสมอ
 * ============================================================================
 */

/**
 * createWithdrawal — บันทึกการถอน/แลก
 * @param {string} token
 * @param {Object} payload {
 *     memberCode,
 *     type     : 'CASH' | 'REWARD',
 *     amount   : จำนวนเงินที่ถอน (เฉพาะ CASH),
 *     rewardId : รหัสของรางวัล (เฉพาะ REWARD),
 *     qty      : จำนวนชิ้น (เฉพาะ REWARD, default 1),
 *     note
 *   }
 * @return {Object} สรุปธุรกรรม + ยอดคงเหลือใหม่
 */
function createWithdrawal(token, payload) {
  var session = requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  payload = payload || {};

  var memberCode = String(payload.memberCode || '').trim();
  var type = String(payload.type || '').trim().toUpperCase();
  if (!memberCode) throw new Error('กรุณาเลือกสมาชิก');
  if (type !== 'CASH' && type !== 'REWARD') throw new Error('ประเภทการถอนไม่ถูกต้อง');

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var member = findOne_('Users', function (u) {
      return u.role === CONFIG.ROLES.MEMBER && String(u.memberCode) === memberCode;
    });
    if (!member) throw new Error('ไม่พบสมาชิกรหัส ' + memberCode);
    if (member.status !== 'ACTIVE') throw new Error('สมาชิกนี้ถูกระงับการใช้งาน');

    var curAmount = Number(member.balanceAmount) || 0;
    var curPoints = Number(member.balancePoints) || 0;

    var amount = 0, points = 0, rewardName = '', qty = 0;

    if (type === 'CASH') {
      // ---- ถอนเงินสด ----
      amount = Number(payload.amount);
      if (!isFinite(amount) || amount <= 0) throw new Error('จำนวนเงินที่ถอนต้องมากกว่า 0');
      // กันถอนเกินยอดคงเหลือ
      if (amount > curAmount) {
        throw new Error('ยอดเงินไม่พอ (คงเหลือ ' + curAmount + ' บาท)');
      }
    } else {
      // ---- แลกของรางวัล ----
      var reward = findOne_('Rewards', function (r) { return String(r.rewardId) === String(payload.rewardId); });
      if (!reward) throw new Error('ไม่พบของรางวัล');
      if (reward.active !== true) throw new Error('ของรางวัลนี้ปิดให้แลกแล้ว');

      qty = Math.floor(Number(payload.qty) || 1);
      if (qty <= 0) throw new Error('จำนวนที่แลกต้องมากกว่า 0');

      var stock = Number(reward.stock);
      // stock < 0 ถือว่าไม่จำกัด
      if (isFinite(stock) && stock >= 0 && qty > stock) {
        throw new Error('ของรางวัลคงเหลือไม่พอ (เหลือ ' + stock + ' ชิ้น)');
      }

      var costPoints = (Number(reward.costPoints) || 0) * qty;
      var costAmount = (Number(reward.costAmount) || 0) * qty;
      // ตรวจยอดให้พอทั้งแต้มและเงิน (ของรางวัลอาจคิดอย่างใดอย่างหนึ่ง หรือทั้งคู่)
      if (costPoints > curPoints) throw new Error('แต้มไม่พอ (ต้องใช้ ' + costPoints + ' แต้ม คงเหลือ ' + curPoints + ')');
      if (costAmount > curAmount) throw new Error('ยอดเงินไม่พอ (ต้องใช้ ' + costAmount + ' บาท คงเหลือ ' + curAmount + ')');

      points = costPoints;
      amount = costAmount;
      rewardName = reward.name;

      // ตัด stock (เฉพาะกรณีจำกัดจำนวน)
      if (isFinite(stock) && stock >= 0) {
        updateRow_('Rewards', reward._row, { stock: stock - qty });
      }
    }

    // ตัดยอดสะสม
    var newAmount = round2_(curAmount - amount);
    var newPoints = round2_(curPoints - points);
    updateRow_('Users', member._row, {
      balanceAmount: newAmount,
      balancePoints: newPoints,
      updatedAt: now_()
    });

    // บันทึกธุรกรรม
    var withdrawalId = nextSeq_('withdrawal', 'WD', 5);
    insert_('Withdrawals', {
      withdrawalId: withdrawalId,
      memberCode: member.memberCode,
      memberName: member.fullName,
      staffId: session.userId,
      staffName: session.fullName,
      type: type,
      amount: amount,
      points: points,
      rewardName: rewardName,
      qty: qty,
      note: String(payload.note || '').trim(),
      balanceAfterAmount: newAmount,
      balanceAfterPoints: newPoints,
      createdAt: now_()
    });

    return {
      withdrawalId: withdrawalId,
      type: type,
      memberCode: member.memberCode,
      memberName: member.fullName,
      amount: amount,
      points: points,
      rewardName: rewardName,
      qty: qty,
      balanceAmount: newAmount,
      balancePoints: newPoints
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * listWithdrawals — รายการถอน/แลกล่าสุด (ADMIN/STAFF)
 * @param {number} [limit=50]
 */
function listWithdrawals(token, limit) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  limit = Number(limit) || 50;
  return getRows_('Withdrawals')
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); })
    .slice(0, limit)
    .map(function (w) {
      return {
        withdrawalId: w.withdrawalId, memberCode: w.memberCode, memberName: w.memberName,
        staffName: w.staffName, type: w.type, amount: Number(w.amount) || 0,
        points: Number(w.points) || 0, rewardName: w.rewardName, qty: Number(w.qty) || 0,
        note: w.note, createdAt: w.createdAt
      };
    });
}
