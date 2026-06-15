/**
 * ============================================================================
 *  Database.gs — ชั้นจัดการฐานข้อมูล (Google Sheets เป็น DB)
 *  ----------------------------------------------------------------------------
 *  - นิยาม schema ทุกตาราง (SCHEMA)
 *  - setupDatabase()  : สร้าง Spreadsheet + ทุก sheet + seed ข้อมูลตั้งต้น
 *  - Generic CRUD     : อ่าน/เขียนแบบ map header -> object (ไม่ผูกตำแหน่งคอลัมน์)
 *  - nextSeq_()       : ออก running number ภายใต้ LockService
 *
 *  หมายเหตุ: ทุกตารางมี "แถวแรกเป็น header" เสมอ และ helper จะอ้างอิงด้วยชื่อ
 *  คอลัมน์ ทำให้สลับ/เพิ่มคอลัมน์ภายหลังได้โดยโค้ดไม่พัง
 * ============================================================================
 */

/** นิยามโครงสร้างทุกตาราง: ชื่อ sheet -> รายชื่อคอลัมน์ (header) */
var SCHEMA = {
  Users: [
    'userId', 'role', 'username', 'passwordHash', 'salt', 'memberCode',
    'fullName', 'classRoom', 'phone', 'balanceAmount', 'balancePoints',
    'status', 'createdAt', 'updatedAt'
  ],
  Categories: [
    'categoryId', 'name', 'pricePerKg', 'pointPerKg', 'unit', 'active', 'updatedAt'
  ],
  Deposits: [
    'depositId', 'memberCode', 'memberName', 'staffId', 'staffName',
    'itemCount', 'totalWeight', 'totalAmount', 'totalPoints', 'note', 'createdAt'
  ],
  DepositItems: [
    'itemId', 'depositId', 'categoryId', 'categoryName',
    'weight', 'pricePerKg', 'pointPerKg', 'amount', 'points'
  ],
  Withdrawals: [
    'withdrawalId', 'memberCode', 'memberName', 'staffId', 'staffName',
    'type', 'amount', 'points', 'rewardName', 'qty', 'note',
    'balanceAfterAmount', 'balanceAfterPoints', 'createdAt'
  ],
  Rewards: [
    'rewardId', 'name', 'costPoints', 'costAmount', 'stock', 'active'
  ],
  // ประวัติการเปลี่ยนเรทราคา/แต้มของประเภทขยะ (audit log) — ดูย้อนหลังได้ว่าราคาเคยเป็นเท่าไรเมื่อใด
  PriceHistory: [
    'historyId', 'categoryId', 'categoryName',
    'pricePerKg', 'pointPerKg', 'changedBy', 'changedByName', 'changedAt'
  ],
  Settings: ['key', 'value'],
  Counters: ['name', 'value']
};

/* ----------------------------------------------------------------------------
 *  การเข้าถึง Spreadsheet
 * ------------------------------------------------------------------------- */

/**
 * getSpreadsheet_ — คืน Spreadsheet ที่ใช้เป็น DB
 * รองรับ 2 กรณี:
 *  - bound script  : ใช้ getActiveSpreadsheet()
 *  - standalone    : อ่าน id จาก Script Property (ตั้งโดย setupDatabase)
 * @return {Spreadsheet}
 */
function getSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty(CONFIG.PROP_SPREADSHEET_ID);
  if (id) {
    return SpreadsheetApp.openById(id);
  }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  throw new Error('ยังไม่ได้ตั้งค่าฐานข้อมูล กรุณารันฟังก์ชัน setupDatabase() ก่อน');
}

/**
 * getSheet_ — คืน sheet ตามชื่อ (โยน error ถ้าไม่พบ)
 * @param {string} name ชื่อตาราง (ตรงกับคีย์ใน SCHEMA)
 * @return {Sheet}
 */
function getSheet_(name) {
  var sh = getSpreadsheet_().getSheetByName(name);
  if (!sh) throw new Error('ไม่พบตาราง "' + name + '" — กรุณารัน setupDatabase()');
  return sh;
}

/* ----------------------------------------------------------------------------
 *  ติดตั้งฐานข้อมูล (รันครั้งเดียวตอนเริ่มใช้งาน)
 * ------------------------------------------------------------------------- */

/**
 * setupDatabase — สร้าง Spreadsheet (ถ้ายังไม่มี) + ทุก sheet + seed ข้อมูลตั้งต้น
 * เรียกซ้ำได้อย่างปลอดภัย (idempotent): จะไม่ลบข้อมูลเดิม เพิ่มเฉพาะที่ขาด
 * >>> รันฟังก์ชันนี้จาก Editor ครั้งแรกก่อนใช้งาน <<<
 */
