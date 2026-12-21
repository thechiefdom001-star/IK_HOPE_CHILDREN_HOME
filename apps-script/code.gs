/**
 * Google Apps Script for Orphanage Management System
 * Optimized for fast CRUD operations (< 1 second response time)
 */

// Configuration
const SHEET_NAME = 'Data';
const CACHE_DURATION = 300; // 5 minutes cache
const DEFAULT_ADMIN_OTP_EMAIL = 'theesquire2020@gmail.com';
const OTP_CACHE_TTL_SECONDS = 300; // 5 minutes

function getDatabaseSpreadsheet() {
  const activeSpreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (activeSpreadsheet) return activeSpreadsheet;

  const spreadsheetId = PropertiesService.getScriptProperties().getProperty('DATABASE_SPREADSHEET_ID');
  if (spreadsheetId) return SpreadsheetApp.openById(spreadsheetId);

  throw new Error(
    'No spreadsheet is linked to this Apps Script. Bind it from the spreadsheet using Extensions > Apps Script, ' +
    'or set the script property DATABASE_SPREADSHEET_ID to the spreadsheet ID.'
  );
}

function resolveDatabaseSpreadsheet(spreadsheet) {
  const target = spreadsheet || getDatabaseSpreadsheet();
  if (!target || typeof target.getSheetByName !== 'function') {
    throw new Error('No usable spreadsheet was provided or linked to this Apps Script.');
  }
  return target;
}

/**
 * Handle GET requests - Read operations
 */
function doGet(e) {
  if (!e || !e.parameter) {
    return jsonResponse({ success: false, error: 'No parameters provided. Use ?action=testConnection, ?action=setup, ?action=readAll or ?action=readById&id=123' });
  }
  
  const action = e.parameter.action;
  
  console.log('doGet called with action:', action);
  console.log('All parameters:', e.parameter);
  
  try {
    const ss = getDatabaseSpreadsheet();
    if (action === 'testConnection') {
      return jsonResponse({ 
        success: true, 
        message: 'Connected!', 
        spreadsheet: ss.getName(), 
        timestamp: new Date().toISOString() 
      });
    }
    
    if (action === 'setup') {
      return jsonResponse(runSetup(ss));
    }
    
    // Read all sheets (multi-sheet support)
    if (action === 'readAll') {
      try {
        return jsonResponse(readAllSheets(ss));
      } catch(error) {
        return jsonResponse({ success: false, error: error.toString() });
      }
    }
    
    // Read single sheet
    if (action === 'readSheet') {
      const sheetName = e.parameter.sheet;
      if (!sheetName) return jsonResponse({ success: false, error: 'Missing sheet parameter' });
      return jsonResponse(readOneSheet(ss, sheetName));
    }
    
    const sheet = getSheet();
    
    switch(action) {
      case 'readById':
        return jsonResponse(readById(sheet, e.parameter.id));
      case 'readByRange':
        return jsonResponse(readByRange(sheet, e.parameter.startRow, e.parameter.endRow));
      default:
        console.log('Unknown action received:', action);
        return jsonResponse({ success: false, error: 'Invalid action: ' + action });
    }
  } catch(error) {
    console.log('Error in doGet:', error);
    return jsonResponse({ success: false, error: error.toString() });
  }
}

/**
 * Handle POST requests - Create, Update, Delete operations
 */
function doPost(e) {
  // Debug logging
  console.log('doPost called');
  
  try {
    const data = JSON.parse(e.postData.contents);
    const ss = getDatabaseSpreadsheet();
    console.log('doPost action:', data.action);

    if (data.action === 'loginUser' || data.action === 'registerUser') {
      const usersSheet = ss.getSheetByName('Users');
      if (!usersSheet) {
        runSetup(ss);
      } else {
        ensureDefaultAdminUser(usersSheet);
      }
    }
    
    // Multi-sheet saveRecord action (compatible with frontend)
    if (data.action === 'saveRecord') {
      return jsonResponse(saveRecord(ss, data));
    }

    if (data.action === 'saveBudgetProposals') {
      return jsonResponse(saveBudgetProposals(ss, data.proposals));
    }

    if (data.action === 'bulkSave') {
      return jsonResponse(bulkSave(ss, data));
    }
    
    // Delete record action
    if (data.action === 'deleteRecord') {
      return jsonResponse(deleteRecord(ss, data));
    }
    
    // Authentication actions
    if (data.action === 'loginUser') {
      return jsonResponse(loginUser(ss, data));
    }
    
    if (data.action === 'registerUser') {
      return jsonResponse(registerUser(ss, data));
    }
    
    if (data.action === 'verifyAdminOTP') {
      return jsonResponse(verifyAdminOTP(ss, data));
    }
    
    // Original single-sheet actions
    const sheet = getSheet();
    switch(data.action) {
      case 'create':
        return jsonResponse(createData(sheet, data.rowData));
      case 'update':
        return jsonResponse(updateData(sheet, data.rowId, data.rowData));
      case 'delete':
        return jsonResponse(deleteData(sheet, data.rowId));
      case 'batchCreate':
        return jsonResponse(batchCreate(sheet, data.rows));
      case 'batchUpdate':
        return jsonResponse(batchUpdate(sheet, data.updates));
      case 'batchDelete':
        return jsonResponse(batchDelete(sheet, data.rowIds));
      case 'sync':
        return jsonResponse(syncData(sheet, data.clientData, data.lastSyncTime));
      default:
        console.log('Unknown POST action received:', data.action);
        return jsonResponse({ success: false, error: 'Invalid action: ' + data.action });
    }
  } catch(error) {
    console.log('Error in doPost:', error);
    return jsonResponse({ success: false, error: error.toString() });
  }
}

/**
 * Get or create the sheet with headers
 */
function getSheet() {
  const ss = getDatabaseSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    // Create header row
    sheet.getRange(1, 1, 1, 10).setValues([['ID', 'Name', 'Age', 'Gender', 'AdmissionDate', 'Status', 'Guardian', 'Contact', 'Notes', 'LastModified']]);
    // Format header row
    sheet.getRange(1, 1, 1, 10).setFontWeight('bold').setBackground('#4285F4').setFontColor('#FFFFFF').setHorizontalAlignment('center');
  } else {
    // Check if headers exist, if not add them
    const firstRow = sheet.getRange(1, 1, 1, 10).getValues()[0];
    if (!firstRow[0] || firstRow[0] !== 'ID') {
      sheet.insertRowBefore(1);
      sheet.getRange(1, 1, 1, 10).setValues([['ID', 'Name', 'Age', 'Gender', 'AdmissionDate', 'Status', 'Guardian', 'Contact', 'Notes', 'LastModified']]);
      sheet.getRange(1, 1, 1, 10).setFontWeight('bold').setBackground('#4285F4').setFontColor('#FFFFFF').setHorizontalAlignment('center');
    }
  }
  
  return sheet;
}

