/**
 * ORPHANAGE MANAGEMENT SYSTEM - CLIENT ENGINE
 * Handles app state, UI rendering, Google Sheets integration, and offline-mock fallback.
 */

// Global App State
let state = {
   currentUser: null,
   activeTab: 'dashboard',
   activeFoodSubTab: 'meals',
   activeDocumentsFilter: 'all',
   pendingDocumentDataUrl: '',
   activeSchoolSubTab: 'enrollment',
   activeMedicalSubTab: 'profiles',
   activeFinanceSubTab: 'ledger',
   googleSheetsUrl: '',
   backendSetupPromise: null,
   dbConnected: false,
   charts: {},
   pendingAdminRegistration: false,
   pendingChildPortraitDataUrl: '',
   budgetProposalSheetAvailable: false,
   adminOtpEmail: 'theesquire2020@gmail.com',
   currentReportCardId: null,
   budgetAllocations: [],
   printProfile: {
    logo: '❤',
    name: 'OrphanCare Children Home',
    address: 'Kasarani, Nairobi, Kenya',
    phone: '+254 700 123 456',
    email: 'admin@orphancare.local',
    registrationNumber: '',
    details: '',
    footerMessage: ''
  },
  
  // Currency system - KES as default
  baseCurrency: 'KES',
  displayCurrency: 'KES',
  exchangeRates: {
    'KES': 1,
    'USD': 0.0078,
    'EUR': 0.0072,
    'GBP': 0.0062,
    'CHF': 0.0066,
    'GIP': 0.0062,
    'KYD': 0.0065,
    'CAD': 0.0111,
    'AUD': 0.0119,
    'UGX': 29.5,
    'TZS': 19.8
  },
  exchangeRateUpdatedAt: null,
  exchangeRateFetchedAt: 0,
  exchangeRateRefreshTimer: null,
  exchangeRateLoading: false,
  
  // Session management
  sessionStartTime: null,
  sessionTimeout: 30 * 60 * 1000, // 30 minutes
  sessionTimer: null,
  
  // Database store (Holds lists of records)
  db: {
    children: [],
    rooms: [],
    food_inventory: [],
    daily_meals: [],
    school_enrollment: [],
    school_fees: [],
    academic_reports: [],
    medical_records: [],
    finances: [],
    donations: [],
    budget_proposals: [],
    app_settings: [],
    users: [],
    documents: []
  }
};

const DEFAULT_GOOGLE_SHEETS_URL = 'https://script.google.com/macros/s/AKfycbw1ylUVZ9AKOAnf9sRkvp-riHSWbxyaWSmWN_BLJz7KNEeDk9bZZ2PkBAt-mYJh7Qed/exec';
const DEFAULT_ADMIN_OTP_EMAIL = 'theesquire2020@gmail.com';
const DEFAULT_PRINT_PROFILE = {
  name: 'OrphanCare Children Home',
  address: 'Kasarani, Nairobi, Kenya',
  logo: '❤',
  phone: '+254 700 123 456',
  email: 'admin@orphancare.local',
  registrationNumber: '',
  details: '',
  footerMessage: ''
};

const DB_CACHE_KEY = 'oms_db_cache_v1';
const DB_CACHE_TTL_MS = 5 * 60 * 1000;
const BACKEND_SETUP_URL_KEY = 'oms_backend_setup_url_v1';
const EXCHANGE_RATE_API_URL = 'https://open.er-api.com/v6/latest/KES';
const EXCHANGE_RATE_CACHE_KEY = 'oms_exchange_rates_cache_v1';
const EXCHANGE_RATE_REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000;
const EXCHANGE_RATE_REQUEST_TIMEOUT_MS = 12000;
const ROYAL_PINK = '#e75480';
const EMPTY_DB = {
  children: [],
  rooms: [],
  food_inventory: [],
  daily_meals: [],
  school_enrollment: [],
  school_fees: [],
  academic_reports: [],
  medical_records: [],
  finances: [],
  donations: [],
  budget_proposals: [],
  app_settings: [],
  users: [],
  documents: []
};

function isMobileViewport() {
  return window.matchMedia('(max-width: 768px)').matches;
}

function saveDbCache(db) {
  try {
    localStorage.setItem(DB_CACHE_KEY, JSON.stringify({ ts: Date.now(), db }));
  } catch (_) { /* quota */ }
}

function loadDbCache() {
  try {
    const raw = localStorage.getItem(DB_CACHE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed.db || Date.now() - parsed.ts > DB_CACHE_TTL_MS) return false;
    state.db = parsed.db;
    state.budgetProposalSheetAvailable = Object.prototype.hasOwnProperty.call(parsed.db, 'budget_proposals');
    return true;
  } catch (_) {
    return false;
  }
}

function applyCloudDbPayload(data) {
  state.db = { ...EMPTY_DB };
  state.budgetProposalSheetAvailable = Object.keys(data).some(sheetName => sheetName.toLowerCase() === 'budget_proposals');
  for (const sheetName in data) {
    const frontendKey = getFrontendSheetKey(sheetName);
    state.db[frontendKey] = normalizeData(frontendKey, data[sheetName]);
  }
  state._dbLoadedAt = Date.now();
  saveDbCache(state.db);
}

function normalizeBudgetProposal(proposal, index = 0) {
  const category = String(proposal.category || proposal.Category || '').trim();
  const period = normalizeBudgetPeriod(proposal.period || proposal.Period || '');
  const amount = Number(proposal.amount ?? proposal.Amount ?? proposal.proposedAmount ?? 0);
  const spent = Number(proposal.spent ?? proposal.Spent ?? proposal.amountSpent ?? 0);
  const legacyId = `budget_${period.replace(/[^0-9A-Za-z_-]/g, '')}_${index}`;
  return {
    id: String(proposal.id || proposal.ID || legacyId),
    category,
    amount: Number.isFinite(amount) ? amount : 0,
    spent: Number.isFinite(spent) ? spent : 0,
    period,
    notes: String(proposal.notes || proposal.Notes || proposal.purpose || ''),
    updatedAt: String(proposal.updatedAt || proposal.UpdatedAt || '')
  };
}

function normalizeBudgetPeriod(value) {
  const period = String(value || '').trim();
  const yearMonth = period.match(/^(\d{4})[-/](\d{1,2})/);
  if (yearMonth) {
    const month = Number(yearMonth[2]);
    if (month >= 1 && month <= 12) return `${yearMonth[1]}-${String(month).padStart(2, '0')}`;
  }

  const parsedDate = new Date(period);
  if (period && !Number.isNaN(parsedDate.getTime())) {
    return `${parsedDate.getFullYear()}-${String(parsedDate.getMonth() + 1).padStart(2, '0')}`;
  }
  return period;
}

function getFeeBalance(fee) {
  const balance = parseFloat(fee.balance ?? fee.Balance);
  if (!isNaN(balance)) return Math.max(0, balance);
  const due = parseFloat(fee.amountDue ?? fee.AmountDue ?? 0);
  const paid = parseFloat(fee.amountPaid ?? fee.AmountPaid ?? 0);
  return Math.max(0, due - paid);
}

// Sheet name mapping: Backend sheet name → Frontend state.db key
const SHEET_NAME_MAP = {
  'Users': 'users',
  'Children': 'children',
  'Rooms': 'rooms',
  'Food_Inventory': 'food_inventory',
  'Daily_Meals': 'daily_meals',
  'School_Enrollment': 'school_enrollment',
  'School_Fees': 'school_fees',
  'Academic_Reports': 'academic_reports',
  'Medical_Records': 'medical_records',
  'Finances': 'finances',
  'Budget_Proposals': 'budget_proposals',
  'Donations': 'donations',
  'App_Settings': 'app_settings',
  'Documents': 'documents'
};

function getFrontendSheetKey(backendSheetName) {
  return SHEET_NAME_MAP[backendSheetName] || backendSheetName.toLowerCase();
}

function getBackendSheetName(frontendSheetKey) {
  for (const [backend, frontend] of Object.entries(SHEET_NAME_MAP)) {
    if (frontend === frontendSheetKey) return backend;
  }
  return frontendSheetKey.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()).replace(/ /g, '_');
}

function updateAllLogos() {
  const logoValue = (state.printProfile.logo || DEFAULT_PRINT_PROFILE.logo || '❤').toString();
  const nameValue = (state.printProfile.name || DEFAULT_PRINT_PROFILE.name || 'OrphanCare').toString();
  
  // Update browser window title
  document.title = `${nameValue} - Premium Orphanage Management System`;

  // Update startup loader logo
  const loaderLogo = document.querySelector('.loader-logo');
  if (loaderLogo) {
    if (logoValue.startsWith('http://') || logoValue.startsWith('https://')) {
      loaderLogo.innerHTML = `<img src="${logoValue}" alt="Logo" style="width: 80px; height:80px; object-fit:contain;">`;
    } else {
      loaderLogo.innerHTML = logoValue;
    }
  }
  
  // Update startup loader text
  const loaderText = document.querySelector('.loader-text');
  if (loaderText) {
    loaderText.innerText = `Loading ${nameValue}...`;
  }
  
  // Update login form logo
  const loginLogo = document.querySelector('#login-overlay .logo-icon');
  if (loginLogo) {
    if (logoValue.startsWith('http://') || logoValue.startsWith('https://')) {
      loginLogo.innerHTML = `<img src="${logoValue}" alt="Logo" style="width: 60px; height:60px; object-fit:contain;">`;
    } else {
      loginLogo.innerHTML = logoValue;
    }
  }

  // Update login form title
  const loginTitle = document.querySelector('#login-overlay .login-header h2');
  if (loginTitle) {
    loginTitle.innerText = `${nameValue} Cloud`;
  }
  
  // Update sidebar logo
  const sidebarLogo = document.getElementById('sidebar-logo-icon');
  if (sidebarLogo) {
    if (logoValue.startsWith('http://') || logoValue.startsWith('https://')) {
      sidebarLogo.innerHTML = `<img src="${logoValue}" alt="Logo" style="width: 40px; height:40px; object-fit:contain;">`;
    } else {
      sidebarLogo.innerHTML = logoValue;
    }
  }
  
  // Update sidebar name
  const sidebarName = document.getElementById('sidebar-logo-name');
  if (sidebarName) {
    sidebarName.innerText = nameValue;
  }

  if (typeof window.updatePwaBranding === 'function') {
    window.updatePwaBranding(state.printProfile);
  }
}

function getCurrentPrintProfile() {
  const logoValue = (state.printProfile.logo || DEFAULT_PRINT_PROFILE.logo || '❤').toString();
  let logoHtml;
  if (logoValue.startsWith('http://') || logoValue.startsWith('https://')) {
    logoHtml = `<img src="${logoValue}" alt="Logo" style="max-width: 120px; max-height: 100px;">`;
  } else {
    logoHtml = `<span style="font-size: 48px;">${logoValue}</span>`;
  }
  
  return {
    logo: logoValue,
    logoHtml: logoHtml,
    name: (state.printProfile.name || DEFAULT_PRINT_PROFILE.name || 'Orphanage').toString(),
    address: (state.printProfile.address || DEFAULT_PRINT_PROFILE.address || '').toString(),
    phone: (state.printProfile.phone || DEFAULT_PRINT_PROFILE.phone || '').toString(),
    email: (state.printProfile.email || DEFAULT_PRINT_PROFILE.email || '').toString(),
    registrationNumber: (state.printProfile.registrationNumber || '').toString(),
    details: (state.printProfile.details || '').toString(),
    footerMessage: (state.printProfile.footerMessage || '').toString()
  };
}

function setPrintProfileInputs(profile) {
  const p = profile || getCurrentPrintProfile();
  const logoInput = document.getElementById('settings-print-logo');
  const nameInput = document.getElementById('settings-print-name');
  const addressInput = document.getElementById('settings-print-address');
  const phoneInput = document.getElementById('settings-print-phone');
  const emailInput = document.getElementById('settings-print-email');
  const registrationInput = document.getElementById('settings-print-registration');
  const detailsInput = document.getElementById('settings-print-details');
  const footerInput = document.getElementById('settings-print-footer');

  if (logoInput) logoInput.value = p.logo;
  if (nameInput) nameInput.value = p.name;
  if (addressInput) addressInput.value = p.address;
  if (phoneInput) phoneInput.value = p.phone;
  if (emailInput) emailInput.value = p.email;
  if (registrationInput) registrationInput.value = p.registrationNumber || '';
  if (detailsInput) detailsInput.value = p.details || '';
  if (footerInput) footerInput.value = p.footerMessage || '';
}

function getPrintFooterHtml() {
  const profile = getCurrentPrintProfile();
  const details = [
    profile.registrationNumber ? `Registration No: ${profile.registrationNumber}` : '',
    profile.details
  ].filter(Boolean).join('\n');
  const footerMessage = profile.footerMessage || `${profile.name} · Confidential document`;
  return `<footer class="print-footer">
    ${details ? `<div>${escapeHtml(details).replace(/\r?\n/g, '<br>')}</div>` : ''}
    <div>${escapeHtml([profile.address, profile.phone, profile.email].filter(Boolean).join(' · '))}</div>
    <div>${escapeHtml(footerMessage)}</div>
  </footer>`;
}

// --- CURRENCY CONVERSION FUNCTIONS ---
function formatCurrency(amount, targetCurrency = null) {
  const numericAmount = parseFloat(amount) || 0;
  const currency = targetCurrency || state.displayCurrency;
  const rate = Number(state.exchangeRates[currency]);
  if (!Number.isFinite(rate) || rate <= 0) {
    return `KES ${new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(numericAmount)}`;
  }
  const convertedAmount = numericAmount * rate;
  try {
    const currencyLocales = {
      KES: 'en-KE',
      USD: 'en-US',
      GBP: 'en-GB',
      GIP: 'en-GI',
      EUR: 'en-IE',
      CHF: 'de-CH',
      KYD: 'en-KY'
    };
    return new Intl.NumberFormat(currencyLocales[currency] || 'en', {
      style: 'currency',
      currency,
      currencyDisplay: 'symbol'
    }).format(convertedAmount);
  } catch (error) {
    return `${currency} ${convertedAmount.toFixed(2)}`;
  }
}

function convertCurrency(amount, fromCurrency, toCurrency) {
  const numericAmount = parseFloat(amount) || 0;
  const fromRate = state.exchangeRates[fromCurrency] || 1;
  const toRate = state.exchangeRates[toCurrency] || 1;
  const inBase = numericAmount / fromRate;
  return (inBase * toRate).toFixed(2);
}

function updateExchangeRate(currency, rate) {
  const parsedRate = Number(rate);
  if (!/^[A-Z]{3}$/.test(currency) || !Number.isFinite(parsedRate) || parsedRate <= 0) {
    throw new Error(`Invalid exchange rate for ${currency}.`);
  }
  state.exchangeRates[currency] = parsedRate;
  localStorage.setItem('oms_exchange_rates', JSON.stringify(state.exchangeRates));
}

function isValidExchangeRateMap(rates) {
  return rates && typeof rates === 'object' &&
    Number(rates.KES) === 1 &&
    Object.keys(rates).some(code => /^[A-Z]{3}$/.test(code) && Number.isFinite(Number(rates[code])) && Number(rates[code]) > 0);
}

function loadExchangeRateCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(EXCHANGE_RATE_CACHE_KEY) || 'null');
    if (cached && isValidExchangeRateMap(cached.rates)) {
      state.exchangeRates = { ...state.exchangeRates, ...cached.rates };
      state.exchangeRateUpdatedAt = cached.updatedAt || null;
      state.exchangeRateFetchedAt = Number(cached.fetchedAt) || 0;
      return true;
    }
  } catch (error) {
    console.warn('Unable to read saved exchange rates:', error);
  }
  return false;
}

function syncCurrencySelectors() {
  const selectors = [
    document.getElementById('navbar-currency-select'),
    document.getElementById('settings-display-currency')
  ].filter(Boolean);
  const codes = Object.keys(state.exchangeRates)
    .filter(code => /^[A-Z]{3}$/.test(code) && Number.isFinite(Number(state.exchangeRates[code])) && Number(state.exchangeRates[code]) > 0)
    .sort((a, b) => a === 'KES' ? -1 : b === 'KES' ? 1 : a.localeCompare(b));
  if (!codes.includes(state.displayCurrency)) {
    state.displayCurrency = 'KES';
    localStorage.setItem('oms_display_currency', 'KES');
  }
  let currencyNames;
  try {
    currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' });
  } catch (error) {
    currencyNames = null;
  }

  selectors.forEach(select => {
    const currentValue = state.displayCurrency;
    select.replaceChildren();
    codes.forEach(code => {
      const option = document.createElement('option');
      option.value = code;
      const name = currencyNames ? currencyNames.of(code) : code;
      option.textContent = `${code} — ${name || code}`;
      select.appendChild(option);
    });
    select.value = codes.includes(currentValue) ? currentValue : 'KES';
  });
}

function updateExchangeRateStatus(message) {
  const topStatus = document.getElementById('currency-rate-status');
  const settingsStatus = document.getElementById('settings-currency-rate-status');
  if (topStatus) {
    topStatus.textContent = message;
    topStatus.title = `Exchange rates are supplied by ExchangeRate-API. Base currency: KES. ${message}`;
  }
  if (settingsStatus) settingsStatus.textContent = message;
}

function formatRateUpdateTime(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString();
}

async function refreshExchangeRates(force = false) {
  if (!force && state.exchangeRateFetchedAt && Date.now() - state.exchangeRateFetchedAt < EXCHANGE_RATE_REFRESH_INTERVAL_MS) {
    const savedTime = formatRateUpdateTime(state.exchangeRateUpdatedAt);
    updateExchangeRateStatus(savedTime ? `Rates updated ${savedTime} · saved` : 'Using saved exchange rates');
    return;
  }
  if (state.exchangeRateLoading) return;

  state.exchangeRateLoading = true;
  updateExchangeRateStatus('Updating exchange rates…');
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), EXCHANGE_RATE_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(EXCHANGE_RATE_API_URL, { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`Rate service returned HTTP ${response.status}.`);
    const data = await response.json();
    if (!data || data.result !== 'success' || data.base_code !== 'KES' || !isValidExchangeRateMap(data.rates)) {
      throw new Error('Rate service returned an invalid KES exchange-rate payload.');
    }

    const validRates = {};
    Object.keys(data.rates).forEach(code => {
      const rate = Number(data.rates[code]);
      if (/^[A-Z]{3}$/.test(code) && Number.isFinite(rate) && rate > 0) validRates[code] = rate;
    });
    if (!validRates.KES || Object.keys(validRates).length < 20) {
      throw new Error('Rate service returned too few supported currencies.');
    }

    const previousRates = state.exchangeRates;
    state.exchangeRates = validRates;
    state.exchangeRateUpdatedAt = data.time_last_update_unix
      ? new Date(Number(data.time_last_update_unix) * 1000).toISOString()
      : new Date().toISOString();
    state.exchangeRateFetchedAt = Date.now();
    localStorage.setItem('oms_exchange_rates', JSON.stringify(validRates));
    localStorage.setItem(EXCHANGE_RATE_CACHE_KEY, JSON.stringify({
      rates: validRates,
      updatedAt: state.exchangeRateUpdatedAt,
      fetchedAt: state.exchangeRateFetchedAt
    }));
    syncCurrencySelectors();
    const updatedTime = formatRateUpdateTime(state.exchangeRateUpdatedAt);
    updateExchangeRateStatus(`Rates updated ${updatedTime}`);

    if (state.currentUser && JSON.stringify(previousRates) !== JSON.stringify(validRates)) {
      renderActiveTab();
    }
  } catch (error) {
    console.warn('Unable to refresh exchange rates:', error);
    const savedTime = formatRateUpdateTime(state.exchangeRateUpdatedAt);
    const fallbackMessage = savedTime
      ? `Live update unavailable · saved rates from ${savedTime}`
      : 'Live update unavailable · estimated offline rates';
    updateExchangeRateStatus(fallbackMessage);
  } finally {
    window.clearTimeout(timeout);
    state.exchangeRateLoading = false;
  }
}

function setDisplayCurrency(currency) {
  if (!Object.prototype.hasOwnProperty.call(state.exchangeRates, currency)) {
    showToast(`Exchange rate for ${currency} is not available yet.`, 'warning');
    return;
  }
  state.displayCurrency = currency;
  localStorage.setItem('oms_display_currency', currency);
  syncCurrencySelectors();
  if (state.currentUser) saveSession();
  renderActiveTab();
}

/** App_Settings sheet rows use columns: key, value */
function makeAppSetting(key, value) {
  return {
    key: key,
    value: value === undefined || value === null ? '' : String(value)
  };
}

function collectAppSettingsFromForm() {
  let inputUrl = (document.getElementById('settings-url-input')?.value || state.googleSheetsUrl || '').trim();
  if (inputUrl.includes('exechttps://')) {
    inputUrl = inputUrl.split('exechttps://')[0] + 'exec';
  }
  if (inputUrl) {
    state.googleSheetsUrl = inputUrl;
  }

  const displayCurrencyEl = document.getElementById('settings-display-currency');
  if (displayCurrencyEl) {
    state.displayCurrency = displayCurrencyEl.value || state.displayCurrency;
  }

  const logo = (document.getElementById('settings-print-logo')?.value || '').trim() || DEFAULT_PRINT_PROFILE.logo;
  const name = (document.getElementById('settings-print-name')?.value || '').trim();
  const address = (document.getElementById('settings-print-address')?.value || '').trim();
  const phone = (document.getElementById('settings-print-phone')?.value || '').trim();
  const email = (document.getElementById('settings-print-email')?.value || '').trim();
  const registrationNumber = (document.getElementById('settings-print-registration')?.value || '').trim();
  const details = (document.getElementById('settings-print-details')?.value || '').trim();
  const footerMessage = (document.getElementById('settings-print-footer')?.value || '').trim();

  state.printProfile = { ...state.printProfile, logo, name, address, phone, email, registrationNumber, details, footerMessage };

  const primaryColor = document.getElementById('settings-primary-color')?.value || '#0d9488';
  const secondaryColor = document.getElementById('settings-secondary-color')?.value || '#2563eb';

  return { inputUrl, primaryColor, secondaryColor, logo, name, address, phone, email, registrationNumber, details, footerMessage };
}

function syncSettingsUiFromState() {
  const urlInput = document.getElementById('settings-url-input');
  if (urlInput) urlInput.value = state.googleSheetsUrl || '';

  const currencySelect = document.getElementById('settings-display-currency');
  if (currencySelect) currencySelect.value = state.displayCurrency || 'KES';
  syncCurrencySelectors();

  const primary = localStorage.getItem('oms_theme_primary') || '#0d9488';
  const secondary = localStorage.getItem('oms_theme_secondary') || '#2563eb';
  const primaryInput = document.getElementById('settings-primary-color');
  const secondaryInput = document.getElementById('settings-secondary-color');
  if (primaryInput) primaryInput.value = primary;
  if (secondaryInput) secondaryInput.value = secondary;
  const primaryHex = document.getElementById('settings-primary-hex');
  const secondaryHex = document.getElementById('settings-secondary-hex');
  if (primaryHex) primaryHex.innerText = primary.toUpperCase();
  if (secondaryHex) secondaryHex.innerText = secondary.toUpperCase();

  setPrintProfileInputs(getCurrentPrintProfile());
}

function persistAppSettingsLocally(primaryColor, secondaryColor) {
  localStorage.setItem('oms_google_sheets_url', state.googleSheetsUrl || '');
  localStorage.setItem('oms_display_currency', state.displayCurrency);
  localStorage.setItem('oms_exchange_rates', JSON.stringify(state.exchangeRates));
  localStorage.setItem('oms_print_profile', JSON.stringify(getCurrentPrintProfile()));
  if (primaryColor) localStorage.setItem('oms_theme_primary', primaryColor);
  if (secondaryColor) localStorage.setItem('oms_theme_secondary', secondaryColor);
  saveSession();
}

async function saveAllAppSettingsToSheet() {
  if (!state.currentUser || state.currentUser.role !== 'Admin') {
    showToast('Only administrators can publish settings to the sheet.', 'warning');
    return;
  }

  if (!state.googleSheetsUrl || !state.googleSheetsUrl.trim()) {
    showToast('Enter and save your Google Apps Script URL before publishing settings.', 'warning');
    return;
  }

  const collected = collectAppSettingsFromForm();

  if (!collected.name || !collected.address) {
    showToast('Orphanage name and address are required in Print Identity.', 'warning');
    return;
  }

  const settingsRecords = [
    makeAppSetting('google_sheets_url', state.googleSheetsUrl),
    makeAppSetting('theme_primary', collected.primaryColor),
    makeAppSetting('theme_secondary', collected.secondaryColor),
    makeAppSetting('print_profile_json', JSON.stringify(getCurrentPrintProfile())),
    makeAppSetting('admin_otp_email', state.adminOtpEmail || DEFAULT_ADMIN_OTP_EMAIL),
    makeAppSetting('orphanage_logo', collected.logo),
    makeAppSetting('orphanage_name', collected.name),
    makeAppSetting('orphanage_address', collected.address),
    makeAppSetting('orphanage_phone', collected.phone),
    makeAppSetting('orphanage_email', collected.email),
    makeAppSetting('center_registration_number', collected.registrationNumber),
    makeAppSetting('center_details', collected.details),
    makeAppSetting('print_footer_message', collected.footerMessage)
  ];

  showHUD(true, 'Publishing all settings to App_Settings sheet…');

  try {
    await cloudBulkSaveRecords('App_Settings', settingsRecords, 'key');

    persistAppSettingsLocally(collected.primaryColor, collected.secondaryColor);
    applyThemeColors(collected.primaryColor, collected.secondaryColor);
    updateAllLogos();

    await fetchCloudDatabase({ force: true, bypassCache: true, silent: true });
    applySheetSettings();
    syncSettingsUiFromState();
    renderActiveTab();

    showToast('All settings saved to the sheet. Every connected user will see them.', 'success');
  } catch (err) {
    console.error('saveAllAppSettingsToSheet failed:', err);
    showToast(`Could not save settings to sheet: ${err.message}`, 'danger');
  } finally {
    showHUD(false);
  }
}

// --- INITIALIZATION ---
document.addEventListener('DOMContentLoaded', () => {
  const loader = document.getElementById('startup-loader');
  
  // Fast fade out for returning users with valid session
  if (localStorage.getItem('orphanage_session')) {
    setTimeout(() => {
      if (loader) loader.classList.add('fade-out');
    }, 200);
  }
  
  initApp();
});

const navbarCurrencySelect = document.getElementById('navbar-currency-select');
if (navbarCurrencySelect) {
  navbarCurrencySelect.addEventListener('change', event => setDisplayCurrency(event.target.value));
}
const refreshRatesButton = document.getElementById('refresh-currency-rates-btn');
if (refreshRatesButton) {
  refreshRatesButton.addEventListener('click', () => refreshExchangeRates(true));
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden &&
      (!state.exchangeRateFetchedAt || Date.now() - state.exchangeRateFetchedAt >= EXCHANGE_RATE_REFRESH_INTERVAL_MS)) {
    refreshExchangeRates(true);
  }
});

