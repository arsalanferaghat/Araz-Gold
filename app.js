'use strict';

/* =========================================
   ARAZ GOLD - Application Core
   Online Gold Price + Offline Manual Mode
   قیمت‌ها از طلاسنج (talasanj.info)
   ========================================= */

const $ = id => document.getElementById(id);

const PRICE_API =
    'https://araz-gold-price.arsalanfaraghat8.workers.dev/';

// فایل قیمت روی خود سایت (بدون فیلترشکن هم در دسترس است)
const PRICE_FILE = 'prices.json';

// هر دو منبع هم‌زمان امتحان می‌شوند؛ نرخ تازه‌تر نمایش داده می‌شود
const PRICE_SOURCES = [
    { name: 'local', url: PRICE_FILE },
    { name: 'worker', url: PRICE_API }
];

const PRICE_REFRESH_INTERVAL = 60000;
const PRICE_FETCH_TIMEOUT = 12000;
const PRICE_RETRY_DELAY = 10000;

const STORAGE = {
    trades: 'ag_trades',
    price: 'ag_price',
    ounce: 'ag_ounce',
    dollar: 'ag_dollar',
    tether: 'ag_tether',
    wage: 'ag_wage',
    profit: 'ag_profit',
    tax: 'ag_tax',
    calculations: 'ag_calculations',
    priceMode: 'ag_price_mode',
    priceUpdated: 'ag_price_updated',
    priceFetched: 'ag_price_fetched',
    priceSource: 'ag_price_source',
    defaultsApplied: 'ag_defaults_v1',
    market: 'ag_market'
};

// ارقام فارسی با جداکننده «,» (خواناتر از ٬ در فونت‌های موبایل)
const money = value =>
    new Intl.NumberFormat('fa-IR', {
        maximumFractionDigits: 0
    }).format(Number(value) || 0).replace(/[٬،]/g, ',');

const decimal = value =>
    new Intl.NumberFormat('fa-IR', {
        maximumFractionDigits: 3
    }).format(Number(value) || 0).replace(/[٬،]/g, ',');

const decimal2 = value =>
    new Intl.NumberFormat('fa-IR', {
        maximumFractionDigits: 2
    }).format(Number(value) || 0).replace(/[٬،]/g, ',');

const num = value => {
    if (typeof value === 'string') {
        value = value
            .replace(/[٬,]/g, '')
            .replace(/[٫]/g, '.')
            .replace(/[۰-۹]/g, d =>
                String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
            )
            .replace(/[٠-٩]/g, d =>
                String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))
            );
    }

    return Number(value) || 0;
};

function readStorage(key, fallback) {
    try {
        const value = localStorage.getItem(key);
        return value === null ? fallback : JSON.parse(value);
    } catch {
        return fallback;
    }
}

function writeStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
        console.warn('Storage error:', error);
    }
}

let trades = readStorage(STORAGE.trades, []);
let calculations = readStorage(STORAGE.calculations, []);


let settings = {
    price: num(readStorage(STORAGE.price, 0)),
    ounce: num(readStorage(STORAGE.ounce, 0)),
    dollar: num(readStorage(STORAGE.dollar, 0)),
    tether: num(readStorage(STORAGE.tether, 0)),
    wage: num(readStorage(STORAGE.wage, 0)),
    profit: num(readStorage(STORAGE.profit, 0)),
    tax: num(readStorage(STORAGE.tax, 0))
};

// درصدهای عرف (قابل تغییر در تنظیمات و در خود ماشین‌حساب)
const DEFAULT_PERCENTS = {
    wage: 10,
    profit: 7,
    tax: 10
};

// بار اول: درصدهای عرف جایگزین مقدار صفر می‌شوند
// (مقدارهایی که خودت قبلاً ذخیره کرده‌ای تغییر نمی‌کنند)
if (!readStorage(STORAGE.defaultsApplied, false)) {
    Object.keys(DEFAULT_PERCENTS).forEach(key => {
        if (!settings[key]) {
            settings[key] = DEFAULT_PERCENTS[key];
            writeStorage(STORAGE[key], settings[key]);
        }
    });

    writeStorage(STORAGE.defaultsApplied, true);
}

let priceMode = readStorage(STORAGE.priceMode, 'online');
let priceUpdated = readStorage(STORAGE.priceUpdated, '');
let priceFetchedAt = readStorage(STORAGE.priceFetched, '');
let priceSource = readStorage(STORAGE.priceSource, 'manual');

// اطلاعات تکمیلی بازار: سکه، حباب، پیشنهاد امروز، تغییر نسبت به دیروز
let marketData = readStorage(STORAGE.market, null) || {
    extra: null,
    daily: null
};

// ثبت محلی آخرین نرخ هر روز؛ اگر سرور درصد تغییر نفرستاد از این استفاده می‌شود
const DAILY_KEY = 'ag_daily_log';

const TRACKED_KEYS = [
    'gram18', 'gram24', 'gram21', 'mazaneh',
    'usd', 'tether', 'ounce',
    'coin_full', 'coin_half', 'coin_quarter'
];

let dailyLog = readStorage(DAILY_KEY, null) || {
    day: '',
    prev: {},
    last: {}
};

let lastSyncedPrice = settings.price;
let currentCalculation = null;
let priceRequestRunning = false;
let priceRequestStartedAt = 0;
let priceRequestId = 0;
let priceRetryTimer = null;
let priceTimer = null;

/* =========================================
   GENERAL FUNCTIONS
   ========================================= */

function notify(message) {
    alert(message);
}

function safeText(id, value) {
    const el = $(id);
    if (el) el.textContent = value;
}

function safeValue(id, value) {
    const el = $(id);
    if (el) el.value = value ?? '';
}

function safeHTML(id, value) {
    const el = $(id);
    if (el) el.innerHTML = value;
}

function saveAll() {
    writeStorage(STORAGE.trades, trades);
    writeStorage(STORAGE.calculations, calculations);

    Object.keys(settings).forEach(key => {
        writeStorage(STORAGE[key], settings[key]);
    });

    render();
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);
}

function tehranDay() {
    try {
        return new Date().toLocaleDateString(
            'en-CA',
            { timeZone: 'Asia/Tehran' }
        );
    } catch {
        return new Date().toISOString().slice(0, 10);
    }
}

// بعد از هر دریافت موفق نرخ صدا زده می‌شود
function updateDailyLog() {
    const today = tehranDay();

    if (dailyLog.day && dailyLog.day !== today) {
        dailyLog.prev = { ...dailyLog.last };
    }

    dailyLog.day = today;

    // تاریخچه ساده قیمت ۱۸ عیار (برای تحلیل محلی)
    dailyLog.hist = dailyLog.hist || {};

    if (settings.price > 0) dailyLog.hist[today] = settings.price;

    Object.keys(dailyLog.hist).sort().slice(0, -30).forEach(day => {
        delete dailyLog.hist[day];
    });

    TRACKED_KEYS.forEach(key => {
        const value = currentValue(key);

        if (value > 0) dailyLog.last[key] = value;
    });

    writeStorage(DAILY_KEY, dailyLog);
}

function formatDate() {
    return new Date().toLocaleString('fa-IR');
}

function formatPriceDate(value) {
    if (!value) return 'زمان دریافت مشخص نیست';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return 'زمان دریافت نامشخص';
    }

    return date.toLocaleString('fa-IR');
}

function formatClock(value) {
    if (!value) return '';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return '';

    return date.toLocaleTimeString('fa-IR');
}

function getBalance() {
    return trades.reduce((sum, trade) => {
        return sum + (
            trade.type === 'buy'
                ? num(trade.weight)
                : -num(trade.weight)
        );
    }, 0);
}

function getTotalBuy() {
    return trades
        .filter(t => t.type === 'buy')
        .reduce((sum, t) => sum + num(t.total), 0);
}

function getTotalSell() {
    return trades
        .filter(t => t.type === 'sell')
        .reduce((sum, t) => sum + num(t.total), 0);
}

/* =========================================
   CENTRAL GOLD PRICE SYSTEM
   ========================================= */

function getGoldPrice() {
    return num(settings.price);
}

function savePriceData() {
    writeStorage(STORAGE.price, settings.price);
    writeStorage(STORAGE.ounce, settings.ounce);
    writeStorage(STORAGE.dollar, settings.dollar);
    writeStorage(STORAGE.tether, settings.tether);
    writeStorage(STORAGE.priceUpdated, priceUpdated);
    writeStorage(STORAGE.priceFetched, priceFetchedAt);
    writeStorage(STORAGE.priceSource, priceSource);
    writeStorage(STORAGE.priceMode, priceMode);
}

function syncPriceInputs(oldPrice, newPrice) {
    const priceFields = [
        'unit-price',
        'buy-price',
        'sell-price',
        'exchange-price'
    ];

    priceFields.forEach(id => {
        const el = $(id);

        if (!el) return;

        const current = num(el.value);

        const isEmpty = !el.value || current <= 0;

        const matchesPrevious =
            oldPrice > 0 &&
            Math.abs(current - oldPrice) < 1;

        if (isEmpty || matchesPrevious) {
            el.value = newPrice;
        }
    });

    updateTradeTotal();
    updateCalculator();
}

/* =========================================
   ONLINE PRICE FETCH
   ========================================= */