function setupDatabase() {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty(CONFIG.PROP_SPREADSHEET_ID);
  var ss;

  if (ssId) {
    ss = SpreadsheetApp.openById(ssId);
  } else if (SpreadsheetApp.getActiveSpreadsheet()) {
    // กรณี bound script ผูกกับ Sheet อยู่แล้ว
    ss = SpreadsheetApp.getActiveSpreadsheet();
    props.setProperty(CONFIG.PROP_SPREADSHEET_ID, ss.getId());
  } else {
    // standalone: สร้าง Spreadsheet ใหม่ให้อัตโนมัติ
    ss = SpreadsheetApp.create(CONFIG.APP_NAME + ' - Database');
    props.setProperty(CONFIG.PROP_SPREADSHEET_ID, ss.getId());
  }

  // สร้างแต่ละ sheet พร้อม header (ถ้ายังไม่มี)
  Object.keys(SCHEMA).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    var headers = SCHEMA[name];
    // เขียน header เฉพาะเมื่อแถวแรกยังว่าง (กันทับข้อมูลเดิม)
    var firstCell = sh.getRange(1, 1).getValue();
    if (firstCell === '' || firstCell === null) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    }
  });

  // ลบ sheet ว่าง "Sheet1" ที่ติดมากับ Spreadsheet ใหม่
  var leftover = ss.getSheetByName('Sheet1');
  if (leftover && ss.getSheets().length > 1) ss.deleteSheet(leftover);

  seedInitialData_();

  var url = ss.getUrl();
  Logger.log('ติดตั้งฐานข้อมูลเรียบร้อย: ' + url);
  return { ok: true, spreadsheetUrl: url, spreadsheetId: ss.getId() };
}

/**
 * seedInitialData_ — ใส่ข้อมูลตั้งต้น: admin + ประเภทขยะตัวอย่าง + settings
 * (เพิ่มเฉพาะเมื่อยังไม่มี)
 */
function seedInitialData_() {
  // 1) บัญชี admin เริ่มต้น
  if (!findOne_('Users', function (u) { return u.username === CONFIG.DEFAULT_ADMIN.username; })) {
    var salt = Utilities.getUuid();
    insert_('Users', {
      userId: nextSeq_('user', 'U'),
      role: CONFIG.ROLES.ADMIN,
      username: CONFIG.DEFAULT_ADMIN.username,
      passwordHash: hashPassword_(CONFIG.DEFAULT_ADMIN.password, salt),
      salt: salt,
      memberCode: '',
      fullName: CONFIG.DEFAULT_ADMIN.fullName,
      classRoom: '',
      phone: '',
      balanceAmount: 0,
      balancePoints: 0,
      status: 'ACTIVE',
      createdAt: now_(),
      updatedAt: now_()
    });
  }

  // 2) ประเภทขยะตัวอย่าง (เรทราคา/แต้ม ต่อ กก.) — ปรับเปลี่ยนได้ภายหลัง
  var sampleCats = [
    { name: 'ขวดพลาสติกใส (PET)', pricePerKg: 8, pointPerKg: 8 },
    { name: 'กระดาษลัง',          pricePerKg: 4, pointPerKg: 4 },
    { name: 'กระป๋องอลูมิเนียม',  pricePerKg: 35, pointPerKg: 35 },
    { name: 'ขวดแก้ว',            pricePerKg: 2, pointPerKg: 2 },
    { name: 'เหล็ก',              pricePerKg: 9, pointPerKg: 9 }
  ];
  if (getRows_('Categories').length === 0) {
    sampleCats.forEach(function (c) {
      insert_('Categories', {
        categoryId: nextSeq_('category', 'C'),
        name: c.name,
        pricePerKg: c.pricePerKg,
        pointPerKg: c.pointPerKg,
        unit: 'kg',
        active: true,
        updatedAt: now_()
      });
    });
  }

  // 3) ค่าตั้งระบบเริ่มต้น
  if (getRows_('Settings').length === 0) {
    insert_('Settings', { key: 'appName', value: CONFIG.APP_NAME });
    insert_('Settings', { key: 'currency', value: 'บาท' });
    insert_('Settings', { key: 'pointLabel', value: 'แต้ม' });
  }
}

/* ----------------------------------------------------------------------------
 *  Generic CRUD — อ่าน/เขียนแบบ map header -> object
 * ------------------------------------------------------------------------- */