function initApp() {
   // Hardcoded cloud endpoint
   state.googleSheetsUrl = localStorage.getItem('oms_google_sheets_url') || DEFAULT_GOOGLE_SHEETS_URL;
   
   const savedAdminOtpEmail = localStorage.getItem('oms_admin_otp_email');
   state.adminOtpEmail = savedAdminOtpEmail || DEFAULT_ADMIN_OTP_EMAIL;
   const adminEmailInput = document.getElementById('settings-admin-otp-email');
   if (adminEmailInput) adminEmailInput.value = state.adminOtpEmail;
   
   // Load saved logo URL from localStorage
   const savedLogoUrl = localStorage.getItem('oms_print_logo_url');
   if (savedLogoUrl && savedLogoUrl.startsWith('http')) {
     state.printProfile.logo = savedLogoUrl;
   }

   const savedPrintProfile = localStorage.getItem('oms_print_profile');
   if (savedPrintProfile) {
     try {
       const parsed = JSON.parse(savedPrintProfile);
       state.printProfile = { ...state.printProfile, ...parsed };
     } catch (e) {
       console.warn('Failed to parse saved print identity profile');
     }
   }
   const savedBudgetAllocations = localStorage.getItem('oms_budget_allocations');
   if (savedBudgetAllocations) {
     try {
       const parsedBudgets = JSON.parse(savedBudgetAllocations);
       if (Array.isArray(parsedBudgets)) {
       state.budgetAllocations = parsedBudgets
         .filter(budget => budget && typeof budget === 'object')
         .map(normalizeBudgetProposal)
         .filter(budget => budget.category && budget.period && budget.amount > 0);
       }
     } catch (e) {
       console.warn('Failed to parse saved budget allocations');
     }
   }
   setPrintProfileInputs(getCurrentPrintProfile());
   updateAllLogos();
   
   // Load saved currency settings
   const savedCurrency = localStorage.getItem('oms_display_currency') || 'KES';
   state.displayCurrency = savedCurrency;
   
   // Load saved exchange rates
   const savedRates = localStorage.getItem('oms_exchange_rates');
   if (savedRates) {
     try {
       const parsedRates = JSON.parse(savedRates);
       if (isValidExchangeRateMap(parsedRates)) {
         state.exchangeRates = { ...state.exchangeRates, ...parsedRates };
       }
     } catch(e) {
       console.warn('Failed to parse saved exchange rates');
     }
   }
   loadExchangeRateCache();
   
   // Load theme colors
   const savedPrimary = localStorage.getItem('oms_theme_primary') || '#0d9488';
   const savedSecondary = localStorage.getItem('oms_theme_secondary') || '#2563eb';
   applyThemeColors(savedPrimary, savedSecondary);
   
   // Pre-fill settings color pickers
   const pColorInput = document.getElementById('settings-primary-color');
   const sColorInput = document.getElementById('settings-secondary-color');
   if (pColorInput && sColorInput) {
     pColorInput.value = savedPrimary;
     sColorInput.value = savedSecondary;
     document.getElementById('settings-primary-hex').innerText = savedPrimary.toUpperCase();
     document.getElementById('settings-secondary-hex').innerText = savedSecondary.toUpperCase();
   }
   
   // Set up event listeners
   setupEventListeners();
   syncCurrencySelectors();
   refreshExchangeRates();
   if (!state.exchangeRateRefreshTimer) {
     state.exchangeRateRefreshTimer = window.setInterval(
       () => refreshExchangeRates(true),
       EXCHANGE_RATE_REFRESH_INTERVAL_MS
     );
   }
   
   // Show login screen FIRST, immediately!
   const startupLoader = document.getElementById('startup-loader');
   if (startupLoader) {
     startupLoader.classList.add('fade-out');
   }
   showLoginScreen();
   
   // Hydrate from cache immediately so the UI can paint without waiting on the network
   if (loadDbCache()) {
     state.dbConnected = true;
     applySheetSettings();
     updateConnectionIndicator('online', 'Cached — syncing…');
   }

    state.backendSetupPromise = ensureBackendSetup({ silent: true })
      .catch(error => {
        state.backendSetupError = error;
        state.dbConnected = false;
        updateConnectionIndicator('error', 'Database setup failed');
        console.error('Backend setup failed:', error);
        showToast(`Database setup failed: ${error.message}`, 'danger');
        return false;
      });
    state.backendSetupPromise.then(ready => {
      if (ready) fetchCloudDatabase({ silent: true, background: true });
    });
 }

 async function ensureBackendSetup(options = {}) {
   const url = (state.googleSheetsUrl || '').trim();
   if (!url) throw new Error('Save the Google Apps Script URL before setting up the database.');
   if (!options.force && localStorage.getItem(BACKEND_SETUP_URL_KEY) === url) return true;

   const controller = new AbortController();
   const timeoutId = window.setTimeout(() => controller.abort(), 20000);
   try {
     const response = await fetch(`${url}?action=setup`, {
       mode: 'cors',
       signal: controller.signal,
       cache: 'no-store'
     });
     if (!response.ok) throw new Error(`Database setup returned HTTP ${response.status}.`);

     const result = await response.json();
     if (!result.success) throw new Error(result.error || result.message || 'The backend could not initialize the database.');

     try {
       localStorage.setItem(BACKEND_SETUP_URL_KEY, url);
     } catch (storageError) {
       console.warn('Database is initialized, but setup status could not be cached:', storageError);
     }

     const created = Array.isArray(result.created) ? result.created.length : 0;
     if (!options.silent) {
       showToast(created ? `Database ready; created ${created} sheet${created === 1 ? '' : 's'}.` : 'Database setup complete.', 'success');
     }
     return true;
   } finally {
     window.clearTimeout(timeoutId);
   }
 }

 async function waitForBackendSetup() {
   if (!state.googleSheetsUrl || !state.googleSheetsUrl.trim()) return true;
   try {
     const ready = state.backendSetupPromise
       ? await state.backendSetupPromise
       : await ensureBackendSetup({ silent: true });
     if (!ready) throw state.backendSetupError || new Error('Database setup is not complete.');
     return true;
   } catch (error) {
     state.backendSetupError = error;
     showToast(`Cannot continue until the database is ready: ${error.message}`, 'danger');
     return false;
   }
 }

// --- SECURE AUTHENTICATION FLOWS (Web Crypto SHA-256) ---
async function hashPassword(password) {
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  return hashHex;
}

function showLoginScreen() {
  document.getElementById('login-overlay').style.display = 'flex';
  document.getElementById('app-shell').style.display = 'none';
  switchAuthTab('login');
}

function switchAuthTab(tab) {
  const loginSection = document.getElementById('auth-login-section');
  const signupSection = document.getElementById('auth-signup-section');
  const otpSection = document.getElementById('auth-otp-section');
  const tabsNav = document.getElementById('auth-tabs-nav');
  
  const loginBtn = document.getElementById('auth-tab-login-btn');
  const signupBtn = document.getElementById('auth-tab-signup-btn');
  
  if (tab === 'login') {
    tabsNav.style.display = 'flex';
    loginSection.style.display = 'flex';
    signupSection.style.display = 'none';
    otpSection.style.display = 'none';
    loginBtn.classList.add('active');
    signupBtn.classList.remove('active');
  } else if (tab === 'signup') {
    tabsNav.style.display = 'flex';
    loginSection.style.display = 'none';
    signupSection.style.display = 'flex';
    otpSection.style.display = 'none';
    loginBtn.classList.remove('active');
    signupBtn.classList.add('active');
  } else if (tab === 'otp') {
    tabsNav.style.display = 'none';
    loginSection.style.display = 'none';
    signupSection.style.display = 'none';
    otpSection.style.display = 'flex';
    document.getElementById('otp-code').value = '';
    document.getElementById('otp-code').focus();
  }
}

function cancelOTPFlow() {
  const wasRegistration = state.pendingAdminRegistration;
  state.pendingAdminRegistration = false;
  switchAuthTab(wasRegistration ? 'signup' : 'login');
}

async function postCloudAction(payload) {
  const response = await fetch(state.googleSheetsUrl, {
    method: 'POST',
    mode: 'cors',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(payload)
  });

  const raw = await response.text();
  let result = null;
  try {
    result = JSON.parse(raw);
  } catch (parseError) {
    throw new Error(`Invalid JSON response from cloud endpoint. ${parseError.message}`);
  }

  if (!response.ok) {
    throw new Error(result.error || result.message || `HTTP ${response.status}: ${response.statusText}`);
  }

  return result;
}

async function handleAuthLogin() {
  const email = document.getElementById('login-email').value.trim().toLowerCase();
  const password = document.getElementById('login-password').value;
   
  if (!email || !password) {
    showToast('Email and password are required!', 'danger');
    return;
  }
   
  showHUD(true, 'Verifying credentials...');
  if (!await waitForBackendSetup()) {
    showHUD(false);
    return;
  }
   
  const passwordHash = await hashPassword(password);
   
  if (state.googleSheetsUrl && state.googleSheetsUrl.trim() !== '') {
    try {
      const result = await postCloudAction({
        action: 'loginUser',
        email: email,
        password: password
      });
      if (result.success) {
        if (result.otpRequired) {
          state.pendingAdminRegistration = false;
             updateAdminOtpPrompt(result.otpEmail, 'sign-in');
          switchAuthTab('otp');
             showToast('Enter the verification code sent to the designated admin email to finish signing in.', 'info');
          return;
        }
        if (!result.user) throw new Error('The backend did not return a user after successful login.');
        state.currentUser = result.user;
        completeLoginFlow();
      } else {
        showToast(result.error || 'Invalid email or password.', 'danger');
      }
    } catch (err) {
      console.warn("Cloud login failed, checking local database.", err);
      handleLocalLogin(email, passwordHash);
    } finally {
      showHUD(false);
    }
  } else {
    handleLocalLogin(email, passwordHash);
    showHUD(false);
  }
}

function handleLocalLogin(email, passwordHash) {
  if (!state.db.users) {
    state.db.users = [];
  }
  
  const user = state.db.users.find(u => u.email === email && u.passwordHash === passwordHash);
  if (user) {
    state.currentUser = { email: user.email, role: user.role, fullName: user.fullName };
    completeLoginFlow();
  } else {
    showToast('Invalid email or password.', 'danger');
  }
}

async function handleAuthSignUp() {
  const fullName = document.getElementById('signup-name').value.trim();
  const email = document.getElementById('signup-email').value.trim().toLowerCase();
  const password = document.getElementById('signup-password').value;
  const role = document.getElementById('signup-role').value;
  
  if (!fullName || !email || !password || !role) {
    showToast('All fields are required!', 'danger');
    return;
  }

  const isAdminRegistration = role.trim().toLowerCase() === 'admin';
  if (isAdminRegistration && (!state.googleSheetsUrl || !state.googleSheetsUrl.trim())) {
    showToast('Admin registration requires the cloud backend so the OTP can be sent and verified.', 'danger');
    return;
  }
  
  showHUD(true, 'Registering account...');

  if (!await waitForBackendSetup()) {
    showHUD(false);
    return;
  }
  
  const passwordHash = await hashPassword(password);
  
  if (state.googleSheetsUrl && state.googleSheetsUrl.trim() !== '') {
    try {
      const result = await postCloudAction({
        action: 'registerUser',
        fullName: fullName,
        email: email,
        password: password,
        role: role
      });
      if (result.success) {
        if (isAdminRegistration && !result.otpRequired) {
          showToast('Admin registration was blocked because the backend did not require OTP verification.', 'danger');
          return;
        }
        if (result.otpRequired) {
          state.pendingAdminRegistration = true;
          updateAdminOtpPrompt(result.otpEmail, 'registration');
          switchAuthTab('otp');
          showToast('Enter the 6-digit code sent to the designated admin email to complete Admin registration.', 'info');
          document.getElementById('auth-signup-form').reset();
        } else {
          const userRecord = {
            ID: 'user_' + Date.now().toString().substr(-6),
            Email: email,
            PasswordHash: passwordHash,
            FullName: fullName,
            Role: role,
            CreatedDate: new Date().toISOString().substring(0, 10),
            LastModified: new Date().toISOString()
          };
          state.db.users.push(userRecord);
          showToast(result.message || 'Registration successful! Please login.', 'success');
          switchAuthTab('login');
          document.getElementById('auth-signup-form').reset();
        }
      } else {
        showToast(result.error || 'Registration failed.', 'danger');
      }
    } catch (err) {
      if (isAdminRegistration) {
        console.error('Admin registration requires successful cloud OTP delivery:', err);
        showToast(`Admin registration was not completed because OTP verification is unavailable: ${err.message}`, 'danger');
      } else {
        console.warn("Cloud registration failed, falling back to local mock storage.", err);
        handleLocalSignUp(fullName, email, passwordHash, role);
      }
    } finally {
      showHUD(false);
    }
  } else {
    handleLocalSignUp(fullName, email, passwordHash, role);
    showHUD(false);
  }
}

function handleLocalSignUp(fullName, email, passwordHash, role) {
  if (String(role).trim().toLowerCase() === 'admin') {
    showToast('Admin accounts must be registered through the cloud backend and verified by OTP.', 'danger');
    return;
  }

  if (!state.db.users) {
    state.db.users = [];
  }
  
  const exists = state.db.users.some(u => u.email === email);
  if (exists) {
    showToast('Email is already registered. Please login.', 'danger');
    return;
  }
  
  state.db.users.push({
    fullName: fullName,
    email: email,
    passwordHash: passwordHash,
    role: role,
    createdDate: new Date().toISOString().substring(0, 10)
  });
  
  showToast('Local registration successful! Please login.', 'success');
  switchAuthTab('login');
  document.getElementById('auth-signup-form').reset();
}

async function handleAuthOTPVerify() {
  const otp = document.getElementById('otp-code').value.trim();
   
  if (!otp) {
    showToast('Verification code is required!', 'danger');
    return;
  }
   
  showHUD(true, 'Verifying OTP code...');
   
  if (state.googleSheetsUrl && state.googleSheetsUrl.trim() !== '') {
    try {
      const result = await postCloudAction({
        action: 'verifyAdminOTP',
        otp: otp,
        purpose: state.pendingAdminRegistration ? 'registration' : 'login'
      });
      if (result.success && result.user) {
        state.pendingAdminRegistration = false;
        state.currentUser = result.user;
        completeLoginFlow({ registrationComplete: !!result.registrationComplete });
      } else {
        showToast(result.error || 'Invalid or expired OTP code.', 'danger');
      }

    } catch (err) {
      console.warn('Cloud OTP verification failed.', err);
      showToast('OTP verification requires a cloud connection.', 'danger');
    } finally {
      showHUD(false);
    }
  } else {
    showToast('OTP verification requires a cloud connection.', 'danger');
    showHUD(false);
  }
}

function updateAdminOtpPrompt(email, purpose) {
  const prompt = document.getElementById('auth-otp-message');
  if (!prompt) return;
  const destination = email || state.adminOtpEmail || DEFAULT_ADMIN_OTP_EMAIL;
  const action = purpose === 'registration' ? 'create the Admin account' : 'sign in';
  prompt.textContent = `A one-time 6-digit verification code was sent to ${destination}. Enter it to ${action}.`;
}

function completeLoginFlow(options = {}) {
  // Hide startup loader
  const loader = document.getElementById('startup-loader');
  if (loader) {
    loader.classList.add('fade-out');
  }
  
  document.getElementById('login-overlay').style.display = 'none';
  document.getElementById('app-shell').style.display = 'flex';
  
  const user = state.currentUser;
  document.getElementById('sidebar-user-name').innerText = user.fullName || user.email;
  document.getElementById('sidebar-user-avatar').innerText = (user.fullName || user.email).substring(0, 2).toUpperCase();
  document.getElementById('sidebar-user-role').innerText = user.role === 'Donor-Viewer' ? 'DONOR REVIEW' : user.role.toUpperCase();
  
  // Start session
  state.sessionStartTime = Date.now();
  startSessionTimer();
  saveSession();
  
  if (options.registrationComplete) {
    showToast(`Welcome, ${user.fullName || user.email}! Admin registration is complete.`, 'success');
  } else {
    showToast(`Welcome back, ${user.fullName || user.email}!`, 'success');
  }
  
  // Enforce role visibility constraints
  applyRoleBasedVisibility();
  
  // Load Database
  loadDatabase({ skipIfFresh: true, silent: true });
}

// Session Management Functions
function saveSession() {
  const sessionData = {
    currentUser: state.currentUser,
    sessionStartTime: state.sessionStartTime,
    googleSheetsUrl: state.googleSheetsUrl,
    adminOtpEmail: state.adminOtpEmail,
    printProfile: state.printProfile,
    displayCurrency: state.displayCurrency,
    exchangeRates: state.exchangeRates
  };
  localStorage.setItem('orphanage_session', JSON.stringify(sessionData));
}

function loadSession() {
  const saved = localStorage.getItem('orphanage_session');
  if (saved) {
    const sessionData = JSON.parse(saved);
    const elapsed = Date.now() - sessionData.sessionStartTime;
    
    // Check if session is still valid (30 minutes)
    if (elapsed < state.sessionTimeout) {
      state.currentUser = sessionData.currentUser;
      state.sessionStartTime = sessionData.sessionStartTime;
      state.googleSheetsUrl = localStorage.getItem('oms_google_sheets_url') ||
        sessionData.googleSheetsUrl ||
        DEFAULT_GOOGLE_SHEETS_URL;
      state.adminOtpEmail = (sessionData.adminOtpEmail && sessionData.adminOtpEmail.trim() !== '') ? sessionData.adminOtpEmail.trim().toLowerCase() : (state.adminOtpEmail || DEFAULT_ADMIN_OTP_EMAIL);
      if (sessionData.printProfile && typeof sessionData.printProfile === 'object') {
        state.printProfile = { ...state.printProfile, ...sessionData.printProfile };
      }
      state.displayCurrency = localStorage.getItem('oms_display_currency') || sessionData.displayCurrency || 'KES';
      if (!state.exchangeRateUpdatedAt && isValidExchangeRateMap(sessionData.exchangeRates)) {
        state.exchangeRates = { ...state.exchangeRates, ...sessionData.exchangeRates };
      }
      document.getElementById('settings-url-input').value = state.googleSheetsUrl;
      const adminEmailInput = document.getElementById('settings-admin-otp-email');
      if (adminEmailInput) adminEmailInput.value = state.adminOtpEmail;
      setPrintProfileInputs(getCurrentPrintProfile());
      localStorage.setItem('oms_google_sheets_url', state.googleSheetsUrl);
      localStorage.setItem('oms_admin_otp_email', state.adminOtpEmail);
      localStorage.setItem('oms_print_profile', JSON.stringify(getCurrentPrintProfile()));
      
      startSessionTimer();
      return true;
    }
  }
  return false;
}

function startSessionTimer() {
  if (state.sessionTimer) clearTimeout(state.sessionTimer);
  
  state.sessionTimer = setTimeout(() => {
    logout();
    showToast('Session expired. Please login again.', 'warning');
  }, state.sessionTimeout);
}

function logout() {
  localStorage.removeItem('orphanage_session');
  state.currentUser = null;
  state.pendingAdminRegistration = false;
  state.sessionStartTime = null;
  if (state.sessionTimer) clearTimeout(state.sessionTimer);
  
  const loader = document.getElementById('startup-loader');
  if (loader) loader.classList.remove('fade-out');
  
  document.getElementById('app-shell').style.display = 'none';
  document.getElementById('login-overlay').style.display = 'flex';
  switchAuthTab('login');
  showToast('Logged out successfully.', 'info');
}

// Add logout button event listener
document.addEventListener('DOMContentLoaded', () => {
  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', logout);
  }
  
  // Check for existing session on load
  if (loadSession()) {
    completeLoginFlow();
  }
  
  // Initialize currency settings in UI
  initCurrencySettings();
});

// Currency Settings Functions
function initCurrencySettings() {
  const displayCurrencySelect = document.getElementById('settings-display-currency');
  syncCurrencySelectors();
  if (displayCurrencySelect) {
    displayCurrencySelect.addEventListener('change', event => setDisplayCurrency(event.target.value));
  }
  const updatedTime = formatRateUpdateTime(state.exchangeRateUpdatedAt);
  updateExchangeRateStatus(updatedTime ? `Rates last updated ${updatedTime}.` : 'Refreshing rates automatically when online.');
}

function saveCurrencySettings() {
  const selectedCurrency = document.getElementById('settings-display-currency')?.value || state.displayCurrency;
  setDisplayCurrency(selectedCurrency);
  showToast(`Your currency preference is saved on this browser (${selectedCurrency}).`, 'success');
  renderActiveTab();
}

let isApplyingVisibility = false;

function applyRoleBasedVisibility() {
  if (isApplyingVisibility) return;
  isApplyingVisibility = true;
  
  try {
    const role = state.currentUser ? state.currentUser.role : 'Donor-Viewer';
    
    // Define tab permissions
    const permissions = {
      'Admin': ['dashboard', 'home', 'food', 'school', 'medical', 'finances', 'donors', 'website', 'documents', 'settings'],
      'Staff': ['dashboard', 'home', 'food', 'school', 'medical', 'website'],
      'Donor-Viewer': ['dashboard', 'food', 'donors', 'website']
    };
    
    const allowedTabs = permissions[role] || ['dashboard', 'food', 'donors'];
    
    // Hide unauthorized navigation links from sidebar
    document.querySelectorAll('.nav-links .nav-item').forEach(item => {
      const tab = item.dataset.tab;
      if (allowedTabs.includes(tab)) {
        item.style.display = 'flex';
      } else {
        item.style.display = 'none';
      }
    });
    
    // Control action buttons & entry forms
    const staffOrAdminButtons = document.querySelectorAll('.staff-admin-only');
    const adminOnlyButtons = document.querySelectorAll('.admin-only');
    
    if (role === 'Admin') {
      staffOrAdminButtons.forEach(b => b.style.display = 'inline-flex');
      adminOnlyButtons.forEach(b => b.style.display = 'inline-flex');
    } else if (role === 'Staff') {
      staffOrAdminButtons.forEach(b => b.style.display = 'inline-flex');
      adminOnlyButtons.forEach(b => b.style.display = 'none');
    } else {
      staffOrAdminButtons.forEach(b => b.style.display = 'none');
      adminOnlyButtons.forEach(b => b.style.display = 'none');
    }
    
    // Hide inventory and shopping subtabs inside Food & Nutrition for Donor-Viewer
    const foodInventorySubtab = document.querySelector('#food-sub-tabs [data-subtab="inventory"]');
    const foodShoppingSubtab = document.querySelector('#food-sub-tabs [data-subtab="shopping"]');
    if (foodInventorySubtab && foodShoppingSubtab) {
      if (role === 'Donor-Viewer') {
        foodInventorySubtab.style.display = 'none';
        foodShoppingSubtab.style.display = 'none';
        if (state.activeFoodSubTab !== 'meals') {
          state.activeFoodSubTab = 'meals';
          const mealsBtn = document.querySelector('#food-sub-tabs [data-subtab="meals"]');
          if (mealsBtn) {
            document.querySelectorAll('#food-sub-tabs .sub-tab-btn').forEach(b => b.classList.remove('active'));
            mealsBtn.classList.add('active');
          }
        }
      } else {
        foodInventorySubtab.style.display = 'block';
        foodShoppingSubtab.style.display = 'block';
      }
    }
    
    // Redirect if currently on a tab that is not allowed
    if (!allowedTabs.includes(state.activeTab)) {
      const firstAllowed = allowedTabs[0] || 'dashboard';
      switchTab(firstAllowed);
    }
  } finally {
    isApplyingVisibility = false;
  }
}