/**
 * Create sheet with default headers based on sheet name
 */
function createSheetWithHeaders(ss, sheetName) {
  if (!ss) ss = getDatabaseSpreadsheet();

  const sheetConfig = {
    'Children': ['ID', 'FullName', 'DateOfBirth', 'Gender', 'AdmissionDate', 'Status', 'RoomID', 'BedNumber', 'GuardianName', 'GuardianContact', 'MedicalNotes', 'PortraitUrl', 'SleepingInSchool', 'SchoolStatus', 'LastModified'],
    'Rooms': ['ID', 'RoomNumber', 'Capacity', 'CurrentOccupancy', 'RoomType', 'Floor', 'Supervisor', 'Notes', 'LastModified'],
    'Food_Inventory': ['ID', 'ItemName', 'Category', 'Quantity', 'Unit', 'ExpiryDate', 'Supplier', 'CostPerUnit', 'LastModified'],
    'Daily_Meals': ['ID', 'Date', 'MealType', 'MenuItems', 'PreparedBy', 'ServedCount', 'Notes', 'LastModified'],
    'School_Enrollment': ['ID', 'ChildID', 'SchoolName', 'Grade', 'EnrollmentDate', 'Status', 'FeesPaid', 'LastModified'],
    'School_Fees': ['ID', 'ChildID', 'Term', 'Amount', 'DueDate', 'PaymentDate', 'PaymentMethod', 'Status', 'LastModified'],
    'Academic_Reports': ['ID', 'ChildID', 'Term', 'Subject', 'Grade', 'Comments', 'ReportDate', 'LastModified'],
    'Medical_Records': ['ChildID', 'BloodType', 'Allergies', 'ChronicConditions', 'VaccinationsJson', 'DoctorVisitsJson', 'DispensedMedsJson', 'LastModified'],
    'Finances': ['ID', 'TransactionDate', 'Category', 'Description', 'Amount', 'Type', 'Reference', 'LastModified'],
    'Budget_Proposals': ['id', 'category', 'amount', 'spent', 'period', 'notes', 'updatedAt'],
    'Donations': ['ID', 'DonorName', 'DonorEmail', 'Amount', 'DonationDate', 'Type', 'Notes', 'LastModified'],
    'App_Settings': ['ID', 'SettingKey', 'SettingValue', 'DisplayCurrency', 'ExchangeRates', 'LastModified'],
    'Users': ['ID', 'Email', 'PasswordHash', 'FullName', 'Role', 'CreatedDate', 'LastModified']
  };
  
  const headers = sheetConfig[sheetName] || ['id', 'lastModified'];
  const sheet = ss.insertSheet(sheetName);
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold')
    .setBackground('#4285F4')
    .setFontColor('#FFFFFF')
    .setHorizontalAlignment('center');
  
  return sheet;
}

/**
 * Save record to specific sheet (multi-sheet support)
 */
function saveRecord(ss, data, childLockHeld) {
  const sheetName = data.sheetName;
  const record = data.record;
  const keyColumn = data.keyColumn || 'id';
  
  if (!sheetName || !record) {
    return { success: false, error: 'saveRecord requires: sheetName, record' };
  }
  if (sheetName === 'Children' && !childLockHeld) {
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      return saveRecord(ss, data, true);
    } finally {
      lock.releaseLock();
    }
  }
  
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = createSheetWithHeaders(ss, sheetName);
  }
  
  let headerRow = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const missingHeaders = Object.keys(record).filter(key => headerRow.indexOf(key) === -1);
  if (missingHeaders.length > 0) {
    const startCol = headerRow.length + 1;
    sheet.getRange(1, startCol, 1, missingHeaders.length).setValues([missingHeaders]);
    headerRow = headerRow.concat(missingHeaders);
  }

  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    if (!record.ID && !record.id) {
      record.ID = generateId();
      record.id = record.ID;
    }
    const newValues = headerRow.map(header => Object.prototype.hasOwnProperty.call(record, header) ? record[header] : '');
    sheet.appendRow(newValues);
    return { success: true, message: 'Record created', operation: 'create', sheetName: sheetName, id: record.ID };
  }
  
  const keyValue = getValueByKeyVariants(record, keyColumn);
  if (keyValue === undefined || keyValue === null || keyValue === '') {
    return { success: false, error: 'Missing key value for column: ' + keyColumn };
  }
  if (sheetName === 'Children') {
    const bedConflict = findChildBedConflict(ss, record, keyValue);
    if (bedConflict) return { success: false, error: bedConflict };
  }
  const dataRange = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn());
  const values = dataRange.getValues();
  
  const keyCandidates = [keyColumn, normalizeKeyName(keyColumn), keyColumn.toLowerCase(), keyColumn.toUpperCase()];
  const keyIndexes = [];
  keyCandidates.forEach(candidate => {
    const idx = headerRow.indexOf(candidate);
    if (idx !== -1 && keyIndexes.indexOf(idx) === -1) {
      keyIndexes.push(idx);
    }
  });
  
  if (keyIndexes.length === 0) {
    return { success: false, error: 'Key column not found: ' + keyColumn };
  }
  
  let rowIndex = -1;
  for (let i = 0; i < values.length; i++) {
    const matched = keyIndexes.some(index => values[i][index] && values[i][index].toString() === keyValue.toString());
    if (matched) {
      rowIndex = i + 2;
      break;
    }
  }
  
  if (rowIndex !== -1) {
    const updateValues = headerRow.map(header => Object.prototype.hasOwnProperty.call(record, header) ? record[header] : '');
    sheet.getRange(rowIndex, 1, 1, headerRow.length).setValues([updateValues]);
    return { success: true, message: 'Record updated', operation: 'update', sheetName: sheetName };
  } else {
    if (!record.ID && !record.id) {
      record.ID = generateId();
      record.id = record.ID;
    }
    const newValues = headerRow.map(header => Object.prototype.hasOwnProperty.call(record, header) ? record[header] : '');
    sheet.appendRow(newValues);
    return { success: true, message: 'Record created', operation: 'create', sheetName: sheetName, id: record.ID };
  }
}