/**
 * getRows_ — อ่านทุกแถว (ยกเว้น header) คืนเป็น array ของ object
 * แต่ละ object คีย์ = ชื่อคอลัมน์, ค่า = ค่าในเซลล์
 * เพิ่ม property พิเศษ `_row` = หมายเลขแถวจริงใน sheet (ไว้ใช้ update/delete)
 * @param {string} name ชื่อตาราง
 * @return {Object[]}
 */
function getRows_(name) {
  var sh = getSheet_(name);
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return []; // มีแต่ header
  var headers = values[0];
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var obj = { _row: r + 1 }; // แถวจริง (1-based, +1 เพราะ header)
    for (var c = 0; c < headers.length; c++) {
      obj[headers[c]] = values[r][c];
    }
    rows.push(obj);
  }
  return rows;
}

/**
 * findOne_ — หา object แรกที่ตรงเงื่อนไข (predicate) หรือ null
 * @param {string} name
 * @param {function(Object):boolean} predicate
 * @return {Object|null}
 */
function findOne_(name, predicate) {
  var rows = getRows_(name);
  for (var i = 0; i < rows.length; i++) {
    if (predicate(rows[i])) return rows[i];
  }
  return null;
}

/**
 * insert_ — เพิ่มแถวใหม่ตาม schema (เรียงค่าตามลำดับ header)
 * @param {string} name
 * @param {Object} obj  คีย์ตรงกับชื่อคอลัมน์
 * @return {Object} obj ที่บันทึก (พร้อม _row)
 */
function insert_(name, obj) {
  var sh = getSheet_(name);
  var headers = SCHEMA[name];
  var row = headers.map(function (h) {
    return obj[h] !== undefined && obj[h] !== null ? obj[h] : '';
  });
  sh.appendRow(row);
  obj._row = sh.getLastRow();
  return obj;
}

/**
 * updateRow_ — แก้ไขแถวที่ระบุ (ตาม _row) ด้วยค่าจาก patch (เฉพาะคีย์ที่ส่งมา)
 * @param {string} name
 * @param {number} rowNumber  เลขแถวจริงใน sheet (จาก obj._row)
 * @param {Object} patch      คีย์/ค่าที่ต้องการเปลี่ยน
 */
function updateRow_(name, rowNumber, patch) {
  var sh = getSheet_(name);
  var headers = SCHEMA[name];
  // อ่านแถวปัจจุบันมาก่อน แล้วทับเฉพาะคีย์ที่ส่งมา
  var range = sh.getRange(rowNumber, 1, 1, headers.length);
  var current = range.getValues()[0];
  for (var c = 0; c < headers.length; c++) {
    if (patch.hasOwnProperty(headers[c])) {
      current[c] = patch[headers[c]];
    }
  }
  range.setValues([current]);
}

/**
 * deleteRow_ — ลบแถวออกจริง (ใช้กับตารางที่ไม่ผูกธุรกรรม เช่น Rewards)
 * @param {string} name
 * @param {number} rowNumber
 */
function deleteRow_(name, rowNumber) {
  getSheet_(name).deleteRow(rowNumber);
}

/* ----------------------------------------------------------------------------
 *  Running number + utilities
 * ------------------------------------------------------------------------- */

/**
 * nextSeq_ — ออกเลขลำดับถัดไปแบบ thread-safe (กันชนด้วย LockService)
 * เก็บตัวนับไว้ในตาราง Counters: name -> value
 * @param {string} counterName ชื่อตัวนับ เช่น 'member', 'deposit'
 * @param {string} prefix      อักษรนำหน้า เช่น 'M', 'DP' (ไม่ใส่ก็ได้)
 * @param {number} [pad=4]     จำนวนหลักเติมศูนย์
 * @return {string} เช่น 'M0001'
 */
function nextSeq_(counterName, prefix, pad) {
  pad = pad || 4;
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var row = findOne_('Counters', function (x) { return x.name === counterName; });
    var next;
    if (row) {
      next = Number(row.value) + 1;
      updateRow_('Counters', row._row, { value: next });
    } else {
      next = 1;
      insert_('Counters', { name: counterName, value: next });
    }
    var num = String(next);
    while (num.length < pad) num = '0' + num;
    return (prefix || '') + num;
  } finally {
    lock.releaseLock();
  }
}

/** now_ — เวลาปัจจุบันเป็น ISO string (เก็บใน sheet อ่านง่าย + sort ได้) */
function now_() {
  return new Date().toISOString();
}