// --- BRAND COLOR CUSTOMIZATION ACTIONS ---
function hexToRgba(hex, alpha) {
  hex = hex.replace(/^#/, '');
  let r = parseInt(hex.substring(0, 2), 16);
  let g = parseInt(hex.substring(2, 4), 16);
  let b = parseInt(hex.substring(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

async function saveColorSettings() {
  const primaryColor = document.getElementById('settings-primary-color').value;
  const secondaryColor = document.getElementById('settings-secondary-color').value;

  persistAppSettingsLocally(primaryColor, secondaryColor);

  document.getElementById('settings-primary-hex').innerText = primaryColor.toUpperCase();
  document.getElementById('settings-secondary-hex').innerText = secondaryColor.toUpperCase();

  applyThemeColors(primaryColor, secondaryColor);

  await cloudSaveRecord('App_Settings', makeAppSetting('theme_primary', primaryColor), 'key');
  await cloudSaveRecord('App_Settings', makeAppSetting('theme_secondary', secondaryColor), 'key');

  showToast('Theme colors saved to sheet and applied!', 'success');
}

function resetColorSettings() {
  const defaultPrimary = '#0d9488';
  const defaultSecondary = '#2563eb';
  
  document.getElementById('settings-primary-color').value = defaultPrimary;
  document.getElementById('settings-secondary-color').value = defaultSecondary;
  
  document.getElementById('settings-primary-hex').innerText = defaultPrimary.toUpperCase();
  document.getElementById('settings-secondary-hex').innerText = defaultSecondary.toUpperCase();
  
  localStorage.removeItem('oms_theme_primary');
  localStorage.removeItem('oms_theme_secondary');
  
  applyThemeColors(defaultPrimary, defaultSecondary);
  showToast('Theme colors reset to system defaults.', 'info');
}

function applyThemeColors(primary, secondary) {
  document.documentElement.style.setProperty('--primary', primary);
  document.documentElement.style.setProperty('--primary-glow', hexToRgba(primary, 0.15));
  document.documentElement.style.setProperty('--border-focus', primary);
  
  document.documentElement.style.setProperty('--secondary', secondary);
  document.documentElement.style.setProperty('--secondary-glow', hexToRgba(secondary, 0.15));
}

// --- DATA NORMALIZATION ---
function normalizeData(sheetName, data) {
  if (!Array.isArray(data)) return data;
  
  return data.map(item => {
    // Normalize Children data
    if (sheetName === 'children') {
      return {
        id: item.ID || item.id,
        ID: item.ID || item.id,
        name: item.FullName || item.name,
        FullName: item.FullName || item.name,
        age: item.DateOfBirth || item.age,
        DateOfBirth: item.DateOfBirth || item.age,
        gender: item.Gender || item.gender,
        Gender: item.Gender || item.gender,
        entryDate: item.AdmissionDate || item.entryDate,
        AdmissionDate: item.AdmissionDate || item.entryDate,
        status: item.Status || item.status || 'Active',
        Status: item.Status || item.status || 'Active',
        sleepingInSchool: item.SleepingInSchool ?? item.sleepingInSchool ?? item.sleepingAtHome,
        SleepingInSchool: item.SleepingInSchool ?? item.sleepingInSchool ?? item.sleepingAtHome,
        schoolStatus: item.SchoolStatus || item.schoolStatus || 'Active',
        SchoolStatus: item.SchoolStatus || item.schoolStatus || 'Active',
        roomNumber: item.RoomID || item.roomNumber || item.RoomNumber,
        RoomID: item.RoomID || item.roomNumber || item.RoomNumber,
        RoomNumber: item.RoomID || item.roomNumber || item.RoomNumber,
        bedNumber: item.BedNumber || item.bedNumber || '',
        BedNumber: item.BedNumber || item.bedNumber || '',
        guardianName: item.GuardianName || item.guardianName,
        GuardianName: item.GuardianName || item.guardianName,
        guardianPhone: item.GuardianContact || item.guardianPhone,
        GuardianContact: item.GuardianContact || item.guardianPhone,
        medicalNotes: item.MedicalNotes || item.medicalNotes || '',
        MedicalNotes: item.MedicalNotes || item.medicalNotes || '',
        portraitUrl: item.PortraitUrl || item.Portrait || item.portraitUrl || item.portrait || '',
        PortraitUrl: item.PortraitUrl || item.Portrait || item.portraitUrl || item.portrait || '',
        Portrait: item.Portrait || item.PortraitUrl || item.portrait || item.portraitUrl || '',
        LastModified: item.LastModified
      };
    }
    
    // Normalize Rooms data
    if (sheetName === 'rooms') {
      return {
        id: item.ID || item.id,
        ID: item.ID || item.id,
        roomNumber: item.RoomNumber || item.roomNumber,
        RoomNumber: item.RoomNumber || item.roomNumber,
        capacity: item.Capacity || item.capacity,
        Capacity: item.Capacity || item.capacity,
        currentOccupancy: item.CurrentOccupancy || item.currentOccupancy || item.occupancy || 0,
        CurrentOccupancy: item.CurrentOccupancy || item.currentOccupancy || item.occupancy || 0,
        genderType: item.RoomType || item.genderType || item.Room_Type,
        RoomType: item.RoomType || item.genderType || item.Room_Type,
        floor: item.Floor || item.floor,
        Floor: item.Floor || item.floor,
        supervisor: item.Supervisor || item.supervisor,
        Supervisor: item.Supervisor || item.supervisor,
        notes: item.Notes || item.notes || '',
        Notes: item.Notes || item.notes || '',
        LastModified: item.LastModified
      };
    }

    // Normalize Medical Records data
    if (sheetName === 'medical_records') {
      return {
        childId: item.ChildID || item.childId || item.ID || item.id || '',
        ChildID: item.ChildID || item.childId || item.ID || item.id || '',
        bloodType: item.BloodType || item.bloodType || 'Unknown',
        BloodType: item.BloodType || item.bloodType || 'Unknown',
        allergies: item.Allergies || item.allergies || 'None',
        Allergies: item.Allergies || item.allergies || 'None',
        chronicConditions: item.ChronicConditions || item.chronicConditions || 'None',
        ChronicConditions: item.ChronicConditions || item.chronicConditions || 'None',
        vaccinationsJson: item.VaccinationsJson || item.vaccinationsJson || [],
        VaccinationsJson: item.VaccinationsJson || item.vaccinationsJson || [],
        doctorVisitsJson: item.DoctorVisitsJson || item.doctorVisitsJson || [],
        DoctorVisitsJson: item.DoctorVisitsJson || item.doctorVisitsJson || [],
        dispensedMedsJson: item.DispensedMedsJson || item.dispensedMedsJson || [],
        DispensedMedsJson: item.DispensedMedsJson || item.dispensedMedsJson || [],
        LastModified: item.LastModified || item.lastModified || new Date().toISOString()
      };
    }

    if (sheetName === 'documents') {
      return {
        id: item.id || item.ID,
        ID: item.id || item.ID,
        title: item.title || item.Title || 'Untitled',
        Title: item.title || item.Title || 'Untitled',
        category: item.category || item.Category || 'URL',
        Category: item.category || item.Category || 'URL',
        resourceUrl: item.resourceUrl || item.ResourceUrl || item.url || item.URL || '',
        ResourceUrl: item.resourceUrl || item.ResourceUrl || item.url || item.URL || '',
        mimeType: item.mimeType || item.MimeType || '',
        MimeType: item.mimeType || item.MimeType || '',
        notes: item.notes || item.Notes || '',
        Notes: item.notes || item.Notes || '',
        uploadedBy: item.uploadedBy || item.UploadedBy || '',
        UploadedBy: item.uploadedBy || item.UploadedBy || '',
        uploadedDate: item.uploadedDate || item.UploadedDate || '',
        UploadedDate: item.uploadedDate || item.UploadedDate || ''
      };
    }
    
    return item;
  });
}

// --- DATA ACCESS & SHEET INTEGRATION ---
async function fetchCloudDatabase(options = {}) {
  const silent = !!options.silent;
  const background = !!options.background;

  if (!state.googleSheetsUrl || state.googleSheetsUrl.trim() === '') {
    if (!background) {
      loadMockDatabase();
      state.dbConnected = false;
      updateConnectionIndicator('error', 'No URL Set');
      if (!silent) showToast('Please set your Google Sheets URL in App Settings!', 'warning');
    }
    return false;
  }

  if (!silent) showHUD(true, 'Synchronizing database…');

  let timeoutId;
  try {
    const controller = new AbortController();
    const timeoutMs = background ? 12000 : 15000;
    timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    let fetchUrl = `${state.googleSheetsUrl}?action=readAll`;
    if (options.bypassCache) {
      fetchUrl += '&bypassCache=true';
    }

    const response = await fetch(fetchUrl, {
      mode: 'cors',
      signal: controller.signal,
      cache: 'no-store'
    });
    if (!response.ok) throw new Error(`Cloud endpoint returned HTTP ${response.status}.`);

    const result = await response.json();

    if (result.success && result.data) {
      applyCloudDbPayload(result.data);
      state.dbConnected = true;
      applySheetSettings();
      updateConnectionIndicator('online', 'Connected to Cloud');
      if (!silent) showToast('Connected to cloud database.', 'success');
      if (state.currentUser) {
        applyRoleBasedVisibility();
        renderActiveTab();
      }
      return true;
    }
    throw new Error(result.error || 'Unknown database error');
  } catch (err) {
    console.error('Failed to connect to Google Sheets:', err);
    if (!loadDbCache()) {
      loadMockDatabase();
      state.dbConnected = false;
      updateConnectionIndicator('error', 'Connection Failed');
    } else {
      updateConnectionIndicator('online', 'Offline — showing cached data');
    }
    if (!silent) {
      showToast('Could not refresh from cloud. Showing cached data if available.', 'warning');
    }
    return false;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (!silent) showHUD(false);
  }
}

async function loadDatabase(options = {}) {
  const silent = !!options.silent;
  const skipIfFresh = !!options.skipIfFresh && !options.force;

  if (skipIfFresh && state._dbLoadedAt && Date.now() - state._dbLoadedAt < 45000) {
    if (state.currentUser) {
      applyRoleBasedVisibility();
      renderActiveTab();
    }
    return;
  }

  if (!state._dbLoadedAt && loadDbCache()) {
    applySheetSettings();
    state.dbConnected = true;
    updateConnectionIndicator('online', 'Cached — syncing…');
    if (state.currentUser) {
      applyRoleBasedVisibility();
      renderActiveTab();
    }
  }

  await fetchCloudDatabase({
    silent,
    bypassCache: !!options.bypassCache || !!options.force
  });

  if (!state.currentUser) {
    switchTab('dashboard');
  }
}

function applySheetSettings() {
  const rows = Array.isArray(state.db.app_settings) ? state.db.app_settings : [];
  const settings = {};
  rows.forEach(row => {
    const settingKey = (row.key || row.SettingKey || row.settingKey || '').toString().trim();
    if (!settingKey) return;
    const settingValue = row.value !== undefined && row.value !== null && row.value !== ''
      ? row.value
      : row.SettingValue;
    if (settingValue !== undefined && settingValue !== null) {
      settings[settingKey] = settingValue;
    }
  });

  const savedLocalUrl = localStorage.getItem('oms_google_sheets_url');
  const configuredUrl = savedLocalUrl || settings.google_sheets_url;
  if (configuredUrl) {
    // Validate and fix the URL (prevent duplication)
    let url = configuredUrl.toString().trim();
    // If URL is duplicated, extract the valid one
    if (url.includes('exechttps://')) {
      url = url.split('exechttps://')[0] + 'exec';
    }
    // Only update if it's a valid URL
    if (url.startsWith('http')) {
      state.googleSheetsUrl = url;
      localStorage.setItem('oms_google_sheets_url', state.googleSheetsUrl);
      const urlInput = document.getElementById('settings-url-input');
      if (urlInput) urlInput.value = state.googleSheetsUrl;
    }
  }

  const sheetCurrency = settings.display_currency || settings.currency || settings.DisplayCurrency;
  if (sheetCurrency && !localStorage.getItem('oms_display_currency')) {
    state.displayCurrency = sheetCurrency.toString();
    localStorage.setItem('oms_display_currency', state.displayCurrency);
    syncCurrencySelectors();
  }

  const ratesJson = settings.exchange_rates || settings.ExchangeRates;
  if (ratesJson && !state.exchangeRateUpdatedAt && !localStorage.getItem(EXCHANGE_RATE_CACHE_KEY)) {
    try {
      const parsed = typeof ratesJson === 'string' ? JSON.parse(ratesJson) : ratesJson;
      if (isValidExchangeRateMap(parsed)) {
        state.exchangeRates = { ...state.exchangeRates, ...parsed };
        localStorage.setItem('oms_exchange_rates', JSON.stringify(state.exchangeRates));
        syncCurrencySelectors();
      }
    } catch (err) {
      console.warn('Invalid exchange_rates data from sheet', err);
    }
  }

  const themePrimary = settings.theme_primary || settings.themePrimary;
  const themeSecondary = settings.theme_secondary || settings.themeSecondary;
  if (themePrimary) {
    const secondary = themeSecondary || localStorage.getItem('oms_theme_secondary') || '#2563eb';
    localStorage.setItem('oms_theme_primary', themePrimary);
    localStorage.setItem('oms_theme_secondary', secondary);
    applyThemeColors(themePrimary, secondary);
  }

  if (settings.admin_otp_email) {
    state.adminOtpEmail = settings.admin_otp_email.toString().trim().toLowerCase();
    localStorage.setItem('oms_admin_otp_email', state.adminOtpEmail);
    const adminEmailInput = document.getElementById('settings-admin-otp-email');
    if (adminEmailInput) adminEmailInput.value = state.adminOtpEmail;
  }

  const savedProposalRows = state.db.budget_proposals || [];
  if (state.budgetProposalSheetAvailable && savedProposalRows.length > 0) {
    state.budgetAllocations = savedProposalRows
      .map(normalizeBudgetProposal)
      .filter(budget => budget.category && budget.period && budget.amount > 0);
    localStorage.setItem('oms_budget_allocations', JSON.stringify(state.budgetAllocations));
  } else if (settings.budget_allocations_json) {
    try {
      const parsedBudgets = typeof settings.budget_allocations_json === 'string'
        ? JSON.parse(settings.budget_allocations_json)
        : settings.budget_allocations_json;
      if (Array.isArray(parsedBudgets)) {
        state.budgetAllocations = parsedBudgets
          .filter(budget => budget && typeof budget === 'object')
          .map(normalizeBudgetProposal)
          .filter(budget => budget.category && budget.period && budget.amount > 0);
        localStorage.setItem('oms_budget_allocations', JSON.stringify(state.budgetAllocations));
      }
    } catch (err) {
      console.warn('Invalid budget_allocations_json data from sheet', err);
    }
  }

  const printProfileUpdates = {};
  if (settings.print_profile_json) {
    try {
      Object.assign(printProfileUpdates, JSON.parse(settings.print_profile_json));
    } catch (e) {
      console.warn('Invalid print_profile_json data from sheet');
    }
  }
  if (settings.orphanage_logo) printProfileUpdates.logo = settings.orphanage_logo;
  if (settings.orphanage_name) printProfileUpdates.name = settings.orphanage_name;
  if (settings.orphanage_address) printProfileUpdates.address = settings.orphanage_address;
  if (settings.orphanage_phone) printProfileUpdates.phone = settings.orphanage_phone;
  if (settings.orphanage_email) printProfileUpdates.email = settings.orphanage_email;
  if (settings.center_registration_number !== undefined) printProfileUpdates.registrationNumber = settings.center_registration_number;
  if (settings.center_details !== undefined) printProfileUpdates.details = settings.center_details;
  if (settings.print_footer_message !== undefined) printProfileUpdates.footerMessage = settings.print_footer_message;

  if (Object.keys(printProfileUpdates).length > 0) {
    state.printProfile = { ...state.printProfile, ...printProfileUpdates };
    localStorage.setItem('oms_print_profile', JSON.stringify(getCurrentPrintProfile()));
    setPrintProfileInputs(getCurrentPrintProfile());
    updateAllLogos();
  }

  syncSettingsUiFromState();
}

function updateConnectionIndicator(status, text) {
  const dot = document.getElementById('conn-dot');
  const label = document.getElementById('conn-label');
  
  dot.className = 'indicator-dot';
  dot.classList.add(status);
  label.innerText = text;
}

async function syncWithCloud() {
  if (!state.googleSheetsUrl || state.googleSheetsUrl.trim() === '') {
    showToast('Please paste a Google Apps Script URL in App Settings to connect.', 'warning');
    switchTab('settings');
    return;
  }
  await loadDatabase({ force: true });
}

function getFieldValueByVariants(obj, keyName) {
  if (!obj || !keyName) return undefined;
  const variants = [
    keyName,
    keyName.toLowerCase(),
    keyName.toUpperCase(),
    keyName.charAt(0).toUpperCase() + keyName.slice(1),
    keyName.charAt(0).toLowerCase() + keyName.slice(1)
  ];
  for (const key of variants) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
      return obj[key];
    }
  }
  return undefined;
}

function findRecordIndexByKey(list, keyColumn, keyValue) {
  return list.findIndex(item => {
    const candidate = getFieldValueByVariants(item, keyColumn);
    return candidate !== undefined && candidate.toString() === keyValue.toString();
  });
}

/**
 * Sends a generic Save POST request to the Apps Script Endpoint.
 * If sheets are offline, saves to local store immediately.
 */
async function cloudSaveRecord(sheetName, record, keyColumn = 'id') {
  const sheetKey = getFrontendSheetKey(sheetName);
  const backendSheetName = getBackendSheetName(sheetKey);

  // Normalize the record to ensure both frontend properties and backend schema keys are populated
  const normalizedList = normalizeData(sheetKey, [record]);
  const normalizedRecord = (normalizedList && normalizedList.length > 0) ? normalizedList[0] : record;

  // --- UPDATE LOCALLY FIRST (non-blocking) ---
  const list = state.db[sheetKey];
  const recordKeyValue = getFieldValueByVariants(normalizedRecord, keyColumn);
  const index = recordKeyValue !== undefined ? findRecordIndexByKey(list, keyColumn, recordKeyValue) : -1;

  if (index !== -1) {
    list[index] = { ...list[index], ...normalizedRecord };
  } else {
    list.push(normalizedRecord);
  }

  // Re-render immediately — user sees the update with NO gray-out
  renderActiveTab();

  if (state.googleSheetsUrl && state.googleSheetsUrl.trim() !== '') {
    // Sync to cloud silently in the background
    try {
      const res = await postCloudAction({
        action: 'saveRecord',
        sheetName: backendSheetName,
        record: normalizedRecord,
        keyColumn: keyColumn
      });
      if (!res || !res.success) {
        console.error('Cloud save error:', res ? res.error : 'No response');
        throw new Error(res ? (res.error || res.message || 'Unknown error') : 'No response from server');
      }
      state.dbConnected = true;
      updateConnectionIndicator('online', 'Connected to Cloud');
      showToast(`${sheetName} record saved online!`, 'success');
      return true;
    } catch (err) {
      console.error('Cloud save failed:', err);
      if (err.message.includes('CORS') || err.message.includes('Failed to fetch')) {
        showToast('CORS error: Please redeploy Google Apps Script with "Anyone" access', 'danger');
      } else {
        showToast(`Cloud write failed: ${err.message}. Stored locally.`, 'warning');
      }
      return false;
    }
  } else {
    showToast(`Stored locally inside offline workspace.`, 'info');
    return false;
  }
}

/**
 * Sends a bulk Save POST request to the Apps Script Endpoint.
 * If sheets are offline, saves to local store immediately.
 */
async function cloudBulkSaveRecords(sheetName, records, keyColumn = 'id') {
  const sheetKey = getFrontendSheetKey(sheetName);
  const backendSheetName = getBackendSheetName(sheetKey);

  // Normalize records
  const normalizedRecords = normalizeData(sheetKey, records);

  // --- UPDATE LOCALLY FIRST (non-blocking) ---
  const list = state.db[sheetKey];
  for (const normRecord of normalizedRecords) {
    const recordKeyValue = getFieldValueByVariants(normRecord, keyColumn);
    const index = recordKeyValue !== undefined ? findRecordIndexByKey(list, keyColumn, recordKeyValue) : -1;
    if (index !== -1) {
      list[index] = { ...list[index], ...normRecord };
    } else {
      list.push(normRecord);
    }
  }

  // Re-render immediately — no gray-out
  renderActiveTab();

  if (state.googleSheetsUrl && state.googleSheetsUrl.trim() !== '') {
    // Sync to cloud silently in the background
    try {
      const res = await postCloudAction({
        action: 'bulkSave',
        sheetName: backendSheetName,
        records: normalizedRecords,
        keyColumn: keyColumn
      });
      if (!res || !res.success) {
        console.error('Cloud bulk save error:', res ? res.error : 'No response');
        throw new Error(res ? (res.error || res.message || 'Unknown error') : 'No response from server');
      }
      state.dbConnected = true;
      updateConnectionIndicator('online', 'Connected to Cloud');
      showToast(`${sheetName} records updated online!`, 'success');
    } catch (err) {
      console.error('Cloud bulk save failed:', err);
      showToast(`Cloud bulk write failed: ${err.message}. Stored locally.`, 'warning');
    }
  } else {
    showToast(`Stored locally inside offline workspace.`, 'info');
  }
}

/**
 * Sends a delete row POST request to Apps Script.
 */
async function cloudDeleteRecord(sheetName, keyColumn, keyValue) {
  // --- DELETE LOCALLY FIRST (non-blocking) ---
  const sheetKey = getFrontendSheetKey(sheetName);
  const backendSheetName = getBackendSheetName(sheetKey);
  state.db[sheetKey] = state.db[sheetKey].filter(item => {
    const value = getFieldValueByVariants(item, keyColumn);
    return !value || value.toString() !== keyValue.toString();
  });

  // Re-render immediately — no gray-out
  renderActiveTab();

  if (state.googleSheetsUrl && state.googleSheetsUrl.trim() !== '') {
    // Sync deletion to cloud silently in the background
    try {
      const res = await postCloudAction({
        action: 'deleteRecord',
        sheetName: backendSheetName,
        keyColumn: keyColumn,
        keyValue: keyValue
      });
      if (!res.success) {
        throw new Error(res.error);
      }
      showToast(`Deleted from cloud successfully.`, 'success');
    } catch(err) {
      console.error(err);
      if (err.message.includes('CORS') || err.message.includes('Failed to fetch')) {
        showToast('CORS error: Please redeploy Google Apps Script with "Anyone" access', 'danger');
      } else {
        showToast(`Cloud delete failed. Deleted locally.`, 'warning');
      }
    }
  } else {
    showToast('Deleted locally from workspace.', 'info');
  }
}

// --- MOBILE SIDEBAR HELPERS ---
function openMobileSidebar() {
  const sidebar = document.getElementById('sidebar-container');
  const backdrop = document.getElementById('sidebar-backdrop');
  sidebar.classList.add('active');
  if (backdrop) {
    backdrop.style.display = 'block';
    // Force a reflow to trigger the transition
    void backdrop.offsetWidth;
    backdrop.classList.add('active');
  }
}

function closeMobileSidebar() {
  const sidebar = document.getElementById('sidebar-container');
  const backdrop = document.getElementById('sidebar-backdrop');
  sidebar.classList.remove('active');
  if (backdrop) {
    backdrop.classList.remove('active');
    // Hide after the fade-out transition completes
    setTimeout(() => {
      backdrop.style.display = 'none';
    }, 220);
  }
}

// --- NAVIGATION & TABS ---
function setupEventListeners() {
  // Top level tabs
  document.querySelectorAll('.nav-item a').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const tabId = btn.closest('.nav-item').dataset.tab;
      switchTab(tabId);

      // Close mobile sidebar if open
      closeMobileSidebar();
    });
  });

  // Mobile hamburger menu toggle
  document.getElementById('hamburger-toggle').addEventListener('click', () => {
    const sidebar = document.getElementById('sidebar-container');
    const isOpen = sidebar.classList.contains('active');
    if (isOpen) {
      closeMobileSidebar();
    } else {
      openMobileSidebar();
    }
  });

  // Tap sidebar backdrop to close sidebar
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  if (sidebarBackdrop) {
    sidebarBackdrop.addEventListener('click', () => closeMobileSidebar());
  }
  
  // Inner Subtabs listeners
  setupSubTabs('food-sub-tabs', (subTabId) => {
    state.activeFoodSubTab = subTabId;
    renderFoodTab();
  });
  setupSubTabs('school-sub-tabs', (subTabId) => {
    state.activeSchoolSubTab = subTabId;
    renderSchoolTab();
  });
  setupSubTabs('medical-sub-tabs', (subTabId) => {
    state.activeMedicalSubTab = subTabId;
    renderMedicalTab();
  });
  setupSubTabs('finance-sub-tabs', (subTabId) => {
    state.activeFinanceSubTab = subTabId;
    renderFinanceTab();
  });

  document.querySelectorAll('#documents-sub-tabs .sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#documents-sub-tabs .sub-tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      switchDocumentsFilter(btn.dataset.docfilter || 'all');
    });
  });

  const documentFileInput = document.getElementById('document-form-file');
  if (documentFileInput) {
    documentFileInput.addEventListener('change', handleDocumentFileChange);
  }

  const saveBudgetBtn = document.getElementById('save-budget-btn');
  if (saveBudgetBtn) saveBudgetBtn.addEventListener('click', saveBudgetAllocation);
  ['budget-amount', 'budget-spent'].forEach(id => {
    const input = document.getElementById(id);
    if (input) input.addEventListener('input', updateBudgetBalancePreview);
  });
  updateBudgetBalancePreview();
  ['budget-report-period', 'donor-budget-period'].forEach(id => {
    const periodInput = document.getElementById(id);
    if (periodInput) {
      periodInput.addEventListener('change', () => {
        renderFinanceReports();
        renderDonorBudgets();
      });
    }
  });
  
  // Color Picker Change Listeners (visual preview update)
  const primaryInput = document.getElementById('settings-primary-color');
  const secondaryInput = document.getElementById('settings-secondary-color');
  if (primaryInput && secondaryInput) {
    primaryInput.addEventListener('input', (e) => {
      document.getElementById('settings-primary-hex').innerText = e.target.value.toUpperCase();
    });
    secondaryInput.addEventListener('input', (e) => {
      document.getElementById('settings-secondary-hex').innerText = e.target.value.toUpperCase();
    });
  }
  
  // Modal Close buttons
  document.querySelectorAll('.modal-close-btn, .btn-close-modal').forEach(btn => {
    btn.addEventListener('click', closeModal);
  });
  
  // Theme Toggle
  document.getElementById('theme-toggle').addEventListener('click', () => {
    document.body.classList.toggle('light-theme');
    const isLight = document.body.classList.contains('light-theme');
    document.getElementById('theme-icon').innerHTML = isLight 
      ? '<path d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364-6.364l-.707.707M6.343 17.657l-.707.707m0-12.728l.707.707m11.314 11.314l.707.707M12 8a4 4 0 100 8 4 4 0 000-8z"/>'
      : '<path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/>';
    // Refresh active tab to ensure charts look beautiful with new theme contrast
    renderActiveTab();
  });
  
  // Logout
  document.getElementById('logout-btn').addEventListener('click', logout);
  
  // Connection Test
  document.getElementById('test-conn-btn').addEventListener('click', testConnectionAction);
  const saveAdminOtpBtn = document.getElementById('save-admin-otp-btn');
  if (saveAdminOtpBtn) {
    saveAdminOtpBtn.addEventListener('click', saveAdminOtpEmail);
  }
  const savePrintProfileBtn = document.getElementById('save-print-profile-btn');
  if (savePrintProfileBtn) {
    savePrintProfileBtn.addEventListener('click', savePrintProfileSettings);
  }

  const childPhotoInput = document.getElementById('child-form-photo');
  if (childPhotoInput) {
    childPhotoInput.addEventListener('change', handleChildPortraitChange);
  }

  setupTablePrintButtons();
}

function setupTablePrintButtons() {
  const tableNodes = document.querySelectorAll('.table-container table.app-table');
  tableNodes.forEach((table, index) => {
    if (!table.id) {
      table.id = `table_${index + 1}`;
    }
    const container = table.closest('.table-container');
    if (!container || container.querySelector('.table-print-action')) return;

    const wrapper = document.createElement('div');
    wrapper.className = 'table-print-action';
    wrapper.innerHTML = `
      <button class="btn btn-secondary" onclick="printTableById('${table.id}')">
        <svg viewBox="0 0 24 24"><path d="M6 9V2h12v7m-2 11H8a2 2 0 01-2-2v-5h12v5a2 2 0 01-2 2zM6 13H4a2 2 0 01-2-2V9a2 2 0 012-2h16a2 2 0 012 2v2a2 2 0 01-2 2h-2"/></svg>
        <span>Print Table</span>
      </button>
    `;
    container.insertBefore(wrapper, table);
  });
}

