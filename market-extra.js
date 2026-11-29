
'use strict';

/* =========================================
   ARAZ GOLD - MARKET EXTENSION
   Daily Changes + Coins + Bubble + Forecast
   ========================================= */

(function () {

    const STORAGE_KEY = 'ag_market_extra_v1';

    const $ = id => document.getElementById(id);

    const money = value =>
        new Intl.NumberFormat('fa-IR', {
            maximumFractionDigits: 0
        }).format(Number(value) || 0);

    const decimal = value =>
        new Intl.NumberFormat('fa-IR', {
            maximumFractionDigits: 2
        }).format(Number(value) || 0);

    const safe = value =>
        String(value ?? '').replace(/[&<>"']/g, char => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[char]);

    function readMarketData() {
        try {
            return JSON.parse(
                localStorage.getItem(STORAGE_KEY)
            ) || {};
        } catch {
            return {};
        }
    }

    function saveMarketData(data) {
        try {
            localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify(data)
            );
        } catch (error) {
            console.warn('Market storage:', error);
        }
    }

    let marketData = readMarketData();

    // =====================================
    // STYLES
    // =====================================

    function addStyles() {
        if ($('ag-market-styles')) return;

        const style = document.createElement('style');
        style.id = 'ag-market-styles';

        style.textContent = `
            .ag-market-section {
                margin: 15px 0 20px;
            }

            .ag-market-heading {
                display:flex;
                align-items:center;
                justify-content:space-between;
                gap:10px;
                margin: 18px 0 12px;
            }

            .ag-market-heading h3 {
                margin:0;
                color:#f0cf83;
                font-size:16px;
            }

            .ag-market-grid {
                display:grid;
                grid-template-columns:repeat(3,minmax(0,1fr));
                gap:12px;
            }

            .ag-market-card {
                background:#191b1d;
                border:1px solid #303438;
                border-radius:14px;
                padding:16px;
                min-width:0;
                overflow:hidden;
            }

            .ag-market-card.gold-border {
                border-color:#80683c;
            }

            .ag-market-card-title {
                color:#aaa;
                font-size:12px;
                margin-bottom:10px;
            }

            .ag-market-card-price {
                color:#f0cf83;
                font-size:clamp(17px,2vw,23px);
                font-weight:800;
                overflow-wrap:anywhere;
                direction:rtl;
            }

            .ag-market-card-info {
                color:#999;
                font-size:11px;
                margin-top:8px;
                line-height:1.8;
            }

            .ag-change {
                display:inline-flex;
                align-items:center;
                gap:4px;
                font-size:12px;
                font-weight:700;
                margin-top:8px;
                direction:ltr;
            }

            .ag-positive {
                color:#63c59a !important;
            }

            .ag-negative {
                color:#e17b75 !important;
            }

            .ag-neutral {
                color:#a5a6a4 !important;
            }

            .ag-bubble {
                display:inline-block;
                padding:4px 8px;
                border-radius:7px;
                background:#30291d;
                color:#e6c16d;
                font-size:11px;
                margin-top:8px;
            }

            .ag-forecast {
                background:linear-gradient(120deg,#292316,#191b1d 75%);
                border:1px solid #66512e;
                border-radius:15px;
                padding:18px;
                margin-top:16px;
            }

            .ag-forecast-top {
                display:flex;
                align-items:center;
                justify-content:space-between;
                gap:10px;
                flex-wrap:wrap;
            }

            .ag-forecast-top h3 {
                margin:0;
                color:#f0cf83;
                font-size:16px;
            }

            .ag-forecast-label {
                padding:5px 12px;
                border-radius:20px;
                background:#3b301e;
                color:#f0cf83;
                font-size:12px;
            }

            .ag-forecast-verdict {
                color:#e6d6b6;
                line-height:2;
                font-size:13px;
                margin:14px 0;
            }

            .ag-forecast-grid {
                display:grid;
                grid-template-columns:repeat(2,minmax(0,1fr));
                gap:12px;
            }

            .ag-forecast-item {
                background:#17191a;
                border:1px solid #383329;
                padding:13px;
                border-radius:10px;
            }

            .ag-forecast-item small {
                display:block;
                color:#aaa;
                margin-bottom:8px;
            }

            .ag-forecast-item strong {
                color:#f0cf83;
                font-size:19px;
            }

            .ag-forecast-item p {
                color:#aaa;
                font-size:11px;
                line-height:1.8;
                margin:7px 0 0;
            }

            .ag-forecast-disclaimer {
                color:#999;
                font-size:10px;
                line-height:1.9;
                margin-top:13px;
            }

            .ag-market-error {
                color:#aaa;
                font-size:12px;
                padding:12px;
                background:#202326;
                border-radius:9px;
            }

            .ag-market-update {
                color:#999;
                font-size:10px;
                margin-top:10px;
            }

            .ag-price-change {
                display:block;
                min-height:20px;
            }

            @media(max-width:900px) {
                .ag-market-grid {
                    grid-template-columns:repeat(2,minmax(0,1fr));
                }
            }

            @media(max-width:500px) {
                .ag-market-grid {
                    grid-template-columns:repeat(2,minmax(0,1fr));
                    gap:8px;
                }

                .ag-market-card {
                    padding:12px 10px;
                }

                .ag-market-card-title {
                    font-size:11px;
                }

                .ag-market-card-price {
                    font-size:17px;
                }

                .ag-forecast {
                    padding:13px;
                }

                .ag-forecast-grid {
                    grid-template-columns:1fr 1fr;
                    gap:8px;
                }

                .ag-forecast-item {
                    padding:10px;
                }

                .ag-forecast-item strong {
                    font-size:16px;
                }
            }
        `;

        document.head.appendChild(style);
    }

    // =====================================
    // CREATE DASHBOARD SECTION
    // =====================================

    function createMarketSection() {
        if ($('ag-market-section')) return;

        const hero = document.querySelector('.hero-prices');

        if (!hero) return;

        const section = document.createElement('div');

        section.id = 'ag-market-section';
        section.className = 'ag-market-section';

        section.innerHTML = `
            <div class="ag-market-heading">
                <h3>قیمت سکه و مظنه بازار</h3>
                <span class="tag">بازار ایران</span>
            </div>

            <div class="ag-market-grid">

                <div class="ag-market-card gold-border">
                    <div class="ag-market-card-title">مظنه طلا</div>
                    <div class="ag-market-card-price" id="ag-mazaneh">
                        در انتظار دریافت
                    </div>
                    <div class="ag-market-card-info">
                        قیمت هر مثقال
                    </div>
                </div>

                <div class="ag-market-card gold-border">
                    <div class="ag-market-card-title">سکه تمام امامی</div>
                    <div class="ag-market-card-price" id="ag-coin-full">
                        در انتظار دریافت
                    </div>
                    <div class="ag-market-card-info" id="ag-coin-full-bubble">
                        حباب: —
                    </div>
                </div>

                <div class="ag-market-card">
                    <div class="ag-market-card-title">نیم سکه</div>
                    <div class="ag-market-card-price" id="ag-coin-half">
                        در انتظار دریافت
                    </div>
                    <div class="ag-market-card-info" id="ag-coin-half-bubble">
                        حباب: —
                    </div>
                </div>

                <div class="ag-market-card">
                    <div class="ag-market-card-title">ربع سکه</div>
                    <div class="ag-market-card-price" id="ag-coin-quarter">
                        در انتظار دریافت
                    </div>
                    <div class="ag-market-card-info" id="ag-coin-quarter-bubble">
                        حباب: —
                    </div>
                </div>

            </div>

            <div class="ag-market-heading">
                <h3>پیشنهاد امروز طلاسنج</h3>
                <span class="tag">تحلیل آماری</span>
            </div>

            <div class="ag-forecast" id="ag-forecast">
                <div class="ag-forecast-top">
                    <h3>پیشنهاد معاملاتی</h3>
                    <span class="ag-forecast-label">در انتظار دریافت</span>
                </div>
                <p class="ag-forecast-verdict">
                    اطلاعات پیشنهاد امروز هنوز دریافت نشده است.
                </p>
            </div>

            <div class="ag-market-update" id="ag-market-updated"></div>
        `;

        hero.insertAdjacentElement('afterend', section);
    }

    // =====================================
    // DAILY PRICE CHANGE
    // =====================================

    function changeHTML(value) {
        const change = Number(value);

        if (!Number.isFinite(change)) {
            return '';
        }

        const positive = change > 0;
        const negative = change < 0;

        const className = positive
            ? 'ag-positive'
            : negative
                ? 'ag-negative'
                : 'ag-neutral';

        const sign = positive ? '+' : '';

        const arrow = positive
            ? '▲'
            : negative
                ? '▼'
                : '●';

        return `
            <span class="ag-change ${className}">
                ${arrow} ${sign}${decimal(change)}٪
            </span>
        `;
    }

    function addPriceChanges() {
        const prices = marketData.prices || {};

        const mapping = [
            ['hero-gold-price', 'gram18'],
            ['hero-ounce-price', 'ounce'],
            ['hero-dollar-price', 'usd']
        ];

        mapping.forEach(([id, key]) => {
            const priceElement = $(id);

            if (!priceElement) return;

            const card = priceElement.closest('.hero-price');

            if (!card) return;

            let target = card.querySelector('.ag-price-change');

            if (!target) {
                target = document.createElement('div');
                target.className = 'ag-price-change';

                priceElement.insertAdjacentElement(
                    'afterend',
                    target
                );
            }

            const item = prices[key];

            target.innerHTML = item
                ? changeHTML(item.change_pct)
                : '';
        });
    }

    // =====================================
    // COINS
    // =====================================

    function renderCoins() {
        const prices = marketData.prices || {};

        const items = [
            {
                key: 'mazaneh',
                priceId: 'ag-mazaneh'
            },
            {
                key: 'coin_full',
                priceId: 'ag-coin-full',
                bubbleId: 'ag-coin-full-bubble'
            },
            {
                key: 'coin_half',
                priceId: 'ag-coin-half',
                bubbleId: 'ag-coin-half-bubble'
            },
            {
                key: 'coin_quarter',
                priceId: 'ag-coin-quarter',
                bubbleId: 'ag-coin-quarter-bubble'
            }
        ];

        items.forEach(item => {
            const data = prices[item.key];

            if (!data) return;

            const price = Number(data.price);

            if (Number.isFinite(price) && price > 0) {
                const el = $(item.priceId);

                if (el) {
                    el.textContent = money(price) + ' تومان';
                }
            }

            if (item.bubbleId) {
                const bubbleEl = $(item.bubbleId);

                if (bubbleEl) {
                    const bubble = Number(data.bubble_pct);

                    bubbleEl.textContent =
                        Number.isFinite(bubble)
                            ? 'درصد حباب: ' + decimal(bubble) + '٪'
                            : 'درصد حباب: ثبت نشده';
                }
            }
        });
    }

    // =====================================
    // FORECAST
    // =====================================

    function getForecastRange(item) {
        if (!item) return 'ثبت نشده';

        const range = item.likely || item.range80;

        if (
            !Array.isArray(range) ||
            range.length < 2
        ) {
            return 'ثبت نشده';
        }

        return money(range[0]) +
            ' تا ' +
            money(range[1]) +
            ' تومان';
    }

    function renderForecast() {
        const container = $('ag-forecast');

        if (!container) return;

        const forecast = marketData.forecast;

        if (!forecast) {
            container.innerHTML = `
                <div class="ag-forecast-top">
                    <h3>پیشنهاد معاملاتی</h3>
                    <span class="ag-forecast-label">
                        در انتظار دریافت
                    </span>
                </div>
                <p class="ag-forecast-verdict">
                    اطلاعات پیش‌بینی در حال حاضر در دسترس نیست.
                </p>
            `;

            return;
        }

        const call =
            forecast.call_fa ||
            forecast.advice_fa ||
            'نامشخص';

        const verdict =
            forecast.verdict_fa ||
            forecast.advice_fa ||
            'تحلیل امروز دریافت شد.';

        const horizons = forecast.horizons || {};

        const oneDay = horizons['1d'];
        const fiveDay = horizons['5d'] || horizons['3d'];

        const p1 = Number(oneDay?.p_up);
        const p5 = Number(fiveDay?.p_up);

        function probability(value) {
            return Number.isFinite(value)
                ? decimal(value * 100) + '٪'
                : 'ثبت نشده';
        }

        container.innerHTML = `
            <div class="ag-forecast-top">
                <h3>پیشنهاد امروز: ${safe(call)}</h3>
                <span class="ag-forecast-label">
                    ${safe(forecast.symbol || 'طلای ۱۸ عیار')}
                </span>
            </div>

            <p class="ag-forecast-verdict">
                ${safe(verdict)}
            </p>

            <div class="ag-forecast-grid">

                <div class="ag-forecast-item">
                    <small>چشم‌انداز یک روزه</small>
                    <strong>${probability(p1)}</strong>
                    <p>
                        احتمال افزایش قیمت
                    </p>
                    <p>
                        بازه احتمالی:
                        ${safe(getForecastRange(oneDay))}
                    </p>
                </div>

                <div class="ag-forecast-item">
                    <small>چشم‌انداز پنج روزه</small>
                    <strong>${probability(p5)}</strong>
                    <p>
                        احتمال افزایش قیمت
                    </p>
                    <p>
                        بازه احتمالی:
                        ${safe(getForecastRange(fiveDay))}
                    </p>
                </div>

            </div>

            <div class="ag-forecast-disclaimer">
                ${safe(
                    forecast.disclaimer_fa ||
                    'این اطلاعات تحلیل آماری است و تضمینی برای آینده قیمت نیست.'
                )}
            </div>
        `;
    }

    // =====================================
    // MARKET STATUS
    // =====================================

    function renderMarketStatus() {
        const target = $('ag-market-updated');

        if (!target) return;

        const updated = marketData.updatedAt;

        target.textContent = updated
            ? 'زمان آخرین نرخ طلاسنج: ' +
              new Date(updated).toLocaleString('fa-IR')
            : 'اطلاعات بازار از آخرین دریافت ذخیره‌شده نمایش داده می‌شود.';
    }

    // =====================================
    // MAIN RENDER
    // =====================================

    function renderExtra() {
        addStyles();
        createMarketSection();
        addPriceChanges();
        renderCoins();
        renderForecast();
        renderMarketStatus();
    }

    // =====================================
    // CONNECT TO ORIGINAL APP
    // =====================================

    const originalApplyPriceData = window.applyPriceData;

    if (typeof originalApplyPriceData === 'function') {
        window.applyPriceData = function (data) {
            const result = originalApplyPriceData(data);

            if (data && data.prices) {
                const incoming = new Date(
                    data.updatedAt
                ).getTime();

                const current = new Date(
                    marketData.updatedAt
                ).getTime();

                if (
                    !Number.isFinite(current) ||
                    !Number.isFinite(incoming) ||
                    incoming >= current
                ) {
                    marketData = {
                        prices: data.prices || {},
                        forecast: data.forecast || null,
                        market: data.market || null,
                        updatedAt: data.updatedAt || null,
                        sections: data.sections || {}
                    };

                    saveMarketData(marketData);
                }
            }

            renderExtra();

            return result;
        };
    }

    // =====================================
    // WRAP ORIGINAL DASHBOARD
    // =====================================

    const originalDashboard = window.renderDashboard;

    if (typeof originalDashboard === 'function') {
        window.renderDashboard = function () {
            originalDashboard();
            renderExtra();
        };
    }

    // =====================================
    // START
    // =====================================

    if (document.readyState === 'loading') {
        document.addEventListener(
            'DOMContentLoaded',
            renderExtra
        );
    } else {
        renderExtra();
    }

    window.addEventListener('online', renderExtra);

})();