function findChildBedConflict(ss, record, currentId) {
  const field = (item, names) => {
    for (const name of names) {
      const actual = Object.keys(item).find(key => key.toLowerCase() === name.toLowerCase());
      if (actual && item[actual] !== '' && item[actual] !== null && item[actual] !== undefined) return item[actual];
    }
    return '';
  };
  const room = String(field(record, ['RoomID', 'roomNumber', 'RoomNumber'])).trim().toLowerCase();
  const bed = String(field(record, ['BedNumber', 'bedNumber'])).trim().toLowerCase();
  const sleepingValue = field(record, ['SleepingInSchool', 'sleepingInSchool', 'sleepingAtHome']);
  const sleeping = sleepingValue === '' || !['false', 'no', '0'].includes(String(sleepingValue).toLowerCase());
  if (!room || !bed || !sleeping || String(field(record, ['Status', 'status'])).toLowerCase() === 'discharged') return '';

  const children = ss.getSheetByName('Children');
  if (!children || children.getLastRow() <= 1) return '';
  const values = children.getDataRange().getValues();
  const headers = values[0];
  for (let rowIndex = 1; rowIndex < values.length; rowIndex++) {
    const child = {};
    headers.forEach((header, columnIndex) => { child[header] = values[rowIndex][columnIndex]; });
    if (String(field(child, ['ID', 'id'])) === String(currentId)) continue;
    if (String(field(child, ['Status', 'status'])).toLowerCase() === 'discharged') continue;
    const assignedSleepingValue = field(child, ['SleepingInSchool', 'sleepingInSchool', 'sleepingAtHome']);
    const assignedSleeping = assignedSleepingValue === '' ||
      !['false', 'no', '0'].includes(String(assignedSleepingValue).toLowerCase());
    if (!assignedSleeping) continue;
    const assignedRoom = String(field(child, ['RoomID', 'roomNumber', 'RoomNumber'])).trim().toLowerCase();
    const assignedBed = String(field(child, ['BedNumber', 'bedNumber'])).trim().toLowerCase();
    if (assignedRoom === room && assignedBed === bed) {
      return 'That room and bed are already assigned to another child.';
    }
  }
  return '';
}

function saveBudgetProposals(ss, proposals) {
  if (!Array.isArray(proposals)) {
    return { success: false, error: 'saveBudgetProposals requires a proposals array.' };
  }
  const sheetName = 'Budget_Proposals';
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) sheet = createSheetWithHeaders(ss, sheetName);
  const expectedHeaders = ['id', 'category', 'amount', 'spent', 'period', 'notes', 'updatedAt'];
  const lastColumn = Math.max(sheet.getLastColumn(), 1);
  let headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
  if (!headers.some(header => String(header || '').trim())) {
    sheet.getRange(1, 1, 1, expectedHeaders.length).setValues([expectedHeaders]);
    headers = expectedHeaders.slice();
  }
  const missingHeaders = expectedHeaders.filter(header =>
    !headers.some(existing => String(existing || '').toLowerCase() === header.toLowerCase())
  );
  if (missingHeaders.length) {
    sheet.getRange(1, headers.length + 1, 1, missingHeaders.length).setValues([missingHeaders]);
    headers = headers.concat(missingHeaders);
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).clearContent();
    if (proposals.length) {
      const rows = proposals.map(proposal => headers.map(header => {
        const key = Object.keys(proposal || {}).find(name => name.toLowerCase() === header.toLowerCase());
        return key ? proposal[key] : '';
      }));
      sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
    }
    const settingResult = saveRecord(ss, {
      sheetName: 'App_Settings',
      keyColumn: 'key',
      record: { key: 'budget_allocations_json', value: JSON.stringify(proposals) }
    });
    if (!settingResult.success) return settingResult;
    clearCache();
    return { success: true, savedCount: proposals.length };
  } finally {
    lock.releaseLock();
  }
}

function bulkSave(ss, data) {
  const sheetName = data.sheetName;
  const records = data.records;
  if (!sheetName || !Array.isArray(records) || records.length === 0) {
    return { success: false, error: 'bulkSave requires a sheetName and non-empty records array.' };
  }

  let savedCount = 0;
  for (const record of records) {
    const result = saveRecord(ss, {
      sheetName: sheetName,
      record: record,
      keyColumn: data.keyColumn || 'id'
    });
    if (!result.success) {
      return {
        success: false,
        error: result.error || 'A record could not be saved.',
        savedCount: savedCount
      };
    }
    savedCount++;
  }

  return { success: true, sheetName: sheetName, savedCount: savedCount };
}

/**
 * Delete record from specific sheet
 */
function deleteRecord(ss, data) {
  const sheetName = data.sheetName;
  const keyColumn = data.keyColumn || 'id';
  const keyValue = data.keyValue;
  
  if (!sheetName || !keyValue) {
    return { success: false, error: 'deleteRecord requires: sheetName, keyValue' };
  }
  
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    return { success: false, error: 'Sheet not found: ' + sheetName };
  }
  
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { success: false, error: 'Sheet is empty' };
  }
  
  const headerRow = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const keyVariants = [keyColumn, normalizeKeyName(keyColumn), keyColumn.toLowerCase(), keyColumn.toUpperCase()];
  let keyIndex = -1;
  for (const variant of keyVariants) {
    keyIndex = headerRow.indexOf(variant);
    if (keyIndex !== -1) break;
  }
  
  if (keyIndex === -1) {
    return { success: false, error: 'Key column not found: ' + keyColumn };
  }
  
  const dataRange = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn());
  const values = dataRange.getValues();
  
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i][keyIndex] && values[i][keyIndex].toString() === keyValue.toString()) {
      sheet.deleteRow(i + 2);
      return { success: true, message: 'Record deleted' };
    }
  }
  
  return { success: false, error: 'Record not found' };
}

/**
 * Read all sheets data
 */