function printTableById(tableId) {
  const table = document.getElementById(tableId);
  if (!table) return;
  const profile = getCurrentPrintProfile();

  const tableTitle = table.dataset.printTitle || document.getElementById('header-title-text').innerText || 'Orphanage Report';
  const printableTable = table.cloneNode(true);
  const rows = printableTable.querySelectorAll('tr');

  rows.forEach(row => {
    const sourceCells = Array.from(table.rows[row.rowIndex]?.cells || []);
    const printCells = Array.from(row.cells);
    const removalIndexes = [];

    sourceCells.forEach((cell, idx) => {
      const text = (cell.innerText || '').toLowerCase();
      const isActionCol = text.includes('action') || text.includes('audit control');
      const isHidden = cell.classList.contains('staff-admin-only') || cell.classList.contains('admin-only');
      if (isActionCol || isHidden) removalIndexes.push(idx);
    });

    removalIndexes.sort((a, b) => b - a).forEach(i => {
      if (printCells[i]) printCells[i].remove();
    });
  });

  const now = new Date();
  const printWindow = window.open('', '_blank', 'width=1200,height=800');
  if (!printWindow) {
    showToast('Allow popups to print reports.', 'warning');
    return;
  }

  // Determine logo display (URL or text)
  const logoHtml = profile.logo.startsWith('http') 
    ? `<img src="${profile.logo}" alt="Logo" style="width:64px; height:64px; object-fit:contain;border-radius:50%;">`
    : `<div class="logo">${profile.logo}</div>`;

  printWindow.document.write(`
    <html>
      <head>
        <title>${tableTitle}</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 20px; color: #0f172a; }
          .header { display:flex; justify-content:space-between; align-items:flex-start; border-bottom:2px solid #0d9488; padding-bottom:12px; margin-bottom:16px; }
          .logo { width:64px; height:64px; border-radius:50%; background:#0d9488; color:#fff; display:flex; align-items:center; justify-content:center; font-size:30px; font-weight:700; }
          .brand h1 { margin:0; font-size:24px; }
          .brand p { margin:2px 0; font-size:12px; color:#334155; }
          .meta { text-align:right; font-size:12px; color:#334155; }
          .print-footer { margin-top:30px; border-top:1px solid #cbd5e1; padding-top:12px; font-size:11px; line-height:1.6; color:#64748b; }
          .stamp { width:120px; height:40px; border:2px dashed #0d9488; display:flex; align-items:center; justify-content:center; font-weight:bold; color:#0d9488; margin-top:20px; }
          table { width:100%; border-collapse:collapse; margin-top:10px; }
          th, td { border:1px solid #cbd5e1; padding:8px; font-size:12px; vertical-align:top; }
          th { background:#f1f5f9; text-transform:uppercase; font-size:11px; letter-spacing:0.04em; }
          td img { max-width:56px; max-height:70px; border-radius:6px; }
        </style>
      </head>
      <body>
        <div class="header">
          <div style="display:flex; gap:14px;">
            ${logoHtml}
            <div class="brand">
              <h1>${profile.name}</h1>
              <p>${profile.address}</p>
              <p>Tel: ${profile.phone} | Email: ${profile.email}</p>
            </div>
          </div>
          <div class="meta">
            <div><strong>${tableTitle}</strong></div>
            <div>Printed: ${now.toLocaleString()}</div>
          </div>
        </div>
        <div class="stamp">AUTHORIZED</div>
        ${printableTable.outerHTML}
        ${getPrintFooterHtml()}
      </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

function setupSubTabs(containerId, callback) {
  const container = document.getElementById(containerId);
  if (!container) return;
  
  container.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.sub-tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      callback(btn.dataset.subtab);
    });
  });
}

function switchTab(tabId) {
  state.activeTab = tabId;
  
  // Toggle Nav active state
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.remove('active');
    if (item.dataset.tab === tabId) {
      item.classList.add('active');
    }
  });
  
  // Toggle Section active state
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.remove('active');
  });
  
  const targetPanel = document.getElementById(`${tabId}-panel`);
  if (targetPanel) {
    targetPanel.classList.add('active');
  }
  
  renderActiveTab();
}

function renderActiveTab() {
  const titleMap = {
    'dashboard': { title: 'Operational Dashboard', desc: 'Real-time overview of metrics and operations' },
    'home': { title: 'Home Management', desc: 'Track children, rooms, beds, attendance and chores' },
    'food': { title: 'Food & Nutrition', desc: 'Meal schedules, calorie calculators, and kitchen stock logs' },
    'school': { title: 'Schooling & Academics', desc: 'Track enrollments, school fee balances, and report cards' },
    'medical': { title: 'Medical Clinic & Logs', desc: 'Dispense medicine, manage health files, and schedule vaccines' },
    'finances': { title: 'Financial Treasury', desc: 'Record donations, ledger expenditures, and print auditing bills' },
    'donors': { title: 'Transparency & Donors', desc: 'Impact ratios, public transparent feeds, and tax-receipt generation' },
    'website': { title: 'IK Hope Center Website', desc: 'Visit the public website without leaving the application' },
    'documents': { title: 'Documents Vault', desc: 'Upload PDFs, images, photo gallery entries, and document URLs stored in the cloud' },
    'settings': { title: 'Database & Settings', desc: 'Configure cloud Apps Script endpoint and manage security credentials' }
  };
  
  const currentDetails = titleMap[state.activeTab];
  if (currentDetails) {
    document.getElementById('header-title-text').innerText = currentDetails.title;
    document.getElementById('header-desc-text').innerText = currentDetails.desc;
  }
  
  switch (state.activeTab) {
    case 'dashboard':
      renderDashboardTab();
      break;
    case 'home':
      renderHomeTab();
      break;
    case 'food':
      renderFoodTab();
      break;
    case 'school':
      renderSchoolTab();
      break;
    case 'medical':
      renderMedicalTab();
      break;
    case 'finances':
      renderFinanceTab();
      break;
    case 'donors':
      renderDonorsTab();
      break;
    case 'documents':
      renderDocumentsTab();
      break;
    case 'settings':
      renderSettingsTab();
      break;
  }
}

// --- UTILITY: NAME ANONYMIZATION ---
function formatChildName(childId, realName) {
  if (state.currentUser && state.currentUser.role === 'Donor-Viewer') {
    return `<span class="anonymized-badge">Child-${childId}</span>`;
  }
  const displayName = realName || 'Unknown';
  return `
    <div class="child-meta">
      <div class="child-avatar-mini">${displayName.substring(0,2).toUpperCase()}</div>
      <div>
        <div style="font-weight:600">${displayName}</div>
        <div style="font-size:0.75rem; color:var(--text-muted)">ID: ${childId}</div>
      </div>
    </div>
  `;
}

function getChildView(child) {
  return {
    id: child.ID || child.id || 'UN',
    name: child.FullName || child.name || 'Unknown',
    age: child.DateOfBirth || child.age || '',
    gender: child.Gender || child.gender || 'Unknown',
    entryDate: child.AdmissionDate || child.entryDate || '',
    guardianName: child.GuardianName || child.guardianName || '',
    guardianPhone: child.GuardianContact || child.guardianPhone || '',
    roomNumber: child.RoomID || child.roomNumber || child.RoomNumber || '',
    bedNumber: child.BedNumber || child.bedNumber || '',
    status: child.Status || child.status || 'Unknown',
    sleepingInSchool: child.SleepingInSchool ?? child.sleepingInSchool ?? child.sleepingAtHome,
    schoolStatus: child.SchoolStatus || child.schoolStatus || 'Active',
    portraitUrl: getChildPortraitSource(child.PortraitUrl || child.Portrait || child.portraitUrl || child.portrait || '')
  };
}

function getChildPortraitSource(value) {
  let source = String(value || '').trim();
  const imageFormula = source.match(/^=IMAGE\(\s*"([^"]+)"/i);
  if (imageFormula) source = imageFormula[1].trim();

  if (/^https?:\/\/drive\.google\.com\//i.test(source)) {
    const filePathId = source.match(/\/file\/d\/([^/?#]+)/i);
    const queryId = source.match(/[?&]id=([^&#]+)/i);
    const fileId = filePathId ? filePathId[1] : (queryId ? queryId[1] : '');
    if (fileId) {
      return `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}`;
    }
  }

  return source;
}

function childSleepsAtHome(child) {
  const value = child.sleepingInSchool;
  if (value === undefined || value === null || value === '') {
    return !!(child.roomNumber && child.bedNumber);
  }
  return value === true || String(value).toLowerCase() === 'true' || String(value) === '1';
}

function getRoomView(room) {
  return {
    id: room.ID || room.id || '',
    roomNumber: room.RoomNumber || room.roomNumber || '',
    capacity: room.Capacity || room.capacity || 0,
    genderType: room.RoomType || room.genderType || '',
    floor: room.Floor || room.floor || '',
    supervisor: room.Supervisor || room.supervisor || '',
    notes: room.Notes || room.notes || ''
  };
}

function getPortraitThumbnail(child) {
  if (child.portraitUrl) {
    return `<img src="${escapeHtml(child.portraitUrl)}" alt="Portrait of ${escapeHtml(child.name)}" class="child-portrait-thumb">`;
  }
  const initials = (child.name || 'UN').substring(0, 2).toUpperCase();
  return `<div class="child-avatar-mini" style="width:46px;height:56px;border-radius:10px">${initials}</div>`;
}

function createPortraitFallback(name) {
  const fallback = document.createElement('div');
  fallback.className = 'child-avatar-mini';
  fallback.style.cssText = 'width:46px;height:56px;border-radius:10px';
  fallback.textContent = (name || 'UN').substring(0, 2).toUpperCase();
  fallback.setAttribute('aria-label', 'Portrait unavailable');
  return fallback;
}

function updateChildPortraitPreview(url) {
  const preview = document.getElementById('child-form-photo-preview');
  if (!preview) return;

  if (url) {
    preview.src = url;
    preview.style.display = 'block';
  } else {
    preview.src = '';
    preview.style.display = 'none';
  }
}

function handleChildPortraitChange(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  if (file.size > 2.5 * 1024 * 1024) {
    showToast('Portrait image is too large. Use a file below 2.5MB.', 'warning');
    event.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onerror = () => {
    showToast('Could not read the selected portrait image.', 'danger');
    event.target.value = '';
  };
  reader.onload = () => {
    const source = typeof reader.result === 'string' ? reader.result : '';
    const image = new Image();
    image.onerror = () => {
      showToast('The selected file is not a supported image.', 'warning');
      event.target.value = '';
    };
    image.onload = () => {
      const maxCellCharacters = 45000;
      let scale = Math.min(1, 640 / image.naturalWidth, 640 / image.naturalHeight);
      let quality = 0.82;
      let compressed = '';

      for (let attempt = 0; attempt < 14; attempt++) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) {
          showToast('This browser could not process the portrait image.', 'danger');
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        compressed = canvas.toDataURL('image/jpeg', quality);
        if (compressed.length <= maxCellCharacters) break;

        if (quality > 0.46) quality = Math.max(0.46, quality - 0.12);
        else {
          scale *= 0.8;
          quality = 0.7;
        }
      }

      if (!compressed || compressed.length > maxCellCharacters) {
        showToast('Could not compress this portrait enough to store it in the sheet.', 'warning');
        return;
      }

      state.pendingChildPortraitDataUrl = compressed;
      updateChildPortraitPreview(compressed);
    };
    image.src = source;
  };
  reader.readAsDataURL(file);
}

function getChildNameById(childId) {
  const child = state.db.children.find(c => {
    const childKey = c.ID || c.id;
    return childKey && childKey.toString() === childId.toString();
  });
  if (!child) return `Child-${childId}`;
  
  if (state.currentUser && state.currentUser.role === 'Donor-Viewer') {
    return `Child-${childId}`;
  }
  return child.FullName || child.name || `Child-${childId}`;
}

// --- 1. DASHBOARD TAB ---
function renderDashboardTab() {
  const totalKids = state.db.children.filter(c => getChildView(c).status !== 'Discharged').length;
  
  // Rooms Occupancy
  const totalBeds = state.db.rooms.reduce((acc, r) => acc + parseInt(getRoomView(r).capacity || 0), 0);
  const occupiedBeds = state.db.children.filter(c => {
    const child = getChildView(c);
    return child.status !== 'Discharged' && child.roomNumber;
  }).length;
  const occupancyRate = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;
  
  // Outstanding school fees
  const pendingFees = state.db.school_fees.reduce((acc, f) => acc + getFeeBalance(f), 0);
  
  // Food Low Stock Items count
  const lowStockCount = state.db.food_inventory.filter(item => {
    const stock = parseFloat(item.currentStock || 0);
    return stock < 10; // Simple low stock threshold
  }).length;
  
  // Render metrics HTML with conditional colors
  const totalKidsEl = document.getElementById('db-metric-total-children');
  const occupancyEl = document.getElementById('db-metric-occupancy');
  const feesEl = document.getElementById('db-metric-fees');
  const stockEl = document.getElementById('db-metric-stock');

  // Remove existing color classes first
  [totalKidsEl, occupancyEl, feesEl, stockEl].forEach(el => {
    el.classList.remove(
      'metric-value-green', 'metric-value-yellow', 'metric-value-red',
      'metric-value-blue', 'metric-value-deep-blue', 'metric-value-royal-pink'
    );
  });

  // Children supported — always green
  totalKidsEl.innerText = totalKids;
  totalKidsEl.classList.add('metric-value-green');

  // Room occupancy — deep blue
  occupancyEl.innerText = `${occupancyRate}%`;
  occupancyEl.classList.add('metric-value-deep-blue');

  // Outstanding fees — always red on this card
  feesEl.innerText = formatCurrency(pendingFees);
  feesEl.classList.add('metric-value-red');

  // Low kitchen stock — yellow when alerts exist, green when healthy
  stockEl.innerText = lowStockCount;
  if (lowStockCount > 0) {
    stockEl.classList.add('metric-value-yellow');
  } else {
    stockEl.classList.add('metric-value-green');
  }

  document.getElementById('db-metric-occupancy-sub').innerText = `${occupiedBeds} / ${totalBeds} Beds Occupied`;
  
  const scheduleCharts = window.requestIdleCallback
    ? (cb) => requestIdleCallback(cb, { timeout: 800 })
    : (cb) => setTimeout(cb, 50);
  scheduleCharts(() => {
    if (typeof Chart === 'undefined') {
      setTimeout(renderDashboardCharts, 150);
      return;
    }
    renderDashboardCharts();
  });

  renderDashboardActivityFeed();
}

function renderDashboardActivityFeed() {
  const feedList = document.getElementById('dashboard-feed-list');
  if (!feedList) return;
  feedList.innerHTML = '';

  const activityItems = [];

  state.db.donations.slice(0, 20).forEach(donation => {
    const donorName = donation.DonorName || donation.donorName || 'Anonymous';
    const amount = formatCurrency(parseFloat(donation.Amount || donation.amount || 0));
    activityItems.push({
      title: `${amount} received from ${donorName}`,
      date: donation.Date || donation.date || '',
      icon: '💖',
      category: 'Donations'
    });
  });

  state.db.finances.slice(0, 20).forEach(transaction => {
    const flowType = (transaction.Type || transaction.type || '').toUpperCase();
    activityItems.push({
      title: `${flowType}: ${transaction.Description || transaction.description || 'No description'}`,
      date: transaction.Date || transaction.date || '',
      icon: flowType === 'INCOME' ? '💸' : '💳',
      category: 'Finances'
    });
  });

  state.db.school_fees.slice(0, 15).forEach(fee => {
    const childName = getChildNameById(fee.ChildId || fee.childId);
    activityItems.push({
      title: `School fee for ${childName}: ${formatCurrency(getFeeBalance(fee))}`,
      date: fee.DueDate || fee.dueDate || '',
      icon: '📚',
      category: 'Schooling'
    });
  });

  activityItems.sort((a, b) => {
    const dateA = new Date(a.date);
    const dateB = new Date(b.date);
    if (isNaN(dateA)) return 1;
    if (isNaN(dateB)) return -1;
    return dateB - dateA;
  });

  const fragment = document.createDocumentFragment();
  activityItems.slice(0, 8).forEach(act => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:12px;border-bottom:1px solid var(--border-color)';
    row.innerHTML = `
      <div style="font-size:1.5rem">${act.icon}</div>
      <div style="flex-grow:1;min-width:0">
        <div style="font-weight:600;font-size:0.85rem;word-break:break-word">${act.title}</div>
        <div style="font-size:0.75rem;color:var(--text-muted)">${act.category} &bull; ${act.date || '—'}</div>
      </div>
    `;
    fragment.appendChild(row);
  });
  feedList.appendChild(fragment);
}

function renderDashboardCharts() {
  const occupancyCanvas = document.getElementById('chart-occupancy-canvas');
  const financeCanvas = document.getElementById('chart-finance-canvas');
  if (!occupancyCanvas || !financeCanvas || typeof Chart === 'undefined') return;

  const ctxOccupancy = occupancyCanvas.getContext('2d');
  const ctxFinances = financeCanvas.getContext('2d');

  if (state.charts.occupancy) state.charts.occupancy.destroy();
  if (state.charts.finances) state.charts.finances.destroy();

  const textMain = getComputedStyle(document.body).getPropertyValue('--text-main').trim();
  const textMuted = getComputedStyle(document.body).getPropertyValue('--text-muted').trim();
  const primaryColor = getComputedStyle(document.body).getPropertyValue('--primary').trim();
  const secondaryColor = getComputedStyle(document.body).getPropertyValue('--secondary').trim();
  const accentColor = getComputedStyle(document.body).getPropertyValue('--accent').trim();
  const dangerColor = getComputedStyle(document.body).getPropertyValue('--danger').trim();
  const chartAnim = isMobileViewport() ? false : { duration: 350 };
  const dpr = isMobileViewport() ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  Chart.defaults.devicePixelRatio = dpr;
  
  // 1. Occupancy Doughnut Chart
  const boysCount = state.db.children.filter(c => {
    const child = getChildView(c);
    return child.status !== 'Discharged' && child.gender === 'Boy';
  }).length;
  const girlsCount = state.db.children.filter(c => {
    const child = getChildView(c);
    return child.status !== 'Discharged' && child.gender === 'Girl';
  }).length;
  const totalBeds = state.db.rooms.reduce((acc, r) => acc + parseInt(getRoomView(r).capacity || 0), 0);
  const occupied = boysCount + girlsCount;
  const emptyBeds = Math.max(0, totalBeds - occupied);
  
  state.charts.occupancy = new Chart(ctxOccupancy, {
    type: 'doughnut',
    data: {
      labels: ['Boys', 'Girls', 'Available Beds'],
      datasets: [{
        data: [boysCount, girlsCount, emptyBeds],
        backgroundColor: [secondaryColor, accentColor, ROYAL_PINK],
        borderColor: 'rgba(0, 0, 0, 0.1)',
        borderWidth: 1
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: chartAnim,
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: textMain, boxWidth: 12, padding: 10 }
        }
      }
    }
  });
  
  // 2. Finance Bar Chart (Income vs Expense)
  // Group finances by category or month (using recent 5 entries as demo)
  const finances = state.db.finances || [];
  let incomeTotal = 0;
  let expenseTotal = 0;
  
  finances.forEach(f => {
    const amt = parseFloat(f.amount ?? f.Amount ?? 0) || 0;
    const flowType = (f.type || f.Type || '').toString();
    if (flowType === 'Income') incomeTotal += amt;
    else if (flowType === 'Expense') expenseTotal += amt;
  });
  
  try {
    state.charts.finances = new Chart(ctxFinances, {
      type: 'bar',
      data: {
        labels: ['Treasury Totals'],
        datasets: [
          {
            label: 'Total Funding Received',
            data: [incomeTotal],
            backgroundColor: primaryColor || '#0d9488',
            borderRadius: 8
          },
          {
            label: 'Operational Expenditures',
            data: [expenseTotal],
            backgroundColor: dangerColor || '#ef4444',
            borderRadius: 8
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: chartAnim,
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: textMain, boxWidth: 12, padding: 10 }
          },
          tooltip: {
            callbacks: {
              label: context => `${context.dataset.label}: ${formatCurrency(context.parsed.y)}`
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            grid: { color: 'rgba(100, 110, 140, 0.1)' },
            ticks: {
              color: textMuted,
              callback: value => formatCurrency(value)
            }
          },
          x: {
            grid: { display: false },
            ticks: { color: textMuted }
          }
        }
      }
    });
  } catch (chartErr) {
    console.error('Finance ledger chart failed to render:', chartErr);
  }
}

// --- 2. HOME MANAGEMENT TAB ---
function renderHomeTab() {
  const childrenList = document.getElementById('home-children-table-body');
  childrenList.innerHTML = '';
  
  // Use DocumentFragment for better performance
  const fragment = document.createDocumentFragment();
  
  state.db.children.forEach(rawChild => {
    const child = getChildView(rawChild);
    const childKey = child.id || 'UN';
    const bedLabel = child.bedNumber || '-';
    const guardianLabel = child.guardianName ? `${child.guardianName} (${child.guardianPhone || '-'})` : '-';
    const actionButtons = `
      <button class="btn btn-secondary btn-icon-only staff-admin-only" onclick="editChildModal('${childKey}')" title="Edit Profile">
        <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7m-8.5-4.5a2.121 2.121 0 113 3L7 19l-4 1 1-4L14.5 7.5z"/></svg>
      </button>
      <button class="btn btn-danger btn-icon-only admin-only" onclick="deleteChild('${childKey}')" title="Discharge / Delete">
        <svg viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
      </button>
    `;
     
    const badgeClass = child.status === 'Active' ? 'badge-success' : 'badge-danger';
    const sleepingInSchool = childSleepsAtHome(child);
     
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${getPortraitThumbnail(child)}</td>
      <td>${formatChildName(childKey, child.name)}</td>
      <td>${child.age || '-'}</td>
      <td>${child.gender}</td>
      <td>${child.entryDate || '-'}</td>
      <td>${state.currentUser.role === 'Donor-Viewer' ? '<span class="text-muted">[Hidden]</span>' : guardianLabel}</td>
      <td>${sleepingInSchool
        ? `<span class="badge badge-info">Room ${child.roomNumber || '-'} (Bed ${bedLabel})</span>`
        : '<span class="badge badge-info">Not sleeping here</span>'}</td>
      <td><span class="badge ${badgeClass}">${child.status}</span><br>
        <span class="badge ${child.schoolStatus === 'Inactive' ? 'badge-danger' : 'badge-success'}">School: ${escapeHtml(child.schoolStatus)}</span></td>
      <td>
        <div style="display:flex; gap:6px">
          ${actionButtons}
        </div>
      </td>
    `;
    const portraitImage = tr.querySelector('.child-portrait-thumb');
    if (portraitImage) {
      portraitImage.addEventListener('error', () => {
        portraitImage.replaceWith(createPortraitFallback(child.name));
      }, { once: true });
    }
    fragment.appendChild(tr);
  });
  childrenList.appendChild(fragment);
  
  // Render Rooms occupancy grid
  const roomsGrid = document.getElementById('home-rooms-grid');
  roomsGrid.innerHTML = '';
  
  state.db.rooms.forEach(rawRoom => {
    const room = getRoomView(rawRoom);
    // Calculate actual current occupancy
    const currentOccupied = state.db.children.filter(c => {
      const child = getChildView(c);
      return child.status !== 'Discharged' &&
        child.roomNumber && room.roomNumber &&
        child.roomNumber.toString() === room.roomNumber.toString();
    }).length;
    const capacity = parseInt(room.capacity || 0);
    const availableBeds = Math.max(0, capacity - currentOccupied);
    const progressPercent = capacity > 0 ? Math.min(100, Math.round((currentOccupied / capacity) * 100)) : 0;
    
    roomsGrid.innerHTML += `
      <div class="metric-card room-card" style="flex-direction:column; align-items:stretch; gap:12px">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px">
          <h4 style="font-size:1.1rem; color:var(--text-main)">Room ${room.roomNumber}</h4>
          <span class="badge badge-info">${room.genderType}</span>
        </div>
        <div style="font-size:0.8rem; color:var(--text-muted)">Capacity: ${capacity} beds</div>
        <div class="beds-available-royal">${availableBeds} bed${availableBeds === 1 ? '' : 's'} available</div>
        <div>
          <div style="display:flex; justify-content:space-between; font-size:0.75rem; margin-bottom:4px">
            <span>Occupancy</span>
            <span>${currentOccupied} / ${capacity} filled</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width: ${progressPercent}%"></div>
          </div>
        </div>
        <p style="font-size:0.75rem; color:var(--text-muted); font-style:italic">${room.notes || 'No notes added'}</p>
      </div>
    `;
  });
  
  applyRoleBasedVisibility();
}

// --- ROOM MANAGEMENT FUNCTIONS ---
function showAddRoomModal() {
  document.getElementById('room-modal-title').innerText = 'Add Dormitory Room';
  document.getElementById('room-form-roomNumber').value = '';
  document.getElementById('room-form-number').value = '';
  document.getElementById('room-form-capacity').value = '';
  document.getElementById('room-form-gender').value = 'Boys';
  document.getElementById('room-form-floor').value = 'Ground';
  document.getElementById('room-form-supervisor').value = '';
  document.getElementById('room-form-notes').value = '';
  openModal('room-modal');
}

function editRoomModal(roomNumber) {
  const room = state.db.rooms.find(r => {
    const roomKey = r.RoomNumber || r.roomNumber;
    return roomKey && roomKey.toString() === roomNumber.toString();
  });
  if (!room) return;
  const viewRoom = getRoomView(room);
  
  document.getElementById('room-modal-title').innerText = 'Edit Room';
  document.getElementById('room-form-roomNumber').value = viewRoom.roomNumber;
  document.getElementById('room-form-number').value = viewRoom.roomNumber;
  document.getElementById('room-form-capacity').value = viewRoom.capacity;
  document.getElementById('room-form-gender').value = viewRoom.genderType;
  document.getElementById('room-form-floor').value = viewRoom.floor || 'Ground';
  document.getElementById('room-form-supervisor').value = viewRoom.supervisor || '';
  document.getElementById('room-form-notes').value = viewRoom.notes || '';
  openModal('room-modal');
}

async function saveRoomSubmit() {
  const roomNumber = document.getElementById('room-form-number').value.trim();
  const capacity = document.getElementById('room-form-capacity').value;
  const genderType = document.getElementById('room-form-gender').value;
  const floor = document.getElementById('room-form-floor').value;
  const supervisor = document.getElementById('room-form-supervisor').value.trim();
  const notes = document.getElementById('room-form-notes').value.trim();
  
  if (!roomNumber || !capacity) {
    showToast('Room number and capacity are required!', 'warning');
    return;
  }
  
  const record = {
    ID: 'room_' + Date.now().toString().substr(-6),
    RoomNumber: roomNumber,
    Capacity: capacity,
    CurrentOccupancy: 0,
    RoomType: genderType,
    Floor: floor,
    Supervisor: supervisor,
    Notes: notes,
    LastModified: new Date().toISOString()
  };
  
  closeModal();
  await cloudSaveRecord('Rooms', record, 'ID');
  
  // Also save to local state
  const normalizedRecord = normalizeData('rooms', [record])[0];
  const existingIndex = state.db.rooms.findIndex(r => {
    const key = r.ID || r.id;
    return key && key.toString() === record.ID.toString();
  });
  if (existingIndex !== -1) {
    state.db.rooms[existingIndex] = normalizedRecord;
  } else {
    state.db.rooms.push(normalizedRecord);
  }
  renderHomeTab();
}

async function deleteRoom(roomNumber) {
  if (!confirm(`Are you sure you want to delete Room ${roomNumber}?`)) return;
  
  // Check if room has children
  const hasChildren = state.db.children.some(c => {
    const childRoom = c.RoomID || c.roomNumber || c.RoomNumber;
    return childRoom && childRoom.toString() === roomNumber.toString();
  });
  if (hasChildren) {
    showToast('Cannot delete room with assigned children!', 'danger');
    return;
  }
  
  const index = state.db.rooms.findIndex(r => {
    const roomKey = r.RoomNumber || r.roomNumber;
    return roomKey && roomKey.toString() === roomNumber.toString();
  });
  if (index !== -1) {
    state.db.rooms.splice(index, 1);
    renderHomeTab();
    showToast('Room deleted successfully!', 'success');
    
    // Delete from cloud if connected
    if (state.googleSheetsUrl && state.dbConnected) {
      try {
        await postCloudAction({
          action: 'deleteRecord',
          sheetName: 'Rooms',
          keyColumn: 'RoomNumber',
          keyValue: roomNumber
        });
      } catch(e) {
        console.warn('Cloud delete failed:', e);
      }
    }
  }
}

function showAddChildModal() {
  document.getElementById('child-modal-title').innerText = 'Enroll New Child';
  state.pendingChildPortraitDataUrl = '';
  document.getElementById('child-form-id').value = 'c_' + Date.now().toString().substr(-6);
  document.getElementById('child-form-name').value = '';
  document.getElementById('child-form-age').value = '';
  document.getElementById('child-form-gender').value = 'Boy';
  document.getElementById('child-form-entry').value = new Date().toISOString().substring(0,10);
  document.getElementById('child-form-guardian').value = '';
  document.getElementById('child-form-phone').value = '';
  
  // Populate room numbers select dynamically
  const roomSelect = document.getElementById('child-form-room');
  roomSelect.innerHTML = '<option value="">Select a room</option>';
  state.db.rooms.forEach(r => {
    const room = getRoomView(r);
    roomSelect.innerHTML += `<option value="${room.roomNumber}">Room ${room.roomNumber} (${room.genderType})</option>`;
  });
  
  document.getElementById('child-form-bed').value = '1';
  document.getElementById('child-form-status').value = 'Active';
  document.getElementById('child-form-sleeping').value = 'true';
  document.getElementById('child-form-school-status').value = 'Active';
  updateChildBedControls();
  document.getElementById('child-form-photo').value = '';
  updateChildPortraitPreview('');
  
  openModal('child-modal');
}

function editChildModal(id) {
  const child = state.db.children.find(c => (c.ID || c.id) && (c.ID || c.id).toString() === id.toString());
  if (!child) return;
  const childView = getChildView(child);
  
  document.getElementById('child-modal-title').innerText = 'Edit Child Profile';
  state.pendingChildPortraitDataUrl = childView.portraitUrl || '';
  document.getElementById('child-form-id').value = childView.id;
  document.getElementById('child-form-name').value = childView.name;
  document.getElementById('child-form-age').value = childView.age;
  document.getElementById('child-form-gender').value = childView.gender;
  document.getElementById('child-form-entry').value = childView.entryDate;
  document.getElementById('child-form-guardian').value = childView.guardianName;
  document.getElementById('child-form-phone').value = childView.guardianPhone;
  
  const roomSelect = document.getElementById('child-form-room');
  roomSelect.innerHTML = '<option value="">Select a room</option>';
  state.db.rooms.forEach(r => {
    const room = getRoomView(r);
    const childRoomNum = childView.roomNumber;
    const selected = childRoomNum && room.roomNumber && childRoomNum.toString() === room.roomNumber.toString() ? 'selected' : '';
    roomSelect.innerHTML += `<option value="${room.roomNumber}" ${selected}>Room ${room.roomNumber} (${room.genderType})</option>`;
  });
  
  document.getElementById('child-form-bed').value = childView.bedNumber || '';
  document.getElementById('child-form-status').value = childView.status;
  document.getElementById('child-form-sleeping').value = childSleepsAtHome(childView) ? 'true' : 'false';
  document.getElementById('child-form-school-status').value = childView.schoolStatus || 'Active';
  updateChildBedControls();
  document.getElementById('child-form-photo').value = '';
  updateChildPortraitPreview(state.pendingChildPortraitDataUrl);
  
  openModal('child-modal');
}

function updateChildBedControls() {
  const sleeping = document.getElementById('child-form-sleeping').value === 'true';
  document.getElementById('child-form-room').disabled = !sleeping;
  document.getElementById('child-form-bed').disabled = !sleeping;
  updateChildBedWarning();
}

function updateChildBedWarning() {
  const warning = document.getElementById('child-bed-warning');
  if (!warning) return true;
  const sleeping = document.getElementById('child-form-sleeping').value === 'true';
  const roomNumber = document.getElementById('child-form-room').value.trim();
  const bedNumber = document.getElementById('child-form-bed').value.trim();
  const systemStatus = document.getElementById('child-form-status').value;
  if (!sleeping || systemStatus === 'Discharged' || !roomNumber || !bedNumber) {
    warning.textContent = '';
    warning.style.display = 'none';
    return true;
  }

  const childId = document.getElementById('child-form-id').value;
  const conflict = state.db.children.find(rawChild => {
    const child = getChildView(rawChild);
    if (String(child.id) === String(childId) || String(child.status).toLowerCase() === 'discharged') return false;
    const childSleeping = childSleepsAtHome(child);
    return childSleeping &&
      String(child.roomNumber).trim().toLowerCase() === roomNumber.toLowerCase() &&
      String(child.bedNumber).trim().toLowerCase() === bedNumber.toLowerCase();
  });

  if (conflict) {
    warning.textContent = `Bed ${bedNumber} in Room ${roomNumber} is already assigned to ${getChildView(conflict).name}. Choose another bed.`;
    warning.style.display = 'block';
    return false;
  }
  warning.textContent = '';
  warning.style.display = 'none';
  return true;
}

async function saveChildSubmit() {
  const sleepingInSchool = document.getElementById('child-form-sleeping').value === 'true';
  if (!updateChildBedWarning()) return;
  const roomId = sleepingInSchool ? document.getElementById('child-form-room').value : '';
  const bedNumber = sleepingInSchool ? document.getElementById('child-form-bed').value : '';
  const childId = document.getElementById('child-form-id').value;
  const childName = document.getElementById('child-form-name').value;
  const portraitUrl = state.pendingChildPortraitDataUrl || '';
  const record = {
    ID: childId,
    id: childId,
    FullName: childName,
    name: childName,
    DateOfBirth: document.getElementById('child-form-age').value,
    age: document.getElementById('child-form-age').value,
    Gender: document.getElementById('child-form-gender').value,
    gender: document.getElementById('child-form-gender').value,
    AdmissionDate: document.getElementById('child-form-entry').value,
    entryDate: document.getElementById('child-form-entry').value,
    Status: document.getElementById('child-form-status').value,
    status: document.getElementById('child-form-status').value,
    SleepingInSchool: sleepingInSchool,
    sleepingInSchool: sleepingInSchool,
    SchoolStatus: document.getElementById('child-form-school-status').value,
    schoolStatus: document.getElementById('child-form-school-status').value,
    RoomID: roomId,
    roomNumber: roomId,
    BedNumber: bedNumber,
    bedNumber: bedNumber,
    GuardianName: document.getElementById('child-form-guardian').value,
    guardianName: document.getElementById('child-form-guardian').value,
    GuardianContact: document.getElementById('child-form-phone').value,
    guardianPhone: document.getElementById('child-form-phone').value,
    PortraitUrl: portraitUrl,
    MedicalNotes: '',
    LastModified: new Date().toISOString()
  };
  
  if (!record.FullName || !record.DateOfBirth) {
    showToast('Name and Age are required!', 'danger');
    return;
  }
  
  if (sleepingInSchool && (!roomId || !bedNumber)) {
    showToast('Choose a room and bed for a child sleeping at the home.', 'warning');
    return;
  }

  if (state.googleSheetsUrl && state.googleSheetsUrl.trim() !== '') {
    try {
      const result = await postCloudAction({
        action: 'saveRecord',
        sheetName: 'Children',
        record,
        keyColumn: 'ID'
      });
      if (!result || !result.success) {
        if (result && /bed|room/i.test(result.error || '')) {
          showToast(result.error, 'warning');
        } else {
          showToast(result && result.error ? result.error : 'The cloud backend did not confirm the child record.', 'danger');
        }
        return;
      }
      state.dbConnected = true;
      updateConnectionIndicator('online', 'Connected to Cloud');
    } catch (error) {
      console.error('Unable to save child record to cloud:', error);
      showToast(`Child record was not saved to the shared sheet: ${error.message}`, 'danger');
      return;
    }
  }

  closeModal();
  
  // Also save to local state
  const normalizedRecord = normalizeData('children', [record])[0];
  const existingIndex = state.db.children.findIndex(c => {
    const key = c.ID || c.id;
    return key && key.toString() === record.ID.toString();
  });
  if (existingIndex !== -1) {
    state.db.children[existingIndex] = normalizedRecord;
  } else {
    state.db.children.push(normalizedRecord);
  }
  state.pendingChildPortraitDataUrl = '';
  document.getElementById('child-form-photo').value = '';
  updateChildPortraitPreview('');
  if (!state.googleSheetsUrl || state.googleSheetsUrl.trim() === '') {
    showToast('Child record saved locally only. Connect the shared sheet to sync it across devices.', 'warning');
  } else {
    showToast('Child record saved to the shared sheet.', 'success');
  }
  renderHomeTab();
}

async function deleteChild(id) {
  if (confirm('Are you sure you want to discharge/delete this child profile?')) {
    await cloudDeleteRecord('Children', 'ID', id);
  }
}

// --- 3. FOOD MANAGEMENT TAB ---
function renderFoodTab() {
  // Show active subtab, hide others
  document.querySelectorAll('.food-sub-section').forEach(sec => sec.style.display = 'none');
  document.getElementById(`food-${state.activeFoodSubTab}-section`).style.display = 'flex';
  
  if (state.activeFoodSubTab === 'meals') {
    renderFoodMeals();
  } else if (state.activeFoodSubTab === 'inventory') {
    renderFoodInventory();
  } else if (state.activeFoodSubTab === 'shopping') {
    renderFoodShoppingList();
  }
}