function scheduleRetry() {
    if (priceRetryTimer) return;

    priceRetryTimer = setTimeout(() => {
        priceRetryTimer = null;
        refreshPriceNow();
    }, PRICE_RETRY_DELAY);
}

// دریافت قیمت از یک منبع (با مهلت زمانی)
async function requestPriceFrom(url) {
    const controller = new AbortController();

    const timeoutId = setTimeout(() => {
        controller.abort();
    }, PRICE_FETCH_TIMEOUT);

    try {
        const separator = url.includes('?') ? '&' : '?';

        const response = await fetch(
            url + separator + '_=' + Date.now(),
            {
                method: 'GET',
                cache: 'no-store',
                signal: controller.signal,
                headers: {
                    'Accept': 'application/json'
                }
            }
        );

        if (!response.ok) {
            throw new Error('HTTP ' + response.status);
        }

        const data = await response.json();

        if (
            data.success !== true ||
            !Number.isFinite(Number(data.gram18)) ||
            Number(data.gram18) <= 0
        ) {
            throw new Error('Invalid gold price data');
        }

        return data;

    } finally {
        clearTimeout(timeoutId);
    }
}

// اعمال قیمت دریافت‌شده؛ نرخ قدیمی‌تر از نرخ فعلی جایگزین نمی‌شود
// پاسخ Worker ممکن است داده را یک لایه داخل «forecast» یا «data» گذاشته باشد
function normalizeForecast(raw) {
    if (!raw || typeof raw !== 'object') return null;

    return raw.forecast || raw.data || raw;
}

function normalizeMarket(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const m = raw.market || raw.data || raw;

    if (m.rows) return m;

    if (Array.isArray(m)) return { rows: m };

    const values = Object.values(m);

    if (values.some(v => v && typeof v === 'object' && v.name_fa)) {
        return { rows: m };
    }

    return m;
}

// ساختار Worker: prices / forecast / market در سطح اصلی؛ ساختار قدیمی: extra
function extractExtra(data) {
    if (data.extra) return data.extra;

    if (data.prices || data.forecast || data.market) {
        return {
            prices: data.prices || null,
            forecast: normalizeForecast(data.forecast),
            market: normalizeMarket(data.market)
        };
    }

    return null;
}

function applyPriceData(data) {
    // اطلاعات تکمیلی (سکه، حباب، پیشنهاد و تغییر نسبت به دیروز)
    const incomingExtra = extractExtra(data);

    if (incomingExtra || data.daily) {
        const old = marketData.extra || {};

        marketData = {
            extra: incomingExtra
                ? {
                    prices: incomingExtra.prices || old.prices || null,
                    forecast: incomingExtra.forecast || old.forecast || null,
                    market: incomingExtra.market || old.market || null
                }
                : marketData.extra,
            daily: data.daily || marketData.daily
        };

        writeStorage(STORAGE.market, marketData);
    }

    const incoming = new Date(data.updatedAt).getTime();
    const current = new Date(priceUpdated).getTime();

    // زمان دریافت همیشه ثبت می‌شود
    priceFetchedAt = new Date().toISOString();

    const isOlder =
        priceSource === 'Talasanj' &&
        Number.isFinite(incoming) &&
        Number.isFinite(current) &&
        incoming < current;

    if (isOlder) {
        savePriceData();
        render();

        updatePriceStatus(
            'آخرین نرخ در دسترس دریافت شد',
            'success'
        );

        return false;
    }

    const oldPrice = settings.price;
    const newPrice = Number(data.gram18);

    // قیمت طلای ۱۸ عیار
    settings.price = newPrice;
    lastSyncedPrice = newPrice;

    // نرخ آنلاین دلار
    const newDollar = Number(data.usd);

    if (
        Number.isFinite(newDollar) &&
        newDollar > 0
    ) {
        settings.dollar = newDollar;
    }

    // نرخ آنلاین اونس جهانی
    const newOunce = Number(data.ounce);

    if (
        Number.isFinite(newOunce) &&
        newOunce > 0
    ) {
        settings.ounce = newOunce;
    }

    // نرخ آنلاین تتر از نوبیتکس
    const newTether = Number(data.tether);

    if (
        Number.isFinite(newTether) &&
        newTether > 0
    ) {
        settings.tether = newTether;
    }

    // زمان نرخ منبع و نام منبع
    priceUpdated = data.updatedAt || new Date().toISOString();
    priceSource = 'Talasanj';

    // ذخیره هر چهار قیمت
    savePriceData();
    updateDailyLog();

    // همگام‌سازی فیلدهای قیمت
    syncPriceInputs(oldPrice, newPrice);

    // به‌روزرسانی تمام قسمت‌ها
    render();

    updatePriceStatus(
        'هر چهار نرخ با موفقیت به‌روزرسانی شدند',
        'success'
    );

    return true;
}

async function fetchOnlinePrice() {
    if (priceMode !== 'online' || !navigator.onLine) {
        return false;
    }

    // درخواست قبلی در جریان است؛ فقط اگر گیر کرده باشد رها می‌شود
    if (priceRequestRunning) {
        const stuck =
            Date.now() - priceRequestStartedAt >
            PRICE_FETCH_TIMEOUT + 3000;

        if (!stuck) return false;
    }

    const requestId = ++priceRequestId;

    priceRequestRunning = true;
    priceRequestStartedAt = Date.now();

    updatePriceStatus('در حال دریافت قیمت‌ها...', 'loading');

    let received = false;
    let timedOut = false;

    // همه منابع هم‌زمان؛ هر کدام زودتر رسید همان لحظه اعمال می‌شود
    await Promise.all(
        PRICE_SOURCES.map(async source => {
            try {
                const data = await requestPriceFrom(source.url);

                applyPriceData(data);

                received = true;

            } catch (error) {
                if (error.name === 'AbortError') {
                    timedOut = true;
                }

                console.warn(
                    'Price source failed:',
                    source.name,
                    error
                );
            }
        })
    );

    if (requestId === priceRequestId) {
        priceRequestRunning = false;
    }

    if (!received) {
        // اول نمایش، بعد پیام خطا (تا پیام خطا پاک نشود)
        render();

        updatePriceStatus(
            timedOut
                ? 'مهلت دریافت قیمت تمام شد؛ چند ثانیه دیگر دوباره تلاش می‌شود'
                : settings.price > 0
                    ? 'عدم دریافت نرخ جدید؛ آخرین قیمت‌های ذخیره‌شده نمایش داده می‌شوند'
                    : 'دریافت قیمت ناموفق بود؛ دوباره تلاش می‌شود',
            'error'
        );

        scheduleRetry();

        return false;
    }

    return true;
}

// دریافت فوری قیمت (فقط وقتی صفحه دیده می‌شود)
function refreshPriceNow() {
    if (
        priceMode === 'online' &&
        navigator.onLine &&
        document.visibilityState === 'visible'
    ) {
        fetchOnlinePrice();
    }
}

/* =========================================
   PRICE STATUS
   ========================================= */

function updatePriceStatus(message, status) {
    const el = $('price-update-time');

    if (!el) return;

    el.textContent = message;
    el.dataset.status = status || '';
}

function setPriceMode(mode) {
    const oldPrice = settings.price;

    priceMode = mode;

    writeStorage(STORAGE.priceMode, priceMode);

    const input = $('setting-price');

    if (input) {
        input.readOnly = priceMode === 'online';
    }

    renderSettings();

    if (mode === 'online') {
        if (navigator.onLine) {
            fetchOnlinePrice();
        } else {
            updatePriceStatus(
                'آفلاین؛ آخرین قیمت‌های ذخیره‌شده نمایش داده می‌شوند',
                'error'
            );
        }
    } else {
        updatePriceStatus(
            'حالت دستی فعال است؛ قیمت را وارد و ذخیره کنید',
            'manual'
        );
    }

    syncPriceInputs(oldPrice, settings.price);

    renderDashboard();
}

function createPriceControls() {
    const target = $('price-update-time');

    if (!target || $('ag-price-controls')) return;

    const box = document.createElement('div');

    box.id = 'ag-price-controls';

    box.innerHTML = `
        <button type="button" id="ag-price-mode" class="secondary"></button>
    `;

    target.insertAdjacentElement('afterend', box);

    $('ag-price-mode')?.addEventListener('click', () => {
        setPriceMode(
            priceMode === 'online' ? 'manual' : 'online'
        );
    });

    updatePriceModeButton();
}

function updatePriceModeButton() {
    const button = $('ag-price-mode');

    if (!button) return;

    button.textContent = priceMode === 'online'
        ? 'حالت آنلاین فعال است • تغییر به دستی'
        : 'حالت دستی فعال است • تغییر به آنلاین';
}

function startPriceUpdates() {
    if (priceTimer) {
        clearInterval(priceTimer);
    }

    if (priceMode !== 'online') return;

    if (navigator.onLine) {
        fetchOnlinePrice();
    } else {
        updatePriceStatus(
            settings.price > 0
                ? 'آفلاین؛ آخرین قیمت‌های ذخیره‌شده'
                : 'بدون اینترنت و بدون قیمت ذخیره‌شده',
            'error'
        );
    }

    priceTimer = setInterval(refreshPriceNow, PRICE_REFRESH_INTERVAL);
}

/* =========================================
   NAVIGATION
   ========================================= */

