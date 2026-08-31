// ==UserScript==
// @name         Torn - MoneyMajor Alerts
// @namespace    MoneyMajor
// @version      3.0.0
// @description  Configurable cash alert + Bits 'n' Bobs beer stock radar.
// @match        https://www.torn.com/*
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    const STORAGE_KEY = 'moneyMajorAlertsV3';
    const LEGACY_KEY = 'moneyMajorCashAlertSettingsV2';

    const CASH_BORDER_ID = 'mma-cash-border';
    const BEER_BANNER_ID = 'mma-beer-banner';
    const ALERT_STYLE_ID = 'mma-alert-style';
    const SETTINGS_STYLE_ID = 'mma-settings-style';
    const PANEL_ID = 'mma-settings';
    const TAB_ID = 'mma-settings-tab';

    const BITS_URL =
        'https://www.torn.com/shops.php?step=bitsnbobs';

    const CITYSHOPS_API =
        'https://api.torn.com/torn/?selections=cityshops';

    const DEFAULTS = {
        // =====================================================
        // CASH ALERT
        // =====================================================

        cashEnabled: true,
        cashThreshold: 50000,

        cashColor: '#00ff3c',
        cashBorderWidth: 8,
        cashBorderStyle: 'solid',
        cashBorderRadius: 0,

        cashFlash: true,
        cashFlashSpeed: 0.8,
        cashDimOpacity: 0.25,
        cashGlow: 35,

        cashSound: false,
        cashSoundVolume: 0.55,

        // =====================================================
        // BEER RADAR
        // =====================================================

        beerEnabled: false,

        beerApiKey: '',

        beerIntervalSec: 30,

        // Main alert for your third monitor.
        beerOnPageAlert: true,

        // Optional extras.
        beerSound: true,
        beerTabFlash: false,
        beerDesktopNotification: false
    };


    let cfg = loadSettings();


    // =========================================================
    // RUNTIME STATE
    // =========================================================

    let lastCashAbove = null;

    let beerTimer = null;
    let beerRequestInFlight = false;

    let lastBeerStock = null;

    let beerBannerDismissedForCurrentStock = false;

    let beerLastCheckedAt = null;

    let beerStatusText = 'Disabled';
    let beerStatusType = 'neutral';


    let originalTitle = document.title;

    let titleFlashTimer = null;
    let titleFlashFlip = false;


    let audioContext = null;
    let audioUnlocked = false;

    let pendingCashSound = false;
    let pendingBeerSound = false;


    let savedMessageTimer = null;

    let cashTestUntil = 0;


    // =========================================================
    // GENERAL HELPERS
    // =========================================================

    function clamp(value, min, max) {
        return Math.min(
            max,
            Math.max(min, value)
        );
    }


    function numberOr(value, fallback) {

        const n = Number(value);

        return Number.isFinite(n)
            ? n
            : fallback;
    }


    function money(value) {

        return '$' +
            Math.round(
                Number(value) || 0
            ).toLocaleString('en-US');
    }


    // =========================================================
    // SETTINGS
    // =========================================================

    function sanitize(raw = {}) {

        return {

            // CASH

            cashEnabled:
                typeof raw.cashEnabled === 'boolean'
                    ? raw.cashEnabled
                    : DEFAULTS.cashEnabled,

            cashThreshold:
                Math.max(
                    0,
                    Math.floor(
                        numberOr(
                            raw.cashThreshold,
                            DEFAULTS.cashThreshold
                        )
                    )
                ),

            cashColor:
                /^#[0-9a-f]{6}$/i.test(
                    raw.cashColor || ''
                )
                    ? raw.cashColor
                    : DEFAULTS.cashColor,

            cashBorderWidth:
                clamp(
                    numberOr(
                        raw.cashBorderWidth,
                        DEFAULTS.cashBorderWidth
                    ),
                    1,
                    30
                ),

            cashBorderStyle:
                [
                    'solid',
                    'double',
                    'dashed',
                    'dotted'
                ].includes(raw.cashBorderStyle)

                    ? raw.cashBorderStyle
                    : DEFAULTS.cashBorderStyle,

            cashBorderRadius:
                clamp(
                    numberOr(
                        raw.cashBorderRadius,
                        DEFAULTS.cashBorderRadius
                    ),
                    0,
                    60
                ),

            cashFlash:
                typeof raw.cashFlash === 'boolean'
                    ? raw.cashFlash
                    : DEFAULTS.cashFlash,

            cashFlashSpeed:
                clamp(
                    numberOr(
                        raw.cashFlashSpeed,
                        DEFAULTS.cashFlashSpeed
                    ),
                    0.15,
                    5
                ),

            cashDimOpacity:
                clamp(
                    numberOr(
                        raw.cashDimOpacity,
                        DEFAULTS.cashDimOpacity
                    ),
                    0.05,
                    1
                ),

            cashGlow:
                clamp(
                    numberOr(
                        raw.cashGlow,
                        DEFAULTS.cashGlow
                    ),
                    0,
                    100
                ),

            cashSound:
                typeof raw.cashSound === 'boolean'
                    ? raw.cashSound
                    : DEFAULTS.cashSound,

            cashSoundVolume:
                clamp(
                    numberOr(
                        raw.cashSoundVolume,
                        DEFAULTS.cashSoundVolume
                    ),
                    0,
                    1
                ),


            // BEER RADAR

            beerEnabled:
                typeof raw.beerEnabled === 'boolean'
                    ? raw.beerEnabled
                    : DEFAULTS.beerEnabled,

            beerApiKey:
                typeof raw.beerApiKey === 'string'
                    ? raw.beerApiKey.trim()
                    : '',

            beerIntervalSec:
                [
                    30,
                    60,
                    120,
                    300
                ].includes(
                    Number(raw.beerIntervalSec)
                )

                    ? Number(raw.beerIntervalSec)
                    : DEFAULTS.beerIntervalSec,

            beerOnPageAlert:
                typeof raw.beerOnPageAlert === 'boolean'
                    ? raw.beerOnPageAlert
                    : DEFAULTS.beerOnPageAlert,

            beerSound:
                typeof raw.beerSound === 'boolean'
                    ? raw.beerSound
                    : DEFAULTS.beerSound,

            beerTabFlash:
                typeof raw.beerTabFlash === 'boolean'
                    ? raw.beerTabFlash
                    : DEFAULTS.beerTabFlash,

            beerDesktopNotification:
                typeof raw.beerDesktopNotification === 'boolean'
                    ? raw.beerDesktopNotification
                    : DEFAULTS.beerDesktopNotification
        };
    }


    // =========================================================
    // MIGRATE YOUR OLD CASH ALERT SETTINGS
    // =========================================================

    function migrateLegacy(legacy) {

        if (
            !legacy ||
            typeof legacy !== 'object'
        ) {
            return {};
        }

        return {

            cashEnabled:
                legacy.enabled,

            cashThreshold:
                legacy.threshold,

            cashColor:
                legacy.borderColor,

            cashBorderWidth:
                legacy.borderWidth,

            cashBorderStyle:
                legacy.borderStyle,

            cashBorderRadius:
                legacy.borderRadius,

            cashFlash:
                legacy.flashEnabled,

            cashFlashSpeed:
                legacy.flashSpeed,

            cashDimOpacity:
                legacy.dimOpacity,

            cashGlow:
                legacy.glowSize,

            cashSound:
                legacy.soundEnabled,

            cashSoundVolume:
                legacy.soundVolume
        };
    }


    function loadSettings() {

        try {

            const current =
                localStorage.getItem(
                    STORAGE_KEY
                );

            if (current) {

                return sanitize(
                    JSON.parse(current)
                );
            }


            // Automatically migrate v2 settings.

            const legacy =
                localStorage.getItem(
                    LEGACY_KEY
                );

            if (legacy) {

                const migrated =
                    sanitize(
                        migrateLegacy(
                            JSON.parse(legacy)
                        )
                    );

                localStorage.setItem(
                    STORAGE_KEY,
                    JSON.stringify(migrated)
                );

                return migrated;
            }

        } catch {}


        return {
            ...DEFAULTS
        };
    }


    function saveSettings(
        message = 'Saved'
    ) {

        cfg = sanitize(cfg);

        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify(cfg)
        );

        refreshCashCSS();

        syncSettingsUI();

        checkCash();

        restartBeerWatcher();

        showSaved(message);
    }


    function saveWithoutRestart() {

        cfg = sanitize(cfg);

        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify(cfg)
        );

        refreshCashCSS();

        syncSettingsUI();
    }


    // =========================================================
    // CASH READING
    // =========================================================

    function getCurrentCash() {

        const moneyElement =
            document.getElementById(
                'user-money'
            );

        if (!moneyElement) {
            return null;
        }


        const raw =
            moneyElement.getAttribute(
                'data-money'
            );


        if (
            raw !== null &&
            raw !== ''
        ) {

            const value =
                Number(raw);

            if (
                Number.isFinite(value)
            ) {
                return value;
            }
        }


        // Fallback if Torn ever removes data-money.

        const fallback =
            Number(
                (
                    moneyElement.textContent ||
                    ''
                )
                    .replace(
                        /[^\d.-]/g,
                        ''
                    )
                    .trim()
            );


        return Number.isFinite(
            fallback
        )
            ? fallback
            : null;
    }


    // =========================================================
    // ALERT CSS
    // =========================================================

    function hexToRgb(hex) {

        const h =
            hex.replace(
                '#',
                ''
            );

        return {

            r:
                parseInt(
                    h.slice(0, 2),
                    16
                ),

            g:
                parseInt(
                    h.slice(2, 4),
                    16
                ),

            b:
                parseInt(
                    h.slice(4, 6),
                    16
                )
        };
    }


    function refreshCashCSS() {

        let style =
            document.getElementById(
                ALERT_STYLE_ID
            );


        if (!style) {

            style =
                document.createElement(
                    'style'
                );

            style.id =
                ALERT_STYLE_ID;

            document.head.appendChild(
                style
            );
        }


        const {
            r,
            g,
            b
        } =
            hexToRgb(
                cfg.cashColor
            );


        const glow =
            Math.round(
                cfg.cashGlow
            );

        const inner =
            Math.round(
                glow * 0.45
            );

        const outer =
            Math.round(
                glow * 0.6
            );


        style.textContent = `

            @keyframes mmaCashPulse {

                0%, 100% {

                    opacity: 1;

                    border-color:
                        rgba(
                            ${r},
                            ${g},
                            ${b},
                            1
                        );

                    box-shadow:

                        inset
                        0 0
                        ${inner}px
                        rgba(
                            ${r},
                            ${g},
                            ${b},
                            .95
                        ),

                        inset
                        0 0
                        ${glow}px
                        rgba(
                            ${r},
                            ${g},
                            ${b},
                            .60
                        ),

                        0 0
                        ${outer}px
                        rgba(
                            ${r},
                            ${g},
                            ${b},
                            .75
                        );
                }


                50% {

                    opacity:
                        ${cfg.cashDimOpacity};

                    border-color:
                        rgba(
                            ${r},
                            ${g},
                            ${b},
                            ${
                                Math.max(
                                    .08,
                                    cfg.cashDimOpacity *
                                    .6
                                )
                            }
                        );

                    box-shadow:

                        inset
                        0 0
                        ${
                            Math.round(
                                inner * .35
                            )
                        }px
                        rgba(
                            ${r},
                            ${g},
                            ${b},
                            .12
                        ),

                        inset
                        0 0
                        ${
                            Math.round(
                                glow * .30
                            )
                        }px
                        rgba(
                            ${r},
                            ${g},
                            ${b},
                            .07
                        ),

                        0 0
                        ${
                            Math.round(
                                outer * .25
                            )
                        }px
                        rgba(
                            ${r},
                            ${g},
                            ${b},
                            .10
                        );
                }
            }


            #${CASH_BORDER_ID} {

                position:
                    fixed;

                inset:
                    0;

                width:
                    100vw;

                height:
                    100vh;

                box-sizing:
                    border-box;

                pointer-events:
                    none;

                z-index:
                    2147483646;


                border:
                    ${cfg.cashBorderWidth}px
                    ${cfg.cashBorderStyle}
                    ${cfg.cashColor};


                border-radius:
                    ${cfg.cashBorderRadius}px;


                ${
                    cfg.cashFlash

                    ? `

                        animation:
                            mmaCashPulse
                            ${cfg.cashFlashSpeed}s
                            ease-in-out
                            infinite;

                    `

                    : `

                        animation:
                            none;

                        opacity:
                            1;

                        box-shadow:

                            inset
                            0 0
                            ${inner}px
                            rgba(
                                ${r},
                                ${g},
                                ${b},
                                .95
                            ),

                            inset
                            0 0
                            ${glow}px
                            rgba(
                                ${r},
                                ${g},
                                ${b},
                                .60
                            ),

                            0 0
                            ${outer}px
                            rgba(
                                ${r},
                                ${g},
                                ${b},
                                .75
                            );
                    `
                }
            }


            @keyframes mmaBeerPulse {

                0%, 100% {

                    transform:
                        translateX(-50%)
                        scale(1);

                    box-shadow:
                        0 0 18px
                        rgba(
                            255,
                            193,
                            7,
                            .45
                        );
                }


                50% {

                    transform:
                        translateX(-50%)
                        scale(1.025);

                    box-shadow:
                        0 0 34px
                        rgba(
                            255,
                            193,
                            7,
                            .85
                        );
                }
            }


            #${BEER_BANNER_ID} {

                position:
                    fixed;

                left:
                    50%;

                top:
                    12px;

                transform:
                    translateX(-50%);

                z-index:
                    2147483647;

                display:
                    flex;

                align-items:
                    center;

                gap:
                    10px;

                max-width:
                    calc(
                        100vw - 30px
                    );

                padding:
                    10px 13px;

                border:
                    2px solid
                    #ffc107;

                border-radius:
                    8px;

                background:
                    rgba(
                        24,
                        20,
                        8,
                        .97
                    );

                color:
                    #ffe082;

                font:
                    700
                    13px
                    Arial,
                    sans-serif;

                box-shadow:
                    0 0 22px
                    rgba(
                        255,
                        193,
                        7,
                        .55
                    );

                animation:
                    mmaBeerPulse
                    .9s
                    ease-in-out
                    infinite;
            }


            #${BEER_BANNER_ID} a {

                color:
                    #fff;

                background:
                    #b77900;

                padding:
                    5px 9px;

                border-radius:
                    5px;

                text-decoration:
                    none;

                white-space:
                    nowrap;
            }


            #${BEER_BANNER_ID} button {

                border:
                    0;

                background:
                    transparent;

                color:
                    #aaa;

                font-size:
                    16px;

                cursor:
                    pointer;

                padding:
                    0 2px;
            }
        `;
    }


    // =========================================================
    // CASH BORDER
    // =========================================================

    function showCashBorder() {

        if (
            document.getElementById(
                CASH_BORDER_ID
            )
        ) {
            return;
        }


        const div =
            document.createElement(
                'div'
            );


        div.id =
            CASH_BORDER_ID;


        document.body.appendChild(
            div
        );
    }


    function hideCashBorder() {

        document
            .getElementById(
                CASH_BORDER_ID
            )
            ?.remove();


        pendingCashSound =
            false;
    }


    function checkCash() {

        const cash =
            getCurrentCash();


        if (
            cash === null
        ) {
            return;
        }


        updateCashReadout(
            cash
        );


        // Keep Test Alert active
        // for its full 3 seconds.

        if (
            Date.now() <
            cashTestUntil
        ) {

            showCashBorder();

            return;
        }


        const above =
            cfg.cashEnabled &&
            cash >
                cfg.cashThreshold;


        if (above) {

            showCashBorder();


            if (
                lastCashAbove !== true &&
                cfg.cashSound
            ) {

                requestSound(
                    'cash'
                );
            }

        } else {

            hideCashBorder();
        }


        lastCashAbove =
            above;
    }


    // =========================================================
    // AUDIO
    // =========================================================

    function unlockAudio() {

        try {

            if (!audioContext) {

                const AudioCtx =
                    window.AudioContext ||
                    window.webkitAudioContext;


                if (!AudioCtx) {
                    return;
                }


                audioContext =
                    new AudioCtx();
            }


            const finish =
                () => {

                    audioUnlocked =
                        audioContext?.state ===
                        'running';


                    if (
                        audioUnlocked &&
                        pendingCashSound &&
                        cfg.cashSound
                    ) {

                        pendingCashSound =
                            false;

                        playCashSound();
                    }


                    if (
                        audioUnlocked &&
                        pendingBeerSound &&
                        cfg.beerSound
                    ) {

                        pendingBeerSound =
                            false;

                        playBeerSound();
                    }
                };


            if (
                audioContext.state ===
                'suspended'
            ) {

                audioContext
                    .resume()
                    .then(finish)
                    .catch(() => {});

            } else {

                finish();
            }

        } catch {}
    }


    document.addEventListener(
        'pointerdown',
        unlockAudio,
        {
            capture: true,
            passive: true
        }
    );


    document.addEventListener(
        'keydown',
        unlockAudio,
        {
            capture: true,
            passive: true
        }
    );


    function tone(
        frequency,
        offset,
        duration,
        volume,
        type = 'square'
    ) {

        if (
            !audioContext ||
            audioContext.state !==
            'running'
        ) {
            return;
        }


        const oscillator =
            audioContext
                .createOscillator();


        const gain =
            audioContext
                .createGain();


        oscillator.type =
            type;


        oscillator.frequency.value =
            frequency;


        const start =
            audioContext.currentTime +
            offset;


        const end =
            start +
            duration;


        gain.gain.setValueAtTime(
            0.0001,
            start
        );


        gain.gain
            .exponentialRampToValueAtTime(
                Math.max(
                    0.0001,
                    volume
                ),
                start + 0.015
            );


        gain.gain
            .exponentialRampToValueAtTime(
                0.0001,
                end
            );


        oscillator.connect(
            gain
        );


        gain.connect(
            audioContext.destination
        );


        oscillator.start(
            start
        );


        oscillator.stop(
            end + 0.03
        );
    }


    function playCashSound() {

        const volume =
            cfg.cashSoundVolume *
            0.16;


        tone(
            880,
            0.00,
            0.11,
            volume
        );


        tone(
            1175,
            0.14,
            0.11,
            volume
        );


        tone(
            1568,
            0.28,
            0.16,
            volume
        );
    }


    function playBeerSound() {

        const volume =
            cfg.cashSoundVolume *
            0.14;


        tone(
            659,
            0.00,
            0.12,
            volume,
            'sine'
        );


        tone(
            784,
            0.13,
            0.12,
            volume,
            'sine'
        );


        tone(
            988,
            0.26,
            0.20,
            volume,
            'sine'
        );


        tone(
            1319,
            0.48,
            0.25,
            volume,
            'sine'
        );
    }


    function requestSound(kind) {

        unlockAudio();


        if (
            audioUnlocked &&
            audioContext?.state ===
            'running'
        ) {

            if (
                kind === 'beer'
            ) {

                playBeerSound();

            } else {

                playCashSound();
            }


            return;
        }


        if (
            kind === 'beer'
        ) {

            pendingBeerSound =
                true;

        } else {

            pendingCashSound =
                true;
        }
    }


    // =========================================================
    // BEER RADAR
    // =========================================================

    function restartBeerWatcher() {

        clearTimeout(
            beerTimer
        );


        beerTimer =
            null;


        if (
            !cfg.beerEnabled
        ) {

            beerStatusText =
                'Disabled';

            beerStatusType =
                'neutral';

            lastBeerStock =
                null;

            stopBeerAlertVisuals();

            syncBeerStatusUI();

            return;
        }


        if (
            !cfg.beerApiKey
        ) {

            beerStatusText =
                'API key required';

            beerStatusType =
                'error';

            lastBeerStock =
                null;

            stopBeerAlertVisuals();

            syncBeerStatusUI();

            return;
        }


        // Check almost immediately
        // when enabled.

        scheduleBeerCheck(
            250
        );
    }


    function scheduleBeerCheck(
        delayMs =
            cfg.beerIntervalSec *
            1000
    ) {

        clearTimeout(
            beerTimer
        );


        beerTimer =
            setTimeout(

                async () => {

                    await checkBeerStock();

                    scheduleBeerCheck(
                        cfg.beerIntervalSec *
                        1000
                    );

                },

                delayMs
            );
    }


    // =========================================================
    // API REQUEST
    // =========================================================

    function checkBeerStock(
        manual = false
    ) {

        if (
            !cfg.beerEnabled &&
            !manual
        ) {

            return Promise.resolve();
        }


        if (
            !cfg.beerApiKey
        ) {

            beerStatusText =
                'API key required';

            beerStatusType =
                'error';

            syncBeerStatusUI();

            return Promise.resolve();
        }


        if (
            beerRequestInFlight
        ) {

            return Promise.resolve();
        }


        beerRequestInFlight =
            true;


        beerStatusText =
            'Checking…';


        beerStatusType =
            'checking';


        syncBeerStatusUI();


        return new Promise(
            resolve => {

                const url =
                    CITYSHOPS_API +

                    '&key=' +
                    encodeURIComponent(
                        cfg.beerApiKey
                    ) +

                    '&comment=BeerRadar';


                GM_xmlhttpRequest({

                    method:
                        'GET',

                    url,

                    timeout:
                        15000,


                    onload(response) {

                        beerRequestInFlight =
                            false;


                        beerLastCheckedAt =
                            new Date();


                        try {

                            const data =
                                JSON.parse(
                                    response.responseText
                                );


                            if (
                                data?.error
                            ) {

                                const code =
                                    data.error.code ??
                                    '?';


                                const errorText =
                                    data.error.error ||
                                    'Unknown API error';


                                beerStatusText =
                                    `API error ${code}: ${errorText}`;


                                beerStatusType =
                                    'error';


                                if (
                                    [
                                        1,
                                        2,
                                        7
                                    ].includes(
                                        Number(code)
                                    )
                                ) {

                                    lastBeerStock =
                                        null;

                                    stopBeerAlertVisuals();
                                }


                                syncBeerStatusUI();

                                resolve();

                                return;
                            }


                            const result =
                                extractBeerStock(
                                    data
                                );


                            if (
                                !result.shopFound
                            ) {

                                beerStatusText =
                                    "Bits 'n' Bobs not found in API response";


                                beerStatusType =
                                    'error';


                                syncBeerStatusUI();

                                resolve();

                                return;
                            }


                            handleBeerStock(
                                result.stock,
                                result.itemFound
                            );


                        } catch {

                            beerStatusText =
                                'Could not parse Torn API response';


                            beerStatusType =
                                'error';


                            syncBeerStatusUI();
                        }


                        resolve();
                    },


                    onerror() {

                        beerRequestInFlight =
                            false;


                        beerLastCheckedAt =
                            new Date();


                        beerStatusText =
                            'Network error contacting api.torn.com';


                        beerStatusType =
                            'error';


                        syncBeerStatusUI();

                        resolve();
                    },


                    ontimeout() {

                        beerRequestInFlight =
                            false;


                        beerLastCheckedAt =
                            new Date();


                        beerStatusText =
                            'Torn API request timed out';


                        beerStatusType =
                            'error';


                        syncBeerStatusUI();

                        resolve();
                    }
                });
            }
        );
    }


    // =========================================================
    // FIND BEER IN CITYSHOPS RESPONSE
    // =========================================================

    function extractBeerStock(data) {

        const shops =
            data?.cityshops &&
            typeof data.cityshops ===
            'object'

                ? Object.values(
                    data.cityshops
                )

                : [];


        const bits =
            shops.find(
                shop => {

                    const name =
                        String(
                            shop?.name ||
                            ''
                        )
                            .toLowerCase();


                    return (
                        name.includes(
                            'bits'
                        ) &&
                        name.includes(
                            'bobs'
                        )
                    );
                }
            );


        if (!bits) {

            return {

                shopFound:
                    false,

                itemFound:
                    false,

                stock:
                    0
            };
        }


        const inventory =
            bits.inventory &&
            typeof bits.inventory ===
            'object'

                ? Object.values(
                    bits.inventory
                )

                : [];


        const beer =
            inventory.find(
                item =>

                    String(
                        item?.name ||
                        ''
                    )
                        .trim()
                        .toLowerCase()

                    ===

                    'bottle of beer'
            );


        return {

            shopFound:
                true,

            itemFound:
                Boolean(beer),

            stock:
                Math.max(
                    0,
                    Number(
                        beer?.in_stock ||
                        0
                    )
                )
        };
    }


    // =========================================================
    // HANDLE STOCK CHANGE
    // =========================================================

    function handleBeerStock(
        stock,
        itemFound
    ) {

        const inStock =
            stock > 0;


        const wasInStock =
            Number(
                lastBeerStock
            ) > 0;


        if (inStock) {

            beerStatusText =
                'IN STOCK — ' +

                stock.toLocaleString() +

                ' bottle' +

                (
                    stock === 1
                        ? ''
                        : 's'
                );


            beerStatusType =
                'success';


            // Only do the full alert
            // when stock transitions
            // from 0 -> available.

            if (
                !wasInStock
            ) {

                beerBannerDismissedForCurrentStock =
                    false;


                fireBeerAlert(
                    stock
                );

            } else {

                refreshBeerAlertVisuals(
                    stock
                );
            }


        } else {

            beerStatusText =
                itemFound

                    ? 'Out of stock'

                    : 'Out of stock — beer not present in current inventory';


            beerStatusType =
                'neutral';


            beerBannerDismissedForCurrentStock =
                false;


            stopBeerAlertVisuals();
        }


        lastBeerStock =
            stock;


        syncBeerStatusUI();
    }


    // =========================================================
    // FIRE BEER ALERT
    // =========================================================

    function fireBeerAlert(stock) {

        refreshBeerAlertVisuals(
            stock
        );


        if (
            cfg.beerSound
        ) {

            requestSound(
                'beer'
            );
        }


        if (
            cfg.beerDesktopNotification
        ) {

            sendDesktopNotification(
                stock
            );
        }
    }


    // =========================================================
    // BEER VISUALS
    // =========================================================

    function refreshBeerAlertVisuals(
        stock = lastBeerStock
    ) {

        const inStock =
            Number(stock) > 0;


        if (!inStock) {

            stopBeerAlertVisuals();

            return;
        }


        if (
            cfg.beerOnPageAlert &&
            !beerBannerDismissedForCurrentStock
        ) {

            showBeerBanner(
                Number(stock)
            );

        } else {

            hideBeerBanner();
        }


        if (
            cfg.beerTabFlash
        ) {

            startTitleFlash(
                Number(stock)
            );

        } else {

            stopTitleFlash();
        }
    }


    function stopBeerAlertVisuals() {

        hideBeerBanner();

        stopTitleFlash();
    }


    // =========================================================
    // ON-PAGE BEER BANNER
    // =========================================================

    function showBeerBanner(stock) {

        let banner =
            document.getElementById(
                BEER_BANNER_ID
            );


        if (!banner) {

            banner =
                document.createElement(
                    'div'
                );


            banner.id =
                BEER_BANNER_ID;


            banner.innerHTML = `

                <span
                    id="mma-beer-banner-text"
                ></span>


                <a
                    href="${BITS_URL}"
                >
                    OPEN BITS 'N' BOBS
                </a>


                <button
                    type="button"
                    aria-label="Dismiss"
                >
                    ×
                </button>
            `;


            banner
                .querySelector(
                    'button'
                )
                .addEventListener(
                    'click',
                    () => {

                        beerBannerDismissedForCurrentStock =
                            true;


                        hideBeerBanner();
                    }
                );


            document.body.appendChild(
                banner
            );
        }


        const text =
            banner.querySelector(
                '#mma-beer-banner-text'
            );


        if (text) {

            text.textContent =
                '🍺 BEER IN STOCK — ' +

                stock.toLocaleString() +

                ' bottle' +

                (
                    stock === 1
                        ? ''
                        : 's'
                );
        }
    }


    function hideBeerBanner() {

        document
            .getElementById(
                BEER_BANNER_ID
            )
            ?.remove();
    }


    // =========================================================
    // OPTIONAL TAB FLASH
    // =========================================================

    function startTitleFlash(stock) {

        if (
            titleFlashTimer
        ) {
            return;
        }


        originalTitle =
            document.title;


        titleFlashTimer =
            setInterval(
                () => {

                    titleFlashFlip =
                        !titleFlashFlip;


                    document.title =
                        titleFlashFlip

                            ? (
                                '🍺 BEER: ' +
                                stock.toLocaleString()
                            )

                            : originalTitle;

                },
                900
            );
    }


    function stopTitleFlash() {

        if (
            titleFlashTimer
        ) {

            clearInterval(
                titleFlashTimer
            );


            titleFlashTimer =
                null;
        }


        if (
            titleFlashFlip
        ) {

            document.title =
                originalTitle;
        }


        titleFlashFlip =
            false;
    }


    // =========================================================
    // OPTIONAL DESKTOP NOTIFICATION
    // =========================================================

    function sendDesktopNotification(
        stock
    ) {

        if (
            !(
                'Notification'
                in window
            )
        ) {
            return;
        }


        if (
            Notification.permission !==
            'granted'
        ) {
            return;
        }


        try {

            const notification =
                new Notification(
                    '🍺 Beer is in stock',
                    {
                        body:
                            stock.toLocaleString() +

                            ' Bottle' +

                            (
                                stock === 1
                                    ? ''
                                    : 's'
                            ) +

                            " of Beer at Bits 'n' Bobs."
                    }
                );


            notification.onclick =
                () => {

                    window.focus();

                    location.href =
                        BITS_URL;
                };


        } catch {}
    }


    function requestDesktopPermissionIfNeeded() {

        if (
            !cfg.beerDesktopNotification
        ) {
            return;
        }


        if (
            !(
                'Notification'
                in window
            )
        ) {
            return;
        }


        if (
            Notification.permission ===
            'default'
        ) {

            Notification
                .requestPermission()
                .then(
                    permission => {

                        if (
                            permission !==
                            'granted'
                        ) {

                            cfg.beerDesktopNotification =
                                false;


                            saveWithoutRestart();


                            showSaved(
                                'Desktop notifications not allowed'
                            );
                        }
                    }
                )
                .catch(
                    () => {}
                );


        } else if (
            Notification.permission ===
            'denied'
        ) {

            cfg.beerDesktopNotification =
                false;


            saveWithoutRestart();


            showSaved(
                'Desktop notifications are blocked'
            );
        }
    }


    // =========================================================
    // SETTINGS PAGE HELPERS
    // =========================================================

    function onSettingsPage() {

        return location.pathname
            .toLowerCase()
            .endsWith(
                '/preferences.php'
            );
    }


    function row(
        title,
        help,
        control
    ) {

        return `

            <div
                class="mma-row"
            >

                <div
                    class="mma-text"
                >

                    <strong>
                        ${title}
                    </strong>

                    ${
                        help

                        ? `
                            <small>
                                ${help}
                            </small>
                        `

                        : ''
                    }

                </div>


                <div
                    class="mma-control"
                >
                    ${control}
                </div>

            </div>
        `;
    }


    function checkRow(
        id,
        title,
        help
    ) {

        return `

            <label
                class="mma-row mma-check"
                for="${id}"
            >

                <input
                    id="${id}"
                    type="checkbox"
                >


                <span
                    class="mma-text"
                >

                    <strong>
                        ${title}
                    </strong>


                    <small>
                        ${help}
                    </small>

                </span>

            </label>
        `;
    }


    function rangeRow(
        title,
        id,
        min,
        max,
        step,
        suffix
    ) {

        return row(
            title,
            '',

            `

                <div
                    class="mma-range"
                >

                    <input
                        id="${id}"
                        type="range"
                        min="${min}"
                        max="${max}"
                        step="${step}"
                    >


                    <span
                        id="${id}-value"
                        class="mma-number"
                    ></span>


                    <span
                        class="mma-suffix"
                    >
                        ${suffix}
                    </span>

                </div>
            `
        );
    }


    // =========================================================
    // SETTINGS PAGE CSS
    // =========================================================

    function addSettingsCSS() {

        if (
            document.getElementById(
                SETTINGS_STYLE_ID
            )
        ) {
            return;
        }


        const style =
            document.createElement(
                'style'
            );


        style.id =
            SETTINGS_STYLE_ID;


        style.textContent = `

            #${PANEL_ID} {

                box-sizing:
                    border-box;

                width:
                    calc(
                        100% - 190px
                    );

                min-height:
                    460px;
            }


            #${PANEL_ID} * {

                box-sizing:
                    border-box;
            }


            #${PANEL_ID}
            .mma-section {

                margin:
                    18px 0 3px;

                font-size:
                    11px;

                font-weight:
                    bold;

                letter-spacing:
                    .6px;

                opacity:
                    .6;
            }


            #${PANEL_ID}
            .mma-row {

                display:
                    flex;

                align-items:
                    center;

                justify-content:
                    space-between;

                gap:
                    18px;

                padding:
                    11px 0;

                border-bottom:
                    1px solid
                    rgba(
                        128,
                        128,
                        128,
                        .2
                    );
            }


            #${PANEL_ID}
            .mma-text {

                display:
                    flex;

                flex-direction:
                    column;

                gap:
                    3px;

                min-width:
                    0;
            }


            #${PANEL_ID}
            .mma-text small,

            #${PANEL_ID}
            .mma-note {

                font-size:
                    11px;

                line-height:
                    1.4;

                opacity:
                    .72;

                font-weight:
                    normal;
            }


            #${PANEL_ID}
            .mma-control {

                min-width:
                    260px;

                display:
                    flex;

                justify-content:
                    flex-end;
            }


            #${PANEL_ID}
            .mma-check {

                justify-content:
                    flex-start;

                cursor:
                    pointer;
            }


            #${PANEL_ID}
            .mma-check > input {

                width:
                    17px;

                height:
                    17px;

                flex:
                    0 0 auto;

                cursor:
                    pointer;
            }


            #${PANEL_ID}
            input[type="number"],

            #${PANEL_ID}
            input[type="text"],

            #${PANEL_ID}
            input[type="password"],

            #${PANEL_ID}
            select {

                min-height:
                    32px;

                padding:
                    5px 8px;

                border:
                    1px solid
                    rgba(
                        128,
                        128,
                        128,
                        .45
                    );

                border-radius:
                    4px;

                background:
                    rgba(
                        128,
                        128,
                        128,
                        .08
                    );

                color:
                    inherit;
            }


            #${PANEL_ID}
            input[type="number"] {

                width:
                    150px;
            }


            #${PANEL_ID}
            input[type="color"] {

                width:
                    48px;

                height:
                    32px;

                padding:
                    2px;

                cursor:
                    pointer;

                border:
                    1px solid
                    rgba(
                        128,
                        128,
                        128,
                        .45
                    );

                border-radius:
                    4px;

                background:
                    transparent;
            }


            #${PANEL_ID}
            .mma-inline,

            #${PANEL_ID}
            .mma-range {

                display:
                    flex;

                align-items:
                    center;

                gap:
                    8px;
            }


            #${PANEL_ID}
            .mma-range {

                width:
                    260px;
            }


            #${PANEL_ID}
            .mma-range
            input[type="range"] {

                flex:
                    1;

                min-width:
                    120px;
            }


            #${PANEL_ID}
            .mma-number {

                width:
                    45px;

                text-align:
                    right;

                font-variant-numeric:
                    tabular-nums;
            }


            #${PANEL_ID}
            .mma-suffix {

                width:
                    28px;

                opacity:
                    .7;

                font-size:
                    11px;
            }


            #${PANEL_ID}
            #mma-cash-color-text {

                width:
                    92px;

                text-transform:
                    uppercase;
            }


            #${PANEL_ID}
            #mma-beer-key {

                width:
                    190px;

                font-family:
                    monospace;
            }


            #${PANEL_ID}
            .mma-status {

                margin-top:
                    13px;

                padding:
                    11px 13px;

                border:
                    1px solid
                    rgba(
                        128,
                        128,
                        128,
                        .25
                    );

                border-radius:
                    5px;

                background:
                    rgba(
                        128,
                        128,
                        128,
                        .07
                    );
            }


            #${PANEL_ID}
            .mma-status-title {

                font-size:
                    10px;

                font-weight:
                    bold;

                letter-spacing:
                    .5px;

                opacity:
                    .6;
            }


            #${PANEL_ID}
            #mma-beer-status {

                margin-top:
                    4px;

                font-size:
                    14px;

                font-weight:
                    bold;
            }


            #${PANEL_ID}
            #mma-beer-time {

                margin-top:
                    3px;

                font-size:
                    10px;

                opacity:
                    .6;
            }


            #${PANEL_ID}
            .mma-live-grid {

                display:
                    grid;

                grid-template-columns:
                    1fr 1fr;

                gap:
                    10px;

                margin-top:
                    15px;
            }


            #${PANEL_ID}
            .mma-live-grid > div {

                padding:
                    10px 12px;

                border:
                    1px solid
                    rgba(
                        128,
                        128,
                        128,
                        .25
                    );

                border-radius:
                    5px;

                background:
                    rgba(
                        128,
                        128,
                        128,
                        .07
                    );
            }


            #${PANEL_ID}
            .mma-live-label {

                font-size:
                    10px;

                font-weight:
                    bold;

                letter-spacing:
                    .5px;

                opacity:
                    .6;
            }


            #${PANEL_ID}
            .mma-live-value {

                margin-top:
                    4px;

                font-size:
                    16px;

                font-weight:
                    bold;
            }


            #${PANEL_ID}
            .mma-actions {

                display:
                    flex;

                gap:
                    8px;

                flex-wrap:
                    wrap;

                align-items:
                    center;

                margin-top:
                    15px;
            }


            #${PANEL_ID}
            #mma-saved {

                font-size:
                    11px;

                color:
                    #4caf50;
            }


            #${PANEL_ID}
            .mma-disabled {

                opacity:
                    .4;

                pointer-events:
                    none;
            }


            #${PANEL_ID}
            .mma-api-disclosure {

                margin-top:
                    10px;

                padding:
                    10px 12px;

                border-left:
                    3px solid
                    #888;

                background:
                    rgba(
                        128,
                        128,
                        128,
                        .06
                    );

                font-size:
                    11px;

                line-height:
                    1.5;

                opacity:
                    .8;
            }


            @media (
                max-width:
                    784px
            ) {

                #${PANEL_ID} {

                    width:
                        100%;
                }


                #${PANEL_ID}
                .mma-row:not(
                    .mma-check
                ) {

                    align-items:
                        flex-start;

                    flex-direction:
                        column;

                    gap:
                        8px;
                }


                #${PANEL_ID}
                .mma-control,

                #${PANEL_ID}
                .mma-range {

                    width:
                        100%;

                    min-width:
                        0;

                    justify-content:
                        flex-start;
                }


                #${PANEL_ID}
                #mma-beer-key {

                    width:
                        min(
                            260px,
                            70vw
                        );
                }
            }
        `;


        document.head.appendChild(
            style
        );
    }


    // =========================================================
    // BUILD SETTINGS PANEL
    // =========================================================

    function makeSettingsPanel() {

        const panel =
            document.createElement(
                'div'
            );


        panel.id =
            PANEL_ID;


        panel.className =
            'prefs-cont left ui-tabs-panel ui-widget-content ui-corner-bottom';


        panel.setAttribute(
            'role',
            'tabpanel'
        );


        panel.setAttribute(
            'aria-hidden',
            'true'
        );


        panel.style.display =
            'none';


        panel.innerHTML = `

            <div
                class="inner-block b-border-c"
            >

                <h4
                    style="
                        margin:
                            0 0 5px;
                    "
                >
                    MoneyMajor Alerts
                </h4>


                <p
                    style="
                        margin:0;
                        line-height:1.5;
                    "
                >
                    Cash protection and
                    Bits 'n' Bobs
                    beer-stock alerts.

                    Cash checks are local.

                    Beer Radar talks only
                    to Torn's official API.
                </p>

            </div>


            <div
                class="inner-block"
            >

                <div
                    class="mma-section"
                >
                    CASH ALERT
                </div>


                ${checkRow(
                    'mma-cash-enabled',
                    'Enable cash alert',
                    'Flash a border when your on-hand cash exceeds your trigger amount.'
                )}


                ${row(
                    'Trigger amount',
                    'The alert starts when cash is greater than this amount.',

                    `

                        <div>

                            <div
                                class="mma-inline"
                            >

                                <span>
                                    $
                                </span>


                                <input
                                    id="mma-cash-threshold"
                                    type="number"
                                    min="0"
                                    step="1000"
                                >

                            </div>


                            <div
                                id="mma-cash-threshold-preview"
                                class="mma-note"
                                style="
                                    text-align:right;
                                    margin-top:4px;
                                "
                            ></div>

                        </div>
                    `
                )}


                ${row(
                    'Border color',
                    '',

                    `

                        <div
                            class="mma-inline"
                        >

                            <input
                                id="mma-cash-color"
                                type="color"
                            >


                            <input
                                id="mma-cash-color-text"
                                type="text"
                                maxlength="7"
                                spellcheck="false"
                            >

                        </div>
                    `
                )}


                ${rangeRow(
                    'Border width',
                    'mma-cash-width',
                    1,
                    30,
                    1,
                    'px'
                )}


                ${row(
                    'Border style',
                    '',

                    `

                        <select
                            id="mma-cash-style"
                        >

                            <option
                                value="solid"
                            >
                                Solid
                            </option>

                            <option
                                value="double"
                            >
                                Double
                            </option>

                            <option
                                value="dashed"
                            >
                                Dashed
                            </option>

                            <option
                                value="dotted"
                            >
                                Dotted
                            </option>

                        </select>
                    `
                )}


                ${rangeRow(
                    'Corner radius',
                    'mma-cash-radius',
                    0,
                    60,
                    1,
                    'px'
                )}


                ${checkRow(
                    'mma-cash-flash',
                    'Flash / pulse border',
                    'Turn this off if you want a steady border.'
                )}


                ${rangeRow(
                    'Flash speed',
                    'mma-cash-speed',
                    0.15,
                    5,
                    0.05,
                    'sec'
                )}


                ${rangeRow(
                    'Dim point',
                    'mma-cash-opacity',
                    5,
                    100,
                    5,
                    '%'
                )}


                ${rangeRow(
                    'Glow intensity',
                    'mma-cash-glow',
                    0,
                    100,
                    1,
                    'px'
                )}


                ${checkRow(
                    'mma-cash-sound',
                    'Cash alert sound',
                    'Play a short warning once when cash crosses the threshold.'
                )}


                ${rangeRow(
                    'Alert volume',
                    'mma-cash-volume',
                    0,
                    100,
                    5,
                    '%'
                )}


                <div
                    class="mma-live-grid"
                >

                    <div>

                        <div
                            class="mma-live-label"
                        >
                            CURRENT CASH
                        </div>


                        <div
                            id="mma-live-cash"
                            class="mma-live-value"
                        >
                            —
                        </div>

                    </div>


                    <div>

                        <div
                            class="mma-live-label"
                        >
                            CASH TRIGGER
                        </div>


                        <div
                            id="mma-live-trigger"
                            class="mma-live-value"
                        >
                            —
                        </div>

                    </div>

                </div>


                <div
                    class="mma-actions"
                >

                    <button
                        type="button"
                        class="torn-btn"
                        id="mma-test-cash"
                    >
                        TEST CASH ALERT
                    </button>


                    <button
                        type="button"
                        class="torn-btn"
                        id="mma-reset"
                    >
                        RESET ALL DEFAULTS
                    </button>


                    <span
                        id="mma-saved"
                    ></span>

                </div>


                <div
                    class="mma-section"
                >
                    BEER RADAR
                </div>


                ${checkRow(
                    'mma-beer-enabled',
                    'Enable Beer Radar',
                    "Check Bits 'n' Bobs through Torn's official API and alert when Bottle of Beer is stocked."
                )}


                ${row(
                    'Torn API key',
                    'Stored only in this browser. The script sends it only to api.torn.com.',

                    `

                        <div
                            class="mma-inline"
                        >

                            <input
                                id="mma-beer-key"
                                type="password"
                                autocomplete="off"
                                spellcheck="false"
                                placeholder="16-character API key"
                            >


                            <button
                                type="button"
                                class="torn-btn"
                                id="mma-toggle-key"
                            >
                                SHOW
                            </button>

                        </div>
                    `
                )}


                ${row(
                    'Check interval',
                    '30 seconds is recommended.',

                    `

                        <select
                            id="mma-beer-interval"
                        >

                            <option
                                value="30"
                            >
                                30 seconds
                            </option>

                            <option
                                value="60"
                            >
                                1 minute
                            </option>

                            <option
                                value="120"
                            >
                                2 minutes
                            </option>

                            <option
                                value="300"
                            >
                                5 minutes
                            </option>

                        </select>
                    `
                )}


                ${checkRow(
                    'mma-beer-page',
                    'On-page beer alert',
                    "Show a large 🍺 BEER IN STOCK banner at the top of Torn."
                )}


                ${checkRow(
                    'mma-beer-sound',
                    'Beer alert sound',
                    'Play a different chime once when stock changes from zero to available.'
                )}


                ${checkRow(
                    'mma-beer-tab',
                    'Flash browser-tab title',
                    'Optional. Alternates the Torn tab title while beer remains in stock.'
                )}


                ${checkRow(
                    'mma-beer-desktop',
                    'Desktop notification',
                    'Optional. Browser permission is requested only if you turn this on.'
                )}


                <div
                    class="mma-status"
                >

                    <div
                        class="mma-status-title"
                    >
                        BEER RADAR STATUS
                    </div>


                    <div
                        id="mma-beer-status"
                    >
                        Disabled
                    </div>


                    <div
                        id="mma-beer-time"
                    ></div>

                </div>


                <div
                    class="mma-actions"
                >

                    <button
                        type="button"
                        class="torn-btn"
                        id="mma-beer-check"
                    >
                        CHECK NOW
                    </button>


                    <a
                        class="torn-btn"
                        style="
                            text-decoration:none;
                        "
                        href="${BITS_URL}"
                    >
                        OPEN BITS 'N' BOBS
                    </a>

                </div>


                <div
                    class="mma-api-disclosure"
                >

                    <b>
                        API disclosure:
                    </b>

                    the key and returned stock
                    data are stored only locally
                    in your browser and are not
                    shared with anyone.

                    Beer Radar requests only
                    Torn's

                    <b>
                        cityshops
                    </b>

                    selection directly from

                    <b>
                        api.torn.com
                    </b>.

                </div>

            </div>
        `;


        return panel;
    }


    // =========================================================
    // ADD SETTINGS TAB
    // =========================================================

    function addSettingsUI() {

        if (
            !onSettingsPage()
        ) {
            return;
        }


        if (
            document.getElementById(
                PANEL_ID
            )
        ) {
            return;
        }


        const root =
            document.getElementById(
                'prefs-tab-menu'
            );


        const tabs =
            root?.querySelector(
                'ul.headers'
            );


        if (
            !root ||
            !tabs
        ) {
            return;
        }


        addSettingsCSS();


        const tab =
            document.createElement(
                'li'
            );


        tab.id =
            TAB_ID;


        tab.className =
            'c-pointer ui-state-default ui-corner-top';


        tab.setAttribute(
            'role',
            'tab'
        );


        tab.setAttribute(
            'aria-controls',
            PANEL_ID
        );


        tab.setAttribute(
            'aria-selected',
            'false'
        );


        tab.innerHTML = `

            <a
                class="t-gray-6 bold h ui-tabs-anchor"
                href="#${PANEL_ID}"
                role="presentation"
            >
                Alerts
            </a>
        `;


        const clear =
            Array
                .from(
                    tabs.children
                )
                .find(
                    el =>
                        el.classList
                            ?.contains(
                                'clear'
                            )
                );


        tabs.insertBefore(
            tab,
            clear || null
        );


        root.appendChild(
            makeSettingsPanel()
        );


        // Mobile dropdown

        const categories =
            document.getElementById(
                'categories'
            );


        if (
            categories &&
            !categories.querySelector(
                `option[value="${PANEL_ID}"]`
            )
        ) {

            categories.add(
                new Option(
                    'Alerts',
                    PANEL_ID
                )
            );
        }


        try {

            if (
                window.jQuery
            ) {

                try {

                    window
                        .jQuery(
                            '#categories'
                        )
                        .selectmenu(
                            'refresh'
                        );

                } catch {}
            }

        } catch {}


        addMobileMenuFallback();


        bindSettingsUI();

        syncSettingsUI();


        tab.addEventListener(

            'click',

            event => {

                event.preventDefault();

                event.stopPropagation();

                openAlertsSettings();
            },

            true
        );


        categories?.addEventListener(
            'change',
            () => {

                if (
                    categories.value ===
                    PANEL_ID
                ) {

                    openAlertsSettings();
                }
            }
        );


        tabs.addEventListener(
            'click',
            event => {

                const li =
                    event.target.closest(
                        'li[role="tab"]'
                    );


                if (
                    li &&
                    li.id !== TAB_ID
                ) {

                    closeAlertsSettingsState();
                }
            }
        );


        if (
            location.hash ===
            `#${PANEL_ID}`
        ) {

            openAlertsSettings();
        }
    }


    // =========================================================
    // MOBILE FALLBACK
    // =========================================================

    function addMobileMenuFallback() {

        const menu =
            document.getElementById(
                'categories-menu'
            );


        if (!menu) {
            return;
        }


        const alreadyThere =
            Array
                .from(
                    menu.querySelectorAll(
                        'a'
                    )
                )
                .some(
                    a =>
                        a.textContent
                            .trim() ===
                        'Alerts'
                );


        if (
            alreadyThere
        ) {
            return;
        }


        const li =
            document.createElement(
                'li'
            );


        li.setAttribute(
            'role',
            'presentation'
        );


        li.innerHTML = `

            <a
                href="#${PANEL_ID}"
                tabindex="-1"
                role="option"
                aria-selected="false"
            >
                Alerts
            </a>
        `;


        li
            .querySelector(
                'a'
            )
            .addEventListener(
                'click',
                event => {

                    event.preventDefault();

                    openAlertsSettings();
                }
            );


        menu.appendChild(
            li
        );
    }


    function directPanels(root) {

        return Array
            .from(
                root.children
            )
            .filter(
                element =>
                    element.matches(
                        '.prefs-cont,[role="tabpanel"]'
                    )
            );
    }


    // =========================================================
    // OPEN OUR SETTINGS PANEL
    // =========================================================

    function openAlertsSettings() {

        const root =
            document.getElementById(
                'prefs-tab-menu'
            );


        const tabs =
            root?.querySelector(
                'ul.headers'
            );


        const panel =
            document.getElementById(
                PANEL_ID
            );


        const tab =
            document.getElementById(
                TAB_ID
            );


        if (
            !root ||
            !tabs ||
            !panel ||
            !tab
        ) {
            return;
        }


        directPanels(
            root
        ).forEach(
            other => {

                const active =
                    other === panel;


                other.style.display =
                    active
                        ? 'block'
                        : 'none';


                other.setAttribute(
                    'aria-hidden',
                    active
                        ? 'false'
                        : 'true'
                );


                other.setAttribute(
                    'aria-expanded',
                    active
                        ? 'true'
                        : 'false'
                );
            }
        );


        tabs
            .querySelectorAll(
                ':scope > li[role="tab"]'
            )
            .forEach(
                otherTab => {

                    const active =
                        otherTab === tab;


                    otherTab.classList.toggle(
                        'ui-tabs-active',
                        active
                    );


                    otherTab.classList.toggle(
                        'ui-state-active',
                        active
                    );


                    otherTab.setAttribute(
                        'aria-selected',
                        active
                            ? 'true'
                            : 'false'
                    );
                }
            );


        const title =
            document.querySelector(
                '.preferences-wrap .prefs-tab-title'
            );


        if (title) {

            title.textContent =
                'Alerts';
        }


        const categories =
            document.getElementById(
                'categories'
            );


        if (categories) {

            categories.value =
                PANEL_ID;
        }


        const status =
            document.querySelector(
                '#categories-button .ui-selectmenu-status'
            );


        if (status) {

            status.textContent =
                'Alerts';
        }


        try {

            history.replaceState(

                null,

                '',

                location.pathname +
                location.search +
                '#' +
                PANEL_ID
            );

        } catch {}


        syncSettingsUI();
    }


    function closeAlertsSettingsState() {

        const panel =
            document.getElementById(
                PANEL_ID
            );


        const tab =
            document.getElementById(
                TAB_ID
            );


        if (panel) {

            panel.style.display =
                'none';


            panel.setAttribute(
                'aria-hidden',
                'true'
            );


            panel.setAttribute(
                'aria-expanded',
                'false'
            );
        }


        if (tab) {

            tab.classList.remove(
                'ui-tabs-active',
                'ui-state-active'
            );


            tab.setAttribute(
                'aria-selected',
                'false'
            );
        }
    }


    // =========================================================
    // BIND SETTINGS CONTROLS
    // =========================================================

    function bindSettingsUI() {

        const get =
            id =>
                document.getElementById(
                    id
                );


        // CASH

        get(
            'mma-cash-enabled'
        )?.addEventListener(
            'change',
            event => {

                cfg.cashEnabled =
                    event.target.checked;

                saveSettings();
            }
        );


        get(
            'mma-cash-threshold'
        )?.addEventListener(
            'change',
            event => {

                cfg.cashThreshold =
                    Math.max(
                        0,
                        Math.floor(
                            numberOr(
                                event.target.value,
                                0
                            )
                        )
                    );

                saveSettings();
            }
        );


        get(
            'mma-cash-color'
        )?.addEventListener(
            'input',
            event => {

                cfg.cashColor =
                    event.target.value;

                saveSettings();
            }
        );


        get(
            'mma-cash-color-text'
        )?.addEventListener(
            'change',
            event => {

                const value =
                    event.target.value
                        .trim();


                if (
                    /^#[0-9a-f]{6}$/i
                        .test(
                            value
                        )
                ) {

                    cfg.cashColor =
                        value;

                    saveSettings();

                } else {

                    syncSettingsUI();
                }
            }
        );


        bindRange(
            'mma-cash-width',
            value =>
                cfg.cashBorderWidth =
                    Number(value)
        );


        bindRange(
            'mma-cash-radius',
            value =>
                cfg.cashBorderRadius =
                    Number(value)
        );


        bindRange(
            'mma-cash-speed',
            value =>
                cfg.cashFlashSpeed =
                    Number(value)
        );


        bindRange(
            'mma-cash-opacity',
            value =>
                cfg.cashDimOpacity =
                    Number(value) /
                    100
        );


        bindRange(
            'mma-cash-glow',
            value =>
                cfg.cashGlow =
                    Number(value)
        );


        bindRange(
            'mma-cash-volume',
            value =>
                cfg.cashSoundVolume =
                    Number(value) /
                    100
        );


        get(
            'mma-cash-style'
        )?.addEventListener(
            'change',
            event => {

                cfg.cashBorderStyle =
                    event.target.value;

                saveSettings();
            }
        );


        get(
            'mma-cash-flash'
        )?.addEventListener(
            'change',
            event => {

                cfg.cashFlash =
                    event.target.checked;

                saveSettings();
            }
        );


        get(
            'mma-cash-sound'
        )?.addEventListener(
            'change',
            event => {

                cfg.cashSound =
                    event.target.checked;

                saveSettings();


                if (
                    cfg.cashSound
                ) {

                    unlockAudio();
                }
            }
        );


        get(
            'mma-test-cash'
        )?.addEventListener(
            'click',
            () => {

                cashTestUntil =
                    Date.now() +
                    3000;


                showCashBorder();


                if (
                    cfg.cashSound
                ) {

                    requestSound(
                        'cash'
                    );
                }


                setTimeout(
                    checkCash,
                    3050
                );
            }
        );


        get(
            'mma-reset'
        )?.addEventListener(
            'click',
            () => {

                cfg = {
                    ...DEFAULTS
                };


                lastBeerStock =
                    null;


                stopBeerAlertVisuals();


                saveSettings(
                    'Defaults restored'
                );
            }
        );


        // =====================================================
        // BEER
        // =====================================================

        get(
            'mma-beer-enabled'
        )?.addEventListener(
            'change',
            event => {

                cfg.beerEnabled =
                    event.target.checked;

                saveSettings();
            }
        );


        get(
            'mma-beer-key'
        )?.addEventListener(
            'change',
            event => {

                cfg.beerApiKey =
                    event.target.value
                        .trim();


                lastBeerStock =
                    null;


                saveSettings();
            }
        );


        get(
            'mma-toggle-key'
        )?.addEventListener(
            'click',
            () => {

                const input =
                    get(
                        'mma-beer-key'
                    );


                if (!input) {
                    return;
                }


                const showing =
                    input.type ===
                    'text';


                input.type =
                    showing
                        ? 'password'
                        : 'text';


                get(
                    'mma-toggle-key'
                ).textContent =
                    showing
                        ? 'SHOW'
                        : 'HIDE';
            }
        );


        get(
            'mma-beer-interval'
        )?.addEventListener(
            'change',
            event => {

                cfg.beerIntervalSec =
                    Number(
                        event.target.value
                    );


                saveSettings();
            }
        );


        get(
            'mma-beer-page'
        )?.addEventListener(
            'change',
            event => {

                cfg.beerOnPageAlert =
                    event.target.checked;


                saveSettings();


                refreshBeerAlertVisuals();
            }
        );


        get(
            'mma-beer-sound'
        )?.addEventListener(
            'change',
            event => {

                cfg.beerSound =
                    event.target.checked;


                saveSettings();


                if (
                    cfg.beerSound
                ) {

                    unlockAudio();
                }
            }
        );


        get(
            'mma-beer-tab'
        )?.addEventListener(
            'change',
            event => {

                cfg.beerTabFlash =
                    event.target.checked;


                saveSettings();


                refreshBeerAlertVisuals();
            }
        );


        get(
            'mma-beer-desktop'
        )?.addEventListener(
            'change',
            event => {

                cfg.beerDesktopNotification =
                    event.target.checked;


                saveSettings();


                requestDesktopPermissionIfNeeded();
            }
        );


        get(
            'mma-beer-check'
        )?.addEventListener(
            'click',

            async () => {

                await checkBeerStock(
                    true
                );
            }
        );
    }


    // =========================================================
    // RANGE BINDING
    // =========================================================

    function bindRange(
        id,
        setter
    ) {

        const input =
            document.getElementById(
                id
            );


        if (!input) {
            return;
        }


        input.addEventListener(
            'input',
            () => {

                setter(
                    input.value
                );


                saveWithoutRestart();
            }
        );


        input.addEventListener(
            'change',
            () => {

                checkCash();

                showSaved();
            }
        );
    }


    // =========================================================
    // SYNC SETTINGS UI
    // =========================================================

    function syncSettingsUI() {

        if (
            !document.getElementById(
                PANEL_ID
            )
        ) {
            return;
        }


        const setValue =
            (id, value) => {

                const element =
                    document.getElementById(
                        id
                    );


                if (element) {

                    element.value =
                        value;
                }
            };


        const setText =
            (id, value) => {

                const element =
                    document.getElementById(
                        id
                    );


                if (element) {

                    element.textContent =
                        value;
                }
            };


        const setChecked =
            (id, value) => {

                const element =
                    document.getElementById(
                        id
                    );


                if (element) {

                    element.checked =
                        Boolean(value);
                }
            };


        // CASH

        setChecked(
            'mma-cash-enabled',
            cfg.cashEnabled
        );


        setValue(
            'mma-cash-threshold',
            cfg.cashThreshold
        );


        setText(
            'mma-cash-threshold-preview',
            money(
                cfg.cashThreshold
            )
        );


        setText(
            'mma-live-trigger',
            '>' +
            money(
                cfg.cashThreshold
            )
        );


        setValue(
            'mma-cash-color',
            cfg.cashColor
        );


        setValue(
            'mma-cash-color-text',
            cfg.cashColor
                .toUpperCase()
        );


        setValue(
            'mma-cash-width',
            cfg.cashBorderWidth
        );


        setText(
            'mma-cash-width-value',
            Math.round(
                cfg.cashBorderWidth
            )
        );


        setValue(
            'mma-cash-style',
            cfg.cashBorderStyle
        );


        setValue(
            'mma-cash-radius',
            cfg.cashBorderRadius
        );


        setText(
            'mma-cash-radius-value',
            Math.round(
                cfg.cashBorderRadius
            )
        );


        setChecked(
            'mma-cash-flash',
            cfg.cashFlash
        );


        setValue(
            'mma-cash-speed',
            cfg.cashFlashSpeed
        );


        setText(
            'mma-cash-speed-value',
            Number(
                cfg.cashFlashSpeed
            ).toFixed(2)
        );


        setValue(
            'mma-cash-opacity',
            Math.round(
                cfg.cashDimOpacity *
                100
            )
        );


        setText(
            'mma-cash-opacity-value',
            Math.round(
                cfg.cashDimOpacity *
                100
            )
        );


        setValue(
            'mma-cash-glow',
            cfg.cashGlow
        );


        setText(
            'mma-cash-glow-value',
            Math.round(
                cfg.cashGlow
            )
        );


        setChecked(
            'mma-cash-sound',
            cfg.cashSound
        );


        setValue(
            'mma-cash-volume',
            Math.round(
                cfg.cashSoundVolume *
                100
            )
        );


        setText(
            'mma-cash-volume-value',
            Math.round(
                cfg.cashSoundVolume *
                100
            )
        );


        document
            .getElementById(
                'mma-cash-speed'
            )
            ?.closest(
                '.mma-row'
            )
            ?.classList.toggle(
                'mma-disabled',
                !cfg.cashFlash
            );


        document
            .getElementById(
                'mma-cash-opacity'
            )
            ?.closest(
                '.mma-row'
            )
            ?.classList.toggle(
                'mma-disabled',
                !cfg.cashFlash
            );


        updateCashReadout(
            getCurrentCash()
        );


        // BEER

        setChecked(
            'mma-beer-enabled',
            cfg.beerEnabled
        );


        setValue(
            'mma-beer-key',
            cfg.beerApiKey
        );


        setValue(
            'mma-beer-interval',
            cfg.beerIntervalSec
        );


        setChecked(
            'mma-beer-page',
            cfg.beerOnPageAlert
        );


        setChecked(
            'mma-beer-sound',
            cfg.beerSound
        );


        setChecked(
            'mma-beer-tab',
            cfg.beerTabFlash
        );


        setChecked(
            'mma-beer-desktop',
            cfg.beerDesktopNotification
        );


        syncBeerStatusUI();
    }


    // =========================================================
    // CASH STATUS UI
    // =========================================================

    function updateCashReadout(cash) {

        const element =
            document.getElementById(
                'mma-live-cash'
            );


        if (!element) {
            return;
        }


        element.textContent =
            Number.isFinite(cash)

                ? money(cash)

                : '—';


        element.style.color =

            Number.isFinite(cash) &&

            cfg.cashEnabled &&

            cash >
                cfg.cashThreshold

                ? cfg.cashColor

                : '';
    }


    // =========================================================
    // BEER STATUS UI
    // =========================================================

    function syncBeerStatusUI() {

        const status =
            document.getElementById(
                'mma-beer-status'
            );


        const time =
            document.getElementById(
                'mma-beer-time'
            );


        if (status) {

            status.textContent =
                beerStatusText;


            status.style.color =

                beerStatusType ===
                'success'

                    ? '#4caf50'

                    : beerStatusType ===
                        'error'

                        ? '#ff6b6b'

                        : beerStatusType ===
                            'checking'

                            ? '#ffc107'

                            : '';
        }


        if (time) {

            time.textContent =
                beerLastCheckedAt

                    ? (
                        'Last checked: ' +
                        beerLastCheckedAt
                            .toLocaleTimeString()
                    )

                    : '';
        }
    }


    // =========================================================
    // SAVED MESSAGE
    // =========================================================

    function showSaved(
        message = 'Saved'
    ) {

        const element =
            document.getElementById(
                'mma-saved'
            );


        if (!element) {
            return;
        }


        element.textContent =
            message;


        clearTimeout(
            savedMessageTimer
        );


        savedMessageTimer =
            setTimeout(
                () => {

                    element.textContent =
                        '';

                },
                1300
            );
    }


    // =========================================================
    // START
    // =========================================================

    refreshCashCSS();

    checkCash();

    addSettingsUI();

    restartBeerWatcher();


    // Torn dynamically replaces pieces
    // of its UI, so keep checking for
    // the cash element and Settings UI.

    setInterval(
        () => {

            checkCash();


            if (
                onSettingsPage()
            ) {

                addSettingsUI();

                addMobileMenuFallback();
            }

        },
        500
    );

})();