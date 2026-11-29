'use strict';

/* =========================================
   ARAZ GOLD - Application Core
   Online Gold Price + Offline Manual Mode
   ========================================= */

const $ = id => document.getElementById(id);

const PRICE_API =
    'https://araz-gold-price.arsalanfaraghat8.workers.dev/';

// فایل قیمت روی خود سایت (بدون فیلترشکن هم در دسترس است)
const PRICE_FILE = 'prices.json';

// ابتدا Worker؛ فایل prices.json فقط در صورت خطای Worker
const PRICE_SOURCES = [
    { name: 'worker', url: PRICE_API },
    { name: 'local', url: PRICE_FILE }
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
    defaultsApplied: 'ag_defaults_v1'
};

const money = value =>
    new Intl.NumberFormat('fa-IR', {
        maximumFractionDigits: 0
    }).format(Number(value) || 0);

const decimal = value =>
    new Intl.NumberFormat('fa-IR', {
        maximumFractionDigits: 3
    }).format(Number(value) || 0);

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
let dashboardMarketChanges = {};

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
function applyPriceData(data, sourceName) {
    dashboardMarketChanges = {
        gold: readMarketChange(data, 'gold'),
        ounce: readMarketChange(data, 'ounce'),
        dollar: readMarketChange(data, 'dollar'),
        tether: readMarketChange(data, 'tether')
    };

    const incoming = data.updatedAt
        ? new Date(data.updatedAt).getTime()
        : Date.now();
    const current = priceUpdated
        ? new Date(priceUpdated).getTime()
        : NaN;

    // زمان دریافت پاسخ ثبت می‌شود؛ حتی اگر نرخ آن قدیمی باشد
    priceFetchedAt = new Date().toISOString();

    const isOlder =
        priceSource === 'Talasanj' &&
        Number.isFinite(incoming) &&
        Number.isFinite(current) &&
        incoming < current;

    if (isOlder) {
        savePriceData();
        render();
        return false;
    }

    const oldPrice = settings.price;
    const newPrice = Number(data.gram18);

    if (!Number.isFinite(newPrice) || newPrice <= 0) {
        throw new Error('Invalid gold price data');
    }

    // قیمت طلای ۱۸ عیار
    settings.price = newPrice;
    lastSyncedPrice = newPrice;

    // نرخ آنلاین دلار؛ در صورت نبود مقدار معتبر، مقدار قبلی حفظ می‌شود
    const newDollar = Number(data.usd);
    if (Number.isFinite(newDollar) && newDollar > 0) {
        settings.dollar = newDollar;
    }

    // نرخ آنلاین اونس جهانی؛ در صورت نبود مقدار معتبر، مقدار قبلی حفظ می‌شود
    const newOunce = Number(data.ounce);
    if (Number.isFinite(newOunce) && newOunce > 0) {
        settings.ounce = newOunce;
    }

    // نرخ آنلاین تتر؛ در صورت خطای نوبیتکس، مقدار قبلی پاک نمی‌شود
    const newTether = Number(data.tether);
    const tetherUpdated = Number.isFinite(newTether) && newTether > 0;
    if (tetherUpdated) {
        settings.tether = newTether;
    }

    // زمان نرخ منبع و نام منبع
    priceUpdated = data.updatedAt || new Date().toISOString();
    priceSource = 'Talasanj';

    // ذخیره قیمت‌ها و زمان دریافت
    savePriceData();

    // همگام‌سازی فیلدهای قیمت
    syncPriceInputs(oldPrice, newPrice);

    // به‌روزرسانی تمام قسمت‌ها
    render();

    let statusMessage = sourceName === 'local'
        ? 'نرخ‌ها از فایل جایگزین سایت دریافت شدند'
        : 'نرخ‌های طلا از Worker دریافت شدند';

    if (!tetherUpdated) {
        statusMessage += '؛ نرخ تتر به‌روزرسانی نشد و مقدار قبلی حفظ شد';
    } else if (sourceName !== 'local') {
        statusMessage = 'هر چهار نرخ با موفقیت به‌روزرسانی شدند';
    }

    updatePriceStatus(statusMessage, 'success');
    return true;
}