function show(page) {
    document.querySelectorAll('.page').forEach(element => {
        element.classList.toggle('show', element.id === page);
    });

    document.querySelectorAll('.nav').forEach(element => {
        element.classList.toggle(
            'active',
            element.dataset.page === page
        );
    });

    const titles = {
        dashboard: 'داشبورد',
        trade: 'ثبت خرید و فروش',
        history: 'تاریخچه معاملات',
        calculator: 'ماشین‌حساب طلا',
        portfolio: 'دارایی من',
        settings: 'تنظیمات'
    };

    safeText('page-title', titles[page] || 'Araz Gold');

    document.body.dataset.page = page;

    window.scrollTo(0, 0);
}

document.querySelectorAll('.nav[data-page]').forEach(button => {
    button.addEventListener('click', () => show(button.dataset.page));
});

document.querySelectorAll('[data-go]').forEach(button => {
    button.addEventListener('click', () => show(button.dataset.go));
});

/* =========================================
   MARKET HELPERS
   تغییر نسبت به دیروز، رنگ قرمز و سبز
   ========================================= */

function priceExtra(key) {
    return marketData.extra?.prices?.[key] || null;
}

// قیمت فعلی هر قلم
// نسبت‌های ثابت بازار طلا؛ وقتی منبع این نرخ‌ها را نفرستاده از روی ۱۸ عیار محاسبه می‌شوند
const DERIVED_RATIO = {
    gram24: 24 / 18,
    gram21: 21 / 18,
    mazaneh: 4.3318
};

function isDerived(key) {
    return key in DERIVED_RATIO && !(num(priceExtra(key)?.price) > 0);
}

function currentValue(key) {
    if (key === 'gram18') return settings.price;
    if (key === 'usd') return settings.dollar;
    if (key === 'ounce') return settings.ounce;
    if (key === 'tether') return settings.tether;

    const direct = num(priceExtra(key)?.price);

    if (direct > 0) return direct;

    if (key in DERIVED_RATIO && settings.price > 0) {
        return Math.round(settings.price * DERIVED_RATIO[key]);
    }

    return 0;
}

// درصد تغییر نسبت به دیروز؛ اگر موجود نباشد null
function changeFor(key, current) {
    // نرخ محاسبه‌شده از ۱۸ عیار، همان درصد تغییر ۱۸ عیار را دارد
    if (isDerived(key)) return changeFor('gram18', settings.price);

    const entry = priceExtra(key);

    const raw =
        entry?.change_pct ??
        entry?.change_percent ??
        entry?.changePct ??
        entry?.change_percentage;

    if (
        raw !== undefined &&
        raw !== null &&
        Number.isFinite(Number(raw))
    ) {
        return Number(raw);
    }

    const prev =
        num(entry?.prev_close) ||
        num(entry?.previous_close) ||
        num(marketData.daily?.prev?.[key]) ||
        num(dailyLog.prev?.[key]);

    const now = num(current);

    if (prev > 0 && now > 0) {
        return (now - prev) / prev * 100;
    }

    return null;
}

function pctClass(value) {
    if (!Number.isFinite(value)) return 'flat';

    const rounded = Math.round(value * 10) / 10;

    return rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat';
}

function fmtPct(value) {
    const rounded = Math.round(value * 10) / 10;

    const digits = new Intl.NumberFormat('fa-IR', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1
    }).format(Math.abs(rounded));

    return (rounded > 0 ? '+' : rounded < 0 ? '−' : '') +
        digits + '٪';
}

// نشان «امروز ±٪» (در HTML ثابت)
function setBadge(id, value) {
    const el = $(id);

    if (!el) return;

    el.className = 'chg-badge ' + pctClass(value);

    el.innerHTML =
        '<em>امروز</em><b>' +
        (Number.isFinite(value) ? fmtPct(value) : '—') +
        '</b>';
}

// نشان «امروز ±٪» به‌صورت متن HTML (داخل ردیف‌ها)
function badgeHTML(value) {
    return '<span class="chg-badge inline ' + pctClass(value) + '">' +
        '<em>امروز</em><b>' +
        (Number.isFinite(value) ? fmtPct(value) : '—') +
        '</b></span>';
}

// رنگ عدد: منفی قرمز، مثبت سبز
function setTone(id, value) {
    const el = $(id);

    if (!el) return;

    el.classList.remove('up', 'down', 'flat');
    el.classList.add(pctClass(value));
}

function paintRate(key, textId, badgeId, current, text) {
    const change = changeFor(key, current);

    safeText(textId, text);
    setBadge(badgeId, change);
    setTone(textId, change);
}

/* =========================================
   DASHBOARD
   ========================================= */

// «۲۶ میلیون و ۳۱۰ هزار تومان»
function toWords(value) {
    const n = Math.round(num(value));

    if (n <= 0) return '';

    const million = Math.floor(n / 1000000);
    const thousand = Math.floor((n % 1000000) / 1000);
    const rest = n % 1000;

    const f = new Intl.NumberFormat('fa-IR');
    const parts = [];

    if (million) parts.push(f.format(million) + ' میلیون');
    if (thousand) parts.push(f.format(thousand) + ' هزار');
    if (rest) parts.push(f.format(rest));

    return parts.join(' و ') + ' تومان';
}

function renderDashboard() {
    const balance = getBalance();
    const assetValue = balance * getGoldPrice();

    safeText('gold-balance', decimal(balance) + ' گرم');

    safeText(
        'asset-value',
        money(Math.max(0, assetValue)) + ' تومان'
    );

    safeText('trade-count', money(trades.length));

    // طلای ۱۸ عیار
    paintRate(
        'gram18',
        'hero-gold-price',
        'gold-badge',
        settings.price,
        settings.price > 0
            ? money(settings.price)
            : 'در انتظار دریافت قیمت'
    );

    safeText('hero-gold-words', toWords(settings.price));

    const gold = priceExtra('gram18');

    safeText('gold-low', gold?.day_low > 0 ? money(gold.day_low) : '—');
    safeText('gold-high', gold?.day_high > 0 ? money(gold.day_high) : '—');
    safeText('gold-prev', gold?.prev_close > 0 ? money(gold.prev_close) : '—');

    safeText(
        'hero-price-status',
        priceMode === 'manual'
            ? '● حالت ورود دستی قیمت'
            : !navigator.onLine
                ? '● آفلاین؛ آخرین قیمت ذخیره‌شده'
                : priceSource === 'Talasanj'
                    ? '● دریافت خودکار قیمت آنلاین'
                    : '● در انتظار دریافت قیمت آنلاین'
    );

    // زمان نرخ منبع و (در خط بعد) ساعت آخرین دریافت
    safeHTML(
        'hero-price-updated',
        priceUpdated
            ? 'زمان نرخ منبع: ' +
              escapeHtml(formatPriceDate(priceUpdated)) +
              (priceFetchedAt
                  ? '<br>آخرین دریافت: ' +
                    escapeHtml(formatClock(priceFetchedAt))
                  : '')
            : 'هنوز قیمتی دریافت نشده است'
    );

    // اونس جهانی
    paintRate(
        'ounce',
        'hero-ounce-price',
        'ounce-badge',
        settings.ounce,
        settings.ounce > 0 ? decimal2(settings.ounce) : 'ثبت نشده'
    );

    // دلار
    paintRate(
        'usd',
        'hero-dollar-price',
        'dollar-badge',
        settings.dollar,
        settings.dollar > 0 ? money(settings.dollar) : 'ثبت نشده'
    );

    // تتر
    paintRate(
        'tether',
        'hero-tether-price',
        'tether-badge',
        settings.tether,
        settings.tether > 0 ? money(settings.tether) : 'ثبت نشده'
    );

    // مظنه آبشده
    const mazaneh = currentValue('mazaneh');

    paintRate(
        'mazaneh',
        'hero-mazaneh-price',
        'mazaneh-badge',
        mazaneh,
        mazaneh > 0 ? money(mazaneh) : 'ثبت نشده'
    );

    // سکه امامی
    const coin = currentValue('coin_full');

    paintRate(
        'coin_full',
        'hero-coin-price',
        'coin-badge',
        coin,
        coin > 0 ? money(coin) : 'ثبت نشده'
    );

    safeText('profit', '—');

    // آخرین معاملات
    const rows = [...trades].reverse();

    safeHTML(
        'recent-list',
        rows.length
            ? rows.slice(0, 5).map(t => `
                <div class="panel-head"
                     style="padding:10px 0;border-bottom:1px solid #303438">
                    <span>
                        ${t.type === 'buy' ? 'خرید' : 'فروش'}
                        • ${decimal(t.weight)} گرم
                    </span>
                    <b>${money(t.total)} تومان</b>
                </div>
            `).join('')
            : 'هنوز معامله‌ای ثبت نشده است.'
    );

    renderMarketExtras();
}

/* =========================================
   DASHBOARD: COINS, RATES, MARKET, SUGGESTION
   ========================================= */

const COIN_ITEMS = [
    ['coin_full', 'سکه امامی (تمام)'],
    ['coin_half', 'نیم سکه'],
    ['coin_quarter', 'ربع سکه']
];

