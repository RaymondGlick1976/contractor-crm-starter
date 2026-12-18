// =============================================
// YOURCRM - SHARED UTILITIES
// =============================================

// Configuration - These will be replaced by environment variables in production
const CONFIG = {
  SUPABASE_URL: '__SUPABASE_URL__',
  SUPABASE_ANON_KEY: '__SUPABASE_ANON_KEY__',
  STRIPE_PUBLISHABLE_KEY: '__STRIPE_PUBLISHABLE_KEY__',
  SITE_URL: '__SITE_URL__'
};

// A device in Time Clock kiosk mode (a shared shop tablet) only ever shows the time clock.
// Kiosk mode is turned on and off from the Time Clock page; leaving it needs a manager PIN.
try {
  if (localStorage.getItem('time_clock_kiosk') === '1'
      && window.location.pathname.startsWith('/admin/')
      && !/\/admin\/(time-clock|login|signup|accept-invite|forgot-password|reset-password)(\.html)?$/.test(window.location.pathname)) {
    window.location.replace('/admin/time-clock.html');
  }
} catch (e) { /* non-critical */ }

// =============================================
// SUPABASE CLIENT
// =============================================

// Load Supabase from CDN
const supabaseScript = document.createElement('script');
supabaseScript.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
document.head.appendChild(supabaseScript);

let _supabaseClient = null;
let _supabaseReady = false;
let _supabaseError = null;

// Set up load handlers immediately
supabaseScript.onload = () => {
  _supabaseReady = true;
};
supabaseScript.onerror = (err) => {
  console.error('Failed to load Supabase script:', err);
  _supabaseError = err;
};

function initSupabase() {
  if (!_supabaseClient && window.supabase) {
    _supabaseClient = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
  }
  return _supabaseClient;
}

// Wait for Supabase to load with timeout
function waitForSupabase(timeout = 10000) {
  return new Promise((resolve, reject) => {
    // Already available
    if (window.supabase) {
      resolve(initSupabase());
      return;
    }
    
    // Check for error
    if (_supabaseError) {
      reject(new Error('Supabase script failed to load'));
      return;
    }
    
    const startTime = Date.now();
    
    // Poll for supabase to be available
    const checkInterval = setInterval(() => {
      if (window.supabase) {
        clearInterval(checkInterval);
        resolve(initSupabase());
      } else if (_supabaseError) {
        clearInterval(checkInterval);
        reject(new Error('Supabase script failed to load'));
      } else if (Date.now() - startTime > timeout) {
        clearInterval(checkInterval);
        reject(new Error('Timeout waiting for Supabase to load'));
      }
    }, 50);
  });
}

// =============================================
// API HELPERS
// =============================================

async function apiCall(endpoint, options = {}) {
  const url = `/api/${endpoint}`;
  const defaultOptions = {
    headers: {
      'Content-Type': 'application/json',
    },
  };
  
  const response = await fetch(url, { ...defaultOptions, ...options });
  const data = await response.json();
  
  if (!response.ok) {
    throw new Error(data.error || 'An error occurred');
  }
  
  return data;
}

// =============================================
// FORMAT HELPERS
// =============================================

// Attach the signed-in staff member's token to calls to our own serverless API,
// so functions can verify who is calling and which business they belong to.
const _nativeFetch = window.fetch.bind(window);
window.fetch = async function (input, init = {}) {
  try {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const path = url.startsWith(location.origin) ? url.slice(location.origin.length) : url;
    if ((path.startsWith('/api/') || path.startsWith('/.netlify/functions/')) && window.location.pathname.startsWith('/admin/')) {
      const token = await getAuthToken();
      if (token) {
        const headers = new Headers(init.headers || (typeof input !== 'string' && input ? input.headers : undefined) || {});
        if (!headers.has('Authorization')) headers.set('Authorization', 'Bearer ' + token);
        init = Object.assign({}, init, { headers });
      }
    }
  } catch (e) { /* never block a request */ }
  return _nativeFetch(input, init);
};

function formatCurrency(amount, options = {}) {
  const { showCents = true, currency = 'USD' } = options;
  
  if (amount === null || amount === undefined) return '—';
  
  const formatter = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: showCents ? 2 : 0,
    maximumFractionDigits: showCents ? 2 : 0,
  });
  
  return formatter.format(amount);
}

function formatCurrencyRange(low, high, options = {}) {
  if (low === high || !high) {
    return formatCurrency(low, options);
  }
  return `${formatCurrency(low, options)} – ${formatCurrency(high, options)}`;
}

function formatDate(dateString, options = {}) {
  if (!dateString) return '—';
  
  const date = new Date(dateString);
  const defaultOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  };
  
  return date.toLocaleDateString('en-US', { ...defaultOptions, ...options });
}

function formatDateTime(dateString) {
  if (!dateString) return '—';
  
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatRelativeTime(dateString) {
  if (!dateString) return '—';
  
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now - date;
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;
  return formatDate(dateString);
}

function formatFileSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return `${bytes.toFixed(1)} ${units[i]}`;
}

function formatPhone(phone) {
  if (!phone) return '';
  const cleaned = phone.replace(/\D/g, '');
  if (cleaned.length === 10) {
    return `(${cleaned.slice(0, 3)}) ${cleaned.slice(3, 6)}-${cleaned.slice(6)}`;
  }
  return phone;
}

function phoneLink(phone) {
  if (!phone) return '';
  const cleaned = phone.replace(/\D/g, '');
  const display = formatPhone(phone);
  const tel = `tel:+1${cleaned}`;
  const sms = `sms:+1${cleaned}`;
  return `<span class="phone-popover-wrap" style="position:relative;display:inline-block;">` +
    `<a href="javascript:void(0)" class="phone-popover-trigger" style="color:var(--color-primary);text-decoration:none;cursor:pointer;">${display}</a>` +
    `<span class="phone-popover" style="display:none;position:absolute;left:50%;transform:translateX(-50%);top:calc(100% + 6px);z-index:9999;background:var(--color-bg);border:1px solid var(--color-border);border-radius:var(--radius-md);box-shadow:0 4px 12px rgba(0,0,0,.15);padding:4px 0;white-space:nowrap;min-width:120px;">` +
      `<a href="${tel}" class="phone-popover-opt" style="display:flex;align-items:center;gap:8px;padding:8px 14px;color:var(--color-text);text-decoration:none;font-size:.875rem;transition:background .15s;" onmouseenter="this.style.background='var(--color-bg-soft)'" onmouseleave="this.style.background='transparent'">📞 Call</a>` +
      `<a href="${sms}" class="phone-popover-opt" style="display:flex;align-items:center;gap:8px;padding:8px 14px;color:var(--color-text);text-decoration:none;font-size:.875rem;transition:background .15s;" onmouseenter="this.style.background='var(--color-bg-soft)'" onmouseleave="this.style.background='transparent'">💬 Text</a>` +
    `</span>` +
  `</span>`;
}