function renderFoodMeals() {
  const mealsTable = document.getElementById('food-meals-table-body');
  mealsTable.innerHTML = '';
  
  state.db.daily_meals.forEach(meal => {
    // Calculator targets
    const caloriesTarget = 600; 
    const proteinsTarget = 25;
    const caloriesPct = Math.min(100, Math.round((parseFloat(meal.calories || 0) / caloriesTarget) * 100));
    const proteinsPct = Math.min(100, Math.round((parseFloat(meal.proteins || 0) / proteinsTarget) * 100));
    
    mealsTable.innerHTML += `
      <tr>
        <td><strong>${meal.date}</strong></td>
        <td><span class="badge badge-info">${meal.mealType}</span></td>
        <td>${meal.plannedItems}</td>
        <td>
          <div class="progress-track" style="margin-bottom:4px" title="Calories">
            <div class="progress-fill" style="width: ${caloriesPct}%; background:var(--accent)"></div>
          </div>
          <span style="font-size:0.75rem">${meal.calories} kcal (${caloriesPct}%)</span>
        </td>
        <td>
          <div class="progress-track" style="margin-bottom:4px" title="Proteins">
            <div class="progress-fill" style="width: ${proteinsPct}%; background:var(--primary)"></div>
          </div>
          <span style="font-size:0.75rem">${meal.proteins}g (${proteinsPct}%)</span>
        </td>
        <td><strong>${formatCurrency(parseFloat(meal.costPerChild || 0))}</strong></td>
        <td class="staff-admin-only">
          <button class="btn btn-secondary btn-icon-only" onclick="editMealModal('${meal.id}')" title="Edit Meal Entry">
            <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7m-8.5-4.5a2.121 2.121 0 113 3L7 19l-4 1 1-4L14.5 7.5z"/></svg>
          </button>
        </td>
      </tr>
    `;
  });
  
  applyRoleBasedVisibility();
}

function renderFoodInventory() {
  const inventoryTable = document.getElementById('food-inventory-table-body');
  inventoryTable.innerHTML = '';
  
  state.db.food_inventory.forEach(item => {
    const stock = parseFloat(item.currentStock || 0);
    const badge = stock < 10 ? '<span class="badge badge-danger">Low Stock</span>' : '<span class="badge badge-success">In Stock</span>';
    
    inventoryTable.innerHTML += `
      <tr>
        <td><strong>${item.itemName}</strong></td>
        <td>${item.category}</td>
        <td>${item.stockIn} ${item.unit}</td>
        <td>${item.stockOut} ${item.unit}</td>
        <td><strong style="color: ${stock < 10 ? 'var(--danger)' : 'inherit'}">${stock} ${item.unit}</strong></td>
        <td>${item.expiryDate}</td>
        <td>${badge}</td>
        <td class="staff-admin-only">
          <button class="btn btn-secondary btn-icon-only" onclick="editInventoryModal('${item.id}')" title="Log Stock">
            <svg viewBox="0 0 24 24"><path d="M12 4v16m8-8H4"/></svg>
          </button>
        </td>
      </tr>
    `;
  });
  
  applyRoleBasedVisibility();
}

function renderFoodShoppingList() {
  const shoppingContainer = document.getElementById('shopping-list-container');
  shoppingContainer.innerHTML = '';
  
  // Filter for items with stock < 10
  const lowStock = state.db.food_inventory.filter(item => parseFloat(item.currentStock || 0) < 10);
  
  if (lowStock.length === 0) {
    shoppingContainer.innerHTML = `
      <div class="alert-banner alert-banner-info" style="grid-column: 1 / -1">
        <svg viewBox="0 0 24 24"><path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
        <div>
          <h4 style="font-size:0.95rem">Kitchen Fully Stocked!</h4>
          <p style="font-size:0.8rem">No low-stock ingredients found in kitchen pantry.</p>
        </div>
      </div>
    `;
    return;
  }
  
  lowStock.forEach(item => {
    const reorderQty = 50; // Dynamic suggestion
    shoppingContainer.innerHTML += `
      <div class="metric-card" style="flex-direction:row; align-items:center; justify-content:space-between">
        <div>
          <h4 style="font-size:1.05rem">${item.itemName}</h4>
          <p style="font-size:0.75rem; color:var(--danger)">Currently: ${item.currentStock} ${item.unit} (Alert trigger: &lt;10)</p>
        </div>
        <div style="text-align:right">
          <span class="badge badge-warning" style="margin-bottom:8px">Order Reordered</span>
          <div style="font-size:0.85rem; font-weight:700; color:var(--primary)">Suggest: +${reorderQty} ${item.unit}</div>
        </div>
      </div>
    `;
  });
}

function showAddMealModal() {
  document.getElementById('meal-modal-title').innerText = 'Plan New Meal';
  document.getElementById('meal-form-id').value = 'm_' + Date.now().toString().substr(-6);
  document.getElementById('meal-form-date').value = new Date().toISOString().substring(0,10);
  document.getElementById('meal-form-type').value = 'Breakfast';
  document.getElementById('meal-form-items').value = '';
  document.getElementById('meal-form-calories').value = '450';
  document.getElementById('meal-form-proteins').value = '18';
  document.getElementById('meal-form-carbs').value = '60';
  document.getElementById('meal-form-fats').value = '12';
  document.getElementById('meal-form-cost').value = '1.80';
  document.getElementById('meal-form-notes').value = '';
  
  openModal('meal-modal');
}

function showAddInventoryModal() {
  document.getElementById('inventory-form-id').value = 'inv_' + Date.now().toString().substr(-6);
  document.getElementById('inventory-form-name').value = '';
  document.getElementById('inventory-form-name').disabled = false;
  document.getElementById('inventory-form-expiry').value = '';
  document.getElementById('inventory-form-stock-in').value = '';
  document.getElementById('inventory-form-stock-out').value = '';
  document.getElementById('inventory-form-wastage').value = '';
  document.getElementById('inventory-form-notes').value = '';
  
  openModal('inventory-modal');
}

function showAddFeeModal() {
  document.getElementById('fee-form-id').value = 'fee_' + Date.now().toString().substr(-6);
  document.getElementById('fee-form-child-id').value = '';
  document.getElementById('fee-form-date').value = new Date().toISOString().substring(0,10);
  document.getElementById('fee-form-due').value = '';
  document.getElementById('fee-form-paid').value = '';
  
  // Populate child selector
  const childSelect = document.getElementById('fee-form-child-select');
  childSelect.innerHTML = '<option value="">-- Select Child --</option>';
  state.db.children.forEach(child => {
    const option = document.createElement('option');
    const childView = getChildView(child);
    const childKey = child.id || child.ID;
    option.value = childKey;
    option.textContent = `${childView.name} (${childKey})`;
    childSelect.appendChild(option);
  });
  
  openModal('fees-modal');
}

function showAddAcademicReportModal() {
  document.getElementById('academic-report-form-id').value = 'rep_' + Date.now().toString().substr(-6);
  document.getElementById('academic-report-term').value = 'Term 1';
  document.getElementById('academic-report-comments').value = '';
  
  // Reset subject entries
  const entriesContainer = document.getElementById('academic-report-entries');
  entriesContainer.innerHTML = `
    <div class="subject-entry" style="display: flex; gap: 8px; align-items: center">
      <input type="text" class="academic-report-subject form-input" placeholder="Subject name (e.g. English)" style="flex: 2">
      <input type="number" class="academic-report-score form-input" placeholder="Score (%)" min="0" max="100" style="flex: 1" oninput="updateGradeDisplay(this)">
      <span class="academic-report-grade-display" style="flex: 1; padding: 8px; border: 1px solid var(--border-color); border-radius: 8px; background: var(--card-bg); text-align: center; font-weight: 600;"></span>
      <button type="button" class="btn btn-secondary" onclick="addReportEntry(this)" style="flex: 0 0 40px;">+</button>
      <button type="button" class="btn btn-danger" onclick="removeReportEntry(this)" style="flex: 0 0 40px; display: none;">×</button>
    </div>
  `;
  
  // Populate child selector
  const childSelect = document.getElementById('academic-report-child-select');
  childSelect.innerHTML = '<option value="">-- Select Child --</option>';
  state.db.children.forEach(child => {
    const option = document.createElement('option');
    option.value = child.id;
    option.textContent = `${child.fullName || child.name} (${child.id})`;
    childSelect.appendChild(option);
  });
  
  openModal('academic-report-modal');
}

function editAcademicReport(reportId) {
  const report = state.db.academic_reports.find(r => (r.id || r.ID) === reportId);
  if (!report) {
    showToast('Report not found', 'danger');
    return;
  }
  
  document.getElementById('academic-report-form-id').value = report.id || report.ID;
  document.getElementById('academic-report-term').value = report.term || 'Term 1';
  document.getElementById('academic-report-comments').value = report.teacherComments || '';
  
  // Reset subject entries container
  const entriesContainer = document.getElementById('academic-report-entries');
  entriesContainer.innerHTML = '';
  
  // Load existing subjects
  const grades = report.gradesJson || report.grades || {};
  let subjectsList = [];
  
  // Check if grades is an array or numeric-keyed object
  if (Array.isArray(grades)) {
    subjectsList = grades;
  } else {
    const entries = Object.entries(grades);
    // Check if keys are numeric (like "0", "1", etc.)
    const hasNumericKeys = entries.every(([key]) => !isNaN(parseInt(key)));
    if (hasNumericKeys) {
      subjectsList = entries.map(([_, val]) => val);
    } else {
      subjectsList = entries.map(([subject, data]) => {
        let score = 0;
        if (typeof data === 'object' && data !== null) {
          score = data.score || 0;
        } else {
          score = data;
        }
        return { subject, score };
      });
    }
  }
  
  // Filter out any entries without a subject name
  subjectsList = subjectsList.filter(item => {
    if (typeof item === 'object' && item !== null) {
      return item.subject && item.subject.trim() !== '';
    }
    return false;
  });
  
  if (subjectsList.length === 0) {
    // Add empty entry if no valid subjects
    entriesContainer.innerHTML = `
      <div class="subject-entry" style="display: flex; gap: 8px; align-items: center">
        <input type="text" class="academic-report-subject form-input" placeholder="Subject name (e.g. English)" style="flex: 2">
        <input type="number" class="academic-report-score form-input" placeholder="Score (%)" min="0" max="100" style="flex: 1" oninput="updateGradeDisplay(this)">
        <span class="academic-report-grade-display" style="flex: 1; padding: 8px; border: 1px solid var(--border-color); border-radius: 8px; background: var(--card-bg); text-align: center; font-weight: 600;"></span>
        <button type="button" class="btn btn-secondary" onclick="addReportEntry(this)" style="flex: 0 0 40px;">+</button>
        <button type="button" class="btn btn-danger" onclick="removeReportEntry(this)" style="flex: 0 0 40px; display: none;">×</button>
      </div>
    `;
  } else {
    subjectsList.forEach((item, index) => {
      const entry = document.createElement('div');
      entry.className = 'subject-entry';
      entry.style.cssText = 'display: flex; gap: 8px; align-items: center; margin-top: 8px';
      
      const isLast = index === subjectsList.length - 1;
      entry.innerHTML = `
        <input type="text" class="academic-report-subject form-input" placeholder="Subject name (e.g. English)" style="flex: 2" value="${item.subject || ''}">
        <input type="number" class="academic-report-score form-input" placeholder="Score (%)" min="0" max="100" style="flex: 1" value="${item.score || 0}" oninput="updateGradeDisplay(this)">
        <span class="academic-report-grade-display" style="flex: 1; padding: 8px; border: 1px solid var(--border-color); border-radius: 8px; background: var(--card-bg); text-align: center; font-weight: 600;"></span>
        <button type="button" class="btn btn-secondary" onclick="addReportEntry(this)" style="flex: 0 0 40px; ${isLast ? '' : 'display: none;'}">+</button>
        <button type="button" class="btn btn-danger" onclick="removeReportEntry(this)" style="flex: 0 0 40px; ${subjectsList.length > 1 ? '' : 'display: none;'}">×</button>
      `;
      
      entriesContainer.appendChild(entry);
    
      // Calculate initial grade
      const scoreInput = entry.querySelector('.academic-report-score');
      updateGradeDisplay(scoreInput);
    });
  }
  
  // Populate child selector and select the correct child
  const childSelect = document.getElementById('academic-report-child-select');
  childSelect.innerHTML = '<option value="">-- Select Child --</option>';
  state.db.children.forEach(child => {
    const option = document.createElement('option');
    option.value = child.id;
    option.textContent = `${child.fullName || child.name} (${child.id})`;
    if (child.id === report.childId) {
      option.selected = true;
    }
    childSelect.appendChild(option);
  });
  
  openModal('academic-report-modal');
}

async function deleteAcademicReport(reportId) {
  if (!confirm('Are you sure you want to delete this academic report?')) {
    return;
  }
  await cloudDeleteRecord('Academic_Reports', 'id', reportId);
  renderSchoolReports();
}

function editMealModal(id) {
  const meal = state.db.daily_meals.find(m => m.id.toString() === id.toString());
  if (!meal) return;
  
  document.getElementById('meal-modal-title').innerText = 'Edit Planned Meal';
  document.getElementById('meal-form-id').value = meal.id;
  document.getElementById('meal-form-date').value = meal.date;
  document.getElementById('meal-form-type').value = meal.mealType;
  document.getElementById('meal-form-items').value = meal.plannedItems;
  document.getElementById('meal-form-calories').value = meal.calories;
  document.getElementById('meal-form-proteins').value = meal.proteins;
  document.getElementById('meal-form-carbs').value = meal.carbs || 0;
  document.getElementById('meal-form-fats').value = meal.fats || 0;
  document.getElementById('meal-form-cost').value = meal.costPerChild;
  document.getElementById('meal-form-notes').value = meal.notes;
  
  openModal('meal-modal');
}

async function saveMealSubmit() {
  const record = {
    id: document.getElementById('meal-form-id').value,
    date: document.getElementById('meal-form-date').value,
    mealType: document.getElementById('meal-form-type').value,
    plannedItems: document.getElementById('meal-form-items').value,
    calories: parseInt(document.getElementById('meal-form-calories').value || 0),
    proteins: parseInt(document.getElementById('meal-form-proteins').value || 0),
    carbs: parseInt(document.getElementById('meal-form-carbs').value || 0),
    fats: parseInt(document.getElementById('meal-form-fats').value || 0),
    costPerChild: parseFloat(document.getElementById('meal-form-cost').value || 0),
    notes: document.getElementById('meal-form-notes').value
  };
  
  if (!record.plannedItems) {
    showToast('Planned items cannot be empty!', 'danger');
    return;
  }
  
  closeModal();
  await cloudSaveRecord('Daily_Meals', record, 'id');
}

function editInventoryModal(id) {
  const item = state.db.food_inventory.find(i => i.id.toString() === id.toString());
  if (!item) return;
  
  document.getElementById('inventory-form-id').value = item.id;
  document.getElementById('inventory-form-name').value = item.itemName;
  document.getElementById('inventory-form-stock-in').value = item.stockIn;
  document.getElementById('inventory-form-stock-out').value = item.stockOut;
  document.getElementById('inventory-form-expiry').value = item.expiryDate;
  document.getElementById('inventory-form-wastage').value = item.wastage || 0;
  document.getElementById('inventory-form-notes').value = item.notes;
  
  openModal('inventory-modal');
}

async function saveInventorySubmit() {
  const id = document.getElementById('inventory-form-id').value;
  const itemName = document.getElementById('inventory-form-name').value;
  const inVal = parseFloat(document.getElementById('inventory-form-stock-in').value || 0);
  const outVal = parseFloat(document.getElementById('inventory-form-stock-out').value || 0);
  const expiryDate = document.getElementById('inventory-form-expiry').value;
  const wastage = parseFloat(document.getElementById('inventory-form-wastage').value || 0);
  const notes = document.getElementById('inventory-form-notes').value;
  
  if (!itemName) {
    showToast('Item name is required', 'danger');
    return;
  }
  
  const item = state.db.food_inventory.find(i => i.id.toString() === id.toString());
  
  const record = {
    id: id,
    itemName: itemName,
    category: item ? item.category : 'General',
    stockIn: inVal,
    stockOut: outVal,
    currentStock: Math.max(0, inVal - outVal),
    unit: item ? item.unit : 'kg',
    expiryDate: expiryDate,
    wastage: wastage,
    notes: notes,
    lastModified: new Date().toISOString()
  };
  
  closeModal();
  await cloudSaveRecord('Food_Inventory', record, 'id');
}

// --- 4. SCHOOL MANAGEMENT TAB ---
function renderSchoolTab() {
  document.querySelectorAll('.school-sub-section').forEach(sec => sec.style.display = 'none');
  document.getElementById(`school-${state.activeSchoolSubTab}-section`).style.display = 'flex';
  
  if (state.activeSchoolSubTab === 'enrollment') {
    renderSchoolEnrollment();
  } else if (state.activeSchoolSubTab === 'fees') {
    renderSchoolFees();
  } else if (state.activeSchoolSubTab === 'reports') {
    renderSchoolReports();
  }
}

function renderSchoolEnrollment() {
  const table = document.getElementById('school-enrollment-table-body');
  table.innerHTML = '';
  
  state.db.school_enrollment.forEach(enroll => {
    const actionButtons = `
      <button class="btn btn-secondary btn-icon-only staff-admin-only" onclick="editEnrollmentModal('${enroll.childId}')" title="Edit Enrollment">
        <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7m-8.5-4.5a2.121 2.121 0 113 3L7 19l-4 1 1-4L14.5 7.5z"/></svg>
      </button>
    `;
    
    table.innerHTML += `
      <tr>
        <td>${formatChildName(enroll.childId, getChildNameById(enroll.childId))}</td>
        <td><strong>${enroll.schoolName}</strong></td>
        <td>${enroll.gradeClass}</td>
        <td><span class="anonymized-badge">${enroll.rollNumber}</span></td>
        <td><span class="badge badge-info">${enroll.transportStatus}</span></td>
        <td>
          <div style="display:flex; gap:6px">
            ${actionButtons}
          </div>
        </td>
      </tr>
    `;
  });
  
  applyRoleBasedVisibility();
}

function renderSchoolFees() {
  const table = document.getElementById('school-fees-table-body');
  table.innerHTML = '';
  
  let totalDue = 0;
  let totalPaid = 0;
  let totalBalance = 0;
  
  state.db.school_fees.forEach(fee => {
    const actionButtons = `
      <button class="btn btn-secondary btn-icon-only staff-admin-only" onclick="editFeeModal('${fee.id}')" title="Log Payment">
        <svg viewBox="0 0 24 24"><path d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M12 16v1M5 12h14"/></svg>
      </button>
    `;
    
    const amountDue = parseFloat(fee.amountDue || 0);
    const amountPaid = parseFloat(fee.amountPaid || 0);
    const balance = parseFloat(fee.balance || 0);
    
    totalDue += amountDue;
    totalPaid += amountPaid;
    totalBalance += balance;
    
    const badge = balance === 0 ? 'badge-success' : 'badge-warning';
    const statusText = balance === 0 ? 'Fully Paid' : 'Outstanding Balance';
    
    table.innerHTML += `
      <tr>
        <td>${formatChildName(fee.childId, getChildNameById(fee.childId))}</td>
        <td>${formatCurrency(amountDue)}</td>
        <td>${formatCurrency(amountPaid)}</td>
        <td><strong style="color: ${balance > 0 ? 'var(--warning)' : 'var(--success)'}">${formatCurrency(balance)}</strong></td>
        <td>${fee.dueDate}</td>
        <td><span class="badge ${badge}">${statusText}</span></td>
        <td>
          <div style="display:flex; gap:6px">
            ${actionButtons}
          </div>
        </td>
      </tr>
    `;
  });
  
  // Add totals row
  table.innerHTML += `
    <tr style="background: var(--primary-glow); font-weight: bold;">
      <td colspan="2" style="text-align: right;">Total:</td>
      <td>${formatCurrency(totalDue)}</td>
      <td>${formatCurrency(totalPaid)}</td>
      <td><strong style="color: ${totalBalance > 0 ? 'var(--warning)' : 'var(--success)'}">${formatCurrency(totalBalance)}</strong></td>
      <td colspan="2"></td>
    </tr>
  `;
  
  applyRoleBasedVisibility();
}

function getKenyanGradeLabel(gradeCode) {
   const gradeLabels = {
     'EE1': 'Exceeding Expectation 1 (85-100%)',
     'EE2': 'Exceeding Expectation 2 (75-84%)',
     'EE3': 'Exceeding Expectation 3 (70-74%)',
     'EE4': 'Exceeding Expectation 4 (65-69%)',
     'ME1': 'Meeting Expectation 1 (60-64%)',
     'ME2': 'Meeting Expectation 2 (55-59%)',
     'ME3': 'Meeting Expectation 3 (50-54%)',
     'ME4': 'Meeting Expectation 4 (45-49%)',
     'AE1': 'Approaching Expectation 1 (40-44%)',
     'AE2': 'Approaching Expectation 2 (35-39%)',
     'AE3': 'Approaching Expectation 3 (30-34%)',
     'BE1': 'Below Expectation 1 (20-29%)',
     'BE2': 'Below Expectation 2 (Below 20%)'
   };
   return gradeLabels[gradeCode] || gradeCode;
 }

 function getChildClass(childId) {
   const enroll = state.db.school_enrollment.find(e => 
     e.childId && e.childId.toString() === childId.toString()
   );
   if (enroll) {
     return {
       schoolName: enroll.schoolName || 'Unknown',
       gradeClass: enroll.gradeClass || 'Unknown',
       rollNumber: enroll.rollNumber || 'Unknown'
     };
   }
   return { schoolName: 'Unknown', gradeClass: 'Unknown', rollNumber: 'Unknown' };
 }

 function viewReportCard(reportId) {
   const rep = state.db.academic_reports.find(r => 
     r.id && r.id.toString() === reportId.toString()
   );
   if (!rep) return;
   
   const child = state.db.children.find(c => 
     c.ID && c.ID.toString() === rep.childId.toString()
   );
   const childInfo = child ? getChildView(child) : { id: rep.childId, name: getChildNameById(rep.childId) };
   const classInfo = getChildClass(rep.childId);
   
   let grades = rep.gradesJson || rep.grades || {};
   if (typeof grades === 'string') {
     try { grades = JSON.parse(grades); } catch(e) { grades = {}; }
   }
   
   const profile = getCurrentPrintProfile();
   const logoHtml = profile.logo && profile.logo.startsWith('http') 
     ? `<img src="${profile.logo}" alt="Logo" style="width:64px; height:64px; object-fit:contain;border-radius:50%;">`
     : `<div class="logo" style="width:64px; height:64px; border-radius:50%; background:#0d9488; color:#fff; display:flex; align-items:center; justify-content:center; font-size:30px; font-weight:700">${profile.logo}</div>`;
   
   let gradesRows = '';
   let totalScore = 0;
   let subjectCount = 0;
   
   for (let subject in grades) {
     const grade = grades[subject];
     const points = getGradePoints(grade);
     totalScore += points;
     subjectCount++;
     
     gradesRows += `
       <tr>
         <td style="padding:8px; border:1px solid #ddd;">${subject}</td>
         <td style="padding:8px; border:1px solid #ddd; text-align:center;">${grade}</td>
         <td style="padding:8px; border:1px solid #ddd;">${getKenyanGradeLabel(grade)}</td>
       </tr>
     `;
   }
   
   const averageScore = subjectCount > 0 ? (totalScore / subjectCount).toFixed(1) : 0;
   const overallRemark = getOverallRemark(averageScore);
   
   const modalBody = document.getElementById('report-card-body');
   modalBody.innerHTML = `
     <div style="padding:30px; background:#fff; color:#333; font-family:Arial, sans-serif;">
       <div style="display:flex; justify-content:space-between; align-items:flex-start; border-bottom:2px solid #0d9488; padding-bottom:12px; margin-bottom:16px;">
         <div style="display:flex; gap:14px;">
           ${logoHtml}
           <div>
             <h1 style="margin:0; font-size:24px; color:#111">${profile.name}</h1>
             <p style="margin:2px 0; font-size:12px; color:#334155">${profile.address}</p>
             <p style="margin:2px 0 0; font-size:12px; color:#334155">Tel: ${profile.phone} | Email: ${profile.email}</p>
           </div>
         </div>
         <div style="text-align:right">
           <div style="font-size:16px; font-weight:700; color:#0d9488">Academic Report Card</div>
           <div style="font-size:12px; color:#64748b">${rep.term} | ${new Date().toLocaleDateString()}</div>
         </div>
       </div>
       
       <div style="margin-bottom:16px; padding:12px; background:#f1f5f9; border-radius:8px;">
         <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
           <span><strong>Pupil Name:</strong></span>
           <span>${childInfo.name || 'Unknown'}</span>
         </div>
         <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
           <span><strong>Student ID:</strong></span>
           <span>${childInfo.id}</span>
         </div>
         <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
           <span><strong>School:</strong></span>
           <span>${classInfo.schoolName}</span>
         </div>
         <div style="display:flex; justify-content:space-between;">
           <span><strong>Class:</strong></span>
           <span>${classInfo.gradeClass} (Roll: ${classInfo.rollNumber})</span>
         </div>
       </div>
       
       <table style="width:100%; border-collapse:collapse; margin-bottom:16px;">
         <thead>
           <tr style="background:#0d9488; color:#fff;">
             <th style="padding:10px; border:1px solid #ddd; text-align:left;">Subject</th>
             <th style="padding:10px; border:1px solid #ddd; text-align:center;">Grade Code</th>
             <th style="padding:10px; border:1px solid #ddd; text-align:left;">Level Description</th>
           </tr>
         </thead>
         <tbody>
           ${gradesRows}
         </tbody>
       </table>
       
       <div style="margin-bottom:16px; padding:16px; background:#fef3c7; border-left:4px solid #f59e0b; border-radius:0 8px 8px 0;">
         <div style="font-weight:700; margin-bottom:8px;">Class Teacher's Remarks:</div>
         <p style="font-size:14px; line-height:1.6; font-style:italic; margin:0;">${rep.teacherComments || 'No comments available.'}</p>
       </div>
       
       <div style="display:flex; justify-content:space-between; padding:12px; background:#f1f5f9; border-radius:8px;">
         <div>
           <strong>Average Performance:</strong> ${averageScore} points
         </div>
         <div style="font-weight:700; color:#0d9488;">
           Overall: ${overallRemark}
         </div>
       </div>
       
       <div style="text-align:center; margin-top:20px; padding-top:12px; border-top:1px dashed #cbd5e1; font-size:11px; color:#64748b;">
         OrphanCare Children Home Management System &bull; Confidential Academic Report
       </div>
     </div>
   `;
   
   state.currentReportCardId = reportId;
   openModal('report-card-modal');
 }

 function getGradePoints(gradeCode) {
   const pointsMap = {
     'EE1': 12, 'EE2': 11, 'EE3': 10, 'EE4': 9,
     'ME1': 8, 'ME2': 7, 'ME3': 6, 'ME4': 5,
     'AE1': 4, 'AE2': 3, 'AE3': 2,
     'BE1': 1, 'BE2': 0
   };
   return pointsMap[gradeCode] || 0;
 }

 function getOverallRemark(averageScore) {
   if (averageScore >= 10) return 'EXCELLENT - Exceeding Expectations';
   if (averageScore >= 8) return 'GOOD - Meeting Expectations';
   if (averageScore >= 5) return 'FAIR - Approaching Expectations';
   return 'NEEDS IMPROVEMENT - Below Expectations';
 }

 function printReportCard() {
   const body = document.getElementById('report-card-body');
   if (!body || !body.innerHTML.trim()) {
     showToast('No report card content available to print.', 'warning');
     return;
   }
   
   const printWindow = window.open('', '_blank', 'width=850,height=900');
   if (!printWindow) {
     showToast('Allow popups to print report cards.', 'warning');
     return;
   }
   
   printWindow.document.write(`
     <html>
       <head>
         <title>Academic Report Card</title>
         <style>
           body { margin: 20px; background: #fff; color: #000; font-family: Arial, sans-serif; }
           .print-footer { margin-top:24px; border-top:1px solid #cbd5e1; padding-top:10px; font-size:11px; line-height:1.6; color:#64748b; }
           @media print { body { margin: 0; } }
         </style>
       </head>
       <body>${body.innerHTML}${getPrintFooterHtml()}</body>
     </html>
   `);
   printWindow.document.close();
   printWindow.focus();
   printWindow.print();
 }

 function renderSchoolReports() {
   const container = document.getElementById('school-reports-list-container');
   container.innerHTML = '';
   
   if (!state.db.academic_reports || state.db.academic_reports.length === 0) {
     container.innerHTML = `
       <div class="alert-banner alert-banner-info" style="grid-column: 1 / -1">
         <svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 00-10 10v5a2 2 0 002 2h16a2 2 0 002-2v-5a10 10 0 00-10-10h-2z"/></svg>
         <div>
           <h4 style="font-size:0.95rem">No Academic Reports</h4>
           <p style="font-size:0.8rem">Click "Create Academic Report" to add a child's report card.</p>
         </div>
       </div>
     `;
     return;
   }
   
   state.db.academic_reports.forEach(rep => {
     let gradesHTML = '';
     let grades = rep.gradesJson || rep.grades || {};
     if (typeof grades === 'string') {
       try { grades = JSON.parse(grades); } catch(e) { grades = {}; }
     }
     
     let subjectsList = [];
     if (Array.isArray(grades)) {
       subjectsList = grades;
     } else {
       const entries = Object.entries(grades);
       const hasNumericKeys = entries.every(([key]) => !isNaN(parseInt(key)));
       if (hasNumericKeys) {
         subjectsList = entries.map(([_, val]) => val);
       } else {
         subjectsList = entries.map(([subject, data]) => {
           let score = 0;
           if (typeof data === 'object' && data !== null) {
             score = data.score || 0;
           } else {
             score = data;
           }
           return { subject, score };
         });
       }
     }
     
     subjectsList = subjectsList.filter(item => {
       if (typeof item === 'object' && item !== null) {
         return item.subject && item.subject.trim() !== '';
       }
       return false;
     });
     
     subjectsList.forEach(item => {
       const gradeInfo = calculateCBCGrade(item.score);
       gradesHTML += `
         <div style="display:flex; justify-content:space-between; font-size:0.8rem; padding:4px 0; border-bottom:1px solid rgba(255,255,255,0.05)">
           <span style="text-transform: capitalize">${item.subject}</span>
           <span style="font-weight:700; color:var(--primary)">${gradeInfo.grade || ''}</span>
         </div>
       `;
     });
     
     const childDisplayName = formatChildName(rep.childId, getChildNameById(rep.childId));
     const reportId = rep.id || rep.ID;
     
     container.innerHTML += `
       <div class="metric-card" style="flex-direction:column; align-items:stretch; gap:12px; background:hsla(220, 25%, 15%, 0.3)">
         <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--border-color); padding-bottom:8px">
           <div>
             <div style="font-size:0.95rem; font-weight:700">${childDisplayName}</div>
             <div style="font-size:0.75rem; color:var(--text-muted)">${rep.term} Academic Year</div>
           </div>
           <div style="display:flex; gap:6px">
             <button class="btn btn-secondary btn-icon-only" onclick="showAcademicReportView('${reportId}')" title="View Report Card">
               <svg viewBox="0 0 24 24"><path d="M15 12a3 3 0 11-6 0 3 3 0 016 0zm7 0c0-.66-.27-1.28-.7-1.77l-4.31-5.55a1 1 0 00-1.41 0L9 11.23a3 3 0 000 3.54l4.31 5.55a1 1 0 001.41 0L21 13.23c.43-.49.7-1.11.7-1.77z"/></svg>
             </button>
             <button class="btn btn-warning btn-icon-only staff-admin-only" onclick="editAcademicReport('${reportId}')" title="Edit Report">
               <svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
             </button>
             <button class="btn btn-print btn-icon-only staff-admin-only" onclick="showAcademicReportView('${reportId}'); setTimeout(() => printAcademicReport('${reportId}'), 500);" title="Print Report">
               <svg viewBox="0 0 24 24"><path d="M6 9V2h12v7m-2 11H8a2 2 0 01-2-2v-5h12v5a2 2 0 01-2 2zM6 13H4a2 2 0 01-2-2V9a2 2 0 012-2h16a2 2 0 012 2v2a2 2 0 01-2 2h-2"/></svg>
             </button>
             <button class="btn btn-danger btn-icon-only staff-admin-only" onclick="deleteAcademicReport('${reportId}')" title="Delete Report">
               <svg viewBox="0 0 24 24"><path d="M3 6h18v2H3V6zm2 3h14l-1 13H6l-1-13zm4-4h6l-1-2H9l-1 2z"/></svg>
             </button>
             <span class="badge badge-success">Report Card</span>
           </div>
         </div>
         <div>
           <h5 style="font-size:0.8rem; text-transform:uppercase; color:var(--text-muted); margin-bottom:8px">Grade Sheet</h5>
           ${gradesHTML}
         </div>
         <div style="margin-top:8px">
           <h5 style="font-size:0.8rem; text-transform:uppercase; color:var(--text-muted); margin-bottom:4px">Teacher Remarks</h5>
           <p style="font-size:0.78rem; font-style:italic">${rep.teacherComments || 'No comments.'}</p>
         </div>
       </div>
     `;
   });
 }