const RATE_ROWS = [
    ['gram18', 'طلای ۱۸ عیار (هر گرم)', 'تومان'],
    ['gram24', 'طلای ۲۴ عیار (هر گرم)', 'تومان'],
    ['gram21', 'طلای ۲۱ عیار (هر گرم)', 'تومان'],
    ['mazaneh', 'مظنه آبشده (هر مثقال)', 'تومان'],
    ['usd', 'دلار تهران', 'تومان'],
    ['tether', 'تتر', 'تومان'],
    ['ounce', 'اونس جهانی طلا', 'دلار']
];

const NO_DATA_HTML =
    '<div class="empty">هنوز داده‌ای دریافت نشده است.</div>';

function renderCoins() {
    const prices = marketData.extra?.prices;

    if (!prices) {
        safeHTML('coin-grid', NO_DATA_HTML);
        return;
    }

    const html = COIN_ITEMS.map(item => {
        const key = item[0];
        const label = item[1];
        const data = prices[key];

        if (!data || !(Number(data.price) > 0)) return '';

        const change = changeFor(key, data.price);

        // ارزش طلای سکه و حباب: اگر منبع نفرستاد، از روی وزن و عیار سکه حساب می‌شود
        const COIN_GRAMS = {
            coin_full: 8.133,
            coin_half: 4.0665,
            coin_quarter: 2.03325
        };

        const gram24 = currentValue('gram24');

        const goldValue = Number(data.gold_value) > 0
            ? Number(data.gold_value)
            : gram24 > 0 ? COIN_GRAMS[key] * 0.9 * gram24 : 0;

        const bubbleRaw = Number(data.bubble_pct);

        const bubble =
            data.bubble_pct !== undefined &&
            data.bubble_pct !== null &&
            Number.isFinite(bubbleRaw)
                ? bubbleRaw
                : goldValue > 0
                    ? (Number(data.price) / goldValue - 1) * 100
                    : NaN;

        return `
            <div class="coin-card">
                <span class="chg-badge ${pctClass(change)}">
                    <em>امروز</em>
                    <b>${Number.isFinite(change) ? fmtPct(change) : '—'}</b>
                </span>
                <small>${label}</small>
                <strong class="val ${pctClass(change)}">
                    ${money(data.price)}
                </strong>
                <div class="hero-price-info">تومان</div>
                <div class="coin-meta">
                    <span>حباب
                        <b>${Number.isFinite(bubble)
                            ? decimal2(bubble) + '٪'
                            : '—'}</b>
                    </span>
                    <span>ارزش طلای سکه
                        <b>${goldValue > 0 ? money(goldValue) : '—'}</b>
                    </span>
                </div>
            </div>
        `;
    }).join('');

    safeHTML('coin-grid', html || NO_DATA_HTML);
}

function renderRateRows() {
    if (!marketData.extra?.prices && !(settings.price > 0)) {
        safeHTML('other-rates', NO_DATA_HTML);
        return;
    }

    safeHTML(
        'other-rates',
        RATE_ROWS.map(item => {
            const key = item[0];
            const label = item[1];
            const unit = item[2];

            const value = currentValue(key);
            const change = changeFor(key, value);

            const text = value > 0
                ? (key === 'ounce' ? decimal2(value) : money(value)) +
                  ' <small>' + unit + '</small>'
                : 'ثبت نشده';

            return `
                <div class="rate-row">
                    <span>${label}</span>
                    <strong class="val ${pctClass(change)}">${text}</strong>
                    ${badgeHTML(change)}
                </div>
            `;
        }).join('')
    );
}

function renderMarketState() {
    const rows = marketData.extra?.market?.rows;

    const list = rows
        ? Object.values(rows).filter(Boolean)
        : [];

    if (!list.length) {
        safeHTML('market-state', NO_DATA_HTML);
        return;
    }

    safeHTML(
        'market-state',
        list.map(row => {
            const raw = Number(row.move_pct);

            const signed = !Number.isFinite(raw)
                ? null
                : row.direction === 'down'
                    ? -Math.abs(raw)
                    : row.direction === 'up'
                        ? Math.abs(raw)
                        : raw;

            return `
                <div class="rate-row">
                    <span>${escapeHtml(row.name_fa || '')}</span>
                    <strong class="val ${pctClass(signed)}">
                        ${escapeHtml(row.label_fa || '—')}
                    </strong>
                    <span class="chg-badge inline ${pctClass(signed)}">
                        <b>${Number.isFinite(signed) ? fmtPct(signed) : '—'}</b>
                    </span>
                </div>
            `;
        }).join('')
    );
}

// تحلیل ساده محلی؛ فقط وقتی پیش‌بینی طلاسنج نرسیده باشد
function localSuggestion() {
    const notes = [];
    let trend = null;

    const days = Object.keys(dailyLog.hist || {}).sort();

    if (days.length >= 2 && settings.price > 0) {
        const base = dailyLog.hist[days[Math.max(0, days.length - 6)]];

        if (base > 0) {
            trend = (settings.price / base - 1) * 100;

            notes.push(
                'قیمت ۱۸ عیار در ' + money(Math.min(days.length - 1, 5)) +
                ' روز ثبت‌شده ' +
                (trend >= 0 ? 'بالا' : 'پایین') + ' رفته: ' +
                fmtPct(trend)
            );
        }
    }

    const today = changeFor('gram18', settings.price);

    if (Number.isFinite(today)) {
        notes.push('تغییر امروز نسبت به دیروز: ' + fmtPct(today));

        if (trend === null) trend = today;
    }

    const globalM = globalMazaneh();
    const market = currentValue('mazaneh');

    const bubble = globalM > 0 && market > 0
        ? (market / globalM - 1) * 100
        : null;

    if (Number.isFinite(bubble)) {
        notes.push('حباب آبشده نسبت به قیمت جهانی: ' + fmtPct(bubble));
    }

    if (trend === null && bubble === null) return null;

    const rising = trend !== null && trend > 1;
    const falling = trend !== null && trend < -1;
    const highBubble = Number.isFinite(bubble) && bubble > 3;

    let call = 'hold';
    let callFa = 'نگه‌دار';
    let verdict = 'روند مشخصی دیده نمی‌شود؛ فعلاً عجله لازم نیست.';

    if (rising && highBubble) {
        verdict = 'روند صعودی است اما بازار از قیمت جهانی گران‌تر شده؛ خرید را با احتیاط و پله‌ای انجام بده.';
    } else if (rising) {
        call = 'buy';
        callFa = 'خرید پله‌ای';
        verdict = 'روند صعودی است و حباب بالایی دیده نمی‌شود؛ خرید در چند نوبت منطقی‌تر است.';
    } else if (falling) {
        call = 'avoid';
        callFa = 'صبر کن';
        verdict = 'روند نزولی است؛ بهتر است برای ثبات قیمت صبر کنی.';
    } else if (highBubble) {
        verdict = 'حباب بالاست؛ برای خرید عجله نکن.';
    }

    return { call, call_fa: callFa, verdict_fa: verdict, notes };
}

function renderLocalSuggestion() {
    const local = localSuggestion();

    if (!local) {
        safeHTML(
            'today-suggestion',
            '<div class="empty">پیش‌بینی طلاسنج هنوز نرسیده است و برای تحلیل ساده محلی هم داده کافی ثبت نشده. ' +
            'با چند بار باز کردن برنامه در روزهای مختلف، تحلیل ساده ساخته می‌شود.</div>'
        );
        return;
    }

    const tone = local.call === 'buy'
        ? 'up'
        : local.call === 'avoid' ? 'down' : 'flat';

    safeHTML(
        'today-suggestion',
        `
            <div class="suggest-main ${tone}">
                <small>تحلیل ساده برنامه (پیش‌بینی طلاسنج هنوز نرسیده)</small>
                <strong class="val ${tone}">${escapeHtml(local.call_fa)}</strong>
                <span>${escapeHtml(local.verdict_fa)}</span>
            </div>
            <ul class="suggest-notes">
                ${local.notes.map(n => '<li>' + escapeHtml(n) + '</li>').join('')}
            </ul>
            <p class="muted">
                این تحلیل فقط از روند قیمت‌های ثبت‌شده در همین دستگاه ساخته شده و دقت مدل طلاسنج را ندارد.
            </p>
        `
    );
}

function renderSuggestion() {
    const forecast = marketData.extra?.forecast;

    if (!forecast) {
        renderLocalSuggestion();
        return;
    }

    const tone = forecast.call === 'buy'
        ? 'up'
        : forecast.call === 'avoid'
            ? 'down'
            : 'flat';

    const horizonNames = [
        ['1d', 'فردا (۱ روز کاری)'],
        ['3d', '۳ روز کاری بعد'],
        ['5d', '۵ روز کاری بعد']
    ];

    const tableRows = horizonNames
        .filter(item => forecast.horizons?.[item[0]])
        .map(item => {
            const h = forecast.horizons[item[0]];
            const pUp = Number(h.p_up);
            const likely = Array.isArray(h.likely) ? h.likely : [];

            return `
                <tr>
                    <td>${item[1]}</td>
                    <td>${Number.isFinite(pUp)
                        ? money(Math.round(pUp * 100)) + '٪'
                        : '—'}</td>
                    <td>${likely.length === 2
                        ? money(likely[0]) + ' تا ' + money(likely[1])
                        : '—'}</td>
                </tr>
            `;
        }).join('');

    const analogs = forecast.analogs;

    const analogText = analogs && Number.isFinite(Number(analogs.up_share))
        ? 'در ' + money(analogs.days) +
          ' وضعیت مشابه گذشته، در ' +
          money(Math.round(Number(analogs.up_share) * 100)) +
          '٪ موارد قیمت ۵ روز بعد بالاتر بوده است.'
        : '';

    safeHTML(
        'today-suggestion',
        `
            <div class="suggest-main ${tone}">
                <small>نظر مدل طلاسنج</small>
                <strong class="val ${tone}">
                    ${escapeHtml(forecast.call_fa || '—')}
                </strong>
                <span>${escapeHtml(forecast.verdict_fa || '')}</span>
            </div>

            ${tableRows ? `
                <div class="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th>افق</th>
                                <th>احتمال بالاتر بودن قیمت</th>
                                <th>بازه محتمل هر گرم ۱۸ عیار (تومان)</th>
                            </tr>
                        </thead>
                        <tbody>${tableRows}</tbody>
                    </table>
                </div>
            ` : ''}

            ${analogText
                ? '<p class="muted">' + analogText + '</p>'
                : ''}

            <p class="muted">${escapeHtml(forecast.disclaimer_fa || '')}</p>
        `
    );
}