function readAllSheets(ss) {
  try {
    ss = resolveDatabaseSpreadsheet(ss);
    const sheetNames = ['Children', 'Rooms', 'Food_Inventory', 'Daily_Meals', 'School_Enrollment', 
                        'School_Fees', 'Academic_Reports', 'Medical_Records', 'Finances', 'Budget_Proposals', 'Donations', 
                        'App_Settings', 'Users'];

    if (sheetNames.some(sheetName => !ss.getSheetByName(sheetName))) {
      runSetup(ss);
    } else {
      ensureDefaultAdminUser(ss.getSheetByName('Users'));
    }
    
    const allData = {};
    
    for (const sheetName of sheetNames) {
      try {
        const sheet = ss.getSheetByName(sheetName);
        if (sheet) {
          const lastRow = sheet.getLastRow();
          if (lastRow > 1) {
            const data = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
            const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
            
            const formattedData = data.map(row => {
              const obj = {};
              headers.forEach((header, index) => {
                obj[header] = row[index];
              });
              return obj;
            });
            
            // Convert sheet name to lowercase for frontend compatibility
            allData[sheetName.toLowerCase()] = formattedData;
          } else {
            allData[sheetName.toLowerCase()] = [];
          }
        } else {
          allData[sheetName.toLowerCase()] = [];
        }
      } catch(sheetError) {
        console.error('Error reading sheet ' + sheetName + ': ' + sheetError.toString());
        allData[sheetName.toLowerCase()] = [];
      }
    }
    
    return { success: true, data: allData, fromCache: false };
  } catch(error) {
    console.error('Error in readAllSheets: ' + error.toString());
    return { success: false, error: error.toString() };
  }
}

/**
 * Read single sheet data
 */

function findHeaderIndex(headers, headerName) {
  const lowerHeaderName = headerName.toLowerCase();
  for (let i = 0; i < headers.length; i++) {
    if (headers[i] && headers[i].toLowerCase() === lowerHeaderName) {
      return i;
    }
  }
  return -1;
}

/**
 * Authentication - Login User
 */
function loginUser(ss, data) {
  const email = (data.email || "").trim().toLowerCase();
  const password = data.password || "";
  
  if (!email || !password) {
    return { success: false, error: "Email and password are required" };
  }
  
  const usersSheet = ss.getSheetByName('Users');
  if (!usersSheet) {
    return { success: false, error: "Users sheet not found" };
  }
  
  const lastRow = usersSheet.getLastRow();
  if (lastRow <= 1) {
    return { success: false, error: "No users registered" };
  }
  
  const userData = usersSheet.getRange(2, 1, lastRow - 1, usersSheet.getLastColumn()).getValues();
  const headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
  const emailIndex = findHeaderIndex(headers, 'Email');
  const passwordIndex = findHeaderIndex(headers, 'PasswordHash');
  const roleIndex = findHeaderIndex(headers, 'Role');
  const nameIndex = findHeaderIndex(headers, 'FullName');
  if (emailIndex === -1 || passwordIndex === -1 || roleIndex === -1 || nameIndex === -1) {
    return { success: false, error: "Users sheet headers are invalid" };
  }

  const passwordHash = hashPasswordSha256(password);
  
  const user = userData.find(row => {
    const rowEmail = row[emailIndex] ? row[emailIndex].toString().toLowerCase() : '';
    const rowPasswordHash = row[passwordIndex] ? row[passwordIndex].toString() : '';
    return rowEmail === email && rowPasswordHash === passwordHash;
  });
  
  if (!user) {
    return { success: false, error: "Invalid email or password" };
  }
  
  return {
    success: true,
    otpRequired: false,
    user: {
      email: email,
      role: user[roleIndex],
      fullName: user[nameIndex]
    }
  };
}

/**
 * Authentication - Register User
 */
function registerUser(ss, data) {
  const email = (data.email || "").trim().toLowerCase();
  const password = data.password || "";
  const fullName = data.fullName || "";
  const role = data.role || "Staff";
  
  if (!email || !password || !fullName) {
    return { success: false, error: "Email, password, and full name are required" };
  }
  
  const usersSheet = ss.getSheetByName('Users');
  if (!usersSheet) {
    return { success: false, error: "Users sheet not found" };
  }

  const headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
  const emailIndex = findHeaderIndex(headers, 'Email');
  if (emailIndex < 0) return { success: false, error: "Users sheet email column is missing" };

  const lastRow = usersSheet.getLastRow();
  if (lastRow > 1) {
    const userData = usersSheet.getRange(2, 1, lastRow - 1, usersSheet.getLastColumn()).getValues();
    const existingUser = userData.find(row => row[emailIndex] && row[emailIndex].toString().toLowerCase() === email);
    if (existingUser) {
      return { success: false, error: "Email already registered" };
    }
  }

  if (String(role).trim().toLowerCase() === 'admin') {
    return issueAdminRegistrationOtp(ss, {
      email: email,
      passwordHash: hashPasswordSha256(password),
      fullName: fullName,
      role: 'Admin'
    });
  }

  // Create password hash (simple hash for demo - in production use proper hashing)
  const passwordHash = hashPasswordSha256(password);
  
  usersSheet.appendRow([
    Utilities.getUuid(),
    email,
    passwordHash,
    fullName,
    role,
    new Date().toISOString().substring(0, 10),
    new Date().toISOString()
  ]);
  
  return { success: true, message: "Registration successful" };
}

/**
 * Authentication - Verify Admin OTP
 */
function verifyAdminOTP(ss, data) {
  const otp = (data.otp || "").toString().trim();
  const cache = CacheService.getScriptCache();

  const registrationOtp = cache.get(getAdminRegistrationOtpCacheKey());
  if (data.purpose === 'registration' || (!data.purpose && registrationOtp)) {
    return verifyAdminRegistrationOTP(ss, otp);
  }
  
  // Always use super admin email for OTP lookup
  const otpKey = DEFAULT_ADMIN_OTP_EMAIL;
  const cachedOtp = cache.get(getOtpCacheKey(otpKey));
  
  // Get the registered admin email BEFORE removing cache
  const registeredAdminEmail = cache.get(getOtpLoginEmailCacheKey(otpKey)) || otpKey;

  if (!cachedOtp) {
    return { success: false, error: "OTP expired or not requested. Please login again." };
  }
  if (otp !== cachedOtp) {
    return { success: false, error: "Invalid OTP code" };
  }

  // Get user by the registered admin email (not the super admin email)
  const user = getUserByEmail(ss, registeredAdminEmail);
  if (!user || user.role !== 'Admin') {
    return { success: false, error: 'Admin account not found for OTP verification' };
  }
  cache.remove(getOtpCacheKey(otpKey));
  cache.remove(getOtpLoginEmailCacheKey(otpKey));

  return {
    success: true,
    user: {
      email: user.email,
      role: 'Admin',
      fullName: user.fullName || 'System Admin'
    }
  };
}

function getAdminRegistrationOtpCacheKey() {
  return 'oms_admin_registration_otp_v1';
}

function getPendingAdminRegistrationCacheKey() {
  return 'oms_admin_registration_pending_v1';
}