function showAddEnrollmentModal() {
  // Populate Child select dropdown
  const childSelect = document.getElementById('enroll-form-child');
  childSelect.innerHTML = '';
  state.db.children.forEach(c => {
    const child = getChildView(c);
    childSelect.innerHTML += `<option value="${child.id}">${child.name} (ID: ${child.id})</option>`;
  });
  
  document.getElementById('enroll-form-school').value = '';
  document.getElementById('enroll-form-class').value = '';
  document.getElementById('enroll-form-roll').value = '';
  document.getElementById('enroll-form-transport').value = 'Walking';
  
  openModal('enrollment-modal');
}

function editEnrollmentModal(childId) {
  const enroll = state.db.school_enrollment.find(e => e.childId.toString() === childId.toString());
  if (!enroll) return;
  
  const childSelect = document.getElementById('enroll-form-child');
  childSelect.innerHTML = `<option value="${enroll.childId}">${getChildNameById(enroll.childId)}</option>`;
  childSelect.disabled = true;
  
  document.getElementById('enroll-form-school').value = enroll.schoolName;
  document.getElementById('enroll-form-class').value = enroll.gradeClass;
  document.getElementById('enroll-form-roll').value = enroll.rollNumber;
  document.getElementById('enroll-form-transport').value = enroll.transportStatus;
  
  openModal('enrollment-modal');
}

async function saveEnrollmentSubmit() {
  const childSelect = document.getElementById('enroll-form-child');
  const record = {
    childId: childSelect.value,
    schoolName: document.getElementById('enroll-form-school').value,
    gradeClass: document.getElementById('enroll-form-class').value,
    rollNumber: document.getElementById('enroll-form-roll').value,
    transportStatus: document.getElementById('enroll-form-transport').value
  };
  
  childSelect.disabled = false; // Restore state
  
  if (!record.schoolName) {
    showToast('School Name is required!', 'danger');
    return;
  }
  
  closeModal();
  await cloudSaveRecord('School_Enrollment', record, 'childId');
}

function editFeeModal(id) {
  const fee = state.db.school_fees.find(f => f.id.toString() === id.toString());
  if (!fee) return;
  
  document.getElementById('fee-form-id').value = fee.id;
  
  // Populate child selector
  const childSelect = document.getElementById('fee-form-child-select');
  childSelect.innerHTML = '<option value="">-- Select Child --</option>';
  state.db.children.forEach(child => {
    const option = document.createElement('option');
    const childView = getChildView(child);
    const childKey = child.id || child.ID;
    option.value = childKey;
    option.textContent = `${childView.name} (${childKey})`;
    childSelect.appendChild(option);
  });
  childSelect.value = fee.childId;
  
  document.getElementById('fee-form-due').value = fee.amountDue;
  document.getElementById('fee-form-paid').value = fee.amountPaid;
  document.getElementById('fee-form-date').value = fee.dueDate;
  
  openModal('fees-modal');
}

async function saveFeeSubmit() {
  const id = document.getElementById('fee-form-id').value;
  const childId = document.getElementById('fee-form-child-select').value;
  const due = parseFloat(document.getElementById('fee-form-due').value || 0);
  const paid = parseFloat(document.getElementById('fee-form-paid').value || 0);
  const dueDate = document.getElementById('fee-form-date').value;
  
  if (!childId) {
    showToast('Please select a child', 'danger');
    return;
  }
  if (!dueDate) {
    showToast('Due date is required', 'danger');
    return;
  }
  
  const fee = state.db.school_fees.find(f => f.id.toString() === id.toString());
  
  const record = {
    id: id,
    childId: childId,
    amountDue: due,
    amountPaid: paid,
    balance: Math.max(0, due - paid),
    dueDate: dueDate,
    receiptUrl: fee ? fee.receiptUrl : '',
    status: due > paid ? 'Pending' : 'Paid',
    lastModified: new Date().toISOString()
  };
  
  closeModal();
  await cloudSaveRecord('School_Fees', record, 'id');
}

// Kenyan CBC Grading System
function calculateCBCGrade(score) {
  const numScore = parseFloat(score);
  if (isNaN(numScore)) return { grade: '', level: '', points: 0 };
  
  if (numScore >= 90 && numScore <= 100) {
    return { grade: 'EE1', level: 'AL 8', points: 8, description: 'Exceeding Expectations' };
  } else if (numScore >= 75 && numScore <= 89) {
    return { grade: 'EE2', level: 'AL 7', points: 7, description: 'Exceeding Expectations' };
  } else if (numScore >= 58 && numScore <= 74) {
    return { grade: 'ME1', level: 'AL 6', points: 6, description: 'Meeting Expectations' };
  } else if (numScore >= 41 && numScore <= 57) {
    return { grade: 'ME2', level: 'AL 5', points: 5, description: 'Meeting Expectations' };
  } else if (numScore >= 31 && numScore <= 40) {
    return { grade: 'AE1', level: 'AL 4', points: 4, description: 'Approaching Expectations' };
  } else if (numScore >= 21 && numScore <= 30) {
    return { grade: 'AE2', level: 'AL 3', points: 3, description: 'Approaching Expectations' };
  } else if (numScore >= 11 && numScore <= 20) {
    return { grade: 'BE1', level: 'AL 2', points: 2, description: 'Below Expectations' };
  } else if (numScore >= 1 && numScore <= 10) {
    return { grade: 'BE2', level: 'AL 1', points: 1, description: 'Below Expectations' };
  } else {
    return { grade: '', level: '', points: 0, description: '' };
  }
}

function updateGradeDisplay(input) {
  const entry = input.closest('.subject-entry');
  const score = input.value;
  const gradeDisplay = entry.querySelector('.academic-report-grade-display');
  const grade = calculateCBCGrade(score);
  if (gradeDisplay) {
    gradeDisplay.textContent = grade.grade ? `${grade.grade} (${grade.level})` : '';
  }
}

function addReportEntry(btn) {
  const container = document.getElementById('academic-report-entries');
  const entries = container.querySelectorAll('.subject-entry');
  
  // Update buttons for existing entry's add button to remove
  if (btn) {
    const currentEntry = btn.closest('.subject-entry');
    const addBtn = currentEntry.querySelector('button[onclick*="addReportEntry"]');
    const removeBtn = currentEntry.querySelector('button[onclick*="removeReportEntry"]');
    if (addBtn) addBtn.style.display = 'none';
    if (removeBtn) removeBtn.style.display = 'block';
  }
  
  const entry = document.createElement('div');
  entry.className = 'subject-entry';
  entry.style.cssText = 'display: flex; gap: 8px; align-items: center; margin-top: 8px';
  entry.innerHTML = `
    <input type="text" class="academic-report-subject form-input" placeholder="Subject name (e.g. English)" style="flex: 2">
    <input type="number" class="academic-report-score form-input" placeholder="Score (%)" min="0" max="100" style="flex: 1" oninput="updateGradeDisplay(this)">
    <span class="academic-report-grade-display" style="flex: 1; padding: 8px; border: 1px solid var(--border-color); border-radius: 8px; background: var(--card-bg); text-align: center; font-weight: 600;"></span>
    <button type="button" class="btn btn-secondary" onclick="addReportEntry(this)" style="flex: 0 0 40px;">+</button>
    <button type="button" class="btn btn-danger" onclick="removeReportEntry(this)" style="flex: 0 0 40px; display: none;">×</button>
  `;
  container.appendChild(entry);
}

function removeReportEntry(btn) {
  const container = document.getElementById('academic-report-entries');
  const entries = container.querySelectorAll('.subject-entry');
  if (entries.length > 1) {
    btn.closest('.subject-entry').remove();
    // If only one entry remains, show add button and hide remove button
    const remainingEntries = container.querySelectorAll('.subject-entry');
    if (remainingEntries.length === 1) {
      const lastEntry = remainingEntries[0];
      const addBtn = lastEntry.querySelector('button[onclick*="addReportEntry"]');
      const removeBtn = lastEntry.querySelector('button[onclick*="removeReportEntry"]');
      if (addBtn) addBtn.style.display = 'block';
      if (removeBtn) removeBtn.style.display = 'none';
    }
  }
}

function showAcademicReportView(reportId) {
  // Remove any existing academic report view modals first to prevent duplication
  const existingModal = document.getElementById('academic-report-view-modal');
  if (existingModal) {
    existingModal.remove();
  }
  
  const report = state.db.academic_reports.find(r => (r.id || r.ID) === reportId);
  if (!report) {
    showToast('Report not found', 'danger');
    return;
  }
  
  const child = state.db.children.find(c => (c.id || c.ID) === report.childId);
  const printProfile = getCurrentPrintProfile();
  
  const modalHtml = `
    <div id="academic-report-view-modal" class="modal-overlay" style="display: flex; z-index: 9999;">
      <div class="modal-content" style="max-width: 900px; max-height: 90vh; overflow-y: auto;">
        <div class="modal-header" style="display: flex; justify-content: space-between; align-items: center;">
          <h3>Academic Report Card</h3>
          <div style="display: flex; gap: 8px;">
            <button class="btn btn-print" onclick="printAcademicReport('${reportId}')">📄 Print Report</button>
            <button class="modal-close-btn" onclick="closeModal('academic-report-view-modal')">&times;</button>
          </div>
        </div>
        <div class="modal-body" id="academic-report-print-area">
          <div class="report-header" style="text-align: center; border-bottom: 2px solid #0d9488; padding-bottom: 20px; margin-bottom: 20px;">
            <div style="margin-bottom: 8px;">${printProfile.logoHtml}</div>
            <h2 style="margin: 0; color: #0d9488; font-size: 28px;">${printProfile.name}</h2>
            <p style="margin: 4px 0; color: #64748b;">${printProfile.address}</p>
            <p style="margin: 4px 0; color: #64748b;">Tel: ${printProfile.phone} | Email: ${printProfile.email}</p>
            <h3 style="margin-top: 16px; color: #1e293b;">ACADEMIC REPORT CARD</h3>
          </div>
          <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; margin-bottom: 20px;">
            <div><strong>Child Name:</strong> ${child ? (child.fullName || child.name || 'N/A') : 'N/A'}</div>
            <div><strong>Term:</strong> ${report.term || 'N/A'}</div>
            <div><strong>Date Generated:</strong> ${new Date(report.dateCreated || new Date()).toLocaleDateString()}</div>
          </div>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
            <thead>
              <tr style="background: #0d9488; color: white;">
                <th style="padding: 12px; text-align: left; border: 1px solid #0d9488;">Subject</th>
                <th style="padding: 12px; text-align: center; border: 1px solid #0d9488;">Score (%)</th>
                <th style="padding: 12px; text-align: center; border: 1px solid #0d9488;">Grade</th>
                <th style="padding: 12px; text-align: center; border: 1px solid #0d9488;">Level</th>
                <th style="padding: 12px; text-align: center; border: 1px solid #0d9488;">Points</th>
              </tr>
            </thead>
            <tbody id="report-grades-table">
            </tbody>
          </table>
          <div style="margin-top: 20px;">
            <h4 style="color: #0d9488; margin-bottom: 8px;">Teacher's Comments:</h4>
            <p style="padding: 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; min-height: 80px;">${report.teacherComments || 'No comments provided'}</p>
          </div>
          <div style="display: flex; justify-content: space-between; margin-top: 40px; padding-top: 20px; border-top: 1px solid #e2e8f0;">
            <div style="text-align: center;">
              <div style="border-top: 1px solid #1e293b; width: 150px; margin: 0 auto; padding-top: 8px;">Class Teacher</div>
            </div>
            <div style="text-align: center;">
              <div style="border: 2px dashed #64748b; width: 120px; height: 80px; display: flex; align-items: center; justify-content: center; color: #64748b;">Stamp</div>
            </div>
            <div style="text-align: center;">
              <div style="border-top: 1px solid #1e293b; width: 150px; margin: 0 auto; padding-top: 8px;">Head Teacher</div>
            </div>
          </div>
          <div style="text-align: center; margin-top: 40px; padding-top: 20px; border-top: 2px solid #0d9488; color: #64748b; font-size: 12px;">
            This report is the property of ${printProfile.name}.
          </div>
        </div>
      </div>
    </div>
  `;
  
  document.body.insertAdjacentHTML('beforeend', modalHtml);
  
  const gradesTable = document.getElementById('report-grades-table');
  const gradesData = report.gradesJson || report.grades || {};
  let totalPoints = 0;
  let subjectCount = 0;
  let subjectsList = [];
  
  // Check if grades is an array or numeric-keyed object
  if (Array.isArray(gradesData)) {
    subjectsList = gradesData;
  } else {
    const entries = Object.entries(gradesData);
    // Check if keys are numeric (like "0", "1", etc.)
    const hasNumericKeys = entries.every(([key]) => !isNaN(parseInt(key)));
    if (hasNumericKeys) {
      subjectsList = entries.map(([_, val]) => val);
    } else {
      subjectsList = entries.map(([subject, data]) => {
        let score = 0;
        if (typeof data === 'object' && data !== null) {
          score = data.score || 0;
        } else {
          score = data;
        }
        return { subject, score };
      });
    }
  }
  
  // Filter out invalid entries
  subjectsList = subjectsList.filter(item => {
    if (typeof item === 'object' && item !== null) {
      return item.subject && item.subject.trim() !== '';
    }
    return false;
  });
  
  subjectsList.forEach(item => {
    let gradeInfo = calculateCBCGrade(item.score);
    totalPoints += gradeInfo.points;
    subjectCount++;
    
    const row = document.createElement('tr');
    row.innerHTML = `
      <td style="padding: 10px; border: 1px solid #e2e8f0;">${item.subject}</td>
      <td style="padding: 10px; border: 1px solid #e2e8f0; text-align: center;">${item.score || '-'}</td>
      <td style="padding: 10px; border: 1px solid #e2e8f0; text-align: center;">${gradeInfo.grade || '-'}</td>
      <td style="padding: 10px; border: 1px solid #e2e8f0; text-align: center;">${gradeInfo.level || '-'}</td>
      <td style="padding: 10px; border: 1px solid #e2e8f0; text-align: center;">${gradeInfo.points || 0}</td>
    `;
    gradesTable.appendChild(row);
  });
  
  if (subjectCount > 0) {
    const avgRow = document.createElement('tr');
    avgRow.style.fontWeight = 'bold';
    avgRow.style.background = '#f0fdf4';
    avgRow.innerHTML = `
      <td style="padding: 10px; border: 1px solid #e2e8f0;">Total / Average</td>
      <td style="padding: 10px; border: 1px solid #e2e8f0; text-align: center;">-</td>
      <td style="padding: 10px; border: 1px solid #e2e8f0; text-align: center;">-</td>
      <td style="padding: 10px; border: 1px solid #e2e8f0; text-align: center;">Average Points</td>
      <td style="padding: 10px; border: 1px solid #e2e8f0; text-align: center;">${(totalPoints / subjectCount).toFixed(1)}</td>
    `;
    gradesTable.appendChild(avgRow);
  }
}

function printAcademicReport(reportId) {
  const printArea = document.getElementById('academic-report-print-area');
  const printWindow = window.open('', '_blank');
  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Academic Report</title>
      <style>
        body { font-family: 'Arial', sans-serif; padding: 20px; }
        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #0d9488; padding: 8px; }
        th { background-color: #0d9488; color: white; }
        .print-footer { margin-top:24px; border-top:1px solid #cbd5e1; padding-top:10px; font-size:11px; line-height:1.6; color:#64748b; }
      </style>
    </head>
    <body>
      ${printArea.innerHTML}${getPrintFooterHtml()}
    </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.print();
}

async function saveAcademicReportSubmit() {
  const childId = document.getElementById('academic-report-child-select').value;
  const term = document.getElementById('academic-report-term').value;
  const overallComments = document.getElementById('academic-report-comments').value;
  
  if (!childId) {
    showToast('Child is required', 'danger');
    return;
  }
  
  const subjects = [];
  const entries = document.querySelectorAll('.subject-entry');
  
  entries.forEach(entry => {
    const subjectInput = entry.querySelector('.academic-report-subject');
    const scoreInput = entry.querySelector('.academic-report-score');
    if (subjectInput && scoreInput && subjectInput.value.trim()) {
      subjects.push({
        subject: subjectInput.value.trim(),
        score: parseFloat(scoreInput.value || 0)
      });
    }
  });
  
  if (subjects.length === 0) {
    showToast('At least one subject is required', 'danger');
    return;
  }
  
  const grades = {};
  subjects.forEach(s => {
    grades[s.subject] = {
      score: s.score,
      ...calculateCBCGrade(s.score)
    };
  });
  
  const record = {
    id: document.getElementById('academic-report-form-id').value || ('rep_' + Date.now().toString().substr(-6)),
    childId: childId,
    term: term,
    gradesJson: grades,
    grades: grades,
    teacherComments: overallComments,
    dateCreated: new Date().toISOString()
  };
  
  closeModal();
  await cloudSaveRecord('Academic_Reports', record, 'id');
}

// --- 5. MEDICAL MANAGEMENT TAB ---
function renderMedicalTab() {
  document.querySelectorAll('.medical-sub-section').forEach(sec => sec.style.display = 'none');
  document.getElementById(`medical-${state.activeMedicalSubTab}-section`).style.display = 'flex';
  
  if (state.activeMedicalSubTab === 'profiles') {
    renderMedicalProfiles();
  } else if (state.activeMedicalSubTab === 'logs') {
    renderMedicalLogs();
  }
}

function parseJsonArray(input) {
  if (Array.isArray(input)) return input;
  if (typeof input === 'string' && input.trim() !== '') {
    try {
      const parsed = JSON.parse(input);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  return [];
}

function getMedicalChildId(record) {
  return record.childId || record.ChildID || record.id || record.ID || '';
}

function toMedicalRecord(record) {
  const normalized = normalizeData('medical_records', [record])[0];
  normalized.vaccinationsJson = parseJsonArray(normalized.vaccinationsJson);
  normalized.doctorVisitsJson = parseJsonArray(normalized.doctorVisitsJson);
  normalized.dispensedMedsJson = parseJsonArray(normalized.dispensedMedsJson);
  normalized.VaccinationsJson = normalized.vaccinationsJson;
  normalized.DoctorVisitsJson = normalized.doctorVisitsJson;
  normalized.DispensedMedsJson = normalized.dispensedMedsJson;
  return normalized;
}

function buildMedicalChildSelect(selectId, selectedValue = '') {
  const select = document.getElementById(selectId);
  if (!select) return;
  select.innerHTML = '';

  state.db.children.forEach(c => {
    const child = getChildView(c);
    const selected = child.id.toString() === selectedValue.toString() ? 'selected' : '';
    select.innerHTML += `<option value="${child.id}" ${selected}>${child.name} (ID: ${child.id})</option>`;
  });
}

function renderMedicalProfiles() {
  const tbody = document.getElementById('medical-profiles-table-body');
  tbody.innerHTML = '';

  if (!Array.isArray(state.db.medical_records) || state.db.medical_records.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--text-muted)">No health profiles yet. Click "Add Health Profile".</td></tr>';
    applyRoleBasedVisibility();
    return;
  }

  state.db.medical_records.forEach(raw => {
    const med = toMedicalRecord(raw);
    const childId = getMedicalChildId(med);
    const childDisplayName = formatChildName(childId, getChildNameById(childId));
    const vaccinations = parseJsonArray(med.vaccinationsJson);
    const takenCount = vaccinations.filter(v => (v.status || '').toLowerCase() === 'taken').length;
    const dueCount = vaccinations.length - takenCount;

    tbody.innerHTML += `
      <tr>
        <td>${childDisplayName}</td>
        <td><span class="badge badge-info">${med.bloodType || 'Unknown'}</span></td>
        <td>${med.allergies || 'None'}</td>
        <td>${med.chronicConditions || 'None'}</td>
        <td>Taken: ${takenCount} | Due: ${Math.max(0, dueCount)}</td>
        <td class="staff-admin-only">
          <button class="btn btn-secondary btn-icon-only" onclick="editMedicalProfileModal('${childId}')" title="Edit Health Profile">
            <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7m-8.5-4.5a2.121 2.121 0 113 3L7 19l-4 1 1-4L14.5 7.5z"/></svg>
          </button>
        </td>
      </tr>
    `;
  });

  applyRoleBasedVisibility();
}

function renderMedicalLogs() {
  const tbody = document.getElementById('medical-logs-table-body');
  tbody.innerHTML = '';
  let hasLogs = false;

  state.db.medical_records.forEach(raw => {
    const med = toMedicalRecord(raw);
    const childId = getMedicalChildId(med);
    const childDisplayName = formatChildName(childId, getChildNameById(childId));
    const visits = parseJsonArray(med.doctorVisitsJson);

    visits.forEach((visit, index) => {
      hasLogs = true;
      tbody.innerHTML += `
        <tr>
          <td>${visit.date || '-'}</td>
          <td>${childDisplayName}</td>
          <td>${visit.doctor || '-'}</td>
          <td>${visit.diagnosis || '-'}</td>
          <td>${visit.prescription || '-'}</td>
          <td class="staff-admin-only">
            <div style="display:flex; gap:6px">
              <button class="btn btn-secondary btn-icon-only" onclick="editMedicalVisitModal('${childId}', ${index})" title="Edit Visit Log">
                <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7m-8.5-4.5a2.121 2.121 0 113 3L7 19l-4 1 1-4L14.5 7.5z"/></svg>
              </button>
              <button class="btn btn-danger btn-icon-only admin-only" onclick="deleteMedicalVisit('${childId}', ${index})" title="Delete Visit Log">
                <svg viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
              </button>
            </div>
          </td>
        </tr>
      `;
    });
  });

  if (!hasLogs) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--text-muted)">No clinic logs yet. Click "Log Clinic Visit".</td></tr>';
  }

  applyRoleBasedVisibility();
}

function showAddMedicalProfileModal() {
  document.getElementById('med-form-mode').value = 'add';
  document.getElementById('med-form-child-id').value = '';
  document.getElementById('med-form-child-label').innerText = 'Select a child below';
  document.getElementById('med-form-blood').value = 'O+';
  document.getElementById('med-form-allergies').value = 'None';
  document.getElementById('med-form-chronic').value = 'None';
  buildMedicalChildSelect('med-form-child-select');
  document.getElementById('med-form-child-select').disabled = false;
  openModal('medical-modal');
}

function editMedicalProfileModal(childId) {
  const med = state.db.medical_records.map(toMedicalRecord).find(m => getMedicalChildId(m).toString() === childId.toString());
  if (!med) return;

  document.getElementById('med-form-mode').value = 'edit';
  document.getElementById('med-form-child-id').value = childId;
  document.getElementById('med-form-child-label').innerText = getChildNameById(childId);
  document.getElementById('med-form-blood').value = med.bloodType || 'O+';
  document.getElementById('med-form-allergies').value = med.allergies || 'None';
  document.getElementById('med-form-chronic').value = med.chronicConditions || 'None';
  buildMedicalChildSelect('med-form-child-select', childId);
  document.getElementById('med-form-child-select').disabled = true;
  openModal('medical-modal');
}

async function saveMedicalProfileSubmit() {
  const mode = document.getElementById('med-form-mode').value;
  const selectedChildId = mode === 'add'
    ? document.getElementById('med-form-child-select').value
    : document.getElementById('med-form-child-id').value;

  if (!selectedChildId) {
    showToast('Please select a child.', 'warning');
    return;
  }

  const existing = state.db.medical_records.map(toMedicalRecord).find(m => getMedicalChildId(m).toString() === selectedChildId.toString());
  const record = {
    ...(existing || {
      childId: selectedChildId,
      ChildID: selectedChildId,
      vaccinationsJson: [],
      VaccinationsJson: [],
      doctorVisitsJson: [],
      DoctorVisitsJson: [],
      dispensedMedsJson: [],
      DispensedMedsJson: []
    }),
    childId: selectedChildId,
    ChildID: selectedChildId,
    bloodType: document.getElementById('med-form-blood').value,
    BloodType: document.getElementById('med-form-blood').value,
    allergies: document.getElementById('med-form-allergies').value,
    Allergies: document.getElementById('med-form-allergies').value,
    chronicConditions: document.getElementById('med-form-chronic').value,
    ChronicConditions: document.getElementById('med-form-chronic').value,
    LastModified: new Date().toISOString()
  };

  closeModal();
  await cloudSaveRecord('Medical_Records', record, 'ChildID');
}

function showAddMedicalVisitModal() {
  buildMedicalChildSelect('med-visit-child-id');
  document.getElementById('med-visit-child-id').disabled = false;
  document.getElementById('med-visit-index').value = '-1';
  document.getElementById('med-visit-date').value = new Date().toISOString().substring(0, 10);
  document.getElementById('med-visit-doctor').value = '';
  document.getElementById('med-visit-diagnosis').value = '';
  document.getElementById('med-visit-prescription').value = '';
  openModal('medical-visit-modal');
}

function editMedicalVisitModal(childId, visitIndex) {
  const med = state.db.medical_records.map(toMedicalRecord).find(m => getMedicalChildId(m).toString() === childId.toString());
  if (!med) return;
  const visits = parseJsonArray(med.doctorVisitsJson);
  const visit = visits[visitIndex];
  if (!visit) return;

  buildMedicalChildSelect('med-visit-child-id', childId);
  document.getElementById('med-visit-child-id').disabled = true;
  document.getElementById('med-visit-index').value = visitIndex.toString();
  document.getElementById('med-visit-date').value = visit.date || new Date().toISOString().substring(0, 10);
  document.getElementById('med-visit-doctor').value = visit.doctor || '';
  document.getElementById('med-visit-diagnosis').value = visit.diagnosis || '';
  document.getElementById('med-visit-prescription').value = visit.prescription || '';
  openModal('medical-visit-modal');
}

async function saveMedicalVisitSubmit() {
  const childId = document.getElementById('med-visit-child-id').value;
  const visitDate = document.getElementById('med-visit-date').value;
  const doctor = document.getElementById('med-visit-doctor').value.trim();
  const diagnosis = document.getElementById('med-visit-diagnosis').value.trim();
  const prescription = document.getElementById('med-visit-prescription').value.trim();
  const visitIndex = parseInt(document.getElementById('med-visit-index').value || '-1', 10);

  if (!childId || !doctor || !diagnosis) {
    showToast('Child, doctor and diagnosis are required.', 'warning');
    return;
  }

  const existing = state.db.medical_records.map(toMedicalRecord).find(m => getMedicalChildId(m).toString() === childId.toString());
  const record = existing ? { ...existing } : {
    childId: childId,
    ChildID: childId,
    bloodType: 'Unknown',
    BloodType: 'Unknown',
    allergies: 'None',
    Allergies: 'None',
    chronicConditions: 'None',
    ChronicConditions: 'None',
    vaccinationsJson: [],
    VaccinationsJson: [],
    doctorVisitsJson: [],
    DoctorVisitsJson: [],
    dispensedMedsJson: [],
    DispensedMedsJson: []
  };

  const visits = parseJsonArray(record.doctorVisitsJson);
  const newVisit = {
    date: visitDate || new Date().toISOString().substring(0, 10),
    doctor: doctor,
    diagnosis: diagnosis,
    prescription: prescription
  };

  if (visitIndex >= 0 && visitIndex < visits.length) {
    visits[visitIndex] = newVisit;
  } else {
    visits.push(newVisit);
  }

  record.childId = childId;
  record.ChildID = childId;
  record.doctorVisitsJson = visits;
  record.DoctorVisitsJson = visits;
  record.LastModified = new Date().toISOString();

  closeModal();
  document.getElementById('med-visit-child-id').disabled = false;
  await cloudSaveRecord('Medical_Records', record, 'ChildID');
}

async function deleteMedicalVisit(childId, visitIndex) {
  if (!confirm('Delete this clinic visit log entry?')) return;

  const med = state.db.medical_records.map(toMedicalRecord).find(m => getMedicalChildId(m).toString() === childId.toString());
  if (!med) return;

  const visits = parseJsonArray(med.doctorVisitsJson);
  if (visitIndex < 0 || visitIndex >= visits.length) return;
  visits.splice(visitIndex, 1);
  med.doctorVisitsJson = visits;
  med.DoctorVisitsJson = visits;
  med.LastModified = new Date().toISOString();
  await cloudSaveRecord('Medical_Records', med, 'ChildID');
}

// --- 6. FINANCIAL TREASURY TAB ---
function renderFinanceTab() {
  document.querySelectorAll('.finance-sub-section').forEach(sec => sec.style.display = 'none');
  document.getElementById(`finance-${state.activeFinanceSubTab}-section`).style.display = 'flex';
  
  if (state.activeFinanceSubTab === 'ledger') {
    renderFinanceLedger();
  } else if (state.activeFinanceSubTab === 'reports') {
    renderFinanceReports();
  }
}

function renderFinanceLedger() {
  const ledgerTable = document.getElementById('finance-ledger-table-body');
  ledgerTable.innerHTML = '';
  
  let totalIncome = 0;
  let totalExpenses = 0;
  
  state.db.finances.forEach(fin => {
    const isIncome = fin.type === 'Income';
    const amount = parseFloat(fin.amount || 0);
    const amountColor = isIncome ? 'var(--success)' : 'var(--danger)';
    const amountSign = isIncome ? '+' : '-';
    
    if (isIncome) {
      totalIncome += amount;
    } else {
      totalExpenses += amount;
    }
    
    const actionButtons = `
      <button class="btn btn-secondary btn-icon-only staff-admin-only" onclick="viewReceipt('${fin.id}')" title="Audit Receipt">
        <svg viewBox="0 0 24 24"><path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
      </button>
      <button class="btn btn-danger btn-icon-only admin-only" onclick="deleteTransaction('${fin.id}')" title="Void Transaction">
        <svg viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
      </button>
    `;
    
    ledgerTable.innerHTML += `
      <tr>
        <td>${fin.date}</td>
        <td><span class="badge ${isIncome ? 'badge-success' : 'badge-danger'}">${fin.type}</span></td>
        <td><strong>${fin.category}</strong></td>
        <td><strong style="color:${amountColor}">${amountSign}${formatCurrency(amount)}</strong></td>
        <td>${fin.description}</td>
        <td><span class="badge badge-info">${fin.allocatedTo || 'Unallocated'}</span></td>
        <td>
          <div style="display:flex; gap:6px">
            ${actionButtons}
          </div>
        </td>
      </tr>
    `;
  });
  
  const netBalance = totalIncome - totalExpenses;
  
  // Add totals rows
  ledgerTable.innerHTML += `
    <tr style="background: rgba(74, 222, 128, 0.1);">
      <td colspan="3" style="text-align: right; font-weight: bold;">Total Income:</td>
      <td><strong style="color:var(--success)">${formatCurrency(totalIncome)}</strong></td>
      <td colspan="3"></td>
    </tr>
    <tr style="background: rgba(248, 113, 113, 0.1);">
      <td colspan="3" style="text-align: right; font-weight: bold;">Total Expenses:</td>
      <td><strong style="color:var(--danger)">${formatCurrency(totalExpenses)}</strong></td>
      <td colspan="3"></td>
    </tr>
    <tr style="background: var(--primary-glow); font-weight: bold;">
      <td colspan="3" style="text-align: right; font-weight: bold;">Net Balance:</td>
      <td><strong style="color:${netBalance >= 0 ? 'var(--success)' : 'var(--danger)'}">${netBalance >= 0 ? '+' : ''}${formatCurrency(netBalance)}</strong></td>
      <td colspan="3"></td>
    </tr>
  `;
  
  applyRoleBasedVisibility();
}

function renderFinanceReports() {
  const container = document.getElementById('budget-report-container');
  const list = document.getElementById('budget-report-list');
  const periodInput = document.getElementById('budget-report-period');
  const editor = document.getElementById('budget-editor-panel');
  if (!container || !list || !periodInput) return;
  if (!periodInput.value || (
    periodInput.value === getCurrentBudgetPeriod() &&
    !state.budgetAllocations.some(budget => budget.period === periodInput.value)
  )) {
    periodInput.value = getDefaultBudgetPeriod();
  }
  if (editor) editor.style.display = state.currentUser && state.currentUser.role === 'Admin' ? 'flex' : 'none';

  const period = periodInput.value;
  const budgetPeriodInput = document.getElementById('budget-period');
  if (budgetPeriodInput) budgetPeriodInput.value = period;
  const budgets = state.budgetAllocations.filter(budget => budget.period === period);
  list.innerHTML = renderBudgetAllocationRows(budgets, state.currentUser && state.currentUser.role === 'Admin');
  applyRoleBasedVisibility();
}

function getCurrentBudgetPeriod() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getDefaultBudgetPeriod() {
  const currentPeriod = getCurrentBudgetPeriod();
  if (state.budgetAllocations.some(budget => budget.period === currentPeriod)) return currentPeriod;

  const savedPeriods = state.budgetAllocations
    .map(budget => normalizeBudgetPeriod(budget.period))
    .filter(period => /^\d{4}-\d{2}$/.test(period))
    .sort();
  return savedPeriods[savedPeriods.length - 1] || currentPeriod;
}

function renderBudgetAllocationRows(budgets, allowEdit) {
  if (!budgets.length) {
    return '<p class="budget-empty-state">No budget has been published for this month yet.</p>';
  }

  const totals = getBudgetTotals(budgets);
  return `<div class="budget-table-wrap"><table class="app-table budget-table">
    <thead><tr><th>Category</th><th>Proposed Budget</th><th>Spent to Date</th><th>Remaining Balance</th><th>Spent %</th><th>Purpose / Proposal</th>${allowEdit ? '<th>Admin</th>' : ''}</tr></thead>
    <tbody>${budgets.map(budget => {
      const amount = Number(budget.amount) || 0;
      const spent = Number(budget.spent) || 0;
      const percentage = amount > 0 ? Math.round((spent / amount) * 100) : 0;
      const remaining = amount - spent;
      const index = state.budgetAllocations.indexOf(budget);
      return `<tr>
        <td><strong>${escapeHtml(budget.category)}</strong></td>
        <td>${formatCurrency(amount)}</td>
        <td>${formatCurrency(spent)}</td>
        <td>${formatCurrency(remaining)}</td>
        <td><div class="budget-progress-label">${percentage}%</div><div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, Math.max(0, percentage))}%;background:${percentage > 100 ? 'var(--danger)' : 'var(--primary)'}"></div></div></td>
        <td>${escapeHtml(budget.notes || '')}</td>
        ${allowEdit ? `<td><div class="budget-row-actions"><button class="btn btn-secondary btn-icon-only" type="button" aria-label="Edit ${escapeHtml(budget.category)} proposal" onclick="editBudgetAllocation(${index})">Edit</button><button class="btn btn-danger btn-icon-only" type="button" aria-label="Remove ${escapeHtml(budget.category)} proposal" onclick="removeBudgetAllocation(${index})">Remove</button></div></td>` : ''}
      </tr>`;
    }).join('')}</tbody>
    <tfoot><tr class="budget-total-row">
      <th>Column Totals</th>
      <th>${formatCurrency(totals.totalBudget)}</th>
      <th>${formatCurrency(totals.totalSpent)}</th>
      <th>${formatCurrency(totals.totalBalance)}</th>
      <th>${totals.spentPercentage}%</th>
      <th></th>${allowEdit ? '<th></th>' : ''}
    </tr></tfoot>
  </table></div>`;
}