/* اونس جهانی، مظنه جهانی و حباب آبشده
   مظنه جهانی = اونس × دلار ÷ ۳۱٫۱۰۳۵ × ۰٫۷۵ × ۴٫۳۳۱۸ */

const GRAM_PER_OUNCE = 31.1035;
const MESGHAL_RATIO = 4.3318;

function globalMazaneh() {
    if (!(settings.ounce > 0) || !(settings.dollar > 0)) return 0;

    return settings.ounce * settings.dollar /
        GRAM_PER_OUNCE * 0.75 * MESGHAL_RATIO;
}

function renderGlobal() {
    if (!(settings.ounce > 0)) {
        safeHTML('global-grid', NO_DATA_HTML);
        return;
    }

    const globalM = globalMazaneh();
    const market = currentValue('mazaneh');
    const ounceChange = changeFor('ounce', settings.ounce);

    const bubble = globalM > 0 && market > 0
        ? (market / globalM - 1) * 100
        : null;

    const bubbleTone = !Number.isFinite(bubble)
        ? 'flat'
        : bubble > 0.05 ? 'warn' : bubble < -0.05 ? 'cool' : 'flat';

    const bubbleText = Number.isFinite(bubble)
        ? (bubble > 0 ? '+' : bubble < 0 ? '−' : '') +
          decimal2(Math.abs(bubble)) + '٪'
        : '—';

    const bubbleNote = !Number.isFinite(bubble)
        ? 'برای محاسبه، مظنه و دلار لازم است'
        : bubble > 0.05
            ? 'بازار گران‌تر از قیمت جهانی'
            : bubble < -0.05
                ? 'بازار ارزان‌تر از قیمت جهانی'
                : 'بازار هم‌قیمت جهانی';

    safeHTML('global-grid', `
        <div class="coin-card">
            <span class="chg-badge ${pctClass(ounceChange)}">
                <em>امروز</em>
                <b>${Number.isFinite(ounceChange) ? fmtPct(ounceChange) : '—'}</b>
            </span>
            <small>اونس جهانی طلا</small>
            <strong class="val ${pctClass(ounceChange)}">
                ${decimal2(settings.ounce)}
            </strong>
            <div class="hero-price-info">دلار / هر اونس</div>
        </div>

        <div class="coin-card">
            <small>مظنه جهانی</small>
            <strong class="val">${globalM > 0 ? money(globalM) : '—'}</strong>
            <div class="hero-price-info">تومان / هر مثقال</div>
        </div>

        <div class="coin-card">
            <small>حباب آبشده</small>
            <strong class="val bubble ${bubbleTone}">${bubbleText}</strong>
            <div class="hero-price-info">${bubbleNote}</div>
        </div>

        <div class="coin-card">
            <small>هر گرم ۱۸ عیار جهانی</small>
            <strong class="val">
                ${globalM > 0 ? money(globalM / MESGHAL_RATIO) : '—'}
            </strong>
            <div class="hero-price-info">تومان</div>
        </div>
    `);
}

// نمایش اینکه منبع قیمت کدام داده‌ها را فرستاده (کمک برای رفع «ثبت نشده»ها)
function renderDiagnostics() {
    const el = $('data-diagnostics');

    if (!el) return;

    const prices = marketData.extra?.prices || {};

    const rows = [
        ['طلای ۱۸ عیار', settings.price > 0],
        ['دلار', settings.dollar > 0],
        ['اونس جهانی', settings.ounce > 0],
        ['تتر', settings.tether > 0],
        ['طلای ۲۴ عیار', num(prices.gram24?.price) > 0],
        ['طلای ۲۱ عیار', num(prices.gram21?.price) > 0],
        ['مظنه آبشده', num(prices.mazaneh?.price) > 0],
        ['سکه امامی', num(prices.coin_full?.price) > 0],
        ['نیم سکه', num(prices.coin_half?.price) > 0],
        ['ربع سکه', num(prices.coin_quarter?.price) > 0],
        ['درصد تغییر نسبت به دیروز', Object.values(prices)
            .some(p => p && p.change_pct !== undefined && p.change_pct !== null) ||
            !!marketData.daily?.prev],
        ['وضعیت بازار', !!marketData.extra?.market?.rows],
        ['پیش‌بینی طلاسنج', !!marketData.extra?.forecast]
    ];

    const keys = Object.keys(prices);

    const keysHtml = '<div class="diag-keys">کلیدهای قیمت دریافتی: <code>' +
        (keys.length ? keys.map(escapeHtml).join('، ') : 'هیچ') +
        '</code></div>';

    el.innerHTML = keysHtml + rows.map(r =>
        '<div class="diag-row ' + (r[1] ? 'ok' : 'miss') + '">' +
        '<span>' + r[0] + '</span><b>' +
        (r[1] ? '✓ دریافت شد' : '✗ از منبع نرسیده') +
        '</b></div>'
    ).join('');
}

function renderMarketExtras() {
    renderDiagnostics();
    renderCoins();
    renderGlobal();
    renderRateRows();
    renderMarketState();
    renderSuggestion();
}

/* =========================================
   HISTORY
   ========================================= */

function renderHistory() {
    const rows = [...trades].reverse();

    safeHTML(
        'history-body',
        rows.length
            ? rows.map(t => `
                <tr>
                    <td>${escapeHtml(t.date)}</td>
                    <td class="${t.type}">
                        ${t.type === 'buy' ? 'خرید' : 'فروش'}
                    </td>
                    <td>
                        ${t.market === 'iran' ? 'ایران' : 'جهانی'}
                    </td>
                    <td>${decimal(t.weight)} گرم</td>
                    <td>${money(t.unit)} تومان</td>
                    <td>${money(t.total)} تومان</td>
                    <td>${escapeHtml(t.note || '—')}</td>
                </tr>
            `).join('')
            : '<tr><td colspan="7" class="empty">هنوز معامله‌ای ثبت نشده است.</td></tr>'
    );
}

/* =========================================
   PORTFOLIO
   ========================================= */

function renderPortfolio() {
    const balance = getBalance();

    safeText('portfolio-weight', decimal(balance) + ' گرم');

    safeText(
        'portfolio-value',
        money(Math.max(0, balance) * getGoldPrice()) + ' تومان'
    );

    safeText('portfolio-buy', money(getTotalBuy()) + ' تومان');
    safeText('portfolio-sell', money(getTotalSell()) + ' تومان');
}

/* =========================================
   SETTINGS
   ========================================= */

// درصدهای تنظیمات را وسط ویرایش کاربر بازنویسی نمی‌کند
function setSettingPercent(id, value) {
    const active = document.activeElement;

    if (
        active &&
        (active.id === id || active.id === id + '-range')
    ) {
        return;
    }

    safeValue(id, value);
}

function renderSettings() {
    safeValue('setting-price', settings.price || '');
    safeValue('setting-ounce', settings.ounce || '');
    safeValue('setting-dollar', settings.dollar || '');
    setSettingPercent('setting-wage', settings.wage || 0);
    setSettingPercent('setting-profit', settings.profit || 0);
    setSettingPercent('setting-tax', settings.tax || 0);

    const priceInput = $('setting-price');

    if (priceInput) {
        priceInput.readOnly = priceMode === 'online';
    }

    if (priceMode === 'online') {
        updatePriceStatus(
            priceUpdated
                ? 'آخرین دریافت: ' + formatPriceDate(priceUpdated)
                : 'در انتظار دریافت قیمت آنلاین',
            'success'
        );
    } else {
        updatePriceStatus(
            'حالت دستی فعال است',
            'manual'
        );
    }

    updatePriceModeButton();
}

/* =========================================
   MAIN RENDER
   ========================================= */

function render() {
    renderDashboard();
    renderHistory();
    renderPortfolio();
    renderSettings();
    refreshPercentSliders();
}

/* =========================================
   TRADE FORM
   ========================================= */

function updateTradeTotal() {
    const weight = num($('weight')?.value);
    const unit = num($('unit-price')?.value);
    const fee = num($('fee')?.value);

    safeText(
        'trade-total',
        money(weight * unit + fee) + ' تومان'
    );
}

['weight', 'unit-price', 'fee'].forEach(id => {
    $(id)?.addEventListener('input', updateTradeTotal);
});

