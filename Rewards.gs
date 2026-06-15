/**
 * ============================================================================
 *  Rewards.gs — จัดการของรางวัล/อุปกรณ์การเรียนสำหรับแลกแต้ม (ADMIN)
 *  ----------------------------------------------------------------------------
 *  ของรางวัลแลกได้ด้วยแต้ม (costPoints) และ/หรือเงิน (costAmount)
 *  stock = -1 หมายถึงไม่จำกัดจำนวน
 * ============================================================================
 */

/**
 * listRewards — รายการของรางวัล
 * @param {boolean} [includeInactive=false]
 */
function listRewards(token, includeInactive) {
  requireAuth_(token); // ทุก role ดูได้ (member อยากเห็นว่าแลกอะไรได้)
  return getRows_('Rewards')
    .filter(function (r) { return includeInactive ? true : r.active === true; })
    .map(function (r) {
      return {
        rewardId: r.rewardId, name: r.name,
        costPoints: Number(r.costPoints) || 0,
        costAmount: Number(r.costAmount) || 0,
        stock: Number(r.stock),
        active: r.active === true
      };
    });
}

/**
 * saveReward — เพิ่ม/แก้ไขของรางวัล (ADMIN)
 * @param {Object} data { rewardId?, name, costPoints, costAmount, stock, active? }
 */
function saveReward(token, data) {
  requireRole_(token, [CONFIG.ROLES.ADMIN]);
  data = data || {};
  var name = String(data.name || '').trim();
  if (!name) throw new Error('กรุณากรอกชื่อของรางวัล');

  var costPoints = Number(data.costPoints) || 0;
  var costAmount = Number(data.costAmount) || 0;
  if (costPoints < 0 || costAmount < 0) throw new Error('ต้นทุนแลกห้ามติดลบ');
  if (costPoints === 0 && costAmount === 0) throw new Error('ต้องกำหนดต้นทุนแลกอย่างน้อยหนึ่งอย่าง (แต้มหรือเงิน)');

  // stock: ใส่ -1 = ไม่จำกัด
  var stock = (data.stock === '' || data.stock === undefined || data.stock === null) ? -1 : Math.floor(Number(data.stock));
  if (!isFinite(stock)) stock = -1;

  if (data.rewardId) {
    var r = findOne_('Rewards', function (x) { return String(x.rewardId) === String(data.rewardId); });
    if (!r) throw new Error('ไม่พบของรางวัล');
    updateRow_('Rewards', r._row, {
      name: name, costPoints: costPoints, costAmount: costAmount, stock: stock,
      active: data.active === undefined ? r.active === true : data.active === true
    });
    return { rewardId: r.rewardId };
  } else {
    var created = insert_('Rewards', {
      rewardId: nextSeq_('reward', 'R'),
      name: name, costPoints: costPoints, costAmount: costAmount, stock: stock, active: true
    });
    return { rewardId: created.rewardId };
  }
}

/** toggleReward — เปิด/ปิดของรางวัล */
function toggleReward(token, rewardId, active) {
  requireRole_(token, [CONFIG.ROLES.ADMIN]);
  var r = findOne_('Rewards', function (x) { return String(x.rewardId) === String(rewardId); });
  if (!r) throw new Error('ไม่พบของรางวัล');
  updateRow_('Rewards', r._row, { active: active === true });
  return { ok: true };
}
