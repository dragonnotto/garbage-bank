/**
 * ============================================================================
 *  Categories.gs — Master Data: ประเภทขยะ + เรทราคา/แต้ม ต่อกิโลกรัม
 *  ----------------------------------------------------------------------------
 *  ADMIN กำหนดประเภทขยะและเรท (pricePerKg = บาท/กก., pointPerKg = แต้ม/กก.)
 *  ปรับเปลี่ยนได้ตามราคาตลาด · ลบจริงไม่ได้ถ้ามีธุรกรรมแล้ว → ใช้ soft-delete
 * ============================================================================
 */

/**
 * listCategories — รายการประเภทขยะ
 * @param {string} token
 * @param {boolean} [includeInactive=false] รวมที่ปิดใช้งานด้วยหรือไม่
 * @return {Object[]}
 */
function listCategories(token, includeInactive) {
  requireAuth_(token); // ทุก role อ่านได้ (deposit ต้องใช้)
  return getRows_('Categories')
    .filter(function (c) { return includeInactive ? true : c.active === true; })
    .map(function (c) {
      return {
        categoryId: c.categoryId,
        name: c.name,
        pricePerKg: Number(c.pricePerKg) || 0,
        pointPerKg: Number(c.pointPerKg) || 0,
        unit: c.unit || 'kg',
        active: c.active === true,
        updatedAt: c.updatedAt
      };
    });
}

/**
 * saveCategory — เพิ่ม/แก้ไขประเภทขยะ (เฉพาะ ADMIN)
 * - ไม่ส่ง categoryId = เพิ่มใหม่
 * - ส่ง categoryId = แก้ไขรายการเดิม
 * @param {Object} data { categoryId?, name, pricePerKg, pointPerKg, unit? }
 * @return {Object} category ที่บันทึก
 */
function saveCategory(token, data) {
  var session = requireRole_(token, [CONFIG.ROLES.ADMIN]);
  data = data || {};

  var name = String(data.name || '').trim();
  if (!name) throw new Error('กรุณากรอกชื่อประเภทขยะ');

  // เรทต้องเป็นตัวเลข ≥ 0 (กันค่าติดลบ/ไม่ใช่ตัวเลข)
  var price = Number(data.pricePerKg);
  var point = Number(data.pointPerKg);
  if (!isFinite(price) || price < 0) throw new Error('เรทราคาต้องเป็นตัวเลขไม่ติดลบ');
  if (!isFinite(point) || point < 0) throw new Error('เรทแต้มต้องเป็นตัวเลขไม่ติดลบ');

  if (data.categoryId) {
    // แก้ไข
    var cat = findOne_('Categories', function (c) { return String(c.categoryId) === String(data.categoryId); });
    if (!cat) throw new Error('ไม่พบประเภทขยะที่ต้องการแก้ไข');
    updateRow_('Categories', cat._row, {
      name: name,
      pricePerKg: price,
      pointPerKg: point,
      unit: String(data.unit || cat.unit || 'kg'),
      updatedAt: now_()
    });
    // บันทึกประวัติเฉพาะเมื่อเรท "เปลี่ยนจริง" (เลี่ยง log ซ้ำตอนแก้แค่ชื่อ)
    if (Number(cat.pricePerKg) !== price || Number(cat.pointPerKg) !== point) {
      recordPriceHistory_(cat.categoryId, name, price, point, session);
    }
    return { categoryId: cat.categoryId, name: name, pricePerKg: price, pointPerKg: point };
  } else {
    // เพิ่มใหม่
    var created = insert_('Categories', {
      categoryId: nextSeq_('category', 'C'),
      name: name,
      pricePerKg: price,
      pointPerKg: point,
      unit: String(data.unit || 'kg'),
      active: true,
      updatedAt: now_()
    });
    // บันทึกราคาตั้งต้นเป็นจุดเริ่มของไทม์ไลน์
    recordPriceHistory_(created.categoryId, name, price, point, session);
    return { categoryId: created.categoryId, name: name, pricePerKg: price, pointPerKg: point };
  }
}

/**
 * recordPriceHistory_ — บันทึกเรท ณ เวลานี้ลงตาราง PriceHistory (audit log)
 * @param {string} categoryId
 * @param {string} categoryName
 * @param {number} price บาท/กก.
 * @param {number} point แต้ม/กก.
 * @param {Object} session ผู้แก้ไข (จาก requireRole_)
 */
function recordPriceHistory_(categoryId, categoryName, price, point, session) {
  insert_('PriceHistory', {
    historyId: nextSeq_('priceHistory', 'PH', 6),
    categoryId: categoryId,
    categoryName: categoryName,
    pricePerKg: price,
    pointPerKg: point,
    changedBy: session ? session.userId : '',
    changedByName: session ? session.fullName : '',
    changedAt: now_()
  });
}

/**
 * listPriceHistory — ประวัติการเปลี่ยนเรทของประเภทขยะ 1 รายการ (ใหม่สุดก่อน)
 * @param {string} categoryId
 * @return {Object[]}
 */
function listPriceHistory(token, categoryId) {
  requireRole_(token, [CONFIG.ROLES.ADMIN]);
  return getRows_('PriceHistory')
    .filter(function (h) { return String(h.categoryId) === String(categoryId); })
    .sort(function (a, b) { return String(b.changedAt).localeCompare(String(a.changedAt)); })
    .map(function (h) {
      return {
        pricePerKg: Number(h.pricePerKg) || 0,
        pointPerKg: Number(h.pointPerKg) || 0,
        changedByName: h.changedByName,
        changedAt: h.changedAt
      };
    });
}

/**
 * toggleCategory — เปิด/ปิดใช้งานประเภทขยะ (soft-delete)
 * ไม่ลบจริงเพื่อรักษาความถูกต้องของประวัติธุรกรรมที่อ้างถึง
 * @param {string} categoryId
 * @param {boolean} active
 */
function toggleCategory(token, categoryId, active) {
  requireRole_(token, [CONFIG.ROLES.ADMIN]);
  var cat = findOne_('Categories', function (c) { return String(c.categoryId) === String(categoryId); });
  if (!cat) throw new Error('ไม่พบประเภทขยะ');
  updateRow_('Categories', cat._row, { active: active === true, updatedAt: now_() });
  return { ok: true, categoryId: categoryId, active: active === true };
}