$('trade-form')?.addEventListener('submit', event => {
    event.preventDefault();

    const weight = num($('weight').value);
    const unit = num($('unit-price').value);
    const fee = num($('fee').value);
    const type = $('type').value;

    if (weight <= 0 || unit <= 0) {
        return notify('وزن و قیمت باید بیشتر از صفر باشند.');
    }

    if (type === 'sell' && weight > getBalance()) {
        return notify('موجودی ثبت‌شده برای این فروش کافی نیست.');
    }

    trades.push({
        id: crypto.randomUUID
            ? crypto.randomUUID()
            : String(Date.now()),
        date: formatDate(),
        type,
        market: $('market').value,
        kind: $('kind').value,
        weight,
        unit,
        fee,
        total: weight * unit + fee,
        note: $('note').value
    });

    saveAll();

    event.target.reset();

    safeValue('fee', 0);
    safeValue('unit-price', getGoldPrice());

    updateTradeTotal();

    show('history');

    notify('معامله با موفقیت ثبت شد.');
});

/* =========================================
   GOLD CALCULATIONS
   ========================================= */

function purityPrice(price18, purity) {
    return price18 * (num(purity) / 750);
}

function rawGoldValue(weight, purity, price18) {
    return num(weight) * purityPrice(price18, price18 > 0 ? purity : 0);
}

function percentAmount(amount, percent) {
    return amount * num(percent) / 100;
}

const PURITY_LABELS = {
    750: '۱۸ عیار',
    999: '۲۴ عیار',
    875: '۲۱ عیار',
    916: '۲۲ عیار'
};

function purityLabel(value) {
    return PURITY_LABELS[num(value)] || '';
}

const EMPTY_CALC = (message, sub) => ({
    total: 0,
    amounts: null,
    sub: sub || 'تومان',
    details: message
});

function calculateBuy() {
    const weight = num($('buy-weight')?.value);
    const purity = num($('buy-purity')?.value);
    const price = num($('buy-price')?.value);
    const wage = num($('buy-wage')?.value);
    const profit = num($('buy-profit')?.value);
    const tax = num($('buy-tax')?.value);
    const extra = num($('buy-extra')?.value);

    if (weight <= 0 || purity <= 0 || price <= 0) {
        return EMPTY_CALC('وزن، عیار و قیمت را وارد کنید.');
    }

    const raw = rawGoldValue(weight, purity, price);
    const wageAmount = percentAmount(raw, wage);
    const profitAmount = percentAmount(raw + wageAmount, profit);
    const taxAmount = percentAmount(wageAmount + profitAmount, tax);

    const total = raw + wageAmount + profitAmount + taxAmount + extra;

    const lines = [
        'ارزش طلای خام: ' + money(raw),
        'اجرت: ' + money(wageAmount),
        'سود فروشنده: ' + money(profitAmount),
        'مالیات: ' + money(taxAmount)
    ];

    if (extra > 0) lines.push('هزینه اضافی: ' + money(extra));

    lines.push('جمع: ' + money(total));

    return {
        total,
        amounts: { wage: wageAmount, profit: profitAmount, tax: taxAmount },
        sub: 'تومان • ' + decimal(weight) + ' گرم ' + purityLabel(purity),
        details: lines.join('\n')
    };
}

function calculateSell() {
    const weight = num($('sell-weight')?.value);
    const purity = num($('sell-purity')?.value);
    const price = num($('sell-price')?.value);
    const deduction = num($('sell-deduction')?.value);
    const extra = num($('sell-extra')?.value);

    if (weight <= 0 || purity <= 0 || price <= 0) {
        return EMPTY_CALC('وزن، عیار و قیمت را وارد کنید.');
    }

    const raw = rawGoldValue(weight, purity, price);
    const deductionAmount = percentAmount(raw, deduction);
    const total = raw - deductionAmount - extra;

    const lines = [
        'ارزش طلای خام: ' + money(raw),
        'کسورات: ' + money(deductionAmount)
    ];

    if (extra > 0) lines.push('هزینه دیگر: ' + money(extra));

    lines.push('جمع: ' + money(total));

    return {
        total,
        amounts: { deduction: deductionAmount },
        sub: 'تومان • ' + decimal(weight) + ' گرم ' + purityLabel(purity),
        details: lines.join('\n')
    };
}

function calculateExchange() {
    const oldWeight = num($('old-weight')?.value);
    const oldPurity = num($('old-purity')?.value);
    const newWeight = num($('new-weight')?.value);
    const newPurity = num($('new-purity')?.value);
    const price = num($('exchange-price')?.value);
    const wage = num($('exchange-wage')?.value);
    const profit = num($('exchange-profit')?.value);
    const tax = num($('exchange-tax')?.value);
    const extra = num($('exchange-extra')?.value);

    if (
        oldWeight <= 0 || oldPurity <= 0 ||
        newWeight <= 0 || newPurity <= 0 ||
        price <= 0
    ) {
        return EMPTY_CALC('اطلاعات طلای قدیمی و جدید را کامل وارد کنید.');
    }

    const oldValue = rawGoldValue(oldWeight, oldPurity, price);
    const newValue = rawGoldValue(newWeight, newPurity, price);

    const wageAmount = percentAmount(newValue, wage);
    const profitAmount = percentAmount(newValue + wageAmount, profit);
    const taxAmount = percentAmount(wageAmount + profitAmount, tax);

    const newTotal = newValue + wageAmount + profitAmount + taxAmount + extra;
    const difference = newTotal - oldValue;

    const lines = [
        'ارزش طلای جدید: ' + money(newValue),
        'اجرت: ' + money(wageAmount),
        'سود فروشنده: ' + money(profitAmount),
        'مالیات: ' + money(taxAmount)
    ];

    if (extra > 0) lines.push('سایر هزینه‌ها: ' + money(extra));

    lines.push('کسر طلای قدیمی: ' + money(oldValue));
    lines.push('مابه‌التفاوت: ' + money(difference));

    return {
        total: difference,
        amounts: { wage: wageAmount, profit: profitAmount, tax: taxAmount },
        sub: 'تومان • ' + decimal(oldWeight) + ' گرم ' + purityLabel(oldPurity) +
            ' ← ' + decimal(newWeight) + ' گرم ' + purityLabel(newPurity),
        details: lines.join('\n')
    };
}

/* =========================================
   CALCULATOR DISPLAY
   ========================================= */