// Global phone popover logic
document.addEventListener('click', (e) => {
  const trigger = e.target.closest('.phone-popover-trigger');
  // Close all open popovers
  document.querySelectorAll('.phone-popover').forEach(p => p.style.display = 'none');
  if (trigger) {
    e.preventDefault();
    const popover = trigger.nextElementSibling;
    if (popover) popover.style.display = 'block';
  }
});

// Escape user-controlled text for safe insertion into HTML.
function escapeHtml(value) {
  if (value == null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// =============================================
// DOM HELPERS
// =============================================

function $(selector, parent = document) {
  return parent.querySelector(selector);
}

function $$(selector, parent = document) {
  return Array.from(parent.querySelectorAll(selector));
}

function createElement(tag, attributes = {}, children = []) {
  const element = document.createElement(tag);
  
  // Boolean attributes that should be set as properties, not attributes
  const booleanAttrs = ['checked', 'disabled', 'selected', 'readonly', 'required', 'hidden'];
  
  Object.entries(attributes).forEach(([key, value]) => {
    if (key === 'className') {
      element.className = value;
    } else if (key === 'innerHTML') {
      element.innerHTML = value;
    } else if (key === 'textContent') {
      element.textContent = value;
    } else if (key.startsWith('on')) {
      element.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'dataset') {
      Object.entries(value).forEach(([dataKey, dataValue]) => {
        element.dataset[dataKey] = dataValue;
      });
    } else if (booleanAttrs.includes(key)) {
      // Handle boolean attributes - set property directly
      element[key] = !!value;
    } else {
      element.setAttribute(key, value);
    }
  });
  
  children.forEach(child => {
    if (typeof child === 'string') {
      element.appendChild(document.createTextNode(child));
    } else if (child) {
      element.appendChild(child);
    }
  });
  
  return element;
}

function clearElement(element) {
  while (element.firstChild) {
    element.removeChild(element.firstChild);
  }
}

// =============================================
// TOAST NOTIFICATIONS
// =============================================

const toastContainer = createElement('div', { className: 'toast-container' });
document.body.appendChild(toastContainer);

function showToast(message, type = 'info', duration = 4000) {
  const icons = {
    success: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clip-rule="evenodd"/></svg>',
    error: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clip-rule="evenodd"/></svg>',
    warning: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clip-rule="evenodd"/></svg>',
    info: '<svg viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clip-rule="evenodd"/></svg>'
  };
  
  const colors = {
    success: 'var(--color-success)',
    error: 'var(--color-danger)',
    warning: 'var(--color-warning)',
    info: 'var(--color-primary)'
  };
  
  const toast = createElement('div', { className: 'toast' }, [
    createElement('span', { 
      innerHTML: icons[type],
      style: `color: ${colors[type]}; width: 20px; height: 20px;`
    }),
    createElement('span', { textContent: message, className: 'flex-1' })
  ]);
  
  toastContainer.appendChild(toast);
  
  setTimeout(() => {
    toast.style.animation = 'slideIn 0.3s ease reverse';
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

// =============================================
// MODAL HELPERS
// =============================================

function createModal(options = {}) {
  const { title, content, footer, size = 'md', onClose, dismissable = true } = options;
  
  const overlay = createElement('div', { className: 'modal-overlay' });
  const modal = createElement('div', {
    className: 'modal' + (size === 'fullscreen' ? ' modal-fullscreen' : ''),
    style: size === 'lg' ? 'max-width: 700px;'
         : size === 'xl' ? 'max-width: 900px;'
         : size === 'fullscreen' ? 'max-width: 95vw; width: 95vw; max-height: 95vh; height: 95vh; display: flex; flex-direction: column;'
         : ''
  });
  
  const headerChildren = [
    createElement('h3', { className: 'modal-title', textContent: title })
  ];
  if (dismissable) {
    headerChildren.push(createElement('button', {
      className: 'modal-close',
      innerHTML: '<svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd"/></svg>',
      onClick: () => closeModal(overlay)
    }));
  }
  const header = createElement('div', { className: 'modal-header' }, headerChildren);
  
  const body = createElement('div', { className: 'modal-body' });
  if (typeof content === 'string') {
    body.innerHTML = content;
  } else if (content) {
    body.appendChild(content);
  }
  
  modal.appendChild(header);
  modal.appendChild(body);
  
  if (footer) {
    const footerEl = createElement('div', { className: 'modal-footer' });
    if (typeof footer === 'string') {
      footerEl.innerHTML = footer;
    } else {
      footerEl.appendChild(footer);
    }
    modal.appendChild(footerEl);
  }
  
  overlay.appendChild(modal);
  if (dismissable) {
    let mouseDownTarget = null;
    overlay.addEventListener('mousedown', (e) => { mouseDownTarget = e.target; });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay && mouseDownTarget === overlay) closeModal(overlay);
    });
  }
  
  document.body.appendChild(overlay);
  
  // Trigger animation
  requestAnimationFrame(() => overlay.classList.add('active'));
  
  overlay._onClose = onClose;
  
  return overlay;
}

function closeModal(overlay) {
  overlay.classList.remove('active');
  setTimeout(() => {
    if (overlay._onClose) overlay._onClose();
    overlay.remove();
  }, 250);
}

// Confirm dialog
// IMPORTANT: this returns a Promise. Always call it as `await confirm(...)` inside an async
// function; a bare `if (confirm(...))` is always true because a Promise is truthy.
function confirm(message, options = {}) {
  return new Promise((resolve) => {
    const { title = 'Confirm', confirmText = 'Confirm', cancelText = 'Cancel', danger = false } = options;
    
    const cancelBtn = createElement('button', { 
      className: 'btn btn-secondary',
      textContent: cancelText
    });
    const confirmBtn = createElement('button', { 
      className: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
      textContent: confirmText
    });
    
    const footer = createElement('div', { className: 'btn-group' }, [cancelBtn, confirmBtn]);
    
    // Closing the box any other way (X button, clicking outside it) counts as Cancel,
    // so the caller's `await confirm(...)` always settles and nothing runs by accident.
    const modal = createModal({
      title,
      content: createElement('p', { textContent: message }),
      footer,
      onClose: () => resolve(false)
    });
    
    cancelBtn.addEventListener('click', () => { closeModal(modal); resolve(false); });
    confirmBtn.addEventListener('click', () => { closeModal(modal); resolve(true); });
  });
}

// =============================================
// FORM HELPERS
// =============================================

function getFormData(form) {
  const formData = new FormData(form);
  const data = {};
  
  formData.forEach((value, key) => {
    // Handle multiple values (checkboxes with same name)
    if (data.hasOwnProperty(key)) {
      if (!Array.isArray(data[key])) {
        data[key] = [data[key]];
      }
      data[key].push(value);
    } else {
      data[key] = value;
    }
  });
  
  return data;
}

function setFormData(form, data) {
  Object.entries(data).forEach(([key, value]) => {
    const field = form.elements[key];
    if (!field) return;
    
    if (field.type === 'checkbox') {
      field.checked = Boolean(value);
    } else if (field.type === 'radio') {
      const radio = form.querySelector(`[name="${key}"][value="${value}"]`);
      if (radio) radio.checked = true;
    } else {
      field.value = value ?? '';
    }
  });
}

function validateForm(form, rules) {
  const errors = {};
  const data = getFormData(form);
  
  Object.entries(rules).forEach(([field, fieldRules]) => {
    const value = data[field];
    
    fieldRules.forEach(rule => {
      if (errors[field]) return; // Skip if already has error
      
      if (rule.required && !value) {
        errors[field] = rule.message || 'This field is required';
      } else if (rule.email && value && !isValidEmail(value)) {
        errors[field] = rule.message || 'Please enter a valid email';
      } else if (rule.minLength && value && value.length < rule.minLength) {
        errors[field] = rule.message || `Must be at least ${rule.minLength} characters`;
      } else if (rule.pattern && value && !rule.pattern.test(value)) {
        errors[field] = rule.message || 'Invalid format';
      } else if (rule.custom && !rule.custom(value, data)) {
        errors[field] = rule.message || 'Invalid value';
      }
    });
  });
  
  // Display errors
  $$('.form-error', form).forEach(el => el.remove());
  $$('.form-input.error', form).forEach(el => el.classList.remove('error'));
  
  Object.entries(errors).forEach(([field, message]) => {
    const input = form.elements[field];
    if (input) {
      input.classList.add('error');
      const errorEl = createElement('div', { className: 'form-error', textContent: message });
      input.parentNode.appendChild(errorEl);
    }
  });
  
  return Object.keys(errors).length === 0;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// =============================================
// FILE UPLOAD HELPERS
// =============================================

function createUploadZone(options = {}) {
  const { 
    accept = 'image/*,.pdf',
    multiple = true,
    maxSize = 10 * 1024 * 1024, // 10MB
    onUpload
  } = options;
  
  const input = createElement('input', {
    type: 'file',
    accept,
    multiple,
    style: 'display: none;'
  });
  
  const zone = createElement('div', { className: 'upload-zone' }, [
    createElement('div', { 
      className: 'upload-zone-icon',
      innerHTML: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>'
    }),
    createElement('div', { className: 'upload-zone-text', textContent: 'Drag photos here or click to browse' }),
    createElement('div', { className: 'upload-zone-hint', textContent: `Accepted: ${accept} (max ${formatFileSize(maxSize)})` }),
    input
  ]);
  
  zone.addEventListener('click', () => input.click());
  
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('dragover');
  });
  
  zone.addEventListener('dragleave', () => {
    zone.classList.remove('dragover');
  });
  
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('dragover');
    handleFiles(e.dataTransfer.files);
  });
  
  input.addEventListener('change', (e) => {
    handleFiles(e.target.files);
    input.value = '';
  });
  
  function handleFiles(files) {
    const validFiles = Array.from(files).filter(file => {
      if (file.size > maxSize) {
        showToast(`${file.name} is too large (max ${formatFileSize(maxSize)})`, 'error');
        return false;
      }
      return true;
    });
    
    if (validFiles.length && onUpload) {
      onUpload(validFiles);
    }
  }
  
  return zone;
}

