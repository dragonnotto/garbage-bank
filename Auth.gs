/**
 * ============================================================================
 *  Auth.gs — ระบบยืนยันตัวตน & สิทธิ์ (Authentication / Authorization)
 *  ----------------------------------------------------------------------------
 *  - hashPassword_ / verifyPassword_ : เข้ารหัสผ่าน SHA-256 + salt
 *  - login / logout / me             : API ฝั่ง client
 *  - requireAuth_ / requireRole_     : guard สำหรับฟังก์ชันที่ต้องล็อกอิน
 *
 *  Session: หลัง login สำเร็จจะออก token (UUID) เก็บใน CacheService พร้อมข้อมูล
 *  ผู้ใช้ (userId/role/name) อายุ 6 ชม. — client เก็บ token ใน localStorage และ
 *  แนบมากับทุก request เพื่อให้ server ตรวจสิทธิ์
 * ============================================================================
 */

/* ----------------------------------------------------------------------------
 *  รหัสผ่าน
 * ------------------------------------------------------------------------- */

/**
 * hashPassword_ — แฮชรหัสผ่านด้วย SHA-256 ผสม salt (คืน base64)
 * @param {string} password รหัสผ่านดิบ
 * @param {string} salt     ค่า salt เฉพาะผู้ใช้
 * @return {string} แฮช base64
 */
function hashPassword_(password, salt) {
  var raw = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(password) + ':' + String(salt),
    Utilities.Charset.UTF_8
  );
  return Utilities.base64Encode(raw);
}

/**
 * verifyPassword_ — ตรวจรหัสผ่านกับแฮชที่เก็บไว้
 * @return {boolean}
 */
function verifyPassword_(password, salt, expectedHash) {
  return hashPassword_(password, salt) === expectedHash;
}

/* ----------------------------------------------------------------------------
 *  Session token
 * ------------------------------------------------------------------------- */

/** createSession_ — สร้าง token + เก็บข้อมูลผู้ใช้ลง cache, คืน token */
function createSession_(user) {
  var token = Utilities.getUuid();
  var payload = {
    userId: user.userId,
    role: user.role,
    username: user.username,
    fullName: user.fullName,
    memberCode: user.memberCode
  };
  CacheService.getScriptCache().put('sess_' + token, JSON.stringify(payload), CONFIG.SESSION_TTL_SECONDS);
  return token;
}

/**
 * requireAuth_ — ตรวจ token แล้วคืนข้อมูล session (โยน error ถ้าไม่ผ่าน)
 * เรียกที่ต้นทุกฟังก์ชันที่ต้องล็อกอิน — ต่ออายุ session อัตโนมัติ
 * @param {string} token
 * @return {{userId, role, username, fullName, memberCode}}
 */
function requireAuth_(token) {
  if (!token) throw new Error('กรุณาเข้าสู่ระบบก่อนใช้งาน');
  var cache = CacheService.getScriptCache();
  var raw = cache.get('sess_' + token);
  if (!raw) throw new Error('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
  // ต่ออายุ session ทุกครั้งที่ใช้งาน (sliding expiration)
  cache.put('sess_' + token, raw, CONFIG.SESSION_TTL_SECONDS);
  return JSON.parse(raw);
}

/**
 * requireRole_ — ตรวจว่า session มีสิทธิ์ตาม role ที่อนุญาต
 * @param {string} token
 * @param {string[]} allowedRoles เช่น [ROLES.ADMIN, ROLES.STAFF]
 * @return {Object} session
 */
function requireRole_(token, allowedRoles) {
  var session = requireAuth_(token);
  if (allowedRoles.indexOf(session.role) === -1) {
    throw new Error('คุณไม่มีสิทธิ์ดำเนินการนี้');
  }
  return session;
}

/* ----------------------------------------------------------------------------
 *  API (client เรียกผ่าน google.script.run)
 * ------------------------------------------------------------------------- */

/**
 * login — เข้าสู่ระบบด้วย username/password
 * @param {string} username
 * @param {string} password
 * @return {{token, user}} ข้อมูลผู้ใช้ (ไม่รวม hash/salt)
 */
function login(username, password) {
  username = String(username || '').trim();
  if (!username || !password) throw new Error('กรุณากรอกชื่อผู้ใช้และรหัสผ่าน');

  var user = findOne_('Users', function (u) {
    return String(u.username).toLowerCase() === username.toLowerCase();
  });
  if (!user) throw new Error('ไม่พบชื่อผู้ใช้นี้');
  if (user.status !== 'ACTIVE') throw new Error('บัญชีนี้ถูกระงับการใช้งาน');
  if (!verifyPassword_(password, user.salt, user.passwordHash)) {
    throw new Error('รหัสผ่านไม่ถูกต้อง');
  }

  var token = createSession_(user);
  return { token: token, user: publicUser_(user) };
}

/** logout — ลบ session ออกจาก cache */
function logout(token) {
  if (token) CacheService.getScriptCache().remove('sess_' + token);
  return { ok: true };
}

/**
 * me — คืนข้อมูลผู้ใช้ปัจจุบันจาก token (ใช้ตอน client โหลดหน้าใหม่)
 * สำหรับ MEMBER จะดึงยอดคงเหลือล่าสุดจาก DB ด้วย
 */
function me(token) {
  var session = requireAuth_(token);
  var user = findOne_('Users', function (u) { return String(u.userId) === String(session.userId); });
  if (!user) throw new Error('ไม่พบบัญชีผู้ใช้');
  return publicUser_(user);
}

/**
 * changeMyPassword — เปลี่ยนรหัสผ่านของตัวเอง (ทุก role)
 */
function changeMyPassword(token, oldPassword, newPassword) {
  var session = requireAuth_(token);
  if (!newPassword || String(newPassword).length < 6) {
    throw new Error('รหัสผ่านใหม่ต้องยาวอย่างน้อย 6 ตัวอักษร');
  }
  var user = findOne_('Users', function (u) { return String(u.userId) === String(session.userId); });
  if (!verifyPassword_(oldPassword, user.salt, user.passwordHash)) {
    throw new Error('รหัสผ่านเดิมไม่ถูกต้อง');
  }
  var salt = Utilities.getUuid();
  updateRow_('Users', user._row, {
    salt: salt,
    passwordHash: hashPassword_(newPassword, salt),
    updatedAt: now_()
  });
  return { ok: true };
}

/**
 * publicUser_ — ลดรูป object ผู้ใช้ให้ปลอดภัยส่งไป client
 * (ตัด passwordHash / salt ออกเสมอ)
 */
function publicUser_(u) {
  return {
    userId: u.userId,
    role: u.role,
    username: u.username,
    memberCode: u.memberCode,
    fullName: u.fullName,
    classRoom: u.classRoom,
    phone: u.phone,
    balanceAmount: Number(u.balanceAmount) || 0,
    balancePoints: Number(u.balancePoints) || 0,
    status: u.status
  };
}
