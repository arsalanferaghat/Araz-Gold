'use strict';

/* =========================================
   ARAZ GOLD - Application Core
   Online Gold Price + Offline Manual Mode
   قیمت‌ها از طلاسنج (talasanj.info)
   ========================================= */

const $ = id => document.getElementById(id);

const PRICE_API =
    'https://araz-gold-price.arsalanfaraghat8.workers.dev/';

// فایل قیمت روی خود سایت (پشتیبان در صورت عدم دسترسی به Worker)
const PRICE_FILE = 'prices.json';

// ابتدا Worker زنده بررسی می‌شود و در صورت خطا سراغ فایل محلی می‌رود
const PRICE_SOURCES = [
    { name: 'worker', url: PRICE_API },
    { name: 'local', url: PRICE_FILE }
];

const PRICE_REFRESH_INTERVAL = 60000;
const PRICE_FETCH_TIMEOUT = 12000;
const PRICE_RETRY_DELAY = 10000;
const ONE_HOUR_MS = 60 * 60 * 1000;

const THEME_ICON_MOON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
const THEME_ICON_SUN = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';

const MAX_TWO_DIGIT_PERCENT = 99;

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
    market: 'ag_market',
    theme: 'ag_theme'
};

const money = value =>
    new Intl.NumberFormat('fa-IR', {
        maximumFractionDigits: 0
    }).format(Number(value) || 0);

/* مبالغ در صفحه‌های غیر از داشبورد: سه رقم آخر صفر نمایش داده می‌شود
   (فقط نمایش؛ داده‌های ذخیره‌شده و محاسبات دقیق می‌مانند) */
const moneyRounded = value =>
    money(Math.trunc((Number(value) || 0) / 1000) * 1000);

const decimal = value =>
    new Intl.NumberFormat('fa-IR', {
        maximumFractionDigits: 3
    }).format(Number(value) || 0);