// =============================================
// URL & ROUTING HELPERS
// =============================================

function getUrlParams() {
  return Object.fromEntries(new URLSearchParams(window.location.search));
}

function setUrlParams(params) {
  const url = new URL(window.location);
  Object.entries(params).forEach(([key, value]) => {
    if (value === null || value === undefined) {
      url.searchParams.delete(key);
    } else {
      url.searchParams.set(key, value);
    }
  });
  window.history.replaceState({}, '', url);
}

function navigate(path) {
  window.location.href = path;
}

// =============================================
// LOCAL STORAGE HELPERS
// =============================================

function storage(key, value) {
  if (value === undefined) {
    // Get
    const item = localStorage.getItem(key);
    try {
      return JSON.parse(item);
    } catch {
      return item;
    }
  } else if (value === null) {
    // Remove
    localStorage.removeItem(key);
  } else {
    // Set
    localStorage.setItem(key, JSON.stringify(value));
  }
}

// =============================================
// DEBOUNCE & THROTTLE
// =============================================

function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

function throttle(func, limit) {
  let inThrottle;
  return function executedFunction(...args) {
    if (!inThrottle) {
      func(...args);
      inThrottle = true;
      setTimeout(() => inThrottle = false, limit);
    }
  };
}

// =============================================
// EXPORT FOR USE
// =============================================

// =============================================
// STARTUP PAGE (where the CRM opens after sign-in; chosen in Settings)
// =============================================
const STARTUP_PAGES = {
  'today': '/admin/today.html',
  'team-chat': '/admin/team-chat.html',
  'time-clock': '/admin/time-clock.html',
  'dashboard': '/admin/index.html',
  'pipeline': '/admin/pipeline.html'
};

// Read the business's startup page setting into localStorage (default: Today)
async function refreshStartupPage() {
  try {
    const supabase = await waitForSupabase();
    const { data: rows } = await supabase.from('settings').select('key, value').in('key', ['startup_page', 'sidebar_menu']);
    const byKey = {};
    (rows || []).forEach(r => { byKey[r.key] = r.value; });
    const page = byKey.startup_page && byKey.startup_page.page;
    localStorage.setItem('startup_page', STARTUP_PAGES[page] ? page : 'today');
    // Side menu items the business chose to hide (Settings > General > Side Menu)
    const hidden = byKey.sidebar_menu && Array.isArray(byKey.sidebar_menu.hidden) ? byKey.sidebar_menu.hidden : [];
    localStorage.setItem('sidebar_hidden', JSON.stringify(hidden));
    if (typeof applySidebarMenuSetting === 'function') applySidebarMenuSetting();
  } catch (e) { /* keep the last known value */ }
}