// ریز محاسبه: هر مورد در یک خط (عنوان سمت راست، مبلغ سمت چپ)
function renderCalculationDetails(details) {
    const lines = String(details || '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

    safeHTML(
        'calculator-details',
        lines.map((line, i) => {
            const index = line.indexOf(':');

            if (index === -1) {
                return '<div class="detail-note">' +
                    escapeHtml(line) +
                    '</div>';
            }

            const label = line.slice(0, index).trim();
            const value = line.slice(index + 1).trim();
            const isTotal = i === lines.length - 1;

            return '<div class="detail-row' +
                (isTotal ? ' total' : '') +
                '"><span>' + escapeHtml(label) +
                '</span><b>' + escapeHtml(value) + '</b></div>';
        }).join('')
    );
}

function updateCalculator() {
    const results = {
        buy: calculateBuy(),
        sell: calculateSell(),
        exchange: calculateExchange()
    };

    const active = document.querySelector('.calc-tab.active');
    const type = active?.dataset.calc || 'buy';

    const result = results[type] || results.buy;

    currentCalculation = result;

    const titles = {
        buy: 'مبلغ نهایی خرید',
        sell: 'مبلغ دریافتی فروش',
        exchange: 'مابه‌التفاوت تعویض'
    };

    // عدد بزرگ بالای صفحه (همیشه در دید)
    safeText('calc-sticky-title', titles[type]);
    safeText('calc-sticky-amount', money(result.total));
    safeText('calc-sticky-sub', result.sub || 'تومان');

    renderCalculationDetails(result.details);

    showPercentAmounts(results);

    updateSellerComparison();
}

document.querySelectorAll('.calc-tab[data-calc]').forEach(tab => {
    tab.addEventListener('click', () => {
        const type = tab.dataset.calc;

        document.querySelectorAll('.calc-tab').forEach(item => {
            item.classList.toggle('active', item === tab);
        });

        document.querySelectorAll('.calc-section').forEach(section => {
            section.classList.toggle(
                'active',
                section.id === 'calc-' + type
            );

            section.classList.toggle(
                'show',
                section.id === 'calc-' + type
            );
        });

        updateCalculator();
    });
});

const calculatorInputs = [
    'buy-weight', 'buy-purity', 'buy-price',
    'buy-wage', 'buy-profit', 'buy-tax', 'buy-extra',

    'sell-weight', 'sell-purity', 'sell-price',
    'sell-deduction', 'sell-extra',

    'old-weight', 'old-purity', 'new-weight',
    'new-purity', 'exchange-price', 'exchange-wage',
    'exchange-profit', 'exchange-tax', 'exchange-extra'
];

calculatorInputs.forEach(id => {
    $(id)?.addEventListener('input', updateCalculator);
});

/* =========================================
   SELLER COMPARISON
   ========================================= */

function activeCalcType() {
    return document.querySelector('.calc-tab.active')?.dataset.calc || 'buy';
}

// خلاصه اختلاف برای نمایش و کپی
function sellerDiffInfo() {
    const sellerAmount = num($('seller-amount')?.value);

    if (
        sellerAmount <= 0 ||
        !currentCalculation ||
        !currentCalculation.total
    ) {
        return null;
    }

    const type = activeCalcType();
    const total = currentCalculation.total;
    const diff = sellerAmount - total;
    const percent = Math.abs(diff) / Math.abs(total) * 100;

    // خرید و تعویض: بیشتر گرفتن طلافروش به ضرر شماست
    // فروش: بیشتر پرداختن طلافروش به نفع شماست
    const moreIsBad = type !== 'sell';

    let tone = 'even';

    if (Math.abs(diff) >= 1) {
        tone = (diff > 0) === moreIsBad ? 'bad' : 'good';
    }

    return { type, sellerAmount, diff, percent, tone };
}

function updateSellerComparison() {
    const row = $('seller-diff-row');

    if (row) row.classList.remove('bad', 'good', 'even');

    const info = sellerDiffInfo();

    if (!info) {
        safeText('seller-difference', '—');
        safeText('seller-comparison', 'مبلغ طلافروش را وارد کنید.');
        return;
    }

    if (row) row.classList.add(info.tone);

    if (info.tone === 'even') {
        safeText('seller-difference', 'برابر');
        safeText('seller-comparison', 'مبلغ طلافروش با محاسبه برنامه برابر است.');
        return;
    }

    safeText(
        'seller-difference',
        money(Math.abs(info.diff)) +
        (info.diff > 0 ? ' بیشتر' : ' کمتر')
    );

    const pct = decimal(Math.round(info.percent * 10) / 10) + '٪';

    let message;

    if (info.type === 'sell') {
        message = info.diff > 0
            ? 'طلافروش ' + pct + ' بیشتر از محاسبه می‌پردازد.'
            : 'طلافروش ' + pct + ' کمتر از محاسبه می‌پردازد.';
    } else {
        message = info.diff > 0
            ? 'طلافروش ' + pct + ' بیشتر از محاسبه می‌گیرد.'
            : 'مبلغ طلافروش ' + pct + ' کمتر از محاسبه است.';
    }

    safeText('seller-comparison', message);
}

// کادر مبلغ: جداکننده هزارگان هنگام تایپ (مکان مکان‌نما حفظ می‌شود)
function formatMoneyInput(el) {
    const raw = el.value;
    const caret = el.selectionStart ?? raw.length;

    const isDigit = ch => /[0-9۰-۹٠-٩]/.test(ch);

    const digitsBefore = [...raw.slice(0, caret)].filter(isDigit).length;

    if (![...raw].some(isDigit)) {
        el.value = '';
        return;
    }

    const formatted = money(Math.floor(num(raw)));

    el.value = formatted;

    let pos = formatted.length;

    if (digitsBefore === 0) {
        pos = 0;
    } else {
        let count = 0;

        for (let i = 0; i < formatted.length; i++) {
            if (isDigit(formatted[i])) {
                count++;

                if (count === digitsBefore) {
                    pos = i + 1;
                    break;
                }
            }
        }
    }

    try {
        el.setSelectionRange(pos, pos);
    } catch { /* ignore */ }
}

$('seller-amount')?.addEventListener('input', event => {
    formatMoneyInput(event.target);
    updateSellerComparison();
});

/* =========================================
   TOAST + COPY
   ========================================= */

function toast(message) {
    let el = $('ag-toast');

    if (!el) {
        el = document.createElement('div');
        el.id = 'ag-toast';
        document.body.append(el);
    }

    el.textContent = message;
    el.classList.add('show');

    clearTimeout(toast.timer);

    toast.timer = setTimeout(() => el.classList.remove('show'), 2200);
}

function calculationSummary() {
    const type = activeCalcType();

    const names = {
        buy: 'خرید طلا',
        sell: 'فروش طلا',
        exchange: 'تعویض طلا'
    };

    const lines = [
        'حساب‌وکتاب ' + names[type],
        $('calc-sticky-title')?.textContent + ': ' +
            $('calc-sticky-amount')?.textContent + ' تومان',
        $('calc-sticky-sub')?.textContent,
        ''
    ];

    String(currentCalculation?.details || '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .forEach(line => lines.push(line));

    const info = sellerDiffInfo();

    if (info) {
        lines.push('');
        lines.push('مبلغ طلافروش: ' + money(info.sellerAmount));
        lines.push(
            'اختلاف: ' + (
                info.tone === 'even'
                    ? 'برابر'
                    : money(Math.abs(info.diff)) +
                      (info.diff > 0 ? ' بیشتر' : ' کمتر')
            )
        );
    }

    lines.push('', 'Araz Gold');

    return lines.join('\n');
}

$('copy-calculation')?.addEventListener('click', async () => {
    if (!currentCalculation || !currentCalculation.total) {
        return toast('ابتدا اطلاعات محاسبه را وارد کنید.');
    }

    const text = calculationSummary();

    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const area = document.createElement('textarea');

        area.value = text;
        area.style.cssText = 'position:fixed;opacity:0';
        document.body.append(area);
        area.select();

        try { document.execCommand('copy'); } catch { /* ignore */ }

        area.remove();
    }

    toast('خلاصه محاسبه کپی شد.');
});

/* =========================================
   SAVE CALCULATION
   ========================================= */

$('save-calculation')?.addEventListener('click', () => {
    if (!currentCalculation || currentCalculation.total <= 0) {
        return notify('ابتدا یک محاسبه معتبر انجام دهید.');
    }

    const active = document.querySelector('.calc-tab.active');
    const type = active?.dataset.calc || 'buy';

    calculations.push({
        date: formatDate(),
        type,
        total: currentCalculation.total,
        details: currentCalculation.details,
        sellerAmount: num($('seller-amount')?.value)
    });

    writeStorage(STORAGE.calculations, calculations);

    notify('محاسبه ذخیره شد.');
});

/* =========================================
   SAVE SETTINGS
   ========================================= */

$('save-price')?.addEventListener('click', () => {
    const oldPrice = settings.price;

    if (priceMode === 'manual') {
        const manualPrice = num($('setting-price')?.value);

        if (manualPrice <= 0) {
            return notify('قیمت دستی باید بیشتر از صفر باشد.');
        }

        settings.price = manualPrice;
        priceUpdated = new Date().toISOString();
        priceSource = 'manual';

        lastSyncedPrice = manualPrice;
    }

    settings.ounce = num($('setting-ounce')?.value);
    settings.dollar = num($('setting-dollar')?.value);
    settings.wage = num($('setting-wage')?.value);
    settings.profit = num($('setting-profit')?.value);
    settings.tax = num($('setting-tax')?.value);

    savePriceData();
    saveAll();

    // درصدهای پیش‌فرض جدید در ماشین‌حساب اعمال می‌شوند
    applyDefaultPercents();

    syncPriceInputs(oldPrice, settings.price);

    renderDashboard();

    notify(
        priceMode === 'manual'
            ? 'قیمت دستی و تنظیمات با موفقیت ذخیره شد.'
            : 'تنظیمات ذخیره شد. قیمت‌های آنلاین در دریافت بعدی به‌روزرسانی می‌شوند.'
    );
});

$('online-price')?.addEventListener('click', () => {
    if (priceMode !== 'online') {
        setPriceMode('online');
    } else {
        fetchOnlinePrice();
    }
});

/* =========================================
   CLEAR HISTORY
   ========================================= */

$('clear-trades')?.addEventListener('click', () => {
    if (confirm('تمام معاملات این دستگاه پاک شوند؟')) {
        trades = [];
        saveAll();
        notify('تاریخچه معاملات پاک شد.');
    }
});

/* =========================================
   BACKUP
   ========================================= */

$('backup-data')?.addEventListener('click', () => {
    const backup = {
        app: 'Araz Gold',
        version: 2,
        date: new Date().toISOString(),
        trades,
        calculations,
        settings,
        priceMode,
        priceUpdated,
        priceSource
    };

    const blob = new Blob(
        [JSON.stringify(backup, null, 2)],
        { type: 'application/json' }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = 'Araz-Gold-Backup.json';
    link.click();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
});

/* =========================================
   RESTORE BACKUP
   ========================================= */

$('restore-data')?.addEventListener('change', async event => {
    const file = event.target.files?.[0];

    if (!file) return;

    try {
        const text = await file.text();
        const backup = JSON.parse(text);

        if (
            backup.app !== 'Araz Gold' ||
            !Array.isArray(backup.trades) ||
            !backup.settings
        ) {
            throw new Error('Invalid backup');
        }

        if (!confirm('اطلاعات فعلی با نسخه پشتیبان جایگزین شود؟')) {
            event.target.value = '';
            return;
        }

        trades = backup.trades;

        calculations = Array.isArray(backup.calculations)
            ? backup.calculations
            : [];

        settings = {
            ...settings,
            ...backup.settings
        };

        if (
            backup.priceMode === 'online' ||
            backup.priceMode === 'manual'
        ) {
            priceMode = backup.priceMode;
        }

        priceUpdated = backup.priceUpdated || '';
        priceSource = backup.priceSource || 'manual';

        savePriceData();
        saveAll();

        applyDefaultPercents();

        startPriceUpdates();

        notify('اطلاعات با موفقیت بازیابی شد.');

    } catch {
        notify('فایل پشتیبان معتبر نیست.');
    }

    event.target.value = '';
});

/* =========================================
   ONLINE / OFFLINE STATUS
   ========================================= */

function updateConnection() {
    const online = navigator.onLine;

    safeText(
        'offline-status',
        online ? 'متصل به اینترنت' : 'حالت آفلاین'
    );

    const status = document.querySelector('.connection-status');

    if (status) {
        status.textContent = online
            ? 'متصل به اینترنت'
            : 'بدون اینترنت';

        status.classList.toggle('offline', !online);
    }

    if (!online) {
        updatePriceStatus(
            settings.price > 0
                ? 'بدون اینترنت؛ آخرین قیمت‌های ذخیره‌شده'
                : 'بدون اینترنت و بدون قیمت ذخیره‌شده',
            'error'
        );

        renderDashboard();

    } else if (priceMode === 'online') {
        fetchOnlinePrice();
    }
}

window.addEventListener('online', updateConnection);
window.addEventListener('offline', updateConnection);

// برگشت به برنامه (گوشی): دریافت فوری قیمت
document.addEventListener('visibilitychange', refreshPriceNow);
window.addEventListener('focus', refreshPriceNow);
window.addEventListener('pageshow', refreshPriceNow);

/* =========================================
   PWA SERVICE WORKER
   ========================================= */

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js')
            .catch(error => {
                console.warn('Service Worker:', error);
            });
    });
}