function getBudgetTotals(budgets) {
  const totalBudget = budgets.reduce((total, budget) => total + (Number(budget.amount) || 0), 0);
  const totalSpent = budgets.reduce((total, budget) => total + (Number(budget.spent) || 0), 0);
  return {
    totalBudget,
    totalSpent,
    totalBalance: totalBudget - totalSpent,
    spentPercentage: totalBudget > 0 ? Math.round((totalSpent / totalBudget) * 100) : 0
  };
}

async function saveBudgetAllocation() {
  if (!state.currentUser || state.currentUser.role !== 'Admin') {
    showToast('Only administrators can change budget allocations.', 'warning');
    return;
  }
  if (!state.googleSheetsUrl) {
    showToast('Connect to the cloud backend before saving budget proposals.', 'danger');
    return;
  }
  const idInput = document.getElementById('budget-id');
  const proposalId = idInput.value.trim();
  const category = (document.getElementById('budget-category').value || '').trim();
  const amount = Number(document.getElementById('budget-amount').value);
  const spent = Number(document.getElementById('budget-spent').value || 0);
  const period = document.getElementById('budget-period').value;
  const notes = (document.getElementById('budget-notes').value || '').trim();
  if (!category || !period || !Number.isFinite(amount) || amount <= 0 || !Number.isFinite(spent) || spent < 0) {
    showToast('Enter a category, month, positive budget amount, and valid spent amount.', 'warning');
    return;
  }

  const existingIndex = proposalId
    ? state.budgetAllocations.findIndex(budget => budget.id === proposalId)
    : state.budgetAllocations.findIndex(budget =>
      budget.category.toLowerCase() === category.toLowerCase() && budget.period === period
    );
  const allocation = {
    id: existingIndex >= 0 ? state.budgetAllocations[existingIndex].id : (proposalId || `budget_${Date.now()}`),
    category,
    amount,
    spent,
    period,
    notes,
    updatedAt: new Date().toISOString()
  };
  const proposals = state.budgetAllocations.slice();
  if (existingIndex >= 0) proposals[existingIndex] = allocation;
  else proposals.push(allocation);

  showHUD(true, 'Saving budget proposal to the shared sheet…');
  try {
    await persistBudgetProposals(proposals);
    state.budgetAllocations = proposals;
    state.db.budget_proposals = proposals.map(proposal => ({ ...proposal }));
    state.budgetProposalSheetAvailable = true;
    localStorage.setItem('oms_budget_allocations', JSON.stringify(proposals));
    saveDbCache(state.db);
    resetBudgetProposalForm();
    showToast('Budget proposal saved to the shared Budget_Proposals sheet.', 'success');
  } catch (error) {
    console.error('Unable to save budget proposals:', error);
    showToast(`Budget proposal was not saved: ${error.message}`, 'danger');
  } finally {
    showHUD(false);
  }
  renderFinanceReports();
  renderDonorBudgets();
}

async function persistBudgetProposals(proposals) {
  const result = await postCloudAction({
    action: 'saveBudgetProposals',
    proposals
  });
  if (!result || !result.success) {
    throw new Error(result && result.error ? result.error : 'The backend did not confirm the budget save.');
  }
}