function getStartupPath() {
  const perms = getCurrentUser()?.permissions || {};
  const page = STARTUP_PAGES[localStorage.getItem('startup_page')] ? localStorage.getItem('startup_page') : 'today';
  // Today and the Deals Pipeline need pipeline access; people without it land on the Dashboard
  if ((page === 'today' || page === 'pipeline') && !perms.can_view_pipeline) return '/admin/index.html';
  return STARTUP_PAGES[page];
}
window.getStartupPath = getStartupPath;
window.refreshStartupPage = refreshStartupPage;

window.app = {
  CONFIG,
  loadUserContext,
  getAuthToken,
  orgStoragePath,
  waitForSupabase,
  getStartupPath,
  refreshStartupPage,
  apiCall,
  formatCurrency,
  formatCurrencyRange,
  formatDate,
  formatDateTime,
  formatRelativeTime,
  formatFileSize,
  formatPhone,
  phoneLink,
  $,
  $$,
  createElement,
  clearElement,
  showToast,
  createModal,
  closeModal,
  confirm,
  getFormData,
  setFormData,
  validateForm,
  isValidEmail,
  createUploadZone,
  getUrlParams,
  setUrlParams,
  navigate,
  storage,
  debounce,
  throttle
};

// Also expose as globals for convenience
window.$ = $;
window.$$ = $$;
window.createElement = createElement;
window.clearElement = clearElement;
window.showToast = showToast;
window.createModal = createModal;
window.closeModal = closeModal;
window.confirm = confirm;
window.formatCurrency = formatCurrency;
window.formatDate = formatDate;
window.formatPhone = formatPhone;
window.phoneLink = phoneLink;
window.debounce = debounce;

// =============================================
// USER AUTHENTICATION & ROLES
// =============================================

function getCurrentUser() {
  const userJson = localStorage.getItem('app_user');
  if (!userJson) return null;
  try {
    return JSON.parse(userJson);
  } catch {
    return null;
  }
}

function isLoggedIn() {
  return !!getCurrentUser();
}

function hasPermission(permission) {
  const user = getCurrentUser();
  return user?.permissions?.[permission] || false;
}

function canAccessSettings() {
  return hasPermission('can_access_settings');
}

function canViewFinancials() {
  return hasPermission('can_view_financials');
}

function canDelete() {
  return hasPermission('can_delete');
}

function canManageUsers() {
  return hasPermission('can_manage_users');
}

function canSendInvoices() {
  return hasPermission('can_send_invoices');
}

function canEditQuotes() {
  return hasPermission('can_edit_quotes');
}

function canAcceptQuotes() {
  return hasPermission('can_accept_quotes');
}

function canConvertQuotes() {
  return hasPermission('can_convert_quotes');
}

function canEditCustomers() {
  return hasPermission('can_edit_customers');
}

function canEditPipeline() {
  return hasPermission('can_edit_pipeline');
}

// Legacy compatibility
function isAdmin() {
  return canAccessSettings() && canManageUsers();
}

function isShopManager() {
  return !canAccessSettings();
}

const PERMISSION_KEYS = [
  'can_access_settings', 'can_view_financials', 'can_delete', 'can_manage_users', 'can_send_invoices',
  'can_view_quotes', 'can_view_invoices', 'can_view_customers', 'can_view_pipeline',
  'can_edit_quotes', 'can_edit_customers', 'can_edit_pipeline',
  'can_accept_quotes', 'can_convert_quotes'
];

// Load who-am-I + business + permissions from the database and cache it.
// Returns null when the signed-in person isn't a member of any business.
async function loadUserContext() {
  const supabase = await waitForSupabase();
  const { data, error } = await supabase.rpc('get_my_context');
  if (error) throw error;
  if (!data || !data.member || !data.org) {
    localStorage.removeItem('app_user');
    return null;
  }
  const role = data.member.role || {};
  const permissions = {};
  PERMISSION_KEYS.forEach(k => { permissions[k] = !!role[k]; });
  // Time clock: anyone who can Manage Users can manage it; the role toggle adds it for others
  permissions.can_manage_time = !!role.can_manage_time || !!role.can_manage_users;
  // Sign-in is by username + PIN. Someone who has no username yet is held on the set-pin page
  // (see enforcePinSetup). username_known stays false if the lookup fails, so nobody is held by mistake.
  let username = null, usernameKnown = false;
  try {
    const { data: urow, error: uerr } = await supabase.from('app_users')
      .select('username').eq('id', data.member.id).maybeSingle();
    if (!uerr && urow) { usernameKnown = true; username = urow.username || null; }
  } catch (e) { /* leave unknown */ }
  const user = {
    id: data.member.id,
    username,
    username_known: usernameKnown,
    auth_user_id: data.user_id,
    email: data.email,
    name: data.member.name,
    role_id: data.member.role_id,
    role_name: role.name || 'No role',
    org_id: data.org.id,
    org_name: data.org.name,
    org_slug: data.org.slug,
    orgs: data.orgs || [],
    permissions
  };
  const previous = getCurrentUser();
  if (previous && previous.org_id !== user.org_id) {
    localStorage.removeItem('brand_color');
    localStorage.removeItem('brand_logo_url');
  }
  localStorage.setItem('app_user', JSON.stringify(user));
  await refreshStartupPage();
  return user;
}

// Everyone signs in with a username and PIN. True when this person still has to choose them:
// they have no username, or they just came in with an email and password (setup, invitation, reset).
function needsPinSetup(user) {
  let flagged = false;
  try { flagged = localStorage.getItem('must_set_pin') === '1'; } catch (e) { /* non-critical */ }
  return flagged || !!(user && user.username_known && !user.username);
}
// Sends them to the set-pin page; returns true when it did
function enforcePinSetup(user) {
  if (isPublicAdminPage() || !needsPinSetup(user)) return false;
  window.location.href = '/admin/set-pin.html';
  return true;
}

async function getAuthToken() {
  try {
    const supabase = await waitForSupabase();
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token || null;
  } catch {
    return null;
  }
}

// Storage paths are namespaced by business: "<org_id>/<path>"
function orgStoragePath(path) {
  const user = getCurrentUser();
  return `${user?.org_id || 'unassigned'}/${String(path).replace(/^\/+/, '')}`;
}

async function switchOrganization(orgId) {
  const supabase = await waitForSupabase();
  const { error } = await supabase.rpc('switch_organization', { p_org: orgId });
  if (error) { showToast(error.message, 'error'); return; }
  await loadUserContext();
  window.location.href = '/admin/index.html';
}

