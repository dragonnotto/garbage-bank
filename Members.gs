/**
 * ============================================================================
 *  Members.gs — จัดการสมาชิก (นักเรียน/บุคลากร)
 *  ----------------------------------------------------------------------------
 *  สมาชิก = ผู้ใช้ role MEMBER ในตาราง Users มี memberCode เป็นรหัสประจำตัว
 *  (ใช้ค้นหา/สแกน QR-Barcode) และมียอดสะสม balanceAmount / balancePoints
 *
 *  สิทธิ์: STAFF ขึ้นไป จัดการสมาชิกได้ (รับฝาก/ถอน ต้องเลือกสมาชิกก่อน)
 * ============================================================================
 */

/**
 * listMembers — รายชื่อสมาชิก (ค้นด้วยคำค้น optional)
 * @param {string} token
 * @param {string} [query] ค้นจาก memberCode / fullName / classRoom / phone
 * @return {Object[]} รายการสมาชิก (public fields)
 */
function listMembers(token, query) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  var q = String(query || '').trim().toLowerCase();
  var members = getRows_('Users')
    .filter(function (u) { return u.role === CONFIG.ROLES.MEMBER; })
    .filter(function (u) {
      if (!q) return true;
      return [u.memberCode, u.fullName, u.classRoom, u.phone]
        .join(' ').toLowerCase().indexOf(q) !== -1;
    })
    .map(publicUser_);
  return members;
}

/**
 * getMember — ดึงสมาชิก 1 คนด้วย memberCode (ใช้ตอนสแกน/พิมพ์รหัส)
 * @return {Object} public user (โยน error ถ้าไม่พบ)
 */
function getMember(token, memberCode) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  var code = String(memberCode || '').trim();
  if (!code) throw new Error('กรุณาระบุรหัสสมาชิก');
  var user = findOne_('Users', function (u) {
    return u.role === CONFIG.ROLES.MEMBER &&
           String(u.memberCode).toLowerCase() === code.toLowerCase();
  });
  if (!user) throw new Error('ไม่พบสมาชิกรหัส ' + code);
  return publicUser_(user);
}

/**
 * createMember — สมัครสมาชิกใหม่ + ออกรหัสประจำตัว (memberCode)
 * @param {string} token
 * @param {Object} data { fullName, classRoom, phone, memberCode?, username?, password? }
 *   - memberCode : ไม่ส่งมาจะ auto-gen เป็น M0001, M0002, ...
 *   - username/password : ถ้าต้องการให้สมาชิก login ดูประวัติเองได้ (ไม่บังคับ)
 * @return {Object} public user
 */
function createMember(token, data) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  data = data || {};
  var fullName = String(data.fullName || '').trim();
  if (!fullName) throw new Error('กรุณากรอกชื่อ-นามสกุลสมาชิก');

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    // รหัสสมาชิก: ใช้ที่ระบุ (ถ้าไม่ซ้ำ) หรือ auto-gen
    var memberCode = String(data.memberCode || '').trim();
    if (memberCode) {
      var dup = findOne_('Users', function (u) {
        return String(u.memberCode).toLowerCase() === memberCode.toLowerCase();
      });
      if (dup) throw new Error('รหัสสมาชิก ' + memberCode + ' ถูกใช้แล้ว');
    } else {
      memberCode = nextSeq_('member', 'M');
    }

    // บัญชี login (ไม่บังคับ) — ถ้ามี username ต้องไม่ซ้ำ
    var username = String(data.username || '').trim();
    var passwordHash = '', salt = '';
    if (username) {
      var dupUser = findOne_('Users', function (u) {
        return String(u.username).toLowerCase() === username.toLowerCase();
      });
      if (dupUser) throw new Error('ชื่อผู้ใช้ ' + username + ' ถูกใช้แล้ว');
      var pwd = String(data.password || '').trim();
      if (!pwd || pwd.length < 6) throw new Error('รหัสผ่านสมาชิกต้องยาวอย่างน้อย 6 ตัวอักษร');
      salt = Utilities.getUuid();
      passwordHash = hashPassword_(pwd, salt);
    }

    var user = {
      userId: nextSeq_('user', 'U'),
      role: CONFIG.ROLES.MEMBER,
      username: username,
      passwordHash: passwordHash,
      salt: salt,
      memberCode: memberCode,
      fullName: fullName,
      classRoom: String(data.classRoom || '').trim(),
      phone: String(data.phone || '').trim(),
      balanceAmount: 0,
      balancePoints: 0,
      status: 'ACTIVE',
      createdAt: now_(),
      updatedAt: now_()
    };
    insert_('Users', user);
    return publicUser_(user);
  } finally {
    lock.releaseLock();
  }
}

/**
 * updateMember — แก้ไขข้อมูลสมาชิก (ไม่แก้ยอดสะสมที่นี่ — ยอดเปลี่ยนผ่านธุรกรรม)
 * @param {Object} data { memberCode (ระบุตัว), fullName?, classRoom?, phone?, status? }
 */
function updateMember(token, data) {
  requireRole_(token, [CONFIG.ROLES.ADMIN, CONFIG.ROLES.STAFF]);
  data = data || {};
  var code = String(data.memberCode || '').trim();
  var user = findOne_('Users', function (u) {
    return u.role === CONFIG.ROLES.MEMBER && String(u.memberCode) === code;
  });
  if (!user) throw new Error('ไม่พบสมาชิกรหัส ' + code);

  var patch = { updatedAt: now_() };
  if (data.fullName !== undefined) {
    if (!String(data.fullName).trim()) throw new Error('ชื่อสมาชิกห้ามว่าง');
    patch.fullName = String(data.fullName).trim();
  }
  if (data.classRoom !== undefined) patch.classRoom = String(data.classRoom).trim();
  if (data.phone !== undefined) patch.phone = String(data.phone).trim();
  if (data.status !== undefined) patch.status = data.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE';

  updateRow_('Users', user._row, patch);
  return getMember(token, code);
}