function issueAdminRegistrationOtp(ss, pendingRegistration) {
  const adminOtpEmail = getAdminOtpEmail(ss);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminOtpEmail)) {
    return { success: false, error: 'The designated admin OTP email address is invalid.' };
  }

  const cache = CacheService.getScriptCache();
  const cooldownKey = 'oms_admin_registration_cooldown_' + adminOtpEmail;
  if (cache.get(cooldownKey)) {
    return { success: false, error: 'An Admin verification code was sent recently. Wait one minute before requesting another.' };
  }

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const pending = JSON.stringify({
    email: pendingRegistration.email,
    passwordHash: pendingRegistration.passwordHash,
    fullName: pendingRegistration.fullName,
    role: 'Admin',
    otpEmail: adminOtpEmail
  });
  cache.put(getAdminRegistrationOtpCacheKey(), otp, OTP_CACHE_TTL_SECONDS);
  cache.put(getPendingAdminRegistrationCacheKey(), pending, OTP_CACHE_TTL_SECONDS);
  cache.put(cooldownKey, '1', 60);

  try {
    MailApp.sendEmail({
      to: adminOtpEmail,
      subject: 'Admin Registration Verification Code',
      body: `A new Admin registration was requested for ${pendingRegistration.email} (${pendingRegistration.fullName}).\n\n` +
        `Verification code: ${otp}\nThis code expires in five minutes. If you did not authorize this request, do not share the code.`
    });
  } catch (error) {
    cache.remove(getAdminRegistrationOtpCacheKey());
    cache.remove(getPendingAdminRegistrationCacheKey());
    cache.remove(cooldownKey);
    return { success: false, error: 'Failed to send Admin registration OTP: ' + error.toString() };
  }

  return {
    success: true,
    otpRequired: true,
    otpPurpose: 'registration',
    otpEmail: adminOtpEmail,
    message: 'A verification code was sent to the designated admin email. The account will be created after verification.'
  };
}

function verifyAdminRegistrationOTP(ss, otp) {
  const cache = CacheService.getScriptCache();
  const otpKey = getAdminRegistrationOtpCacheKey();
  const pendingKey = getPendingAdminRegistrationCacheKey();
  const storedOtp = cache.get(otpKey);
  const pendingJson = cache.get(pendingKey);

  if (!otp) return { success: false, error: 'Verification code is required.' };
  if (!storedOtp || !pendingJson) {
    return { success: false, error: 'Admin registration code expired. Submit the registration form again.' };
  }
  if (otp !== storedOtp) return { success: false, error: 'Invalid verification code.' };

  let pending;
  try {
    pending = JSON.parse(pendingJson);
  } catch (error) {
    cache.remove(otpKey);
    cache.remove(pendingKey);
    return { success: false, error: 'Pending Admin registration is invalid. Submit the form again.' };
  }

  const usersSheet = ss.getSheetByName('Users');
  if (!usersSheet) return { success: false, error: 'Users sheet is missing. Run database setup and retry.' };
  const headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
  const emailIndex = findHeaderIndex(headers, 'Email');
  const lastRow = usersSheet.getLastRow();
  if (emailIndex < 0) return { success: false, error: 'Users sheet email column is missing.' };
  if (lastRow > 1) {
    const userRows = usersSheet.getRange(2, 1, lastRow - 1, usersSheet.getLastColumn()).getValues();
    if (userRows.some(row => String(row[emailIndex] || '').trim().toLowerCase() === pending.email)) {
      cache.remove(otpKey);
      cache.remove(pendingKey);
      return { success: false, error: 'Email already registered. Please sign in.' };
    }
  }

  const now = new Date().toISOString();
  const row = headers.map(header => {
    const key = String(header).toLowerCase();
    if (key === 'id') return Utilities.getUuid();
    if (key === 'email') return pending.email;
    if (key === 'passwordhash') return pending.passwordHash;
    if (key === 'fullname') return pending.fullName;
    if (key === 'role') return 'Admin';
    if (key === 'createddate') return now.substring(0, 10);
    if (key === 'lastmodified') return now;
    return '';
  });
  usersSheet.appendRow(row);

  cache.remove(otpKey);
  cache.remove(pendingKey);
  clearCache();

  try {
    MailApp.sendEmail({
      to: pending.email,
      subject: 'Admin Registration Confirmed',
      body: `Hello ${pending.fullName},\n\nYour Admin account registration has been verified and completed.`
    });
  } catch (error) {
    console.warn('Could not send Admin registration confirmation email:', error);
  }

  return {
    success: true,
    registrationComplete: true,
    user: { email: pending.email, role: 'Admin', fullName: pending.fullName }
  };
}

/**
 * Read single sheet data
 */
function readOneSheet(ss, sheetName) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    return { success: false, error: 'Sheet not found: ' + sheetName };
  }
  
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { success: true, data: [] };
  }
  
  const data = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  
const formattedData = data.map(row => {
    const obj = {};
    headers.forEach((header, index) => {
      obj[header] = row[index];
    });
    return obj;
  });
  
  return { success: true, data: formattedData };
}

/**
 * Run database setup - create all required sheets
 */