async function logout() {
  localStorage.removeItem('app_user');
  localStorage.removeItem('must_set_pin');
  localStorage.removeItem('brand_color');
  localStorage.removeItem('brand_logo_url');
  try {
    const supabase = await waitForSupabase();
    await supabase.auth.signOut();
  } catch (e) { /* ignore */ }
  window.location.href = '/admin/login.html';
}

// Admin pages that work without a signed-in business member
// Netlify "Pretty URLs" serves /admin/signup.html as /admin/signup — compare without .html
function normalizedPath(path = window.location.pathname) {
  return String(path).replace(/\.html$/, '').replace(/\/+$/, '') || '/';
}

// Admin pages that work without a signed-in business member
// (set-pin checks the session itself: it is where someone without a username + PIN is held)
const PUBLIC_ADMIN_PAGES = ['/admin/login', '/admin/signup', '/admin/forgot-password',
  '/admin/reset-password', '/admin/accept-invite', '/admin/set-pin'];
function isPublicAdminPage() {
  return PUBLIC_ADMIN_PAGES.includes(normalizedPath());
}

function requireAuth() {
  if (isPublicAdminPage()) return false;
  
  if (!isLoggedIn()) {
    // verifySupabaseSession() decides: rebuild context from a live session, or go to login
    return false;
  }
  return true;
}

function requirePermission(permission) {
  if (!requireAuth()) return false;
  if (!hasPermission(permission)) {
    showToast('Access denied. Insufficient permissions.', 'error');
    window.location.href = '/admin/index.html';
    return false;
  }
  return true;
}

// Legacy compatibility
function requireAdmin() {
  return requirePermission('can_access_settings');
}

// Apply role-based UI restrictions
function applyRoleRestrictions() {
  const user = getCurrentUser();
  if (!user) return;
  
  // Page permission mapping - use VIEW permissions for page access
  const pagePermissions = {
    '/admin/settings.html': 'can_access_settings',
    '/admin/quotes.html': 'can_view_quotes',
    '/admin/quote-builder.html': 'can_view_quotes',
    '/admin/quote-detail.html': 'can_view_quotes',
    '/admin/invoices.html': 'can_view_invoices',
    '/admin/invoice-editor.html': 'can_send_invoices',
    '/admin/customers.html': 'can_view_customers',
    '/admin/pipeline.html': 'can_view_pipeline',
    '/admin/catalog.html': 'can_view_quotes',
    '/admin/timesheets.html': 'can_manage_time',
    '/admin/booking-forms.html': 'can_access_settings'
  };
  
  // Check if current page is allowed
  const currentPath = normalizedPath();
  const requiredPermission = pagePermissions[currentPath + '.html'];
  
  if (requiredPermission && !user.permissions?.[requiredPermission]) {
    // Redirect to a page they CAN access
    if (user.permissions?.can_view_pipeline) {
      window.location.href = '/admin/pipeline.html';
    } else if (user.permissions?.can_view_customers) {
      window.location.href = '/admin/customers.html';
    } else if (user.permissions?.can_view_quotes) {
      window.location.href = '/admin/quotes.html';
    } else {
      window.location.href = '/admin/index.html';
    }
    return;
  }
  
  // Hide sidebar links based on VIEW permissions
  const sidebarPermissions = {
    'settings.html': 'can_access_settings',
    'quotes.html': 'can_view_quotes',
    'quote-builder.html': 'can_view_quotes',
    'invoices.html': 'can_view_invoices',
    'payments.html': 'can_view_invoices',
    'banking.html': 'can_view_invoices',
    'reports.html': 'can_view_invoices',
    'customers.html': 'can_view_customers',
    'pipeline.html': 'can_view_pipeline',
    'catalog.html': 'can_view_quotes',
    'booking-forms.html': 'can_access_settings'
  };
  
  $$('.sidebar-nav-link').forEach(link => {
    const href = link.getAttribute('href') || '';
    for (const [page, permission] of Object.entries(sidebarPermissions)) {
      if (href.includes(page) && !user.permissions?.[permission]) {
        const listItem = link.closest('.sidebar-nav-item');
        if (listItem) listItem.style.display = 'none';
        break;
      }
    }
  });
  
  // Hide empty sidebar sections
  $$('.sidebar-section').forEach(section => {
    const visibleItems = section.querySelectorAll('.sidebar-nav-item:not([style*="display: none"])');
    if (visibleItems.length === 0) {
      section.style.display = 'none';
    }
  });
  
  if (!user.permissions?.can_delete) {
    // Hide delete buttons
    $$('[data-action="delete"], .btn-danger').forEach(btn => {
      const text = btn.textContent?.toLowerCase() || '';
      const onclick = btn.getAttribute('onclick') || '';
      if (text.includes('delete') || onclick.includes('delete')) {
        btn.style.display = 'none';
      }
    });
  }
  
  if (!user.permissions?.can_view_financials) {
    // Hide financial info with data-financial attribute
    $$('[data-financial]').forEach(el => el.style.display = 'none');
  }
  
  // Hide elements with data-permission attribute
  $$('[data-permission]').forEach(el => {
    const permission = el.dataset.permission;
    if (!hasPermission(permission)) {
      el.style.display = 'none';
    }
  });
  
  // Add user info to header if exists
  const header = $('.app-header');
  if (header && !$('.user-badge', header)) {
    const userBadge = createElement('div', {
      className: 'user-badge',
      style: 'display: flex; align-items: center; gap: var(--space-sm); margin-left: auto; padding-left: var(--space-lg);',
      innerHTML: `
        ${(user.orgs || []).length > 1
          ? `<select class="form-select" style="width:auto; padding: 4px 28px 4px 8px; font-size: 0.8125rem;" title="Switch business" onchange="switchOrganization(this.value)">
               ${user.orgs.map(o => `<option value="${o.id}" ${o.id === user.org_id ? 'selected' : ''}>${escapeHtml(o.name)}</option>`).join('')}
             </select>`
          : `<span style="font-size: 0.8125rem; font-weight: 600; color: var(--color-text);">${escapeHtml(user.org_name || '')}</span>`}
        <span style="font-size: 0.875rem; color: var(--color-text-muted);">${escapeHtml(user.name)}</span>
        <button class="btn btn-ghost btn-sm" onclick="logout()" title="Logout">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>
          </svg>
        </button>
      `
    });
    header.appendChild(userBadge);
  }
}