function editBudgetAllocation(index) {
  if (!state.currentUser || state.currentUser.role !== 'Admin') return;
  const proposal = state.budgetAllocations[index];
  if (!proposal) return;
  document.getElementById('budget-id').value = proposal.id;
  document.getElementById('budget-category').value = proposal.category;
  document.getElementById('budget-amount').value = proposal.amount;
  document.getElementById('budget-spent').value = proposal.spent || 0;
  document.getElementById('budget-period').value = proposal.period;
  document.getElementById('budget-notes').value = proposal.notes || '';
  document.getElementById('save-budget-btn').textContent = 'Save Proposal Changes';
  document.getElementById('cancel-budget-edit-btn').style.display = '';
  updateBudgetBalancePreview();
  document.getElementById('budget-editor-panel').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function resetBudgetProposalForm() {
  document.getElementById('budget-id').value = '';
  document.getElementById('budget-category').value = '';
  document.getElementById('budget-amount').value = '';
  document.getElementById('budget-spent').value = '0';
  document.getElementById('budget-period').value = getCurrentBudgetPeriod();
  document.getElementById('budget-notes').value = '';
  document.getElementById('save-budget-btn').textContent = 'Save Budget Proposal';
  document.getElementById('cancel-budget-edit-btn').style.display = 'none';
  updateBudgetBalancePreview();
}

function updateBudgetBalancePreview() {
  const amount = Number(document.getElementById('budget-amount').value || 0);
  const spent = Number(document.getElementById('budget-spent').value || 0);
  document.getElementById('budget-remaining-preview').value = formatCurrency(amount - spent);
}

async function removeBudgetAllocation(index) {
  if (!state.currentUser || state.currentUser.role !== 'Admin') {
    showToast('Only administrators can change budget allocations.', 'warning');
    return;
  }
  if (!Number.isInteger(index) || index < 0 || index >= state.budgetAllocations.length) return;
  const removedId = state.budgetAllocations[index].id;
  const proposals = state.budgetAllocations.filter((_, proposalIndex) => proposalIndex !== index);
  showHUD(true, 'Updating the shared budget proposals…');
  try {
    await persistBudgetProposals(proposals);
    state.budgetAllocations = proposals;
    state.db.budget_proposals = proposals.map(proposal => ({ ...proposal }));
    state.budgetProposalSheetAvailable = true;
    localStorage.setItem('oms_budget_allocations', JSON.stringify(proposals));
    saveDbCache(state.db);
    if (document.getElementById('budget-id').value === removedId) resetBudgetProposalForm();
    showToast('Budget proposal removed from the shared sheet.', 'success');
  } catch (error) {
    console.error('Unable to remove budget proposal:', error);
    showToast(`Budget proposal was not removed: ${error.message}`, 'danger');
  } finally {
    showHUD(false);
  }
  renderFinanceReports();
  renderDonorBudgets();
}

function renderDonorBudgets() {
  const list = document.getElementById('donor-budget-list');
  const periodInput = document.getElementById('donor-budget-period');
  if (!list || !periodInput) return;
  if (!periodInput.value || (
    periodInput.value === getCurrentBudgetPeriod() &&
    !state.budgetAllocations.some(budget => budget.period === periodInput.value)
  )) {
    periodInput.value = getDefaultBudgetPeriod();
  }
  const period = periodInput.value;
  const budgets = state.budgetAllocations.filter(budget => budget.period === period);
  list.innerHTML = renderBudgetAllocationRows(budgets, false);
}

function getBudgetReportText(period) {
  const profile = getCurrentPrintProfile();
  const selectedBudgets = state.budgetAllocations.filter(budget => budget.period === period);
  if (!selectedBudgets.length) return '';
  const lines = selectedBudgets.map(budget => {
    const amount = Number(budget.amount) || 0;
    const spent = Number(budget.spent) || 0;
    const spentPercentage = amount > 0 ? Math.round((spent / amount) * 100) : 0;
    return `${budget.category}: Budget ${formatCurrency(amount)}, spent ${formatCurrency(spent)} (${spentPercentage}%), remaining ${formatCurrency(amount - spent)}`;
  });
  const totals = getBudgetTotals(selectedBudgets);
  return `${profile.name} — Children’s Home Budget (${period})\n${lines.join('\n')}\nTotals: budget ${formatCurrency(totals.totalBudget)}, spent ${formatCurrency(totals.totalSpent)}, remaining ${formatCurrency(totals.totalBalance)} (${totals.spentPercentage}% spent)`;
}

function getSelectedBudgetPeriod(inputId) {
  const input = document.getElementById(inputId || 'budget-report-period');
  return input && input.value ? input.value : getCurrentBudgetPeriod();
}

function printBudgetReport(inputId = 'budget-report-period') {
  const period = getSelectedBudgetPeriod(inputId);
  const profile = getCurrentPrintProfile();
  const budgets = state.budgetAllocations.filter(budget => budget.period === period);
  if (!budgets.length) {
    showToast('There is no budget to print for the selected month.', 'warning');
    return;
  }
  const totals = getBudgetTotals(budgets);
  const printWindow = window.open('', '_blank', 'width=1000,height=800');
  if (!printWindow) {
    showToast('Allow popups to print the budget.', 'warning');
    return;
  }
  const rows = budgets.map(budget => {
    const amount = Number(budget.amount) || 0;
    const spent = Number(budget.spent) || 0;
    const spentPercentage = amount > 0 ? Math.round((spent / amount) * 100) : 0;
    return `<tr>
      <td>${escapeHtml(budget.category)}</td>
      <td class="numeric">${formatCurrency(amount)}</td>
      <td class="numeric">${formatCurrency(spent)}</td>
      <td class="numeric">${formatCurrency(amount - spent)}</td>
      <td class="percentage">${spentPercentage}%</td>
      <td>${escapeHtml(budget.notes || '')}</td>
    </tr>`;
  }).join('');
  printWindow.document.write(`<html><head><title>Children’s Home Budget ${period}</title>
    <style>@page{size:landscape;margin:12mm}body{font:14px Arial,sans-serif;color:#111;margin:30px}.brand{display:flex;align-items:center;gap:16px;border-bottom:2px solid #0d9488;padding-bottom:14px}.brand img{max-width:100px;max-height:80px;object-fit:contain}.brand h1{margin:0}.brand p{margin:4px 0;color:#475569}table{width:100%;border-collapse:collapse;margin-top:24px;table-layout:fixed}th,td{border:1px solid #cbd5e1;padding:10px;text-align:left;overflow-wrap:anywhere}th{background:#f1f5f9}.numeric,.budget-total-row .numeric{text-align:right;white-space:nowrap}.percentage,.budget-total-row .percentage{text-align:center}.budget-total-row{font-weight:700;background:#e2e8f0}.print-footer{margin-top:24px;border-top:1px solid #cbd5e1;padding-top:10px;color:#64748b;font-size:11px;line-height:1.6}</style>
    </head><body><header class="brand">${profile.logoHtml}<div><h1>${escapeHtml(profile.name)}</h1><p>${escapeHtml(profile.address)}</p><p>Tel: ${escapeHtml(profile.phone)} | Email: ${escapeHtml(profile.email)}</p></div></header>
    <h2>Budget Proposals — ${escapeHtml(period)}</h2><table><colgroup><col style="width:16%"><col style="width:16%"><col style="width:16%"><col style="width:18%"><col style="width:9%"><col style="width:25%"></colgroup><thead><tr><th>Category</th><th>Proposed Budget</th><th>Spent to Date</th><th>Remaining Balance</th><th>Spent %</th><th>Purpose / Proposal</th></tr></thead><tbody>${rows}</tbody><tfoot><tr class="budget-total-row"><th scope="row">Column Totals</th><td class="numeric">${formatCurrency(totals.totalBudget)}</td><td class="numeric">${formatCurrency(totals.totalSpent)}</td><td class="numeric">${formatCurrency(totals.totalBalance)}</td><td class="percentage">${totals.spentPercentage}%</td><td></td></tr></tfoot></table>
    ${getPrintFooterHtml()}</body></html>`);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

async function shareBudgetReport(inputId = 'budget-report-period') {
  const period = getSelectedBudgetPeriod(inputId);
  const text = getBudgetReportText(period);
  if (!text) {
    showToast('There is no budget to share for the selected month.', 'warning');
    return;
  }
  try {
    if (navigator.share) {
      await navigator.share({ title: `Children’s Home Budget — ${period}`, text });
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      showToast('Budget summary copied. You can now share it with donors.', 'success');
    } else {
      throw new Error('Sharing and clipboard access are not available in this browser.');
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error('Unable to share budget report:', error);
    showToast(`Could not share budget: ${error.message}`, 'warning');
  }
}

function showAddTransactionModal() {
  document.getElementById('trans-form-id').value = 't_' + Date.now().toString().substr(-6);
  document.getElementById('trans-form-date').value = new Date().toISOString().substring(0,10);
  document.getElementById('trans-form-type').value = 'Expense';
  document.getElementById('trans-form-category').value = 'Food';
  document.getElementById('trans-form-amount').value = '';
  document.getElementById('trans-form-desc').value = '';
  document.getElementById('trans-form-allocated').value = 'General';
  document.getElementById('trans-form-receipt').value = '';
  
  openModal('finance-modal');
}

async function saveTransactionSubmit() {
  const record = {
    id: document.getElementById('trans-form-id').value,
    date: document.getElementById('trans-form-date').value,
    type: document.getElementById('trans-form-type').value,
    category: document.getElementById('trans-form-category').value,
    amount: parseFloat(document.getElementById('trans-form-amount').value || 0),
    description: document.getElementById('trans-form-desc').value,
    allocatedTo: document.getElementById('trans-form-allocated').value,
    receiptUrl: document.getElementById('trans-form-receipt').value || 'https://via.placeholder.com/150'
  };
  
  if (!record.amount || !record.description) {
    showToast('Amount and Description are required!', 'danger');
    return;
  }
  
  closeModal();
  await cloudSaveRecord('Finances', record, 'id');
}

function receiptIdentityHeader(title, subtitle = '') {
  const profile = getCurrentPrintProfile();
  let logoHtml;
  if (profile.logo.startsWith('http://') || profile.logo.startsWith('https://')) {
    logoHtml = `<img src="${profile.logo}" alt="Logo" style="width:60px;height:60px;object-fit:contain;display:block;">`;
  } else {
    logoHtml = `<div style="width:60px;height:60px;border-radius:8px;background:#111;color:#fff;display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:700">${profile.logo}</div>`;
  }
  return `
    <div style="display:flex; gap:14px; align-items:flex-start; border-bottom:2px dashed #000; padding-bottom:12px; margin-bottom:14px">
      <div style="flex-shrink:0">
        ${logoHtml}
      </div>
      <div style="flex:1">
        <h2 style="font-size:1rem; margin:0 0 2px 0; color:#000; letter-spacing:1px">${profile.name}</h2>
        <p style="font-size:0.72rem; margin:0; color:#333; line-height:1.3">${profile.address}</p>
        <p style="font-size:0.68rem; margin:4px 0 0; color:#555">Tel: ${profile.phone} | Email: ${profile.email}</p>
      </div>
      <div style="text-align:right; flex-shrink:0">
        <div style="font-size:0.75rem; font-weight:700; color:#000; text-transform:uppercase">${title}</div>
        <div style="font-size:0.68rem; color:#666; margin-top:2px">${subtitle}</div>
      </div>
    </div>
  `;
}

function viewReceipt(transactionId) {
  const transaction = state.db.finances.find(f => f.id.toString() === transactionId.toString());
  if (!transaction) return;
  
  const profile = getCurrentPrintProfile();
  const modalBody = document.getElementById('receipt-view-modal-body');
  modalBody.innerHTML = `
    <div class="printable-receipt" style="
      font-family: 'Courier New', Courier, monospace;
      background: #fff;
      max-width: 320px;
      margin: 0 auto;
      padding: 20px 16px;
      border: 1px solid #eee;
      border-radius: 4px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.08);
    ">
      <div style="text-align:center; margin-bottom:12px; padding-bottom:12px; border-bottom:1px dashed #000">
        <div style="font-size:1.1rem; font-weight:700; letter-spacing:2px; text-transform:uppercase; margin-bottom:4px">
          ${profile.name}
        </div>
        <div style="font-size:0.68rem; color:#444; line-height:1.4; margin-bottom:8px">
          ${profile.address}<br>
          Tel: ${profile.phone} | Email: ${profile.email}
        </div>
        <div style="width:40px; height:40px; margin:0 auto; display:flex; align-items:center; justify-content:center">
          ${profile.logo.startsWith('http') 
            ? `<img src="${profile.logo}" style="width:40px; height:40px; object-fit:contain">` 
            : `<div style="font-size:24px">${profile.logo}</div>`}
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; margin-bottom:6px; font-size:0.72rem">
        <span>TRANS ID:</span>
        <span style="font-weight:700">${transaction.id}</span>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:6px; font-size:0.72rem">
        <span>DATE LOGGED:</span>
        <span style="font-weight:700">${transaction.date}</span>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:6px; font-size:0.72rem">
        <span>FLOW TYPE:</span>
        <span style="font-weight:700; text-transform:uppercase">${transaction.type}</span>
      </div>
      <div style="display:flex; justify-content:space-between; margin-bottom:6px; font-size:0.72rem">
        <span>CATEGORY:</span>
        <span style="font-weight:700">${transaction.category}</span>
      </div>
      
      <div style="margin:10px 0; padding:8px 0; border-top:1px dashed #000; border-bottom:1px dashed #000">
        <div style="font-size:0.72rem; line-height:1.5">
          DESCRIPTION:<br>
          <span style="font-weight:700; display:block; margin-top:2px">${transaction.description}</span>
        </div>
      </div>
      
      <div style="display:flex; justify-content:space-between; margin-bottom:6px; font-size:0.72rem">
        <span>ALLOCATED TO:</span>
        <span style="font-weight:700">${transaction.allocatedTo || 'General Operations'}</span>
      </div>
      
      <div style="display:flex; justify-content:space-between; margin-top:12px; padding-top:8px; border-top:2px solid #000; font-size:0.9rem; font-weight:700">
        <span>TOTAL:</span>
        <span>${formatCurrency(transaction.amount)}</span>
      </div>
      
      <div style="text-align:center; font-size:0.65rem; color:#666; margin-top:18px; padding-top:12px; border-top:1px dashed #000; line-height:1.5">
        This is an autogenerated, tamper-proof audit record<br>
        secured by OrphanCare Management System credentials
      </div>
    </div>
  `;
  
  openModal('receipt-view-modal');
}

function triggerReceiptPrint() {
  const body = document.getElementById('receipt-view-modal-body');
  if (!body || !body.innerHTML.trim()) {
    showToast('No receipt content available to print.', 'warning');
    return;
  }
  const printWindow = window.open('', '_blank', 'width=850,height=900');
  if (!printWindow) {
    showToast('Allow popups to print receipts.', 'warning');
    return;
  }
  printWindow.document.write(`
    <html>
      <head>
        <title>Receipt Printout</title>
        <style>
          body { margin: 20px; background: #fff; color: #000; font-family: Arial, sans-serif; }
          .printable-receipt { max-width: 720px; margin: 0 auto; }
          .receipt-row { display:flex; justify-content:space-between; gap:20px; margin: 8px 0; font-size: 13px; }
          .receipt-row strong { text-align:right; }
          .receipt-total { display:flex; justify-content:space-between; margin-top:14px; padding:10px 0; border-top:1px solid #222; border-bottom:1px solid #222; font-weight:700; }
          .print-footer { max-width:720px; margin:24px auto 0; border-top:1px solid #cbd5e1; padding-top:10px; font-size:11px; line-height:1.6; color:#64748b; }
          @media print { body { margin: 0; } }
        </style>
      </head>
      <body>${body.innerHTML}${getPrintFooterHtml()}</body>
    </html>
  `);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

async function deleteTransaction(id) {
  if (confirm('Void / Delete this financial transaction row permanently?')) {
    await cloudDeleteRecord('Finances', 'id', id);
  }
}

function exportFinanceCSV() {
  let csvContent = "data:text/csv;charset=utf-8,";
  csvContent += "ID,Date,Type,Category,Amount,Description,Allocation\r\n";
  
  state.db.finances.forEach(f => {
    csvContent += `"${f.id}","${f.date}","${f.type}","${f.category}","${f.amount}","${f.description}","${f.allocatedTo}"\r\n`;
  });
  
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `OMS_Finance_Ledger_${new Date().toISOString().substring(0,10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast('CSV Audit Report exported!', 'success');
}

// --- 7. TRANSPARENCY & DONORS TAB ---
function renderDonorsTab() {
  // Metric Ratios
  const totalKids = state.db.children.filter(c => getChildView(c).status !== 'Discharged').length;
  
  // Calculate total monthly meals served (from planned food daily meals logs)
  const mealsThisMonth = state.db.daily_meals.length * totalKids; 
  
  // Mock School attendance rate
  const attendanceRate = 97.4; 
  
  document.getElementById('donor-metric-total-children').innerText = totalKids;
  document.getElementById('donor-metric-meals').innerText = mealsThisMonth.toLocaleString();
  document.getElementById('donor-metric-attendance').innerText = `${attendanceRate}%`;
  renderDonorBudgets();
  
  // Load public donations registry
  const donationsTable = document.getElementById('donor-feed-table-body');
  donationsTable.innerHTML = '';
  
  let totalDonations = 0;
  
  state.db.donations.forEach(don => {
    const thankBtn = don.thanked === 'Yes' 
      ? '<span class="badge badge-success">Thank Note Sent</span>' 
      : `<button class="btn btn-secondary staff-admin-only" style="padding:4px 8px; font-size:0.75rem" onclick="sendThankNote('${don.id}')">Send Thank Note</button>`;
    
    const amount = parseFloat(don.amount || 0);
    totalDonations += amount;
      
    donationsTable.innerHTML += `
      <tr>
        <td><strong>${don.donorName}</strong></td>
        <td>${formatCurrency(amount)}</td>
        <td><span class="badge badge-info">${don.donationType}</span></td>
        <td>${don.allocatedTo}</td>
        <td>${don.date}</td>
        <td>${thankBtn}</td>
      </tr>
    `;
  });
  
  // Add totals row
  donationsTable.innerHTML += `
    <tr style="background: var(--primary-glow); font-weight: bold;">
      <td colspan="1" style="text-align: right;">Total Donations:</td>
      <td>${formatCurrency(totalDonations)}</td>
      <td colspan="4"></td>
    </tr>
  `;
  
  applyRoleBasedVisibility();
}

function showAddDonationModal() {
  document.getElementById('don-form-id').value = 'd_' + Date.now().toString().substr(-6);
  document.getElementById('don-form-name').value = '';
  document.getElementById('don-form-email').value = '';
  document.getElementById('don-form-amount').value = '';
  document.getElementById('don-form-type').value = 'One-time';
  document.getElementById('don-form-allocated').value = 'Food';
  
  openModal('donations-modal');
}

async function saveDonationSubmit() {
  const donationId = document.getElementById('don-form-id').value;
  const name = document.getElementById('don-form-name').value;
  const amountStr = document.getElementById('don-form-amount').value;
  const type = document.getElementById('don-form-type').value;
  const allocated = document.getElementById('don-form-allocated').value;
  
  if (!name || !amountStr) {
    showToast('Name and Amount are required!', 'danger');
    return;
  }
  
  const record = {
    id: donationId,
    donorName: name,
    donorEmail: document.getElementById('don-form-email').value || 'anonymous@global.org',
    date: new Date().toISOString().substring(0, 10),
    amount: parseFloat(amountStr),
    donationType: type,
    allocatedTo: allocated,
    thanked: 'No',
    receiptUrl: 'https://via.placeholder.com/150'
  };
  
  closeModal();
  
  // Save to donations
  await cloudSaveRecord('Donations', record, 'id');
  
  // Double-entry write: Add also to Financials income ledger!
  const flowRecord = {
    id: 't_in_' + Date.now().toString().substr(-6),
    date: record.date,
    type: 'Income',
    category: 'Donations',
    amount: record.amount,
    description: `Donation by ${name} allocated to ${allocated}`,
    allocatedTo: allocated,
    receiptUrl: record.receiptUrl
  };
  await cloudSaveRecord('Finances', flowRecord, 'id');
  
  // Instantly generate impact visualization receipt
  setTimeout(() => {
    generateThankYouReceipt(record);
  }, 300);
}

function generateThankYouReceipt(donation) {
  const body = document.getElementById('receipt-view-modal-body');
  const primaryColor = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() || '#0d9488';
  
  // Calculate direct impact metrics based on allocation
  let impactText = '';
  if (donation.allocatedTo === 'Food') {
    const mealsNum = Math.floor(donation.amount / 1.80);
    impactText = `Provides approximately <strong>${mealsNum} highly nutritious meals</strong> for children this month.`;
  } else if (donation.allocatedTo === 'School Fees') {
    impactText = `Funds approximately <strong>${Math.floor(donation.amount / 150)} school textbooks</strong> or classroom learning sets.`;
  } else if (donation.allocatedTo === 'Medical') {
    impactText = `Secures up to <strong>${Math.floor(donation.amount / 20)} pediatric clinic health checkups</strong> and vaccinations.`;
  } else {
    impactText = `Directly funds general logistics, caretaker operations, and bed facilities.`;
  }
  
  body.innerHTML = `
    <div class="printable-receipt" style="border: 2px solid ${primaryColor}; background:#ffffff; color:#333">
      ${receiptIdentityHeader('THANK YOU GENEROUS DONOR', 'Official Charity Tax Deductible Receipt')}
      <div class="receipt-row">
        <span>Receipt ID:</span>
        <strong>TAX_${donation.id.toUpperCase()}</strong>
      </div>
      <div class="receipt-row">
        <span>Donor Name:</span>
        <strong>${donation.donorName}</strong>
      </div>
      <div class="receipt-row">
        <span>Allocation:</span>
        <strong>${donation.allocatedTo} Fund</strong>
      </div>
      <div class="receipt-row">
        <span>Receipt Type:</span>
        <strong>${donation.donationType}</strong>
      </div>
      <div class="receipt-total" style="border-color:${primaryColor}">
        <span>CONTRIBUTION VALUE:</span>
        <span>${formatCurrency(parseFloat(donation.amount))}</span>
      </div>
      
      <div style="background:rgba(0,180,120,0.1); border-radius:10px; padding:12px; margin-top:20px; font-size:0.8rem; line-height:1.4">
        <h4 style="color:#008060; margin-bottom:4px; font-size:0.85rem">Direct Humanitarian Impact</h4>
        <p>${impactText}</p>
      </div>
      
      <div style="text-align:center; font-size:0.7rem; color:#888; margin-top:20px; border-top:1px dashed #333; padding-top:10px">
        Your generosity sustains our children. This receipt serves as official tax exemption proof.
      </div>
    </div>
  `;
  
  openModal('receipt-view-modal');
}

async function sendThankNote(donationId) {
  const donation = state.db.donations.find(d => d.id.toString() === donationId.toString());
  if (!donation) return;
  
  showHUD(true, 'Generating thank you dispatch...');
  
  donation.thanked = 'Yes';
  await cloudSaveRecord('Donations', donation, 'id');
  
  showHUD(false);
  showToast(`Thank You note emailed successfully to ${donation.donorEmail}!`, 'success');
}

// --- 8. SETTINGS TAB ---
function renderSettingsTab() {
  document.getElementById('settings-url-input').readOnly = false;
  const adminEmailInput = document.getElementById('settings-admin-otp-email');
  if (adminEmailInput) adminEmailInput.value = state.adminOtpEmail || DEFAULT_ADMIN_OTP_EMAIL;
  syncSettingsUiFromState();
}

async function saveSettingsUrl() {
  let inputUrl = document.getElementById('settings-url-input').value.trim();
  
  if (!inputUrl) {
    showToast('URL cannot be empty', 'danger');
    return;
  }
  
  // Validate and fix the URL (prevent duplication)
  if (inputUrl.includes('exechttps://')) {
    inputUrl = inputUrl.split('exechttps://')[0] + 'exec';
  }
  
  // Save the URL from settings input
  state.googleSheetsUrl = inputUrl;
  document.getElementById('settings-url-input').value = inputUrl;
  localStorage.setItem('oms_google_sheets_url', inputUrl);

  state.backendSetupPromise = ensureBackendSetup({ force: true, silent: true })
    .catch(error => {
      state.backendSetupError = error;
      return false;
    });
  if (!await state.backendSetupPromise) {
    showToast(`Database setup failed: ${state.backendSetupError.message}`, 'danger');
    return;
  }

  await cloudSaveRecord('App_Settings', makeAppSetting('google_sheets_url', inputUrl), 'key');
  
  showToast('Apps Script URL Saved. Testing connection...', 'info');
  await loadDatabase();
}

async function runAutoSetupSheets() {
  if (!state.googleSheetsUrl || state.googleSheetsUrl.trim() === '') {
    showToast('Please save your Google Apps Script URL first!', 'warning');
    return;
  }
  
  showHUD(true, 'Running Database Auto-Setup...');
  try {
    state.backendSetupPromise = ensureBackendSetup({ force: true, silent: true });
    await state.backendSetupPromise;
    state.backendSetupError = null;
    showToast('Database setup complete! Sheets and admin login are ready.', 'success');
    await fetchCloudDatabase({ silent: true, bypassCache: true });
  } catch (err) {
    console.error('Auto-setup failed:', err);
    showToast(`Auto-setup failed: ${err.message}`, 'danger');
  } finally {
    showHUD(false);
  }
}

async function saveAdminOtpEmail() {
  const input = document.getElementById('settings-admin-otp-email');
  if (!input) return;

  const email = input.value.trim().toLowerCase();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!validEmail) {
    showToast('Please enter a valid admin OTP email address.', 'warning');
    return;
  }

  const previousEmail = state.adminOtpEmail || DEFAULT_ADMIN_OTP_EMAIL;
  const previousSettings = Array.isArray(state.db.app_settings)
    ? state.db.app_settings.map(setting => ({ ...setting }))
    : [];
  const saved = await cloudSaveRecord('App_Settings', makeAppSetting('admin_otp_email', email), 'key');
  if (!saved) {
    state.db.app_settings = previousSettings;
    state.adminOtpEmail = previousEmail;
    localStorage.setItem('oms_admin_otp_email', previousEmail);
    input.value = previousEmail;
    renderActiveTab();
    showToast('The OTP email was not changed. Connect to the cloud backend and try again.', 'danger');
    return;
  }

  state.adminOtpEmail = email;
  localStorage.setItem('oms_admin_otp_email', email);
  showToast(`Admin OTP email updated to ${email}`, 'success');
}

async function savePrintProfileSettings() {
  const logo = (document.getElementById('settings-print-logo')?.value || '').trim() || DEFAULT_PRINT_PROFILE.logo;
  const name = (document.getElementById('settings-print-name')?.value || '').trim();
  const address = (document.getElementById('settings-print-address')?.value || '').trim();
  const phone = (document.getElementById('settings-print-phone')?.value || '').trim();
  const email = (document.getElementById('settings-print-email')?.value || '').trim();
  const registrationNumber = (document.getElementById('settings-print-registration')?.value || '').trim();
  const details = (document.getElementById('settings-print-details')?.value || '').trim();
  const footerMessage = (document.getElementById('settings-print-footer')?.value || '').trim();

  if (!name || !address) {
    showToast('Orphanage name and address are required for print identity.', 'warning');
    return;
  }

  state.printProfile = {
    logo,
    name,
    address,
    phone,
    email,
    registrationNumber,
    details,
    footerMessage
  };

  const profilePayload = JSON.stringify(getCurrentPrintProfile());
  localStorage.setItem('oms_print_profile', profilePayload);

  const settingsRecords = [
    makeAppSetting('print_profile_json', profilePayload),
    makeAppSetting('orphanage_logo', logo),
    makeAppSetting('orphanage_name', name),
    makeAppSetting('orphanage_address', address),
    makeAppSetting('orphanage_phone', phone),
    makeAppSetting('orphanage_email', email),
    makeAppSetting('center_registration_number', registrationNumber),
    makeAppSetting('center_details', details),
    makeAppSetting('print_footer_message', footerMessage)
  ];

  await cloudBulkSaveRecords('App_Settings', settingsRecords, 'key');

  setPrintProfileInputs(getCurrentPrintProfile());
  updateAllLogos();
  showToast('Print identity updated successfully.', 'success');
}

async function testConnectionAction() {
  const inputUrl = state.googleSheetsUrl || DEFAULT_GOOGLE_SHEETS_URL;
   
  showHUD(true, 'Contacting Google Apps Script...');
  try {
    const res = await fetch(`${inputUrl}?action=testConnection`, { signal: AbortSignal.timeout(5000) });
    const data = await res.json();
    if (data.success) {
      const sheetName = data.spreadsheet || data.spreadsheetName || 'Database';
      showToast(`Success! Connected to "${sheetName}" sheet backend.`, 'success');
      updateConnectionIndicator('online', 'Connected to Cloud');
    } else {
      throw new Error(data.error || 'Server rejected request');
    }
  } catch(err) {
    console.error(err);
    showToast('Connection failed! Check macro deployment and CORS configuration.', 'danger');
    updateConnectionIndicator('error', 'Sheets Connection Failed');
  } finally {
    showHUD(false);
  }
}

// Silent connection test on startup
async function testConnectionSilently() {
  try {
    const inputUrl = state.googleSheetsUrl || DEFAULT_GOOGLE_SHEETS_URL;
    const res = await fetch(`${inputUrl}?action=testConnection`, { signal: AbortSignal.timeout(5000), cache: 'no-store' });
    const data = await res.json();
    if (data.success) {
      state.dbConnected = true;
      updateConnectionIndicator('online', 'Connected to Cloud');
    }
  } catch(err) {
    console.warn('Auto-connect failed (will use local data):', err);
    state.dbConnected = false;
    updateConnectionIndicator('offline', 'Local Mode - No Connection');
  }
}

function showAppsScriptHelpModal() {
  openModal('gas-help-modal');
}

function copyAppsScriptCode() {
  // Fetch hardcoded code from google-apps-script.js block (or copy standard snippet)
  const codeText = document.getElementById('gas-script-textarea').innerText;
  navigator.clipboard.writeText(codeText)
    .then(() => showToast('Apps Script source code copied to clipboard!', 'success'))
    .catch(() => showToast('Copy failed. Please manually highlight the code.', 'danger'));
}

// --- MODAL UTILITIES ---
function openModal(id) {
  document.getElementById(id).classList.add('active');
}

function closeModal() {
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.classList.remove('active');
  });
}

// --- HUD SPINNER ---
function showHUD(show, text = 'Processing Request...') {
  const hud = document.getElementById('loading-hud');
  if (show) {
    document.getElementById('loading-hud-text').innerText = text;
    hud.classList.add('active');
  } else {
    hud.classList.remove('active');
  }
}

// --- TOAST SYSTEMS ---
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  let icon = 'ℹ️';
  if (type === 'success') icon = '✅';
  else if (type === 'warning') icon = '⚠️';
  else if (type === 'danger') icon = '❌';
  
  toast.innerHTML = `<span>${icon}</span> <span>${message}</span>`;
  container.appendChild(toast);
  
  // Animate removal
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => {
      container.removeChild(toast);
    }, 300);
  }, 3500);
}

// --- DOCUMENTS VAULT (ADMIN) ---
const MAX_DOCUMENT_BYTES = 2.5 * 1024 * 1024;

function getDocumentView(doc) {
  return {
    id: doc.id || doc.ID,
    title: doc.title || doc.Title || 'Untitled',
    category: doc.category || doc.Category || 'URL',
    resourceUrl: doc.resourceUrl || doc.ResourceUrl || '',
    mimeType: doc.mimeType || doc.MimeType || '',
    notes: doc.notes || doc.Notes || '',
    uploadedBy: doc.uploadedBy || doc.UploadedBy || '',
    uploadedDate: doc.uploadedDate || doc.UploadedDate || ''
  };
}

function isDocumentImage(doc) {
  const view = getDocumentView(doc);
  if (view.category === 'Image' || view.category === 'Gallery') return true;
  return (view.mimeType || '').startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(view.resourceUrl);
}

function isDocumentPdf(doc) {
  const view = getDocumentView(doc);
  if (view.category === 'PDF') return true;
  return (view.mimeType || '').includes('pdf') || /\.pdf($|\?)/i.test(view.resourceUrl);
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderDocumentsTab() {
  const grid = document.getElementById('documents-grid');
  const emptyMsg = document.getElementById('documents-empty-msg');
  if (!grid) return;

  const filter = state.activeDocumentsFilter || 'all';
  let list = (state.db.documents || []).map(getDocumentView);

  if (filter !== 'all') {
    list = list.filter(d => d.category === filter);
  }

  list.sort((a, b) => {
    const da = new Date(a.uploadedDate);
    const db = new Date(b.uploadedDate);
    return (isNaN(db) ? 0 : db) - (isNaN(da) ? 0 : da);
  });

  grid.innerHTML = '';

  if (list.length === 0) {
    if (emptyMsg) emptyMsg.style.display = 'block';
    applyRoleBasedVisibility();
    return;
  }
  if (emptyMsg) emptyMsg.style.display = 'none';

  list.forEach(doc => {
    const docId = doc.id;
    let thumbHtml = '<div class="document-card-icon">📄</div>';
    const url = doc.resourceUrl;

    if (isDocumentImage(doc) && url) {
      thumbHtml = `<img src="${escapeHtml(url)}" alt="" class="document-card-thumb" loading="lazy">`;
    } else if (isDocumentPdf(doc)) {
      thumbHtml = '<div class="document-card-icon document-card-icon-pdf">PDF</div>';
    } else if (doc.category === 'URL') {
      thumbHtml = '<div class="document-card-icon document-card-icon-link">🔗</div>';
    }

    const card = document.createElement('article');
    card.className = 'document-card';
    card.innerHTML = `
      <div class="document-card-preview">${thumbHtml}</div>
      <div class="document-card-body">
        <h4 class="document-card-title">${escapeHtml(doc.title)}</h4>
        <span class="badge badge-info">${escapeHtml(doc.category)}</span>
        <p class="document-card-meta">${escapeHtml(doc.uploadedDate || '—')} · ${escapeHtml(doc.uploadedBy || 'Admin')}</p>
        ${doc.notes ? `<p class="document-card-notes">${escapeHtml(doc.notes)}</p>` : ''}
        <div class="document-card-actions">
          <button type="button" class="btn btn-secondary btn-icon-only" onclick="viewDocument('${docId}')" title="View">
            <svg viewBox="0 0 24 24"><path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
          </button>
          <button type="button" class="btn btn-secondary btn-icon-only admin-only" onclick="editDocumentModal('${docId}')" title="Edit">
            <svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7m-8.5-4.5a2.121 2.121 0 113 3L7 19l-4 1 1-4L14.5 7.5z"/></svg>
          </button>
          <button type="button" class="btn btn-danger btn-icon-only admin-only" onclick="deleteDocument('${docId}')" title="Delete">
            <svg viewBox="0 0 24 24"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
          </button>
        </div>
      </div>
    `;
    grid.appendChild(card);
  });

  applyRoleBasedVisibility();
}

function switchDocumentsFilter(filter) {
  state.activeDocumentsFilter = filter;
  document.querySelectorAll('#documents-sub-tabs .sub-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.docfilter === filter);
  });
  renderDocumentsTab();
}

function toggleDocumentFormFields() {
  const category = document.getElementById('document-form-category').value;
  const fileGroup = document.getElementById('document-form-file-group');
  const urlGroup = document.getElementById('document-form-url-group');
  const fileInput = document.getElementById('document-form-file');
  const pdfSaveModeGroup = document.getElementById('document-pdf-save-mode-group');

  if (category === 'URL') {
    fileGroup.style.display = 'none';
    urlGroup.style.display = 'block';
    if (pdfSaveModeGroup) pdfSaveModeGroup.style.display = 'none';
    if (fileInput) fileInput.required = false;
  } else {
    fileGroup.style.display = 'block';
    urlGroup.style.display = 'none';
    if (pdfSaveModeGroup) pdfSaveModeGroup.style.display = category === 'PDF' ? 'block' : 'none';
    if (fileInput) {
      fileInput.required = !state.pendingDocumentDataUrl;
      fileInput.multiple = category === 'PDF';
      if (category === 'PDF') fileInput.accept = '.pdf,application/pdf';
      else fileInput.accept = 'image/png,image/jpeg,image/jpg,.png,.jpg,.jpeg';
    }
  }
}

function updateDocumentPreview(url, mimeType) {
  const wrap = document.getElementById('document-form-preview-wrap');
  const preview = document.getElementById('document-form-preview');
  if (!wrap || !preview) return;

  if (!url) {
    wrap.style.display = 'none';
    preview.innerHTML = '';
    return;
  }

  wrap.style.display = 'block';
  if ((mimeType || '').startsWith('image/') || isDocumentImage({ category: 'Image', resourceUrl: url, mimeType })) {
    preview.innerHTML = `<img src="${url}" alt="Preview" class="document-preview-img">`;
  } else if ((mimeType || '').includes('pdf') || url.startsWith('data:application/pdf')) {
    preview.innerHTML = `<iframe src="${url}" class="document-preview-frame" title="PDF preview"></iframe>`;
  } else {
    preview.innerHTML = `<p style="font-size:0.8rem; word-break:break-all">${escapeHtml(url)}</p>`;
  }
}

function handleDocumentFileChange(event) {
  const files = Array.from(event.target.files || []);
  const file = files[0];
  if (!file) return;

  const oversizedFile = files.find(item => item.size > MAX_DOCUMENT_BYTES);
  if (oversizedFile) {
    showToast('File is too large. Maximum size is 2.5MB.', 'warning');
    event.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    state.pendingDocumentDataUrl = reader.result || '';
    updateDocumentPreview(state.pendingDocumentDataUrl, file.type);
  };
  reader.readAsDataURL(file);
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result || '');
    reader.onerror = () => reject(reader.error || new Error(`Unable to read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  if (window._pdfLibLoading) return window._pdfLibLoading;

  window._pdfLibLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js';
    script.onload = () => {
      if (window.PDFLib) resolve(window.PDFLib);
      else reject(new Error('The PDF merge library failed to initialize.'));
    };
    script.onerror = () => reject(new Error('Could not load the PDF merge library. Check your internet connection and try again.'));
    document.head.appendChild(script);
  }).finally(() => {
    window._pdfLibLoading = null;
  });
  return window._pdfLibLoading;
}

async function mergePdfFiles(files) {
  const PDFLib = await loadPdfLib();
  const mergedPdf = await PDFLib.PDFDocument.create();
  for (const file of files) {
    const sourcePdf = await PDFLib.PDFDocument.load(await file.arrayBuffer());
    const pages = await mergedPdf.copyPages(sourcePdf, sourcePdf.getPageIndices());
    pages.forEach(page => mergedPdf.addPage(page));
  }
  const bytes = await mergedPdf.save();
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new Error('The merged PDF exceeds the 2.5MB document limit. Save the PDFs separately instead.');
  }
  const binary = Array.from(bytes, byte => String.fromCharCode(byte)).join('');
  return `data:application/pdf;base64,${btoa(binary)}`;
}

function showAddDocumentModal() {
  document.getElementById('document-modal-title').innerText = 'Upload / Add Document';
  document.getElementById('document-form-id').value = 'doc_' + Date.now().toString().substr(-8);
  document.getElementById('document-form-title').value = '';
  document.getElementById('document-form-category').value = 'PDF';
  document.getElementById('document-form-file').value = '';
  document.getElementById('document-pdf-save-mode').value = 'separate';
  document.getElementById('document-form-url').value = '';
  document.getElementById('document-form-notes').value = '';
  state.pendingDocumentDataUrl = '';
  updateDocumentPreview('');
  toggleDocumentFormFields();
  openModal('document-modal');
}

function editDocumentModal(id) {
  const raw = state.db.documents.find(d => (d.id || d.ID).toString() === id.toString());
  if (!raw) return;
  const doc = getDocumentView(raw);

  document.getElementById('document-modal-title').innerText = 'Edit Document';
  document.getElementById('document-form-id').value = doc.id;
  document.getElementById('document-form-title').value = doc.title;
  document.getElementById('document-form-category').value = doc.category;
  document.getElementById('document-form-notes').value = doc.notes;
  document.getElementById('document-form-url').value = doc.category === 'URL' ? doc.resourceUrl : '';
  document.getElementById('document-form-file').value = '';
  state.pendingDocumentDataUrl = doc.category !== 'URL' ? doc.resourceUrl : '';
  updateDocumentPreview(state.pendingDocumentDataUrl, doc.mimeType);
  toggleDocumentFormFields();
  openModal('document-modal');
}

async function saveDocumentSubmit() {
  const id = document.getElementById('document-form-id').value;
  const title = document.getElementById('document-form-title').value.trim();
  const category = document.getElementById('document-form-category').value;
  const notes = document.getElementById('document-form-notes').value.trim();
  const externalUrl = document.getElementById('document-form-url').value.trim();

  if (!title) {
    showToast('Document title is required.', 'warning');
    return;
  }

  const fileInput = document.getElementById('document-form-file');
  const files = Array.from(fileInput?.files || []);
  const pdfSaveMode = document.getElementById('document-pdf-save-mode')?.value || 'separate';

  if (category === 'URL') {
    if (!externalUrl) {
      showToast('Please enter a document URL.', 'warning');
      return;
    }
    const record = makeDocumentRecord(id, title, category, externalUrl, 'text/uri-list', notes);
    closeModal();
    await cloudSaveRecord('Documents', record, 'id');
    return;
  }

  if (!files.length && !state.pendingDocumentDataUrl) {
    showToast('Please upload a file or keep the existing file when editing.', 'warning');
    return;
  }

  if (category === 'PDF' && files.some(file => !file.type.includes('pdf') && !/\.pdf$/i.test(file.name))) {
    showToast('Please select PDF files only.', 'warning');
    return;
  }

  const baseRecord = (recordId, recordTitle, resourceUrl, mimeType) => ({
    id: recordId,
    ID: recordId,
    title: recordTitle,
    Title: recordTitle,
    category: category,
    Category: category,
    resourceUrl: resourceUrl,
    ResourceUrl: resourceUrl,
    mimeType: mimeType,
    MimeType: mimeType,
    notes: notes,
    Notes: notes,
    uploadedBy: state.currentUser ? (state.currentUser.email || 'Admin') : 'Admin',
    UploadedBy: state.currentUser ? (state.currentUser.email || 'Admin') : 'Admin',
    uploadedDate: new Date().toISOString().substring(0, 10),
    UploadedDate: new Date().toISOString().substring(0, 10)
  });

  showHUD(true, pdfSaveMode === 'merge' ? 'Merging PDF files…' : 'Preparing document…');
  try {
    const records = [];
    if (files.length && category === 'PDF' && pdfSaveMode === 'merge') {
      const mergedDataUrl = await mergePdfFiles(files);
      records.push(baseRecord(id, title, mergedDataUrl, 'application/pdf'));
    } else if (files.length) {
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        const dataUrl = await readFileAsDataUrl(file);
        const fileTitle = files.length > 1
          ? `${title} - ${file.name.replace(/\.[^.]+$/, '')}`
          : title;
        const recordId = index === 0 ? id : `doc_${Date.now()}_${index}`;
        records.push(baseRecord(recordId, fileTitle, dataUrl, file.type || (category === 'PDF' ? 'application/pdf' : 'image/jpeg')));
      }
    } else {
      const match = state.pendingDocumentDataUrl.match(/^data:([^;]+);/);
      records.push(baseRecord(id, title, state.pendingDocumentDataUrl, match ? match[1] : ''));
    }

    closeModal();
    state.pendingDocumentDataUrl = '';
    fileInput.value = '';
    if (records.length === 1) {
      await cloudSaveRecord('Documents', records[0], 'id');
    } else {
      await cloudBulkSaveRecords('Documents', records, 'id');
    }
  } catch (error) {
    console.error('Unable to prepare documents:', error);
    showToast(`Could not prepare document: ${error.message}`, 'danger');
  } finally {
    showHUD(false);
  }
}

function makeDocumentRecord(id, title, category, resourceUrl, mimeType, notes) {
  const uploader = state.currentUser ? (state.currentUser.email || 'Admin') : 'Admin';
  const uploadedDate = new Date().toISOString().substring(0, 10);
  return {
    id, ID: id, title, Title: title, category, Category: category,
    resourceUrl, ResourceUrl: resourceUrl, mimeType, MimeType: mimeType,
    notes, Notes: notes, uploadedBy: uploader, UploadedBy: uploader,
    uploadedDate, UploadedDate: uploadedDate
  };
}

function viewDocument(id) {
  const raw = state.db.documents.find(d => (d.id || d.ID).toString() === id.toString());
  if (!raw) return;
  const doc = getDocumentView(raw);
  const body = document.getElementById('document-view-body');
  const titleEl = document.getElementById('document-view-title');
  const openLink = document.getElementById('document-view-open-link');

  titleEl.innerText = doc.title;
  openLink.href = doc.resourceUrl || '#';

  if (isDocumentImage(doc) && doc.resourceUrl) {
    body.innerHTML = `<img src="${doc.resourceUrl}" alt="${escapeHtml(doc.title)}" class="document-view-img">`;
  } else if (isDocumentPdf(doc) && doc.resourceUrl) {
    body.innerHTML = `<iframe src="${doc.resourceUrl}" class="document-view-frame" title="${escapeHtml(doc.title)}"></iframe>`;
  } else if (doc.category === 'URL') {
    body.innerHTML = `
      <p style="margin-bottom:12px">External document link:</p>
      <a href="${escapeHtml(doc.resourceUrl)}" target="_blank" rel="noopener" style="word-break:break-all; color:var(--primary)">${escapeHtml(doc.resourceUrl)}</a>
      ${doc.notes ? `<p style="margin-top:16px; font-size:0.85rem">${escapeHtml(doc.notes)}</p>` : ''}
    `;
  } else {
    body.innerHTML = `<p style="color:var(--text-muted)">No preview available. Use Open in New Tab.</p>`;
  }

  openModal('document-view-modal');
}

async function deleteDocument(id) {
  if (!confirm('Delete this document from the vault?')) return;
  await cloudDeleteRecord('Documents', 'id', id);
  renderDocumentsTab();
}

// --- Initialize empty database ---
function loadMockDatabase() {
  state.db = {
    children: [],
    rooms: [],
    food_inventory: [],
    daily_meals: [],
    school_enrollment: [],
    school_fees: [],
    academic_reports: [],
    medical_records: [],
    finances: [],
    donations: [],
    app_settings: [],
    users: [],
    documents: []
  };
}