function runSetup(ss) {
  ss = resolveDatabaseSpreadsheet(ss);
  const sheets = [
    {
      name: 'Children',
      headers: ['ID', 'FullName', 'DateOfBirth', 'Gender', 'AdmissionDate', 'Status', 'RoomID', 'BedNumber', 'GuardianName', 'GuardianContact', 'MedicalNotes', 'PortraitUrl', 'SleepingInSchool', 'SchoolStatus', 'LastModified']
    },
    {
      name: 'Rooms',
      headers: ['ID', 'RoomNumber', 'Capacity', 'CurrentOccupancy', 'RoomType', 'Floor', 'Supervisor', 'Notes', 'LastModified']
    },
    {
      name: 'Food_Inventory',
      headers: ['ID', 'ItemName', 'Category', 'Quantity', 'Unit', 'ExpiryDate', 'Supplier', 'CostPerUnit', 'LastModified']
    },
    {
      name: 'Daily_Meals',
      headers: ['ID', 'Date', 'MealType', 'MenuItems', 'PreparedBy', 'ServedCount', 'Notes', 'LastModified']
    },
    {
      name: 'School_Enrollment',
      headers: ['ID', 'ChildID', 'SchoolName', 'Grade', 'EnrollmentDate', 'Status', 'FeesPaid', 'LastModified']
    },
    {
      name: 'School_Fees',
      headers: ['ID', 'ChildID', 'Term', 'Amount', 'DueDate', 'PaymentDate', 'PaymentMethod', 'Status', 'LastModified']
    },
    {
      name: 'Academic_Reports',
      headers: ['ID', 'ChildID', 'Term', 'Subject', 'Grade', 'Comments', 'ReportDate', 'LastModified']
    },
    {
      name: 'Medical_Records',
      headers: ['ChildID', 'BloodType', 'Allergies', 'ChronicConditions', 'VaccinationsJson', 'DoctorVisitsJson', 'DispensedMedsJson', 'LastModified']
    },
    {
      name: 'Finances',
      headers: ['ID', 'TransactionDate', 'Category', 'Description', 'Amount', 'Type', 'Reference', 'LastModified']
    },
    {
      name: 'Budget_Proposals',
      headers: ['id', 'category', 'amount', 'spent', 'period', 'notes', 'updatedAt']
    },
    {
      name: 'Donations',
      headers: ['ID', 'DonorName', 'DonorEmail', 'Amount', 'DonationDate', 'Type', 'Notes', 'LastModified']
    },
    {
      name: 'App_Settings',
      headers: ['ID', 'SettingKey', 'SettingValue', 'DisplayCurrency', 'ExchangeRates', 'LastModified']
    },
    {
      name: 'Users',
      headers: ['ID', 'Email', 'PasswordHash', 'FullName', 'Role', 'CreatedDate', 'LastModified']
    }
  ];
  
  const created = [];
  let existingCount = 0;
  
  for (const sheetConfig of sheets) {
    let sheet = ss.getSheetByName(sheetConfig.name);
    if (!sheet) {
      sheet = ss.insertSheet(sheetConfig.name);
      sheet.getRange(1, 1, 1, sheetConfig.headers.length).setValues([sheetConfig.headers]);
      sheet.getRange(1, 1, 1, sheetConfig.headers.length)
        .setFontWeight('bold')
        .setBackground('#4285F4')
        .setFontColor('#FFFFFF')
        .setHorizontalAlignment('center');
      created.push(sheetConfig.name);
    } else {
      existingCount++;
    }
  }

  ensureDefaultAdminUser(ss.getSheetByName('Users'));
  
  ensureDefaultAdminOtpSetting(ss);
  clearCache();
  
  return {
    success: true,
    message: 'Database setup completed',
    totalSheets: sheets.length,
    created: created,
    existing: existingCount
  };
}

function ensureDefaultAdminUser(usersSheet) {
  const headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
  const emailIndex = findHeaderIndex(headers, 'Email');
  const passwordIndex = findHeaderIndex(headers, 'PasswordHash');
  const roleIndex = findHeaderIndex(headers, 'Role');
  const nameIndex = findHeaderIndex(headers, 'FullName');
  const createdIndex = findHeaderIndex(headers, 'CreatedDate');

  if ([emailIndex, passwordIndex, roleIndex, nameIndex].some(index => index < 0)) {
    throw new Error('Users sheet headers are invalid. Run Database Auto-Setup on the target spreadsheet.');
  }

  const lastRow = usersSheet.getLastRow();
  if (lastRow > 1) {
    const userRows = usersSheet.getRange(2, 1, lastRow - 1, usersSheet.getLastColumn()).getValues();
    const adminExists = userRows.some(row =>
      String(row[emailIndex] || '').trim().toLowerCase() === DEFAULT_ADMIN_OTP_EMAIL
    );
    if (adminExists) return;
  }

  const now = new Date().toISOString();
  const adminRow = headers.map((header, index) => {
    const normalizedHeader = String(header).toLowerCase();
    if (index === emailIndex) return DEFAULT_ADMIN_OTP_EMAIL;
    if (index === passwordIndex) return hashPasswordSha256('admin123');
    if (index === roleIndex) return 'Admin';
    if (index === nameIndex) return 'System Admin';
    if (index === createdIndex) return now.substring(0, 10);
    if (normalizedHeader === 'id') return Utilities.getUuid();
    if (normalizedHeader === 'lastmodified') return now;
    return '';
  });
  usersSheet.appendRow(adminRow);
}

/**
 * READ OPERATIONS
 */

/**
 * Read all data with caching
 */
function readAllData(sheet) {
  const cache = CacheService.getScriptCache();
  const cacheKey = 'all_data';
  let cached = cache.get(cacheKey);
  
  if (cached) {
    return { success: true, data: JSON.parse(cached), fromCache: true };
  }
  
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { success: true, data: [], fromCache: false };
  }
  
  const data = sheet.getRange(2, 1, lastRow - 1, 10).getValues();
  const formattedData = data.map((row, index) => ({
    id: row[0],
    name: row[1],
    age: row[2],
    gender: row[3],
    admissionDate: row[4],
    status: row[5],
    guardian: row[6],
    contact: row[7],
    notes: row[8],
    lastModified: row[9],
    rowIndex: index + 2
  }));
  
  cache.put(cacheKey, JSON.stringify(formattedData), CACHE_DURATION);
  return { success: true, data: formattedData, fromCache: false };
}

/**
 * Read by ID
 */
function readById(sheet, id) {
  const data = readAllData(sheet);
  if (!data.success) return data;
  
  const row = data.data.find(r => r.id == id);
  return { success: true, data: row || null };
}

/**
 * Read by range
 */
function readByRange(sheet, startRow, endRow) {
  const lastRow = sheet.getLastRow();
  const actualEndRow = Math.min(endRow, lastRow);
  
  if (startRow > lastRow) {
    return { success: true, data: [] };
  }
  
  const data = sheet.getRange(startRow, 1, actualEndRow - startRow + 1, 10).getValues();
  const formattedData = data.map((row, index) => ({
    id: row[0],
    name: row[1],
    age: row[2],
    gender: row[3],
    admissionDate: row[4],
    status: row[5],
    guardian: row[6],
    contact: row[7],
    notes: row[8],
    lastModified: row[9],
    rowIndex: startRow + index
  }));
  
  return { success: true, data: formattedData };
}

/**
 * CREATE OPERATIONS
 */

/**
 * Create single row
 */
function createData(sheet, rowData) {
  const lastRow = sheet.getLastRow();
  const newId = generateId();
  const timestamp = new Date().toISOString();
  
  const newRow = [
    newId,
    rowData.name || '',
    rowData.age || '',
    rowData.gender || '',
    rowData.admissionDate || '',
    rowData.status || 'Active',
    rowData.guardian || '',
    rowData.contact || '',
    rowData.notes || '',
    timestamp
  ];
  
  sheet.appendRow(newRow);
  clearCache();
  
  return { 
    success: true, 
    id: newId, 
    rowIndex: lastRow + 1,
    lastModified: timestamp 
  };
}

/**
 * Batch create multiple rows
 */