// Verify the Supabase Auth session and refresh the cached business context.
// RLS enforces tenancy server-side; this gives a clean redirect instead of empty pages.
async function verifySupabaseSession() {
  if (isPublicAdminPage()) return;
  try {
    const supabase = await waitForSupabase();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      localStorage.removeItem('app_user');
      window.location.href = '/admin/login.html?next=' + encodeURIComponent(location.pathname + location.search);
      return;
    }
    const cached = getCurrentUser();
    if (!cached || cached.auth_user_id !== session.user.id) {
      const user = await loadUserContext();
      if (!user) { window.location.href = '/admin/login.html?no_business=1'; return; }
      window.location.reload();
      return;
    }
    if (enforcePinSetup(cached)) return;
    // Quietly refresh in the background so role/business changes apply on next page
    loadUserContext().then(enforcePinSetup).catch(() => {});
  } catch (e) {
    console.log('Session check error:', e);
  }
}

// Run auth check and apply restrictions when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  // Only check auth on admin pages
  if (window.location.pathname.includes('/admin/') && !isPublicAdminPage()) {
    if (requireAuth()) {
      applyRoleRestrictions();
      verifySupabaseSession();
    } else {
      // No cached context — maybe a live session exists (new tab, cleared storage)
      verifySupabaseSession();
    }
  }
  
  // Business name placeholders on admin pages
  if (window.location.pathname.includes('/admin/')) {
    const u = getCurrentUser();
    if (u?.org_name) document.querySelectorAll('[data-org-name]').forEach(el => { el.textContent = u.org_name; });
    // "Create Appointment" / booking links → this business's own booking page
    if (u?.org_slug) {
      document.querySelectorAll('a[href="/schedule"], a[href="/schedule.html"]').forEach(a => {
        a.setAttribute('href', `/schedule/${u.org_slug}`);
      });
    }
    // Sidebar always shows the business name (the logo is only used on quotes and invoices)
    const side = document.querySelector('.sidebar-logo');
    if (side && u?.org_name && !side.querySelector('.sidebar-org-name')) {
      const nameEl = createElement('div', { className: 'sidebar-org-name', textContent: u.org_name,
        style: 'color:#fff;font-weight:700;font-size:1.05rem;line-height:1.2;padding:4px 0;' });
      side.appendChild(nameEl);
    }
  }

  // Apply cached brand color immediately to prevent flash
  const cachedColor = localStorage.getItem('brand_color');
  if (cachedColor) applyBrandColor(cachedColor);

  // The side menu never shows the logo; it shows the business name instead
  document.querySelectorAll('.sidebar-logo [data-brand-logo]').forEach(img => { img.style.display = 'none'; });

  // Apply cached brand logo immediately to prevent flash
  const cachedLogo = localStorage.getItem('brand_logo_url');
  brandLogoImgs().forEach(img => {
    if (cachedLogo) { img.src = cachedLogo; img.style.display = ''; }
    else { img.style.display = 'none'; }
  });

  // Load and apply brand settings on all pages (don't block anything)
  loadBrandSettings().catch(e => console.log('Brand settings error:', e));
});

// =============================================
// BRAND SETTINGS
// =============================================

// Logo images outside the side menu (the side menu shows the business name instead)
function brandLogoImgs() {
  return [...document.querySelectorAll('[data-brand-logo]')].filter(img => !img.closest('.sidebar-logo'));
}

async function loadBrandSettings() {
  try {
    const supabase = await waitForSupabase();
    const { data: settings, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'branding')
      .maybeSingle();
    
    if (error) {
      console.log('Brand settings query error:', error.message);
      return;
    }
    
    if (settings?.value) {
      const branding = settings.value;
      if (branding.color) {
        applyBrandColor(branding.color);
        localStorage.setItem('brand_color', branding.color);
      }
      // Apply logo
      if (branding.logo_url) {
        localStorage.setItem('brand_logo_url', branding.logo_url);
        brandLogoImgs().forEach(img => {
          img.src = branding.logo_url;
          img.style.display = '';
        });
      } else {
        localStorage.removeItem('brand_logo_url');
        brandLogoImgs().forEach(img => {
          img.style.display = 'none';
        });
      }
    } else {
      // No branding saved in DB — clear stale cache so CSS defaults apply
      localStorage.removeItem('brand_color');
      localStorage.removeItem('brand_logo_url');
      brandLogoImgs().forEach(img => {
        img.style.display = 'none';
      });
    }
  } catch (e) {
    // Silently fail - will use default colors
    console.log('Brand settings not loaded:', e.message);
  }
}

function applyBrandColor(color) {
  document.documentElement.style.setProperty('--color-primary', color);
  
  // Also set lighter/darker variants
  const hsl = hexToHSL(color);
  if (hsl) {
    document.documentElement.style.setProperty('--color-primary-light', `hsl(${hsl.h}, ${hsl.s}%, ${Math.min(hsl.l + 15, 95)}%)`);
    document.documentElement.style.setProperty('--color-primary-dark', `hsl(${hsl.h}, ${hsl.s}%, ${Math.max(hsl.l - 15, 20)}%)`);
  }
}

function hexToHSL(hex) {
  // Remove # if present
  hex = hex.replace(/^#/, '');
  
  // Parse hex
  let r = parseInt(hex.substring(0, 2), 16) / 255;
  let g = parseInt(hex.substring(2, 4), 16) / 255;
  let b = parseInt(hex.substring(4, 6), 16) / 255;
  
  let max = Math.max(r, g, b);
  let min = Math.min(r, g, b);
  let h, s, l = (max + min) / 2;
  
  if (max === min) {
    h = s = 0;
  } else {
    let d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      case b: h = ((r - g) / d + 4) / 6; break;
    }
  }
  
  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100)
  };
}

window.loadBrandSettings = loadBrandSettings;
window.applyBrandColor = applyBrandColor;

// Export auth functions
window.getCurrentUser = getCurrentUser;
window.isLoggedIn = isLoggedIn;
window.hasPermission = hasPermission;
window.canAcceptQuotes = canAcceptQuotes;
window.canConvertQuotes = canConvertQuotes;
window.canAccessSettings = canAccessSettings;
window.canViewFinancials = canViewFinancials;
window.canDelete = canDelete;
window.canManageUsers = canManageUsers;
window.canSendInvoices = canSendInvoices;
window.canEditQuotes = canEditQuotes;
window.canEditCustomers = canEditCustomers;
window.canEditPipeline = canEditPipeline;
window.isAdmin = isAdmin;
window.isShopManager = isShopManager;
window.logout = logout;
window.switchOrganization = switchOrganization;
window.orgStoragePath = orgStoragePath;
window.loadUserContext = loadUserContext;
window.getAuthToken = getAuthToken;
window.requireAuth = requireAuth;
window.requirePermission = requirePermission;
window.requireAdmin = requireAdmin;
window.applyRoleRestrictions = applyRoleRestrictions;

