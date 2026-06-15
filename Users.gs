/**
 * ============================================================================
 *  Users.gs — จัดการผู้ใช้งานระบบ (ADMIN เท่านั้น)
 *  ----------------------------------------------------------------------------
 *  ใช้จัดการบัญชี ADMIN / STAFF (สมาชิก MEMBER จัดการที่ Members.gs)
 *  - กัน lockout: ห้ามลด/ระงับ/ลบบัญชี ADMIN คนสุดท้าย และห้ามแก้ role ตัวเอง
 *  - ไม่ส่ง passwordHash/salt ไป client เด็ดขาด
 * ============================================================================
 */

/** listUsers — รายชื่อผู้ใช้ระบบ (ADMIN/STAFF) ไม่รวม MEMBER */
function listUsers(token) {
  requireRole_(token, [CONFIG.ROLES.ADMIN]);
  return getRows_('Users')
    .filter(function (u) { return u.role === CONFIG.ROLES.ADMIN || u.role === CONFIG.ROLES.STAFF; })
    .map(publicUser_);
}

/**
 * saveUser — เพิ่ม/แก้ไขบัญชีผู้ใช้ระบบ (ADMIN/STAFF)
 * @param {Object} data { userId?, username, password?, fullName, role, status? }
 *   - เพิ่มใหม่ : ต้องมี password
 *   - แก้ไข    : password ว่าง = ไม่เปลี่ยนรหัสผ่าน
 */
function saveUser(token, data) {
  var session = requireRole_(token, [CONFIG.ROLES.ADMIN]);
  data = data || {};

  var username = String(data.username || '').trim();
  var fullName = String(data.fullName || '').trim();
  var role = String(data.role || '').trim().toUpperCase();
  if (!username) throw new Error('กรุณากรอกชื่อผู้ใช้');
  if (!fullName) throw new Error('กรุณากรอกชื่อ-นามสกุล');
  if (role !== CONFIG.ROLES.ADMIN && role !== CONFIG.ROLES.STAFF) {
    throw new Error('สิทธิ์ต้องเป็น ADMIN หรือ STAFF');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (data.userId) {
      // ---- แก้ไข ----
      var user = findOne_('Users', function (u) { return String(u.userId) === String(data.userId); });
      if (!user) throw new Error('ไม่พบบัญชีผู้ใช้');

      // กัน lockout: ถ้าลด role ADMIN คนสุดท้าย หรือระงับ ADMIN คนสุดท้าย
      var isDemoting = user.role === CONFIG.ROLES.ADMIN && role !== CONFIG.ROLES.ADMIN;
      var newStatus = data.status !== undefined ? (data.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE') : user.status;
      var isSuspending = user.role === CONFIG.ROLES.ADMIN && newStatus !== 'ACTIVE';
      if ((isDemoting || isSuspending) && countActiveAdmins_() <= 1) {
        throw new Error('ต้องมีผู้ดูแล (ADMIN) ที่ใช้งานได้อย่างน้อย 1 บัญชี');
      }

      // username ใหม่ต้องไม่ชนคนอื่น
      var dup = findOne_('Users', function (u) {
        return String(u.username).toLowerCase() === username.toLowerCase() && String(u.userId) !== String(user.userId);
      });
      if (dup) throw new Error('ชื่อผู้ใช้ ' + username + ' ถูกใช้แล้ว');

      var patch = { username: username, fullName: fullName, role: role, status: newStatus, updatedAt: now_() };
      // เปลี่ยนรหัสผ่านเฉพาะเมื่อกรอกใหม่
      if (data.password) {
        if (String(data.password).length < 6) throw new Error('รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร');
        var salt = Utilities.getUuid();
        patch.salt = salt;
        patch.passwordHash = hashPassword_(data.password, salt);
      }
      updateRow_('Users', user._row, patch);
      return publicUser_(Object.assign({}, user, patch));
    } else {
      // ---- เพิ่มใหม่ ----
      var exist = findOne_('Users', function (u) { return String(u.username).toLowerCase() === username.toLowerCase(); });
      if (exist) throw new Error('ชื่อผู้ใช้ ' + username + ' ถูกใช้แล้ว');
      if (!data.password || String(data.password).length < 6) {
        throw new Error('กรุณากำหนดรหัสผ่านอย่างน้อย 6 ตัวอักษร');
      }
      var s = Utilities.getUuid();
      var created = insert_('Users', {
        userId: nextSeq_('user', 'U'),
        role: role,
        username: username,
        passwordHash: hashPassword_(data.password, s),
        salt: s,
        memberCode: '',
        fullName: fullName,
        classRoom: '',
        phone: '',
        balanceAmount: 0,
        balancePoints: 0,
        status: 'ACTIVE',
        createdAt: now_(),
        updatedAt: now_()
      });
      return publicUser_(created);
    }
  } finally {
    lock.releaseLock();
  }
}

/**
 * resetUserPassword — รีเซ็ตรหัสผ่านผู้ใช้ (ADMIN)
 */
function resetUserPassword(token, userId, newPassword) {
  requireRole_(token, [CONFIG.ROLES.ADMIN]);
  if (!newPassword || String(newPassword).length < 6) {
    throw new Error('รหัสผ่านใหม่ต้องยาวอย่างน้อย 6 ตัวอักษร');
  }
  var user = findOne_('Users', function (u) { return String(u.userId) === String(userId); });
  if (!user) throw new Error('ไม่พบบัญชีผู้ใช้');
  var salt = Utilities.getUuid();
  updateRow_('Users', user._row, {
    salt: salt, passwordHash: hashPassword_(newPassword, salt), updatedAt: now_()
  });
  return { ok: true };
}

/** countActiveAdmins_ — นับจำนวน ADMIN ที่ยัง ACTIVE (ใช้กัน lockout) */
function countActiveAdmins_() {
  return getRows_('Users').filter(function (u) {
    return u.role === CONFIG.ROLES.ADMIN && u.status === 'ACTIVE';
  }).length;
}