function batchCreate(sheet, rows) {
  const lastRow = sheet.getLastRow();
  const timestamp = new Date().toISOString();
  const newRows = [];
  const results = [];
  
  for (let i = 0; i < rows.length; i++) {
    const newId = generateId();
    newRows.push([
      newId,
      rows[i].name || '',
      rows[i].age || '',
      rows[i].gender || '',
      rows[i].admissionDate || '',
      rows[i].status || 'Active',
      rows[i].guardian || '',
      rows[i].contact || '',
      rows[i].notes || '',
      timestamp
    ]);
    results.push({ id: newId, tempId: rows[i].tempId });
  }
  
  if (newRows.length > 0) {
    sheet.getRange(lastRow + 1, 1, newRows.length, 10).setValues(newRows);
    clearCache();
  }
  
  return { success: true, results: results };
}

/**
 * UPDATE OPERATIONS
 */

/**
 * Update single row by ID
 */
function updateData(sheet, rowId, rowData) {
  const data = readAllData(sheet);
  if (!data.success) return data;
  
  const rowIndex = data.data.findIndex(r => r.id == rowId);
  if (rowIndex === -1) {
    return { success: false, error: 'Row not found' };
  }
  
  const actualRowIndex = data.data[rowIndex].rowIndex;
  const timestamp = new Date().toISOString();
  
  const updatedRow = [
    rowId,
    rowData.name !== undefined ? rowData.name : data.data[rowIndex].name,
    rowData.age !== undefined ? rowData.age : data.data[rowIndex].age,
    rowData.gender !== undefined ? rowData.gender : data.data[rowIndex].gender,
    rowData.admissionDate !== undefined ? rowData.admissionDate : data.data[rowIndex].admissionDate,
    rowData.status !== undefined ? rowData.status : data.data[rowIndex].status,
    rowData.guardian !== undefined ? rowData.guardian : data.data[rowIndex].guardian,
    rowData.contact !== undefined ? rowData.contact : data.data[rowIndex].contact,
    rowData.notes !== undefined ? rowData.notes : data.data[rowIndex].notes,
    timestamp
  ];
  
  sheet.getRange(actualRowIndex, 1, 1, 10).setValues([updatedRow]);
  clearCache();
  
  return { success: true, rowIndex: actualRowIndex, lastModified: timestamp };
}

/**
 * Batch update multiple rows
 */
function batchUpdate(sheet, updates) {
  const data = readAllData(sheet);
  if (!data.success) return data;
  
  const rowsToUpdate = [];
  const results = [];
  
  for (const update of updates) {
    const rowIndex = data.data.findIndex(r => r.id == update.rowId);
    if (rowIndex === -1) {
      results.push({ success: false, rowId: update.rowId, error: 'Not found' });
      continue;
    }
    
    const actualRowIndex = data.data[rowIndex].rowIndex;
    const timestamp = new Date().toISOString();
    
    rowsToUpdate.push({
      rowIndex: actualRowIndex,
      values: [
        update.rowId,
        update.rowData.name !== undefined ? update.rowData.name : data.data[rowIndex].name,
        update.rowData.age !== undefined ? update.rowData.age : data.data[rowIndex].age,
        update.rowData.gender !== undefined ? update.rowData.gender : data.data[rowIndex].gender,
        update.rowData.admissionDate !== undefined ? update.rowData.admissionDate : data.data[rowIndex].admissionDate,
        update.rowData.status !== undefined ? update.rowData.status : data.data[rowIndex].status,
        update.rowData.guardian !== undefined ? update.rowData.guardian : data.data[rowIndex].guardian,
        update.rowData.contact !== undefined ? update.rowData.contact : data.data[rowIndex].contact,
        update.rowData.notes !== undefined ? update.rowData.notes : data.data[rowIndex].notes,
        timestamp
      ]
    });
    
    results.push({ success: true, rowId: update.rowId, lastModified: timestamp });
  }
  
  // Batch update all rows
  for (const row of rowsToUpdate) {
    sheet.getRange(row.rowIndex, 1, 1, 10).setValues([row.values]);
  }
  
  clearCache();
  return { success: true, results: results };
}

/**
 * DELETE OPERATIONS
 */

/**
 * Delete single row by ID
 */
function deleteData(sheet, rowId) {
  const data = readAllData(sheet);
  if (!data.success) return data;
  
  const rowIndex = data.data.findIndex(r => r.id == rowId);
  if (rowIndex === -1) {
    return { success: false, error: 'Row not found' };
  }
  
  const actualRowIndex = data.data[rowIndex].rowIndex;
  sheet.deleteRow(actualRowIndex);
  clearCache();
  
  return { success: true, deletedRowIndex: actualRowIndex };
}

/**
 * Batch delete multiple rows
 */
function batchDelete(sheet, rowIds) {
  const data = readAllData(sheet);
  if (!data.success) return data;
  
  // Sort by rowIndex descending to avoid index shifting issues
  const rowsToDelete = rowIds.map(id => {
    const rowIndex = data.data.findIndex(r => r.id == id);
    return rowIndex === -1 ? null : data.data[rowIndex].rowIndex;
  }).filter(r => r !== null).sort((a, b) => b - a);
  
  for (const rowIndex of rowsToDelete) {
    sheet.deleteRow(rowIndex);
  }
  
  clearCache();
  return { success: true, deletedCount: rowsToDelete.length };
}

/**
 * SYNC OPERATIONS
 */

/**
 * Sync data with frontend - optimized for speed
 */
function syncData(sheet, clientData, lastSyncTime) {
  const serverData = readAllData(sheet);
  if (!serverData.success) return serverData;
  
  const syncTime = new Date().toISOString();
  const changes = [];
  const deletions = [];
  
  // Find new/modified records on server
  for (const row of serverData.data) {
    const clientRow = clientData.find(c => c.id == row.id);
    if (!clientRow) {
      // New record on server
      changes.push({ type: 'create', data: row });
    } else if (new Date(row.lastModified) > new Date(clientRow.lastModified)) {
      // Modified on server
      changes.push({ type: 'update', data: row });
    }
  }
  
  // Find deletions (records on client but not on server)
  for (const clientRow of clientData) {
    const serverRow = serverData.data.find(s => s.id == clientRow.id);
    if (!serverRow) {
      deletions.push(clientRow.id);
    }
  }
  
  return {
    success: true,
    syncTime: syncTime,
    changes: changes,
    deletions: deletions,
    serverCount: serverData.data.length
  };
}

/**
 * UTILITY FUNCTIONS
 */