// =============================================
// TEAM CHAT NAV ITEM + UNREAD BADGE
// =============================================
(function () {
  const POLL_MS = 30000;
  let badge = null;

  // Count notes from other people since this user last opened Team Chat
  async function refreshChatBadge() {
    if (!badge) return;
    const me = getCurrentUser();
    if (!me?.id) return;
    try {
      const supabase = await waitForSupabase();
      const { data: read } = await supabase.from('chat_reads').select('last_read_at').eq('user_id', me.id).maybeSingle();
      let query = supabase.from('chat_messages').select('id', { count: 'exact', head: true }).neq('user_id', me.id);
      if (read?.last_read_at) query = query.gt('created_at', read.last_read_at);
      const { count, error } = await query;
      if (error) throw error;
      badge.textContent = count > 99 ? '99+' : String(count || '');
      badge.style.display = count ? 'inline-block' : 'none';
    } catch (e) {
      // Non-critical: never let the badge break a page
      badge.style.display = 'none';
    }
  }

  function injectTeamChatNavItem() {
    if (!window.location.pathname.includes('/admin/')) return;
    if (isPublicAdminPage()) return;
    if (!getCurrentUser()) return;

    let link = document.querySelector('a.sidebar-nav-link[href="/admin/team-chat.html"]');
    if (!link) {
      const li = document.createElement('li');
      li.className = 'sidebar-nav-item';
      const isActive = window.location.pathname.includes('team-chat');
      li.innerHTML = '<a href="/admin/team-chat.html" class="sidebar-nav-link' + (isActive ? ' active' : '') + '">'
        + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">'
        + '<path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>'
        + '</svg>Team Chat</a>';

      // Insert after Today if present, otherwise at the top of the first nav list
      const today = document.querySelector('a.sidebar-nav-link[href="/admin/today.html"]');
      if (today) {
        today.closest('li').after(li);
      } else {
        const navList = document.querySelector('ul.sidebar-nav');
        if (!navList) return;
        navList.prepend(li);
      }
      link = li.querySelector('a');
    }

    badge = document.createElement('span');
    badge.className = 'chat-unread-badge';
    badge.style.cssText = 'display:none;margin-left:auto;background:#dc2626;color:#fff;border-radius:999px;'
      + 'font-size:11px;font-weight:700;line-height:1;padding:3px 7px;';
    link.appendChild(badge);

    refreshChatBadge();
    setInterval(() => { if (!document.hidden) refreshChatBadge(); }, POLL_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshChatBadge(); });
  }

  window.refreshChatBadge = refreshChatBadge;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectTeamChatNavItem);
  } else {
    injectTeamChatNavItem();
  }
})();

// =============================================
// MOBILE MENU FUNCTIONALITY
// =============================================

const SIDEBAR_COLLAPSED_KEY = 'sidebar_collapsed';

// Apply the remembered minimized state right away so the page doesn't jump on load
try {
  if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1') {
    document.documentElement.classList.add('sidebar-collapsed');
  }
} catch (e) { /* non-critical */ }

function initMobileMenu() {
  // Only run on pages with sidebar
  const sidebar = document.querySelector('.app-sidebar');
  const appMain = document.querySelector('.app-main');
  if (!sidebar || !appMain) return;
  
  // Create mobile menu toggle button
  const toggleBtn = document.createElement('button');
  toggleBtn.className = 'mobile-menu-toggle';
  toggleBtn.setAttribute('aria-label', 'Toggle menu');
  toggleBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <line x1="3" y1="6" x2="21" y2="6"/>
      <line x1="3" y1="12" x2="21" y2="12"/>
      <line x1="3" y1="18" x2="21" y2="18"/>
    </svg>
  `;
  
  // Create overlay
  const overlay = document.createElement('div');
  overlay.className = 'sidebar-overlay';
  
  // Insert toggle button at beginning of header or main
  const header = document.querySelector('.app-header');
  if (header) {
    header.insertBefore(toggleBtn, header.firstChild);
  } else {
    appMain.insertBefore(toggleBtn, appMain.firstChild);
  }
  
  // Insert overlay
  document.body.appendChild(overlay);

  // Minimize / maximize button at the top of the sidebar.
  // Phone: closes the slide-out menu. Desktop/tablet: shrinks the sidebar to an icon rail (remembered).
  const isMobile = () => window.innerWidth <= 768;
  const root = document.documentElement;
  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'sidebar-collapse-btn';
  collapseBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="11 17 6 12 11 7"/>
      <polyline points="18 17 13 12 18 7"/>
    </svg>
  `;
  sidebar.insertBefore(collapseBtn, sidebar.firstChild);

  function labelCollapseBtn() {
    const label = (!isMobile() && root.classList.contains('sidebar-collapsed')) ? 'Maximize menu' : 'Minimize menu';
    collapseBtn.setAttribute('aria-label', label);
    collapseBtn.title = label;
  }
  labelCollapseBtn();

  collapseBtn.addEventListener('click', () => {
    if (isMobile()) {
      closeSidebar();
      return;
    }
    const collapsed = root.classList.toggle('sidebar-collapsed');
    try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch (e) { /* non-critical */ }
    labelCollapseBtn();
  });

  // Icon-only rail has no text, so give each link a hover tooltip
  sidebar.addEventListener('mouseover', (e) => {
    const link = e.target.closest && e.target.closest('.sidebar-nav-link');
    if (link && !link.title) {
      const text = Array.from(link.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join(' ').trim();
      if (text) link.title = text;
    }
  });
  
  // Toggle sidebar
  function toggleSidebar() {
    sidebar.classList.toggle('open');
    overlay.classList.toggle('active');
    document.body.style.overflow = sidebar.classList.contains('open') ? 'hidden' : '';
  }
  
  // Close sidebar
  function closeSidebar() {
    sidebar.classList.remove('open');
    overlay.classList.remove('active');
    document.body.style.overflow = '';
  }
  
  // Event listeners
  toggleBtn.addEventListener('click', toggleSidebar);
  overlay.addEventListener('click', closeSidebar);
  
  // Close on escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar.classList.contains('open')) {
      closeSidebar();
    }
  });
  
  // Close sidebar when clicking a nav link (for mobile)
  sidebar.querySelectorAll('.sidebar-nav-link').forEach(link => {
    link.addEventListener('click', () => {
      if (window.innerWidth <= 768) {
        closeSidebar();
      }
    });
  });
  
  // Handle resize - close sidebar if resizing to desktop
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (window.innerWidth > 768) {
        closeSidebar();
      }
      labelCollapseBtn();
    }, 100);
  });
}