async function fetchOnlinePrice() {
    if (priceMode !== 'online' || !navigator.onLine) {
        return false;
    }

    // جلوگیری از درخواست‌های هم‌زمان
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
    let staleResponse = false;
    let timedOut = false;
    let workerFailed = false;

    // منابع به‌ترتیب بررسی می‌شوند: Worker اولویت دارد و فایل محلی فقط جایگزین است
    for (const source of PRICE_SOURCES) {
        try {
            const data = await requestPriceFrom(source.url);
            const applied = applyPriceData(data, source.name);

            if (applied) {
                received = true;
                break;
            }

            // پاسخ معتبر اما قدیمی‌تر است؛ منبع بعدی هم احتمالاً قدیمی است
            staleResponse = true;
            break;

        } catch (error) {
            if (error && error.name === 'AbortError') {
                timedOut = true;
            }

            if (source.name === 'worker') {
                workerFailed = true;
            }

            console.warn(
                'Price source failed:',
                source.name,
                error
            );
        }
    }

    if (requestId === priceRequestId) {
        priceRequestRunning = false;
    }

    if (!received) {
        render();

        if (staleResponse) {
            updatePriceStatus(
                'پاسخ دریافت شد، اما زمان نرخ آن از نرخ ذخیره‌شده قدیمی‌تر است؛ قیمت قبلی حفظ شد',
                'error'
            );
        } else {
            updatePriceStatus(
                timedOut
                    ? 'مهلت دریافت قیمت تمام شد؛ چند ثانیه دیگر دوباره تلاش می‌شود'
                    : settings.price > 0
                        ? (workerFailed
                            ? 'اتصال به Worker برقرار نشد و فایل جایگزین هم در دسترس نیست؛ آخرین قیمت ذخیره‌شده نمایش داده می‌شود'
                            : 'عدم دریافت نرخ جدید؛ آخرین قیمت‌های ذخیره‌شده نمایش داده می‌شوند')
                        : 'دریافت قیمت ناموفق بود؛ دوباره تلاش می‌شود',
                'error'
            );
        }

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

    box.style.cssText = `
        display:flex;
        flex-wrap:wrap;
        align-items:center;
        gap:10px;
        margin-top:10px;
    `;

    box.innerHTML = `
        <button type="button" id="ag-price-mode"
            style="
                border:1px solid #b99243;
                background:#202326;
                color:#e6c16d;
                border-radius:9px;
                padding:9px 13px;
                cursor:pointer;
                font-family:inherit;
            ">
        </button>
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
}

document.querySelectorAll('.nav[data-page]').forEach(button => {
    button.addEventListener('click', () => show(button.dataset.page));
});

document.querySelectorAll('[data-go]').forEach(button => {
    button.addEventListener('click', () => show(button.dataset.go));
});

/* =========================================
   DASHBOARD
   ========================================= */


/* =========================================
   DAILY CHANGE BADGES - DASHBOARD
   ========================================= */

function readMarketChange(data, key) {
    if (!data || typeof data !== 'object') return null;

    const aliases = {
        gold: ['gram18', 'gold18', 'gold'],
        ounce: ['ounce', 'goldOunce'],
        dollar: ['usd', 'dollar'],
        tether: ['tether', 'usdt']
    };

    const candidates = aliases[key] || [key];
    const roots = [data, data.prices, data.market, data.data, data.result]
        .filter(value => value && typeof value === 'object');

    for (const root of roots) {
        for (const name of candidates) {
            const item = root[name];
            if (item && typeof item === 'object') {
                const value = item.change_pct ?? item.changePercent ??
                    item.change_percent ?? item.percent_change ?? item.percent;
                if (value !== undefined && value !== null && value !== '') {
                    const parsed = Number(String(value).replace('%', '').replace(',', '.'));
                    if (Number.isFinite(parsed)) return parsed;
                }
            }
        }

        const flatNames = candidates.flatMap(name => [
            `${name}_change_pct`,
            `${name}ChangePct`,
            `${name}_change_percent`
        ]);
        for (const name of flatNames) {
            if (root[name] !== undefined && root[name] !== null && root[name] !== '') {
                const parsed = Number(String(root[name]).replace('%', '').replace(',', '.'));
                if (Number.isFinite(parsed)) return parsed;
            }
        }
    }
    return null;
}

function installDashboardChangeStyles() {
    if (document.getElementById('dashboard-change-styles')) return;

    const style = document.createElement('style');
    style.id = 'dashboard-change-styles';
    style.textContent = `
        .hero-price { position: relative; }
        .hero-daily-change {
            position: absolute;
            top: 10px;
            left: 13px;
            right: auto;
            display: inline-flex;
            align-items: baseline;
            gap: 5px;
            direction: rtl;
            white-space: nowrap;
            font-size: 18px;
            line-height: 1.4;
            font-weight: 800;
            z-index: 2;
            pointer-events: none;
        }
.hero-daily-change {
    position: absolute;
    top: 10px;
    left: 13px;
    right: auto;
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    direction: ltr;
    white-space: nowrap;
    font-size: 18px;
    line-height: 1.4;
    font-weight: 800;
    z-index: 2;
    pointer-events: none;
}

.hero-daily-change .change-value {
    font-size: 19px;
    font-weight: 900;
    direction: rtl;
}

.hero-daily-change .change-label {
    font-size: 12px;
    font-weight: 600;
    opacity: .85;
}

.hero-daily-change.positive {
    color: #22c55e;
}

.hero-daily-change.negative {
    color: #ef4444;
}

.hero-daily-change.neutral {
    color: #a1a1aa;
}

@media (max-width: 520px) {
    .hero-daily-change {
        top: 8px;
        left: 9px;
        font-size: 15px;
        gap: 3px;
    }

    .hero-daily-change .change-value {
        font-size: 16px;
    }

    .hero-daily-change .change-label {
        font-size: 10px;
    }
}
        }
    `;
    document.head.appendChild(style);
}

function renderDashboardMarketChanges() {
    installDashboardChangeStyles();

    const cards = {
        gold: 'hero-gold-price',
        ounce: 'hero-ounce-price',
        dollar: 'hero-dollar-price',
        tether: 'hero-tether-price'
    };

    Object.entries(cards).forEach(([key, priceId]) => {
        const priceElement = $(priceId);
        const card = priceElement?.closest('.hero-price');
        if (!card) return;

        let badge = card.querySelector('.hero-daily-change');
        const value = dashboardMarketChanges[key];

        if (value === null || value === undefined || !Number.isFinite(Number(value))) {
            if (badge) badge.remove();
            return;
        }

        const numeric = Number(value);
        const state = numeric > 0 ? 'positive' : numeric < 0 ? 'negative' : 'neutral';
        const sign = numeric > 0 ? '+' : numeric < 0 ? '−' : '';
        const formatted = new Intl.NumberFormat('fa-IR', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 2
        }).format(Math.abs(numeric));

        if (!badge) {
            badge = document.createElement('div');
            badge.className = 'hero-daily-change';
            card.appendChild(badge);
           removeLegacyDashboardPercentages(card);
        }
watchDashboardPercentages();
        badge.className = `hero-daily-change ${state}`;
        badge.innerHTML =
            `<span class="change-value">${sign}${formatted}٪</span>` +
            `<span class="change-label">امروز</span>`;
    });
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

    // قیمت طلای ۱۸ عیار
    safeText(
        'hero-gold-price',
        settings.price > 0
            ? money(settings.price)
            : 'در انتظار دریافت قیمت'
    );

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

    // قیمت اونس جهانی
    const ounceValue = settings.ounce > 0
        ? new Intl.NumberFormat('fa-IR', {
            maximumFractionDigits: 2
        }).format(settings.ounce)
        : 'ثبت نشده';

    // نرخ دلار
    const dollarValue = settings.dollar > 0
        ? money(settings.dollar)
        : 'ثبت نشده';

    // نمایش سه قیمت اصلی در بالای داشبورد
    safeText('hero-ounce-price', ounceValue);
    safeText('hero-dollar-price', dollarValue);

    // نمایش قیمت تتر
    safeText(
        'hero-tether-price',
        settings.tether > 0
            ? money(settings.tether)
            : 'ثبت نشده'
    );
/* =========================================
   REMOVE OLD CENTER PERCENTAGES
   ========================================= */

function removeLegacyDashboardPercentages(card) {
    if (!card) return;

    const protectedSelector = [
        '.hero-daily-change',
        '.hero-price-title',
        '.hero-price-info',
        '.hero-price-status',
        '.hero-price-updated',
        '.price-source',
        'strong'
    ].join(',');

    // حذف درصدهای قدیمی از متن عناصر
    const walker = document.createTreeWalker(
        card,
        NodeFilter.SHOW_TEXT
    );

    const textNodes = [];
    let node;

    while ((node = walker.nextNode())) {
        const parent = node.parentElement;

        if (!parent) continue;

        if (parent.closest(protectedSelector)) continue;

        if (parent.closest('.hero-daily-change')) continue;

        if (/[٪%]/.test(node.nodeValue)) {
            textNodes.push(node);
        }
    }

    textNodes.forEach(textNode => {
        textNode.remove();
    });

    // حذف باکس‌های قدیمی درصد
    const oldSelectors = [
        '.price-change',
        '.price-change-badge',
        '.change-percent',
        '.change-badge',
        '.daily-change',
        '.market-change',
        '.change-up',
        '.change-down',
        '.bubble-percent',
        '.bubble-change',
        '.percent-change'
    ];

    card.querySelectorAll(oldSelectors.join(',')).forEach(el => {
        if (!el.closest('.hero-daily-change')) {
            el.remove();
        }
    });

    // حذف ظرف‌های خالی باقی‌مانده از درصدهای قبلی
    card.querySelectorAll('*').forEach(el => {
        if (
            el.closest('.hero-daily-change') ||
            el.matches(protectedSelector)
        ) return;

        const className = String(el.className || '');
        const id = String(el.id || '');

        if (
            /change|percent|bubble/i.test(className + ' ' + id) &&
            !el.textContent.trim()
        ) {
            el.remove();
        }
    });
}

/* بررسی تغییرات بعدی کارت‌ها */
function watchDashboardPercentages() {
    document.querySelectorAll('.hero-price').forEach(card => {
        removeLegacyDashboardPercentages(card);

        if (card.dataset.percentObserverInstalled) return;

        card.dataset.percentObserverInstalled = 'true';

        const observer = new MutationObserver(() => {
            removeLegacyDashboardPercentages(card);
        });

        observer.observe(card, {
            childList: true,
            subtree: true
        });
    });
}
    renderDashboardMarketChanges();

    // بازار ایران
    safeHTML(
        'iran-price',
        money(settings.price) +
        ' <small>تومان / گرم ۱۸ عیار</small>'
    );

    safeText(
        'iran-price-status',
        priceMode === 'online'
            ? (navigator.onLine ? 'قیمت آنلاین' : 'آخرین قیمت ذخیره‌شده')
            : 'قیمت دستی'
    );

    safeText(
        'iran-price-updated',
        priceUpdated
            ? formatPriceDate(priceUpdated)
            : 'هنوز قیمتی دریافت نشده است'
    );

    // بازار جهانی: اونس
    safeText(
        'global-ounce-price',
        ounceValue
    );

    // بازار ارز: دلار
    safeText(
        'global-dollar-price',
        dollarValue
    );

    // سازگاری با نسخه قبلی HTML
    safeText(
        'global-price',
        settings.ounce > 0
            ? money(settings.ounce) + ' دلار'
            : 'ثبت نشده'
    );

    safeText(
        'global-price-status',
        priceMode === 'online'
            ? (navigator.onLine
                ? 'قیمت آنلاین'
                : 'آخرین نرخ ذخیره‌شده')
            : 'قیمت دستی'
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

function calculateBuy() {
    const weight = num($('buy-weight')?.value);
    const purity = num($('buy-purity')?.value);
    const price = num($('buy-price')?.value);
    const wage = num($('buy-wage')?.value);
    const profit = num($('buy-profit')?.value);
    const tax = num($('buy-tax')?.value);
    const extra = num($('buy-extra')?.value);

    if (weight <= 0 || purity <= 0 || price <= 0) {
        return {
            total: 0,
            amounts: null,
            details: 'لطفاً وزن، عیار و قیمت را وارد کنید.'
        };
    }

    const raw = rawGoldValue(weight, purity, price);
    const wageAmount = percentAmount(raw, wage);
    const profitAmount = percentAmount(raw + wageAmount, profit);
    const taxAmount = percentAmount(wageAmount + profitAmount, tax);

    const total = raw + wageAmount + profitAmount + taxAmount + extra;

    return {
        total,
        amounts: {
            wage: wageAmount,
            profit: profitAmount,
            tax: taxAmount
        },
        details: `
            ارزش طلای خام: ${money(raw)} تومان
            اجرت: ${money(wageAmount)} تومان
            سود فروشنده: ${money(profitAmount)} تومان
            مالیات: ${money(taxAmount)} تومان
            هزینه اضافی: ${money(extra)} تومان
        `
    };
}

function calculateSell() {
    const weight = num($('sell-weight')?.value);
    const purity = num($('sell-purity')?.value);
    const price = num($('sell-price')?.value);
    const deduction = num($('sell-deduction')?.value);
    const extra = num($('sell-extra')?.value);

    if (weight <= 0 || purity <= 0 || price <= 0) {
        return {
            total: 0,
            amounts: null,
            details: 'لطفاً وزن، عیار و قیمت را وارد کنید.'
        };
    }

    const raw = rawGoldValue(weight, purity, price);
    const deductionAmount = percentAmount(raw, deduction);
    const total = raw - deductionAmount - extra;

    return {
        total,
        amounts: {
            deduction: deductionAmount
        },
        details: `
            ارزش طلای خام: ${money(raw)} تومان
            کسورات: ${money(deductionAmount)} تومان
            هزینه اضافی: ${money(extra)} تومان
            مبلغ نهایی فروش: ${money(total)} تومان
        `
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
        oldWeight <= 0 ||
        oldPurity <= 0 ||
        newWeight <= 0 ||
        newPurity <= 0 ||
        price <= 0
    ) {
        return {
            total: 0,
            amounts: null,
            details: 'لطفاً اطلاعات طلای قدیمی و جدید را کامل وارد کنید.'
        };
    }

    const oldValue = rawGoldValue(oldWeight, oldPurity, price);
    const newValue = rawGoldValue(newWeight, newPurity, price);

    const wageAmount = percentAmount(newValue, wage);
    const profitAmount = percentAmount(newValue + wageAmount, profit);

    // مالیات فقط روی اجرت و سود محاسبه می‌شود
    const taxAmount = percentAmount(wageAmount + profitAmount, tax);

    const newTotal = newValue + wageAmount + profitAmount + taxAmount + extra;
    const difference = newTotal - oldValue;

    return {
        total: difference,
        amounts: {
            wage: wageAmount,
            profit: profitAmount,
            tax: taxAmount
        },
        details: `
            ارزش طلای قدیمی: ${money(oldValue)} تومان
            ارزش طلای جدید: ${money(newValue)} تومان
            اجرت: ${money(wageAmount)} تومان
            سود فروشنده: ${money(profitAmount)} تومان
            مالیات: ${money(taxAmount)} تومان
            هزینه اضافی: ${money(extra)} تومان
            مبلغ نهایی تعویض: ${money(difference)} تومان
        `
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
        lines.map(line => {
            const index = line.indexOf(':');

            if (index === -1) {
                return '<div class="detail-note">' +
                    escapeHtml(line) +
                    '</div>';
            }

            const label = line.slice(0, index).trim();
            const value = line.slice(index + 1).trim();

            return '<div class="detail-row"><span>' +
                escapeHtml(label) +
                '</span><b>' +
                escapeHtml(value) +
                '</b></div>';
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

    const amountText = money(result.total) + ' تومان';

    // نوار شناور بالای صفحه
    safeText('calc-sticky-title', titles[type]);
    safeText('calc-sticky-amount', amountText);

    // باکس ریز محاسبه
    safeText('calculator-result-title', titles[type]);
    safeText('calculator-result', amountText);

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

function updateSellerComparison() {
    const sellerAmount = num($('seller-amount')?.value);

    if (sellerAmount <= 0 || !currentCalculation) {
        safeText('seller-difference', '—');
        safeText('seller-comparison', 'مبلغ طلافروش را وارد کنید.');
        return;
    }

    const difference = sellerAmount - currentCalculation.total;

    safeText(
        'seller-difference',
        money(Math.abs(difference)) + ' تومان'
    );

    let message;

    if (difference > 0) {
        message = 'مبلغ طلافروش بیشتر از محاسبه برنامه است.';
    } else if (difference < 0) {
        message = 'مبلغ طلافروش کمتر از محاسبه برنامه است.';
    } else {
        message = 'مبلغ اعلامی با محاسبه برنامه برابر است.';
    }

    safeText('seller-comparison', message);
}

$('seller-amount')?.addEventListener('input', updateSellerComparison);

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
   اسلایدر ۰ تا ۲۰ + ورود دستی تا ۱۰۰ + مبلغ درصد
   ========================================= */

const PERCENT_FIELDS = [
    'buy-wage', 'buy-profit', 'buy-tax',
    'sell-deduction',
    'exchange-wage', 'exchange-profit', 'exchange-tax',
    'setting-wage', 'setting-profit', 'setting-tax'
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
            ? 'مبلغ: ' + money(amounts[part]) + ' تومان'
            : 'مبلغ: —';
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

        // مبلغ تومانی درصد
        if (PERCENT_AMOUNT_MAP[id]) {
            const amount = document.createElement('div');
            amount.id = id + '-amount';
            amount.className = 'percent-amount';
            amount.textContent = 'مبلغ: —';
            control.append(amount);
        }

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

/* =========================================
   START APPLICATION
   ========================================= */

setupPercentSliders();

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