function normalizeKeyName(keyName) {
  if (!keyName) return '';
  return keyName.charAt(0).toUpperCase() + keyName.slice(1);
}

function getValueByKeyVariants(obj, keyName) {
  if (!obj || !keyName) return undefined;
  const variants = [
    keyName,
    normalizeKeyName(keyName),
    keyName.toLowerCase(),
    keyName.toUpperCase()
  ];
  for (const key of variants) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== '' && obj[key] !== undefined && obj[key] !== null) {
      return obj[key];
    }
  }
  return undefined;
}

function hashPasswordSha256(password) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, password)
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

function getAppSettingsMap(ss) {
  const settings = {};
  const settingsSheet = ss.getSheetByName('App_Settings');
  if (!settingsSheet) return settings;
  const lastRow = settingsSheet.getLastRow();
  if (lastRow <= 1) return settings;

  const values = settingsSheet.getRange(2, 1, lastRow - 1, settingsSheet.getLastColumn()).getValues();
  const headers = settingsSheet.getRange(1, 1, 1, settingsSheet.getLastColumn()).getValues()[0];
  const columnPairs = [
    [findHeaderIndex(headers, 'SettingKey'), findHeaderIndex(headers, 'SettingValue')],
    [findHeaderIndex(headers, 'key'), findHeaderIndex(headers, 'value')]
  ].filter(pair => pair[0] !== -1 && pair[1] !== -1);
  if (!columnPairs.length) return settings;

  values.forEach(row => {
    columnPairs.forEach(([keyIndex, valueIndex]) => {
      const key = row[keyIndex];
      const value = row[valueIndex];
      if (key !== undefined && key !== null && key !== '') {
        settings[key.toString()] = value !== undefined && value !== null ? value.toString() : '';
      }
    });
  });
  return settings;
}

function getAdminOtpEmail(ss) {
  const settings = getAppSettingsMap(ss);
  const configured = settings.admin_otp_email || settings.ADMIN_OTP_EMAIL || DEFAULT_ADMIN_OTP_EMAIL;
  return configured.toString().trim().toLowerCase();
}

function getOtpCacheKey(adminOtpEmail) {
  return 'oms_admin_otp_' + adminOtpEmail;
}

function getOtpLoginEmailCacheKey(adminOtpEmail) {
  return 'oms_admin_otp_login_' + adminOtpEmail;
}

function issueAndSendAdminOtp(adminOtpEmail, loginEmail) {
  try {
    const otp = (Math.floor(100000 + Math.random() * 900000)).toString();
    const cache = CacheService.getScriptCache();
    cache.put(getOtpCacheKey(adminOtpEmail), otp, OTP_CACHE_TTL_SECONDS);
    cache.put(getOtpLoginEmailCacheKey(adminOtpEmail), loginEmail, OTP_CACHE_TTL_SECONDS);

    const subject = 'OrphanCare Admin OTP Code';
    const body = 'Your one-time admin verification code is: ' + otp + '\n\n'
      + 'This code expires in 5 minutes.\n'
      + 'If you did not request this login, ignore this email.';
    MailApp.sendEmail(adminOtpEmail, subject, body);
    return { success: true };
  } catch (err) {
    return { success: false, error: 'Failed to send OTP email: ' + err.toString() };
  }
}

function getUserByEmail(ss, email) {
  const usersSheet = ss.getSheetByName('Users');
  if (!usersSheet) return null;
  const lastRow = usersSheet.getLastRow();
  if (lastRow <= 1) return null;
  const values = usersSheet.getRange(2, 1, lastRow - 1, usersSheet.getLastColumn()).getValues();
  const headers = usersSheet.getRange(1, 1, 1, usersSheet.getLastColumn()).getValues()[0];
  const emailIndex = findHeaderIndex(headers, 'Email');
  const roleIndex = findHeaderIndex(headers, 'Role');
  const nameIndex = findHeaderIndex(headers, 'FullName');
  if (emailIndex === -1 || roleIndex === -1 || nameIndex === -1) return null;

  for (let i = 0; i < values.length; i++) {
    const rowEmail = values[i][emailIndex] ? values[i][emailIndex].toString().toLowerCase() : '';
    if (rowEmail === email.toString().toLowerCase()) {
      return {
        email: rowEmail,
        role: values[i][roleIndex] ? values[i][roleIndex].toString() : 'Staff',
        fullName: values[i][nameIndex] ? values[i][nameIndex].toString() : rowEmail
      };
    }
  }
  return null;
}

function ensureDefaultAdminOtpSetting(ss) {
  const settingsSheet = ss.getSheetByName('App_Settings');
  if (!settingsSheet) return;
  const lastRow = settingsSheet.getLastRow();
  if (lastRow <= 1) {
    settingsSheet.appendRow(['admin_otp_email', 'admin_otp_email', DEFAULT_ADMIN_OTP_EMAIL, '', '', new Date().toISOString()]);
    return;
  }
  const values = settingsSheet.getRange(2, 1, lastRow - 1, settingsSheet.getLastColumn()).getValues();
  const headers = settingsSheet.getRange(1, 1, 1, settingsSheet.getLastColumn()).getValues()[0];
  const idIndex = findHeaderIndex(headers, 'ID');
  const keyIndex = findHeaderIndex(headers, 'SettingKey');
  const valueIndex = findHeaderIndex(headers, 'SettingValue');
  if (idIndex === -1 || keyIndex === -1 || valueIndex === -1) return;

  const existing = values.some(row => {
    const id = row[idIndex] ? row[idIndex].toString() : '';
    const key = row[keyIndex] ? row[keyIndex].toString() : '';
    return id === 'admin_otp_email' || key === 'admin_otp_email';
  });
  if (!existing) {
    settingsSheet.appendRow(['admin_otp_email', 'admin_otp_email', DEFAULT_ADMIN_OTP_EMAIL, '', '', new Date().toISOString()]);
  }
}

/**
 * Generate unique ID
 */
function generateId() {
  return Utilities.getUuid();
}

/**
 * Clear cache
 */
function clearCache() {
  const cache = CacheService.getScriptCache();
  cache.remove('all_data');
}

/**
 * Format JSON response with CORS headers
 */
function jsonResponse(data) {
  const output = ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
  return output;
}

/**
 * Get deployment URL for frontend
 */
function getScriptUrl() {
  return ScriptApp.getService().getUrl();
}

/**
 * Set up triggers (optional for automated tasks)
 */
function setupTriggers() {
  // Clear cache every hour
  ScriptApp.newTrigger('clearCache')
    .timeBased()
    .everyHours(1)
    .create();
}