// Side menu items hidden in Settings > General > Side Menu (kept in localStorage 'sidebar_hidden',
// refreshed from the settings table on every page load). This only tidies the menu: it is not a
// permission, and a hidden page still opens from a link. Settings itself can never be hidden.
function applySidebarMenuSetting() {
  if (!window.location.pathname.includes('/admin/') || isPublicAdminPage()) return;
  let hidden = [];
  try { hidden = JSON.parse(localStorage.getItem('sidebar_hidden') || '[]') || []; } catch (e) { hidden = []; }
  document.querySelectorAll('.app-sidebar a.sidebar-nav-link').forEach(a => {
    const href = a.getAttribute('href') || '';
    const li = a.closest('.sidebar-nav-item');
    if (!li || href.includes('settings.html')) return;
    if (hidden.includes(href)) {
      if (li.style.display !== 'none') { li.dataset.menuHidden = '1'; li.style.display = 'none'; }
    } else if (li.dataset.menuHidden) {
      delete li.dataset.menuHidden;
      li.style.display = '';
    }
  });
  // A section whose items are all hidden loses its heading too
  document.querySelectorAll('.app-sidebar .sidebar-section').forEach(sec => {
    const items = [...sec.querySelectorAll('.sidebar-nav-item')];
    sec.style.display = (items.length && items.every(li => li.style.display === 'none')) ? 'none' : '';
  });
}
window.applySidebarMenuSetting = applySidebarMenuSetting;
// After the other menu items (Team Chat) have been added
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(applySidebarMenuSetting, 0));
} else {
  setTimeout(applySidebarMenuSetting, 0);
}

// Initialize mobile menu when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initMobileMenu);
} else {
  initMobileMenu();
}

window.initMobileMenu = initMobileMenu;

// =============================================
// TIME CLOCK NAV ITEM (open to every logged-in user)
// =============================================
(function () {
  function injectTimeClockNavItem() {
    if (!window.location.pathname.includes('/admin/')) return;
    if (isPublicAdminPage()) return;
    if (!getCurrentUser()) return;
    if (document.querySelector('a.sidebar-nav-link[href="/admin/time-clock.html"]')) return;

    const li = document.createElement('li');
    li.className = 'sidebar-nav-item';
    const isActive = /\/admin\/(time-clock|timesheets)(\.html)?$/.test(window.location.pathname);
    li.innerHTML = '<a href="/admin/time-clock.html" class="sidebar-nav-link' + (isActive ? ' active' : '') + '">'
      + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">'
      + '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>'
      + '</svg>Time Clock</a>';

    // After Team Chat (added just above), otherwise after Today, otherwise first in the menu
    const anchor = document.querySelector('a.sidebar-nav-link[href="/admin/team-chat.html"]')
      || document.querySelector('a.sidebar-nav-link[href="/admin/today.html"]');
    if (anchor) {
      anchor.closest('li').after(li);
    } else {
      const navList = document.querySelector('ul.sidebar-nav');
      if (navList) navList.prepend(li);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectTimeClockNavItem);
  } else {
    injectTimeClockNavItem();
  }
})();

// =============================================
// LIVE REFRESH
// Staff pages (dashboard, pipeline, quotes, invoices, Today, customers...) reload
// themselves so changes other people make show up without a manual refresh:
//   - every 2 minutes, but only when nobody has touched the page for a minute, nothing has
//     been typed or changed on it, no window/pop-up is open and no box has the cursor in it;
//   - straight away when the app comes back to the screen after being away a minute or more.
// Editing pages (quote builder, invoice editor, settings...) and Team Chat are never reloaded.
// A page can opt out with window.NO_AUTO_REFRESH = true.
// =============================================
(function liveRefresh() {
  // Every staff page except these: sign-in pages, pages built for editing or printing, and
  // Team Chat (it already updates itself every few seconds)
  const SKIP_PAGES = ['login', 'signup', 'accept-invite', 'forgot-password', 'reset-password', 'set-pin',
    'settings', 'quote-builder', 'invoice-editor', 'onsite-quote-detail', 'print-worksheet', 'email-templates',
    'sequences', 'bulk-email', 'pricing-attributes', 'spec-sheets', 'booking-forms', 'team-chat'];
  const EVERY_MS = 2 * 60 * 1000;
  const IDLE_MS = 60 * 1000;
  const AWAY_MS = 60 * 1000;
  const SCROLL_KEY = 'live_refresh_scroll:' + location.pathname + location.search;

  const m = location.pathname.match(/\/admin\/([^/]*?)(?:\.html)?\/?$/);
  if (!m || SKIP_PAGES.includes(m[1])) return;

  // Put the page back where it was scrolled to before an automatic reload
  try {
    const saved = sessionStorage.getItem(SCROLL_KEY);
    if (saved !== null) {
      sessionStorage.removeItem(SCROLL_KEY);
      window.addEventListener('load', () => setTimeout(() => window.scrollTo(0, Number(saved) || 0), 300));
    }
  } catch (e) { /* storage unavailable */ }

  const loadedAt = Date.now();
  let lastActivity = Date.now();
  let changed = false;
  let hiddenAt = null;

  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(ev =>
    window.addEventListener(ev, () => { lastActivity = Date.now(); }, { capture: true, passive: true }));
  ['input', 'change'].forEach(ev =>
    document.addEventListener(ev, (e) => {
      // Search/filter boxes don't count as unsaved work; everything else does
      const t = e.target;
      if (t && (t.type === 'search' || /search|filter/i.test((t.id || '') + ' ' + (t.className || '')))) return;
      changed = true;
    }, true));

  function safeToReload() {
    if (window.NO_AUTO_REFRESH || changed || document.hidden) return false;
    const a = document.activeElement;
    if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return false;
    if (document.querySelector('.modal-overlay.active, .modal.active, .modal.show, dialog[open]')) return false;
    try { if (String(window.getSelection() || '')) return false; } catch (e) { /* ignore */ }
    if (window.__teamChatRecording) return false;
    return true;
  }
  function reload() {
    try { sessionStorage.setItem(SCROLL_KEY, String(window.scrollY || 0)); } catch (e) { /* ignore */ }
    location.reload();
  }

  setInterval(() => {
    if (Date.now() - loadedAt >= EVERY_MS && Date.now() - lastActivity >= IDLE_MS && safeToReload()) reload();
  }, 15000);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS && safeToReload()) reload();
    hiddenAt = null;
  });
})();