/* =========================================
   PERCENT CONTROLS
   تنظیمات: اسلایدر ۰ تا ۲۰ + ورود دستی
   ماشین‌حساب: دکمه‌های − و + + ورود دستی + مبلغ درصد
   ========================================= */

// فیلدهای تنظیمات (اسلایدر)
const PERCENT_FIELDS = [
    'setting-wage', 'setting-profit', 'setting-tax'
];

// فیلدهای ماشین‌حساب (دکمه − و +)
const CALC_PERCENT_FIELDS = [
    'buy-wage', 'buy-profit', 'buy-tax',
    'sell-deduction',
    'exchange-wage', 'exchange-profit', 'exchange-tax'
];

// فیلدهایی که زیرشان مبلغ تومانی درصد نمایش داده می‌شود
const PERCENT_AMOUNT_MAP = {
    'buy-wage': ['buy', 'wage'],
    'buy-profit': ['buy', 'profit'],
    'buy-tax': ['buy', 'tax'],
    'sell-deduction': ['sell', 'deduction'],
    'exchange-wage': ['exchange', 'wage'],
    'exchange-profit': ['exchange', 'profit'],
    'exchange-tax': ['exchange', 'tax']
};

// فیلدهای ماشین‌حساب که از درصدهای پیش‌فرض تنظیمات پر می‌شوند
const PERCENT_DEFAULT_TARGETS = {
    wage: ['buy-wage', 'exchange-wage'],
    profit: ['buy-profit', 'exchange-profit'],
    tax: ['buy-tax', 'exchange-tax']
};

const PERCENT_SLIDER_MAX = 20;
const PERCENT_MANUAL_MAX = 100;
const PERCENT_STEP = 0.1;
const PERCENT_BUTTON_STEP = 0.5;

function clampPercent(value, max) {
    return Math.min(max, Math.max(0, num(value)));
}

function syncPercentSlider(id) {
    const input = $(id);
    const slider = $(id + '-range');

    if (!input || !slider) return;

    slider.value = clampPercent(input.value, PERCENT_SLIDER_MAX);
}

function refreshPercentSliders() {
    PERCENT_FIELDS.forEach(syncPercentSlider);
}

function showPercentAmounts(results) {
    Object.keys(PERCENT_AMOUNT_MAP).forEach(id => {
        const el = $(id + '-amount');

        if (!el) return;

        const kind = PERCENT_AMOUNT_MAP[id][0];
        const part = PERCENT_AMOUNT_MAP[id][1];
        const amounts = results?.[kind]?.amounts;

        el.textContent = amounts
            ? money(amounts[part])
            : '—';
    });
}

// قرار دادن اجرت، سود فروشنده و مالیات پیش‌فرض در ماشین‌حساب
function applyDefaultPercents() {
    Object.keys(PERCENT_DEFAULT_TARGETS).forEach(key => {
        PERCENT_DEFAULT_TARGETS[key].forEach(id => {
            const el = $(id);

            if (!el) return;

            el.value = clampPercent(
                settings[key],
                PERCENT_MANUAL_MAX
            );

            syncPercentSlider(id);
        });
    });

    updateCalculator();
}

// تنظیمات: اسلایدر + کادر عدد
function setupPercentSliders() {
    PERCENT_FIELDS.forEach(id => {
        const input = $(id);

        if (!input || input.dataset.percentReady) return;

        input.dataset.percentReady = '1';

        const startValue = clampPercent(
            input.value,
            PERCENT_MANUAL_MAX
        );

        // کادر عدد (همان ورودی اصلی؛ منبع اصلی مقدار)
        input.type = 'number';
        input.min = 0;
        input.max = PERCENT_MANUAL_MAX;
        input.step = PERCENT_STEP;
        input.inputMode = 'decimal';
        input.value = startValue;

        // اسلایدر
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.id = id + '-range';
        slider.className = 'percent-range';
        slider.min = 0;
        slider.max = PERCENT_SLIDER_MAX;
        slider.step = PERCENT_STEP;
        slider.value = clampPercent(startValue, PERCENT_SLIDER_MAX);

        // ساختار نمایش
        const control = document.createElement('div');
        control.className = 'percent-control';

        const row = document.createElement('div');
        row.className = 'percent-row';

        const box = document.createElement('div');
        box.className = 'percent-number';

        const sign = document.createElement('span');
        sign.textContent = '٪';

        input.replaceWith(control);

        box.append(input, sign);
        row.append(slider, box);
        control.append(row);

        // کشیدن اسلایدر ← کادر عدد
        slider.addEventListener('input', () => {
            input.value = slider.value;
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });

        // تایپ دستی ← اسلایدر
        input.addEventListener('input', () => syncPercentSlider(id));

        // پایان تایپ: اصلاح مقدار خالی یا خارج از محدوده
        input.addEventListener('change', () => {
            input.value = clampPercent(
                input.value,
                PERCENT_MANUAL_MAX
            );

            syncPercentSlider(id);

            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    });
}

// ماشین‌حساب: دکمه − و + کنار کادر عدد + مبلغ تومانی
function setupPercentSteppers() {
    CALC_PERCENT_FIELDS.forEach(id => {
        const input = $(id);

        if (!input || input.dataset.percentReady) return;

        input.dataset.percentReady = '1';

        const title = input.parentElement
            ?.querySelector('.tile-title')
            ?.textContent
            ?.trim();

        if (title) input.setAttribute('aria-label', title);

        input.type = 'number';
        input.min = 0;
        input.max = PERCENT_MANUAL_MAX;
        input.step = PERCENT_STEP;
        input.inputMode = 'decimal';
        input.value = clampPercent(input.value, PERCENT_MANUAL_MAX);

        const control = document.createElement('div');
        control.className = 'percent-control';

        const stepper = document.createElement('div');
        stepper.className = 'stepper';

        const minus = document.createElement('button');
        minus.type = 'button';
        minus.className = 'step';
        minus.textContent = '−';
        minus.setAttribute('aria-label', 'کاهش درصد');

        const plus = document.createElement('button');
        plus.type = 'button';
        plus.className = 'step';
        plus.textContent = '+';
        plus.setAttribute('aria-label', 'افزایش درصد');

        const box = document.createElement('div');
        box.className = 'percent-number';

        const sign = document.createElement('span');
        sign.textContent = '٪';

        input.replaceWith(control);

        box.append(input, sign);
        stepper.append(minus, box, plus);
        control.append(stepper);

        // مبلغ تومانی درصد
        if (PERCENT_AMOUNT_MAP[id]) {
            const amount = document.createElement('div');
            amount.id = id + '-amount';
            amount.className = 'percent-amount';
            amount.textContent = '—';
            control.append(amount);
        }

        const nudge = delta => {
            const next = Math.round(
                (clampPercent(input.value, PERCENT_MANUAL_MAX) + delta) * 10
            ) / 10;

            input.value = clampPercent(next, PERCENT_MANUAL_MAX);

            input.dispatchEvent(new Event('input', { bubbles: true }));
        };

        minus.addEventListener('click', () => nudge(-PERCENT_BUTTON_STEP));
        plus.addEventListener('click', () => nudge(PERCENT_BUTTON_STEP));

        // پایان تایپ: اصلاح مقدار خالی یا خارج از محدوده
        input.addEventListener('change', () => {
            input.value = clampPercent(
                input.value,
                PERCENT_MANUAL_MAX
            );

            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    });
}

/* =========================================
   START APPLICATION
   ========================================= */

// روی دسکتاپ کادر وزن و قیمت باز است؛ روی موبایل جمع می‌شود
if (window.innerWidth > 820) {
    document.querySelectorAll('.calc-inputs').forEach(el => {
        el.open = true;
    });
}

setupPercentSliders();

setupPercentSteppers();

// اجرت، سود فروشنده و مالیات عرف (یا مقدار ذخیره‌شده تنظیمات)
applyDefaultPercents();

createPriceControls();

render();

updateTradeTotal();
updateCalculator();
updateConnection();

show('dashboard');

syncPriceInputs(0, settings.price);

startPriceUpdates();