const decimal2 = value =>
    new Intl.NumberFormat('fa-IR', {
        maximumFractionDigits: 2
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

const DEFAULT_PERCENTS = {
    wage: 10,
    profit: 7,
    tax: 10
};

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

let marketData = readStorage(STORAGE.market, null) || {
    extra: null,
    daily: null
};

let lastSyncedPrice = settings.price;
let currentCalculation = null;
let priceRequestRunning = false;
let priceRequestStartedAt = 0;
let priceRequestId = 0;
let priceRetryTimer = null;
let priceTimer = null;
let deferredInstallPrompt = null;
let tsCalcMode = 'gram';

/* =========================================
   THEME (پیش‌فرض حالت روز)
   ========================================= */

let theme = readStorage(STORAGE.theme, 'light') === 'dark'
    ? 'dark'
    : 'light';

function applyTheme(value) {
    theme = value === 'dark' ? 'dark' : 'light';

    document.documentElement.setAttribute('data-theme', theme);

    const button = document.getElementById('theme-toggle');

    if (button) {
        button.innerHTML = theme === 'dark'
            ? THEME_ICON_SUN
            : THEME_ICON_MOON;

        button.title = theme === 'dark'
            ? 'حالت روز'
            : 'حالت شب';

        button.setAttribute(
            'aria-pressed',
            theme === 'dark' ? 'true' : 'false'
        );
    }

    document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', theme === 'light' ? '#ffffff' : '#101112');
}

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

function isSourceTimeWithinOneHour() {
    if (!priceUpdated || !priceFetchedAt) return false;

    const sourceMs = new Date(priceUpdated).getTime();
    const fetchedMs = new Date(priceFetchedAt).getTime();

    if (!Number.isFinite(sourceMs) || !Number.isFinite(fetchedMs)) {
        return false;
    }

    return Math.abs(fetchedMs - sourceMs) < ONE_HOUR_MS;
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

function getNetProfitLoss() {
    if (!trades.length) return 0;
    const currentAsset = Math.max(0, getBalance()) * getGoldPrice();
    return (getTotalSell() + currentAsset) - getTotalBuy();
}

/* =========================================
   CENTRAL GOLD PRICE SYSTEM
   ========================================= */

function getGoldPrice() {
    return num(settings.price);
}

function floorToThousand(value) {
    const n = Number(value) || 0;
    return n > 0 ? Math.floor(n / 1000) * 1000 : n;
}

function getGoldPriceForInputs() {
    const price = getGoldPrice();
    return priceMode === 'online' ? floorToThousand(price) : price;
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
        'buy-price',
        'sell-price',
        'exchange-price',
        'ts-gram18-price'
    ];

    priceFields.forEach(id => {
        const el = $(id);

        if (!el) return;

        const current = num(el.value);

        const isEmpty = !el.value || current <= 0;

        const matchesPrevious =
            oldPrice > 0 &&
            (
                Math.abs(current - oldPrice) < 1 ||
                Math.abs(current - floorToThousand(oldPrice)) < 1
            );

        if (isEmpty || matchesPrevious) {
            el.value = priceMode === 'online'
                ? floorToThousand(newPrice)
                : newPrice;
        }
    });

    updateCalculator();
    updateTalasanjCalc();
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

async function requestPriceFrom(url) {
    const controller = new AbortController();

    const timeoutId = setTimeout(() => {
        controller.abort();
    }, PRICE_FETCH_TIMEOUT);

    try {
        const separator = url.includes('?') ? '&' : '?';

        const response = await fetch(
            url + separator + 't=' + Date.now() + '&r=' + Math.random().toString(36).slice(2),
            {
                method: 'GET',
                cache: 'no-store',
                signal: controller.signal,
                headers: {
                    'Accept': 'application/json',
                    'Cache-Control': 'no-cache'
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

function applyPriceData(data) {
    const incoming = new Date(data.updatedAt).getTime();
    const current = new Date(priceUpdated).getTime();

    const isOlder =
        priceSource === 'Talasanj' &&
        Number.isFinite(incoming) &&
        Number.isFinite(current) &&
        incoming < current;

    if (isOlder) {
        render();

        updatePriceStatus(
            'آخرین نرخ در دسترس دریافت شد',
            'success'
        );

        return false;
    }

    const normalizedExtra = data.extra || (
        data.prices || data.forecast || data.market
            ? {
                prices: data.prices || marketData.extra?.prices || null,
                forecast: data.forecast || marketData.extra?.forecast || null,
                market: data.market || marketData.extra?.market || null
            }
            : null
    );

    if (normalizedExtra || data.daily) {
        marketData = {
            extra: normalizedExtra || marketData.extra,
            daily: data.daily || marketData.daily
        };

        writeStorage(STORAGE.market, marketData);
    }

    priceFetchedAt = new Date().toISOString();

    const oldPrice = settings.price;
    const newPrice = Number(data.gram18);

    settings.price = newPrice;
    lastSyncedPrice = newPrice;

    const newDollar = Number(data.usd);
    if (Number.isFinite(newDollar) && newDollar > 0) {
        settings.dollar = newDollar;
    }

    const newOunce = Number(data.ounce);
    if (Number.isFinite(newOunce) && newOunce > 0) {
        settings.ounce = newOunce;
    }

    const newTether = Number(data.tether);
    if (Number.isFinite(newTether) && newTether > 0) {
        settings.tether = newTether;
    }

    priceUpdated = data.updatedAt || new Date().toISOString();
    priceSource = 'Talasanj';

    savePriceData();
    syncPriceInputs(oldPrice, newPrice);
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

    if (
        priceRequestRunning &&
        Date.now() - priceRequestStartedAt <= PRICE_FETCH_TIMEOUT + 2000
    ) {
        return false;
    }

    const requestId = ++priceRequestId;

    priceRequestRunning = true;
    priceRequestStartedAt = Date.now();

    updatePriceStatus('در حال دریافت قیمت‌ها...', 'loading');

    let received = false;
    let timedOut = false;

    for (const source of PRICE_SOURCES) {
        try {
            const data = await requestPriceFrom(source.url);
            applyPriceData(data);
            received = true;
            break;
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
    }

    if (requestId === priceRequestId) {
        priceRequestRunning = false;
    }

    if (!received) {
        render();

        updatePriceStatus(
            timedOut
                ? 'مهلت دریافت قیمت تمام شد؛ چند ثانیه دیگر دوباره تلاش می‌شود'
                : settings.price > 0
                    ? 'قیمت بروز نیست؛ آخرین قیمت‌های ذخیره‌شده نمایش داده می‌شوند'
                    : 'دریافت قیمت ناموفق بود؛ دوباره تلاش می‌شود',
            'error'
        );

        scheduleRetry();

        return false;
    }

    return true;
}

function refreshPriceNow() {
    if (priceMode !== 'online' || !navigator.onLine) return;
    if (document.visibilityState === 'hidden') return;
    fetchOnlinePrice();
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
                'قیمت بروز نیست؛ آخرین قیمت‌های ذخیره‌شده نمایش داده می‌شوند',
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

    box.innerHTML =
        '<button type="button" id="ag-price-mode" class="mode-btn"></button>';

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
                ? 'قیمت بروز نیست'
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
    const targetPage = page === 'trade' ? 'calculator' : page;

    document.querySelectorAll('.page').forEach(element => {
        element.classList.toggle('show', element.id === targetPage);
    });

    document.querySelectorAll('.nav').forEach(element => {
        element.classList.toggle(
            'active',
            element.dataset.page === targetPage
        );
    });

    document.body.classList.toggle('calc-page-active', targetPage === 'calculator');

    if (targetPage === 'talasanj-calc') {
        syncTalasanjCalcPrice(false);
        updateTalasanjCalc();
    }

    const titles = {
        dashboard: 'داشبورد',
        'talasanj-calc': 'ماشین‌حساب',
        history: 'تاریخچه معاملات',
        calculator: 'محاسبه و معامله',
        portfolio: 'دارایی من',
        settings: 'تنظیمات'
    };

    safeText('page-title', titles[targetPage] || 'Araz Gold');
}

document.querySelectorAll('.nav[data-page]').forEach(button => {
    button.addEventListener('click', () => show(button.dataset.page));
});

document.querySelectorAll('[data-go]').forEach(button => {
    button.addEventListener('click', () => show(button.dataset.go));
});

/* =========================================
   MARKET HELPERS
   ========================================= */

function priceExtra(key) {
    const prices = marketData.extra?.prices;
    if (!prices) return null;
    if (key === 'tether' && !prices.tether && prices.usdt) {
        return prices.usdt;
    }
    return prices[key] || null;
}

function currentValue(key) {
    if (key === 'gram18') return settings.price;
    if (key === 'usd') return settings.dollar;
    if (key === 'ounce') return settings.ounce;
    if (key === 'tether') return settings.tether;

    return num(priceExtra(key)?.price);
}

function changeFor(key, current) {
    const item = priceExtra(key);
    const raw = item?.change_pct ?? item?.vs_usd_pct;

    if (
        raw !== undefined &&
        raw !== null &&
        Number.isFinite(Number(raw))
    ) {
        return Number(raw);
    }

    const now = num(current ?? item?.price);
    const prevClose = num(item?.prev_close);

    if (prevClose > 0 && now > 0) {
        return ((now - prevClose) / prevClose) * 100;
    }

    const prev = num(marketData.daily?.prev?.[key]);

    if (prev > 0 && now > 0) {
        return ((now - prev) / prev) * 100;
    }

    return null;
}

function pctClass(value) {
    if (!Number.isFinite(value)) return 'flat';

    const rounded = Math.round(value * 10) / 10;

    return rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat';
}

function pctLeft(text) {
    return '\u2066٪' + text + '\u2069';
}

function fmtPct(value) {
    const rounded = Math.round(value * 10) / 10;

    const digits = new Intl.NumberFormat('fa-IR', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1
    }).format(Math.abs(rounded));

    return pctLeft(digits + (rounded < 0 ? '−' : ''));
}

function setBadge(id, value) {
    const el = $(id);

    if (!el) return;

    el.className = 'chg-badge ' + pctClass(value);

    el.innerHTML =
        '<em>امروز</em><b>' +
        (Number.isFinite(value) ? fmtPct(value) : '—') +
        '</b>';
}

function badgeHTML(value) {
    return '<span class="chg-badge inline ' + pctClass(value) + '">' +
        '<em>امروز</em><b>' +
        (Number.isFinite(value) ? fmtPct(value) : '—') +
        '</b></span>';
}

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

function renderDashboard() {
    paintRate(
        'gram18',
        'hero-gold-price',
        'gold-badge',
        settings.price,
        settings.price > 0
            ? money(settings.price)
            : 'در انتظار دریافت قیمت'
    );

    const gold = priceExtra('gram18');

    safeText('gold-low', gold?.day_low > 0 ? money(gold.day_low) : '—');
    safeText('gold-high', gold?.day_high > 0 ? money(gold.day_high) : '—');
    safeText('gold-prev', gold?.prev_close > 0 ? money(gold.prev_close) : '—');

    const withinOneHour = isSourceTimeWithinOneHour();
    const isFresh = Boolean(
        navigator.onLine &&
        priceMode === 'online' &&
        settings.price > 0 &&
        withinOneHour
    );

    const heroStatusEl = $('hero-price-status');
    if (heroStatusEl) {
        heroStatusEl.textContent = priceMode === 'manual'
            ? '● حالت ورود دستی قیمت'
            : !navigator.onLine
                ? '● قیمت بروز نیست'
                : '';

        heroStatusEl.style.color = (!navigator.onLine || priceMode === 'manual') ? 'var(--red)' : '';
    }

    const connStatusEl = $('connection-status');
    const connWrapEl = document.querySelector('.connection-status');

    if (connStatusEl) {
        connStatusEl.textContent = (navigator.onLine && settings.price > 0)
            ? '● متصل به اینترنت'
            : '● قیمت بروز نیست';
    }
    if (connWrapEl) {
        connWrapEl.classList.toggle('stale-price', !navigator.onLine || !(settings.price > 0));
        connWrapEl.classList.toggle('offline', !navigator.onLine);
    }

    const updatedEl = $('hero-price-updated');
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

    if (updatedEl) {
        updatedEl.classList.toggle('updated-fresh', isFresh);
        updatedEl.classList.toggle('updated-stale', !isFresh);
    }

    paintRate(
        'ounce',
        'hero-ounce-price',
        'ounce-badge',
        settings.ounce,
        settings.ounce > 0 ? decimal2(settings.ounce) : 'ثبت نشده'
    );

    paintRate(
        'usd',
        'hero-dollar-price',
        'dollar-badge',
        settings.dollar,
        settings.dollar > 0 ? money(settings.dollar) : 'ثبت نشده'
    );

    paintRate(
        'tether',
        'hero-tether-price',
        'tether-badge',
        settings.tether,
        settings.tether > 0 ? money(settings.tether) : 'ثبت نشده'
    );

    const mazaneh = currentValue('mazaneh');

    paintRate(
        'mazaneh',
        'hero-mazaneh-price',
        'mazaneh-badge',
        mazaneh,
        mazaneh > 0 ? money(mazaneh) : 'ثبت نشده'
    );

    const coin = currentValue('coin_full');

    paintRate(
        'coin_full',
        'hero-coin-price',
        'coin-badge',
        coin,
        coin > 0 ? money(coin) : 'ثبت نشده'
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
        const bubble = Number(data.bubble_pct);
        const goldValue = Number(data.gold_value);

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
                            ? pctLeft(decimal2(bubble))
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
                  ' ' + unit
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

function renderSuggestion() {
    const forecast = marketData.extra?.forecast;

    if (!forecast) {
        safeHTML(
            'today-suggestion',
            '<div class="empty">هنوز پیشنهادی دریافت نشده است.</div>'
        );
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
                        ? pctLeft(money(Math.round(pUp * 100)))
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
                <small>نظر مدل طلای آراز</small>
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

function renderMarketExtras() {
    renderCoins();
    renderRateRows();
    renderMarketState();
    renderSuggestion();
}

/* =========================================
   HISTORY & PORTFOLIO & SETTINGS
   ========================================= */

function renderHistoryStats() {
    const balance = getBalance();
    const assetValue = Math.max(0, balance) * getGoldPrice();
    const profitLoss = getNetProfitLoss();

    safeText('gold-balance', decimal(balance) + ' گرم');
    safeText('asset-value', moneyRounded(assetValue) + ' تومان');
    safeText('trade-count', money(trades.length));

    const sign = profitLoss > 0 ? '+' : profitLoss < 0 ? '−' : '';
    safeText('profit', sign + moneyRounded(Math.abs(profitLoss)) + ' تومان');
}

function renderHistory() {
    renderHistoryStats();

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
                    <td>${moneyRounded(t.unit)} تومان</td>
                    <td>${moneyRounded(t.total)} تومان</td>
                    <td>${escapeHtml(t.note || '—')}</td>
                </tr>
            `).join('')
            : '<tr><td colspan="7" class="empty">هنوز معامله‌ای ثبت نشده است.</td></tr>'
    );
}

function renderPortfolio() {
    const balance = getBalance();

    safeText('portfolio-weight', decimal(balance) + ' گرم');

    safeText(
        'portfolio-value',
        moneyRounded(Math.max(0, balance) * getGoldPrice()) + ' تومان'
    );

    safeText('portfolio-buy', moneyRounded(getTotalBuy()) + ' تومان');
    safeText('portfolio-sell', moneyRounded(getTotalSell()) + ' تومان');
}

function setSettingPercent(id, value) {
    const active = document.activeElement;

    if (
        active &&
        (active.id === id || active.id === id + '-range')
    ) {
        return;
    }

    safeValue(id, sanitizeTwoDigits(clampPercent(value, MAX_TWO_DIGIT_PERCENT)) || '0');
}

function renderSettings() {
    safeValue(
        'setting-price',
        (priceMode === 'online'
            ? floorToThousand(settings.price)
            : settings.price) || ''
    );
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

function render() {
    renderDashboard();
    renderHistory();
    renderPortfolio();
    renderSettings();
    refreshPercentSliders();
}

/* =========================================
   TALASANJ CALCULATOR
   ========================================= */

function syncTalasanjCalcPrice(force = false) {
    const input = $('ts-gram18-price');
    if (!input) return;

    const livePrice = getGoldPriceForInputs();
    if (livePrice > 0 && (force || !num(input.value))) {
        input.value = livePrice;
    }
}

function updateTalasanjCalc() {
    const weightInput = num($('ts-weight')?.value);
    const purity = num($('ts-purity')?.value || 750);
    const gram18Price = num($('ts-gram18-price')?.value || getGoldPriceForInputs());
    const wagePct = num($('ts-wage-pct')?.value);
    const profitPct = num($('ts-profit-pct')?.value);
    const taxPct = num($('ts-tax-pct')?.value);

    const effectiveGrams18 = tsCalcMode === 'mesghal'
        ? weightInput * 4.3318
        : weightInput * (purity / 750);

    const rawAmount = effectiveGrams18 * gram18Price;
    const wageAmount = (rawAmount * wagePct) / 100;
    const profitAmount = ((rawAmount + wageAmount) * profitPct) / 100;
    const taxAmount = ((wageAmount + profitAmount) * taxPct) / 100;
    const finalAmount = rawAmount + wageAmount + profitAmount + taxAmount;

    safeText('ts-raw-amount', moneyRounded(rawAmount) + ' تومان');
    safeText('ts-wage-amount', moneyRounded(wageAmount) + ' تومان');
    safeText('ts-profit-amount', moneyRounded(profitAmount) + ' تومان');
    safeText('ts-tax-amount', moneyRounded(taxAmount) + ' تومان');
    safeText('ts-final-amount', moneyRounded(finalAmount) + ' تومان');

    updateTsBudget();
    updateTsSell();
    updateTsAyarTable();
}

const TS_AYAR_ROWS = [
    ['طلای ۲۴ عیار (خالص)', 999 / 750],
    ['طلای ۲۲ عیار', 916 / 750],
    ['طلای ۲۱ عیار', 875 / 750],
    ['طلای ۱۸ عیار', 1],
    ['طلای ۱۷ عیار (آبشده)', 17 / 18]
];

function tsBasePrice() {
    return num($('ts-gram18-price')?.value || getGoldPriceForInputs());
}

function updateTsBudget() {
    const budget = num($('ts-budget')?.value);
    const purity = num($('ts-budget-purity')?.value || 750);
    const wage = num($('ts-wage-pct')?.value) / 100;
    const profit = num($('ts-profit-pct')?.value) / 100;
    const tax = num($('ts-tax-pct')?.value) / 100;
    const pricePerGram = tsBasePrice() * (purity / 750);

    safeText('ts-budget-hint', budget > 0 ? money(budget) + ' تومان' : '');

    if (budget <= 0 || pricePerGram <= 0) {
        ['ts-budget-grams', 'ts-budget-mesghal', 'ts-budget-raw', 'ts-budget-extras']
            .forEach(id => safeText(id, '—'));
        safeText('ts-budget-note', 'مبلغ را وارد کنید تا حساب کنیم.');
        return;
    }

    const factor = (1 + wage) * (1 + profit) +
        tax * (wage + (1 + wage) * profit);

    const rawAmount = budget / factor;
    const grams = rawAmount / pricePerGram;
    const mesghal = rawAmount / tsBasePrice() / 4.3318;

    const purityLabelText = $('ts-budget-purity')
        ?.selectedOptions[0]?.textContent.trim() || 'طلا';

    safeText('ts-budget-grams', decimal(grams) + ' گرم');
    safeText('ts-budget-mesghal', decimal(mesghal) + ' مثقال');
    safeText('ts-budget-raw', moneyRounded(rawAmount) + ' تومان');
    safeText('ts-budget-extras', moneyRounded(budget - rawAmount) + ' تومان');
    safeText(
        'ts-budget-note',
        'با ' + money(budget) + ' تومان حدود ' + decimal(grams) +
        ' گرم ' + purityLabelText + ' می‌توانید بخرید.'
    );
}

function updateTsSell() {
    const weight = num($('ts-sell-weight')?.value);
    const purity = num($('ts-sell-purity')?.value || 750);
    const deductPct = Math.min(100, Math.max(0, num($('ts-sell-deduct')?.value)));
    const pricePerGram = tsBasePrice() * (purity / 750);

    if (weight <= 0 || pricePerGram <= 0) {
        ['ts-sell-value', 'ts-sell-deduct-amount', 'ts-sell-final']
            .forEach(id => safeText(id, '—'));
        safeText('ts-sell-note', 'وزن را وارد کنید تا حساب کنیم.');
        return;
    }

    const value = weight * pricePerGram;
    const deduct = value * deductPct / 100;
    const final = value - deduct;

    safeText('ts-sell-value', moneyRounded(value) + ' تومان');
    safeText('ts-sell-deduct-amount', moneyRounded(deduct) + ' تومان');
    safeText('ts-sell-final', moneyRounded(final) + ' تومان');
    safeText(
        'ts-sell-note',
        'طلای ' + decimal(weight) + ' گرمی شما حدود ' + moneyRounded(final) +
        ' تومان می‌ارزد. اجرت و سود و مالیاتی که موقع خرید داده‌اید برنمی‌گردد.'
    );
}

function updateTsAyarTable() {
    const body = $('ts-ayar-body');
    if (!body) return;

    const base = tsBasePrice();

    body.innerHTML = base > 0
        ? TS_AYAR_ROWS.map(([label, ratio]) =>
            '<tr><td>' + label + '</td><td>' +
            moneyRounded(base * ratio) + ' تومان</td></tr>'
        ).join('')
        : '<tr><td colspan="2" class="empty">ابتدا قیمت پایه را وارد کنید.</td></tr>';
}

document.querySelectorAll('.ts-mode-btn[data-ts-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
        tsCalcMode = btn.dataset.tsMode;

        document.querySelectorAll('.ts-mode-btn').forEach(b => {
            b.classList.toggle('active', b === btn);
        });

        const weightLabel = $('ts-weight-label');
        const purityLabelEl = $('ts-purity-label');

        if (tsCalcMode === 'mesghal') {
            if (weightLabel?.firstChild) weightLabel.firstChild.textContent = 'مقدار (مثقال)';
            if (purityLabelEl) purityLabelEl.style.display = 'none';
        } else {
            if (weightLabel?.firstChild) weightLabel.firstChild.textContent = 'وزن طلا (گرم)';
            if (purityLabelEl) purityLabelEl.style.display = '';
        }

        updateTalasanjCalc();
    });
});

[
    'ts-weight',
    'ts-purity',
    'ts-gram18-price',
    'ts-wage-pct',
    'ts-profit-pct',
    'ts-tax-pct'
].forEach(id => {
    $(id)?.addEventListener('input', updateTalasanjCalc);
});

$('ts-use-live-price')?.addEventListener('click', () => {
    syncTalasanjCalcPrice(true);
    updateTalasanjCalc();
});

$('ts-send-to-trade')?.addEventListener('click', () => {
    const gram18Price = num($('ts-gram18-price')?.value || getGoldPriceForInputs());
    const weightVal = num($('ts-weight')?.value);

    if (weightVal > 0) safeValue('buy-weight', weightVal);
    if (gram18Price > 0) safeValue('buy-price', gram18Price);

    updateCalculator();
    show('calculator');
});

function setTsTab(name) {
    document.querySelectorAll('.ts-tab-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tsTab === name);
    });

    ['budget', 'sell', 'new'].forEach(key => {
        $('ts-tab-' + key)?.classList.toggle('active', key === name);
    });

    $('ts-result-budget')?.classList.toggle('active', name === 'budget');

    const percents = $('ts-percents');
    if (percents) {
        percents.style.display = name === 'sell' ? 'none' : '';
    }

    updateTalasanjCalc();
}

document.querySelectorAll('.ts-tab-btn[data-ts-tab]').forEach(btn => {
    btn.addEventListener('click', () => setTsTab(btn.dataset.tsTab));
});

[
    'ts-budget',
    'ts-budget-purity',
    'ts-sell-weight',
    'ts-sell-purity',
    'ts-sell-deduct'
].forEach(id => {
    $(id)?.addEventListener('input', updateTalasanjCalc);
    $(id)?.addEventListener('change', updateTalasanjCalc);
});

/* =========================================
   GOLD CALCULATIONS & DIRECT TRADE RECORDING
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
            weight,
            unit: purityPrice(price, purity),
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
        weight,
        unit: purityPrice(price, purity),
        amounts: {
            wage: wageAmount,
            profit: profitAmount,
            tax: taxAmount
        },
        details: `
            ارزش طلای خام: ${moneyRounded(raw)} تومان
            اجرت: ${moneyRounded(wageAmount)} تومان
            سود فروشنده: ${moneyRounded(profitAmount)} تومان
            مالیات: ${moneyRounded(taxAmount)} تومان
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
            weight,
            unit: purityPrice(price, purity),
            amounts: null,
            details: 'لطفاً وزن، عیار و قیمت را وارد کنید.'
        };
    }

    const raw = rawGoldValue(weight, purity, price);
    const deductionAmount = percentAmount(raw, deduction);
    const total = raw - deductionAmount - extra;

    return {
        total,
        weight,
        unit: purityPrice(price, purity),
        amounts: {
            deduction: deductionAmount
        },
        details: `
            ارزش طلای خام: ${moneyRounded(raw)} تومان
            کسورات: ${moneyRounded(deductionAmount)} تومان
            هزینه اضافی: ${money(extra)} تومان
            مبلغ نهایی فروش: ${moneyRounded(total)} تومان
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
            weight: 0,
            unit: purityPrice(price, newPurity),
            amounts: null,
            details: 'لطفاً اطلاعات طلای قدیمی و جدید را کامل وارد کنید.'
        };
    }

    const oldValue = rawGoldValue(oldWeight, oldPurity, price);
    const newValue = rawGoldValue(newWeight, newPurity, price);

    const wageAmount = percentAmount(newValue, wage);
    const profitAmount = percentAmount(newValue + wageAmount, profit);
    const taxAmount = percentAmount(wageAmount + profitAmount, tax);

    const newTotal = newValue + wageAmount + profitAmount + taxAmount + extra;
    const difference = newTotal - oldValue;

    const oldEq18 = oldWeight * (oldPurity / 750);
    const newEq18 = newWeight * (newPurity / 750);
    const netWeightChange = newEq18 - oldEq18;

    return {
        total: difference,
        weight: Math.abs(netWeightChange),
        netWeightChange,
        unit: price,
        amounts: {
            wage: wageAmount,
            profit: profitAmount,
            tax: taxAmount
        },
        details: `
            ارزش طلای قدیمی: ${moneyRounded(oldValue)} تومان
            ارزش طلای جدید: ${moneyRounded(newValue)} تومان
            اجرت: ${moneyRounded(wageAmount)} تومان
            سود فروشنده: ${moneyRounded(profitAmount)} تومان
            مالیات: ${moneyRounded(taxAmount)} تومان
            هزینه اضافی: ${money(extra)} تومان
            مبلغ نهایی تعویض: ${moneyRounded(difference)} تومان
        `
    };
}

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

function purityLabel(id) {
    return $(id)?.selectedOptions?.[0]?.textContent?.trim() || '';
}

function updateFoldSummaries() {
    const buyExtra = num($('buy-extra')?.value);
    const sellExtra = num($('sell-extra')?.value);
    const exchangeExtra = num($('exchange-extra')?.value);

    safeText(
        'buy-fold-summary',
        decimal(num($('buy-weight')?.value)) + ' گرم • ' +
        purityLabel('buy-purity') + ' • هر گرم ' +
        money(num($('buy-price')?.value)) +
        (buyExtra > 0 ? ' • هزینه اضافی ' + money(buyExtra) : '')
    );

    safeText(
        'sell-fold-summary',
        decimal(num($('sell-weight')?.value)) + ' گرم • ' +
        purityLabel('sell-purity') + ' • هر گرم ' +
        money(num($('sell-price')?.value)) +
        (sellExtra > 0 ? ' • کسر هزینه ' + money(sellExtra) : '')
    );

    safeText(
        'exchange-fold-summary',
        'قدیمی: ' + decimal(num($('old-weight')?.value)) + ' گرم ' +
        purityLabel('old-purity') + ' • جدید: ' +
        decimal(num($('new-weight')?.value)) + ' گرم ' +
        purityLabel('new-purity') + ' • هر گرم ' +
        money(num($('exchange-price')?.value)) +
        (exchangeExtra > 0 ? ' • هزینه ' + money(exchangeExtra) : '')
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

    safeText('calc-sticky-title', titles[type]);
    safeText('calc-sticky-amount', moneyRounded(result.total) + ' تومان');

    renderCalculationDetails(result.details);
    updateFoldSummaries();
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

$('record-calc-trade')?.addEventListener('click', () => {
    const active = document.querySelector('.calc-tab.active');
    const mode = active?.dataset.calc || 'buy';

    let tradeType = mode;
    let weight = 0;
    let unit = 0;
    let total = 0;
    let purityVal = '750';
    let noteText = $('calc-trade-note')?.value.trim() || '';

    if (mode === 'buy') {
        const res = calculateBuy();
        weight = res.weight;
        unit = res.unit;
        total = res.total;
        purityVal = $('buy-purity')?.value || '750';
    } else if (mode === 'sell') {
        const res = calculateSell();
        weight = res.weight;
        unit = res.unit;
        total = Math.max(0, res.total);
        purityVal = $('sell-purity')?.value || '750';
        if (weight > getBalance()) {
            return notify('موجودی ثبت‌شده برای این فروش کافی نیست.');
        }
    } else if (mode === 'exchange') {
        const res = calculateExchange();
        if (!res.netWeightChange || Math.abs(res.netWeightChange) <= 0) {
            return notify('وزن طلای قدیمی و جدید را به‌درستی وارد کنید.');
        }
        tradeType = res.netWeightChange >= 0 ? 'buy' : 'sell';
        weight = Math.abs(res.netWeightChange);
        unit = res.unit;
        total = Math.abs(res.total);
        purityVal = $('new-purity')?.value || '750';
        if (tradeType === 'sell' && weight > getBalance()) {
            return notify('موجودی ثبت‌شده برای این تعویض کافی نیست.');
        }
        noteText = noteText
            ? 'تعویض طلا • ' + noteText
            : 'تعویض طلا (' + decimal(num($('old-weight')?.value)) + ' گرم ← ' + decimal(num($('new-weight')?.value)) + ' گرم)';
    }

    if (weight <= 0 || unit <= 0) {
        return notify('ابتدا وزن، عیار و قیمت معتبر وارد کنید.');
    }

    trades.push({
        id: crypto.randomUUID
            ? crypto.randomUUID()
            : String(Date.now()),
        date: formatDate(),
        type: tradeType,
        market: $('calc-trade-market')?.value || 'iran',
        kind: purityVal,
        weight,
        unit,
        fee: 0,
        total,
        note: noteText
    });

    saveAll();
    safeValue('calc-trade-note', '');
    show('history');
    notify('معامله در تاریخچه ثبت شد.');
});

function updateSellerComparison() {
    const sellerAmount = num($('seller-amount')?.value);

    const box = $('seller-difference')?.closest('.seller-diff');

    if (box) box.classList.remove('bad', 'good');

    if (sellerAmount <= 0 || !currentCalculation) {
        safeText('seller-difference', '—');
        safeText('seller-comparison', 'مبلغ طلافروش را وارد کنید.');
        return;
    }

    const difference = sellerAmount - currentCalculation.total;

    safeText(
        'seller-difference',
        moneyRounded(Math.abs(difference)) + ' تومان'
    );

    let message;

    if (difference > 0) {
        message = 'مبلغ طلافروش بیشتر از محاسبه برنامه است.';
        if (box) box.classList.add('bad');
    } else if (difference < 0) {
        message = 'مبلغ طلافروش کمتر از محاسبه برنامه است.';
        if (box) box.classList.add('good');
    } else {
        message = 'مبلغ اعلامی با محاسبه برنامه برابر است.';
    }

    safeText('seller-comparison', message);
}

$('seller-amount')?.addEventListener('input', updateSellerComparison);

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
   SETTINGS, BACKUP & CONNECTION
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

$('clear-trades')?.addEventListener('click', () => {
    if (confirm('تمام معاملات این دستگاه پاک شوند؟')) {
        trades = [];
        saveAll();
        notify('تاریخچه معاملات پاک شد.');
    }
});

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

function updateConnection() {
    const online = navigator.onLine;
    const hasPrice = settings.price > 0;

    safeText(
        'offline-status',
        online ? '● متصل به اینترنت' : '● قیمت بروز نیست'
    );

    const statusText = $('connection-status');
    const statusWrap = document.querySelector('.connection-status');

    if (statusText) {
        statusText.textContent = (online && hasPrice)
            ? '● متصل به اینترنت'
            : '● قیمت بروز نیست';
    }

    if (statusWrap) {
        statusWrap.classList.toggle('stale-price', !online || !hasPrice);
        statusWrap.classList.toggle('offline', !online);
    }

    if (!online) {
        updatePriceStatus(
            hasPrice
                ? 'قیمت بروز نیست'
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

document.addEventListener('visibilitychange', refreshPriceNow);
window.addEventListener('focus', refreshPriceNow);
window.addEventListener('pageshow', refreshPriceNow);

/* =========================================
   PWA SERVICE WORKER & INSTALL BUTTON
   ========================================= */

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js')
            .catch(error => {
                console.warn('Service Worker:', error);
            });
    });
}

window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstallPrompt = event;

    const fab = $('pwa-install-btn');
    if (fab) fab.style.display = 'inline-flex';
});

$('pwa-install-btn')?.addEventListener('click', async () => {
    if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        return;
    }

    notify('برای نصب برنامه روی صفحه گوشی، از منوی مرورگر گزینه "Add to Home Screen" را بزنید.');
});

/* =========================================
   PERCENT CONTROLS
   ========================================= */

const PERCENT_FIELDS = [
    'setting-wage', 'setting-profit', 'setting-tax'
];

const CALC_PERCENT_FIELDS = [
    'buy-wage', 'buy-profit', 'buy-tax',
    'sell-deduction',
    'exchange-wage', 'exchange-profit', 'exchange-tax'
];

const PERCENT_AMOUNT_MAP = {
    'buy-wage': ['buy', 'wage'],
    'buy-profit': ['buy', 'profit'],
    'buy-tax': ['buy', 'tax'],
    'sell-deduction': ['sell', 'deduction'],
    'exchange-wage': ['exchange', 'wage'],
    'exchange-profit': ['exchange', 'profit'],
    'exchange-tax': ['exchange', 'tax']
};

const PERCENT_DEFAULT_TARGETS = {
    wage: ['buy-wage', 'exchange-wage'],
    profit: ['buy-profit', 'exchange-profit'],
    tax: ['buy-tax', 'exchange-tax']
};

const PERCENT_SLIDER_MAX = 20;
const PERCENT_MANUAL_MAX = 99;
const PERCENT_STEP = 1;
const PERCENT_BUTTON_STEP = 1;

function clampPercent(value, max) {
    return Math.min(max, Math.max(0, num(value)));
}

function sanitizeTwoDigits(raw) {
    const digitsOnly = String(raw ?? '').replace(/[^0-9]/g, '');
    const limited = digitsOnly.slice(0, 2);
    return limited === '' ? '' : String(Math.min(MAX_TWO_DIGIT_PERCENT, Number(limited)));
}

function attachSelectOnFocus(input) {
    const selectAll = () => {
        requestAnimationFrame(() => input.select());
    };
    input.addEventListener('focus', selectAll);
    input.addEventListener('click', selectAll);
}

function createCircleStepButton(symbol, ariaLabel, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'step circle-step';
    btn.textContent = symbol;
    btn.setAttribute('aria-label', ariaLabel);
    btn.addEventListener('click', onClick);
    return btn;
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
            ? 'مبلغ: ' + moneyRounded(amounts[part]) + ' تومان'
            : 'مبلغ: —';
    });
}

function applyDefaultPercents() {
    Object.keys(PERCENT_DEFAULT_TARGETS).forEach(key => {
        PERCENT_DEFAULT_TARGETS[key].forEach(id => {
            const el = $(id);

            if (!el) return;

            el.value = sanitizeTwoDigits(
                clampPercent(settings[key], PERCENT_MANUAL_MAX)
            ) || '0';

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

        input.type = 'text';
        input.inputMode = 'numeric';
        input.maxLength = 2;
        input.classList.add('percent-two-digit-input');
        input.value = sanitizeTwoDigits(
            clampPercent(input.value, PERCENT_MANUAL_MAX)
        );
        attachSelectOnFocus(input);

        const slider = document.createElement('input');
        slider.type = 'range';
        slider.id = id + '-range';
        slider.className = 'percent-range';
        slider.min = 0;
        slider.max = PERCENT_SLIDER_MAX;
        slider.step = PERCENT_STEP;
        slider.value = clampPercent(input.value, PERCENT_SLIDER_MAX);

        const minus = createCircleStepButton('−', 'کاهش درصد', () => {
            const next = Math.round((num(input.value) - PERCENT_BUTTON_STEP) * 10) / 10;
            input.value = sanitizeTwoDigits(clampPercent(next, PERCENT_MANUAL_MAX)) || '0';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });

        const plus = createCircleStepButton('+', 'افزایش درصد', () => {
            const next = Math.round((num(input.value) + PERCENT_BUTTON_STEP) * 10) / 10;
            input.value = sanitizeTwoDigits(clampPercent(next, PERCENT_MANUAL_MAX)) || '0';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });

        const control = document.createElement('div');
        control.className = 'percent-control circle-percent-control';

        const row = document.createElement('div');
        row.className = 'percent-row circle-percent-row';

        const box = document.createElement('div');
        box.className = 'percent-number circle-percent-badge';

        const sign = document.createElement('span');
        sign.textContent = '٪';

        input.replaceWith(control);

        box.append(input, sign);
        row.append(minus, box, plus, slider);
        control.append(row);

        slider.addEventListener('input', () => {
            input.value = sanitizeTwoDigits(slider.value) || '0';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });

        input.addEventListener('input', () => {
            const cleaned = sanitizeTwoDigits(input.value);
            if (input.value !== cleaned) {
                input.value = cleaned;
            }
            syncPercentSlider(id);
        });

        input.addEventListener('blur', () => {
            if (input.value === '') {
                input.value = '0';
            }
            syncPercentSlider(id);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    });
}

function setupPercentSteppers() {
    const allPercentInputs = [
        ...CALC_PERCENT_FIELDS,
        'ts-wage-pct',
        'ts-profit-pct',
        'ts-tax-pct'
    ];

    allPercentInputs.forEach(id => {
        const input = $(id);

        if (!input || input.dataset.percentReady) return;

        input.dataset.percentReady = '1';

        const title = input.parentElement
            ?.querySelector('.tile-title')
            ?.textContent
            ?.trim();

        if (title) input.setAttribute('aria-label', title);

        input.type = 'text';
        input.inputMode = 'numeric';
        input.maxLength = 2;
        input.classList.add('percent-two-digit-input');
        input.value = sanitizeTwoDigits(
            clampPercent(input.value, PERCENT_MANUAL_MAX)
        );
        attachSelectOnFocus(input);

        const control = document.createElement('div');
        control.className = 'percent-control circle-percent-control';

        const stepper = document.createElement('div');
        stepper.className = 'stepper circle-stepper';

        const box = document.createElement('div');
        box.className = 'percent-number circle-percent-badge';

        const sign = document.createElement('span');
        sign.textContent = '٪';

        const nudge = delta => {
            const current = num(input.value);
            const next = Math.round((current + delta) * 10) / 10;
            const clamped = clampPercent(next, PERCENT_MANUAL_MAX);
            input.value = sanitizeTwoDigits(clamped) || '0';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        };

        const minus = createCircleStepButton('−', 'کاهش درصد', () => nudge(-PERCENT_BUTTON_STEP));
        const plus = createCircleStepButton('+', 'افزایش درصد', () => nudge(PERCENT_BUTTON_STEP));

        input.replaceWith(control);

        box.append(input, sign);
        const stepRow = document.createElement('div');
        stepRow.className = 'step-row circle-step-row';
        stepRow.append(minus, plus);

        stepper.append(box, stepRow);
        control.append(stepper);

        if (PERCENT_AMOUNT_MAP[id]) {
            const amount = document.createElement('div');
            amount.id = id + '-amount';
            amount.className = 'percent-amount';
            amount.textContent = 'مبلغ: —';
            control.append(amount);
        }

        const triggerCalcs = () => {
            updateCalculator();
            if (typeof updateTalasanjCalc === 'function') {
                updateTalasanjCalc();
            }
        };

        input.addEventListener('input', () => {
            const cleaned = sanitizeTwoDigits(input.value);
            if (input.value !== cleaned) {
                input.value = cleaned;
            }
            triggerCalcs();
        });

        input.addEventListener('blur', () => {
            if (input.value === '') {
                input.value = '0';
                triggerCalcs();
            }
        });
    });
}

/* =========================================
   START APPLICATION
   ========================================= */

applyTheme(theme);

$('theme-toggle')?.addEventListener('click', () => {
    applyTheme(theme === 'dark' ? 'light' : 'dark');
    writeStorage(STORAGE.theme, theme);
});

setupPercentSliders();
setupPercentSteppers();
applyDefaultPercents();
createPriceControls();

render();

updateCalculator();
syncTalasanjCalcPrice(true);
updateTalasanjCalc();
updateConnection();

show('dashboard');

syncPriceInputs(0, settings.price);
startPriceUpdates();
