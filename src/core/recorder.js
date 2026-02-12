/**
 * Action Recorder — injects a script into the page that captures user actions
 * and sends them immediately to Node.js via page.exposeFunction.
 *
 * Uses css-selector-generator (https://github.com/fczbkk/css-selector-generator)
 * for robust, unique CSS selector generation.
 *
 * CRITICAL: Actions are written to disk IMMEDIATELY using writeFileSync.
 * This ensures no data loss even on Ctrl+C, SIGINT, or abrupt process exit.
 *
 * Features:
 *   - Interactive start/stop via on-page overlay UI
 *   - Named recordings saved to recordings.json metadata
 *   - Optional auto-start with pre-set name
 */

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

// Load the UMD bundle of css-selector-generator to inject into pages.
// createRequire uses the "require" condition in package.json exports,
// which resolves to the UMD build (build/index.js).
const require = createRequire(import.meta.url);
const cssSelectorGeneratorPath = require.resolve('css-selector-generator');
const CSS_SELECTOR_GENERATOR_LIB = readFileSync(cssSelectorGeneratorPath, 'utf-8');

// ---------------------------------------------------------------------------
// OVERLAY UI — injected HTML/CSS/JS for start/stop recording controls
// ---------------------------------------------------------------------------
const OVERLAY_SCRIPT = `
(function() {
  if (document.getElementById('__sessionsnap_overlay')) return;

  function __sessionsnap_initOverlay() {
  if (document.getElementById('__sessionsnap_overlay')) return;

  // Create overlay container
  var overlay = document.createElement('div');
  overlay.id = '__sessionsnap_overlay';
  overlay.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:13px;user-select:none;';

  // --- Idle state: Start button ---
  var startBtn = document.createElement('button');
  startBtn.id = '__sessionsnap_start_btn';
  startBtn.textContent = '⏺ Start Recording';
  startBtn.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:#10B981;color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,0.2);transition:background 0.2s;';
  startBtn.onmouseenter = function() { startBtn.style.background = '#059669'; };
  startBtn.onmouseleave = function() { startBtn.style.background = '#10B981'; };

  // --- Recording state: Stop button + timer ---
  var recPanel = document.createElement('div');
  recPanel.id = '__sessionsnap_rec_panel';
  recPanel.style.cssText = 'display:none;align-items:center;gap:8px;padding:8px 14px;background:#1F2937;color:#fff;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,0.3);';

  var dot = document.createElement('span');
  dot.style.cssText = 'width:10px;height:10px;border-radius:50%;background:#EF4444;animation:__ss_blink 1s infinite;';
  recPanel.appendChild(dot);

  var timerSpan = document.createElement('span');
  timerSpan.id = '__sessionsnap_timer';
  timerSpan.textContent = '00:00';
  timerSpan.style.cssText = 'font-variant-numeric:tabular-nums;min-width:40px;';
  recPanel.appendChild(timerSpan);

  var countSpan = document.createElement('span');
  countSpan.id = '__sessionsnap_action_count';
  countSpan.textContent = '0 actions';
  countSpan.style.cssText = 'color:#9CA3AF;font-size:12px;margin-left:4px;';
  recPanel.appendChild(countSpan);

  var stopBtn = document.createElement('button');
  stopBtn.textContent = '⏹ Stop';
  stopBtn.style.cssText = 'padding:4px 12px;background:#EF4444;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:12px;font-weight:600;margin-left:6px;transition:background 0.2s;';
  stopBtn.onmouseenter = function() { stopBtn.style.background = '#DC2626'; };
  stopBtn.onmouseleave = function() { stopBtn.style.background = '#EF4444'; };
  recPanel.appendChild(stopBtn);

  overlay.appendChild(startBtn);
  overlay.appendChild(recPanel);

  // --- Name dialog (modal) ---
  var modalBg = document.createElement('div');
  modalBg.id = '__sessionsnap_name_modal';
  modalBg.style.cssText = 'display:none;position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:2147483647;align-items:center;justify-content:center;';

  var modal = document.createElement('div');
  modal.style.cssText = 'background:#fff;border-radius:12px;padding:24px;box-shadow:0 8px 32px rgba(0,0,0,0.3);min-width:340px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;';

  var title = document.createElement('div');
  title.textContent = 'Save Recording';
  title.style.cssText = 'font-size:16px;font-weight:700;color:#111;margin-bottom:12px;';
  modal.appendChild(title);

  var label = document.createElement('label');
  label.textContent = 'Recording name:';
  label.style.cssText = 'display:block;font-size:13px;color:#374151;margin-bottom:6px;';
  modal.appendChild(label);

  var nameInput = document.createElement('input');
  nameInput.id = '__sessionsnap_name_input';
  nameInput.type = 'text';
  nameInput.placeholder = 'e.g. login-flow';
  nameInput.style.cssText = 'width:100%;padding:8px 12px;border:1px solid #D1D5DB;border-radius:6px;font-size:14px;box-sizing:border-box;outline:none;';
  nameInput.onfocus = function() { nameInput.style.borderColor = '#6366F1'; };
  nameInput.onblur = function() { nameInput.style.borderColor = '#D1D5DB'; };
  modal.appendChild(nameInput);

  var btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:16px;';

  var cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Cancel';
  cancelBtn.style.cssText = 'padding:8px 16px;background:#F3F4F6;color:#374151;border:none;border-radius:6px;cursor:pointer;font-size:13px;font-weight:500;';
  btnRow.appendChild(cancelBtn);

  var saveBtn = document.createElement('button');
  saveBtn.textContent = 'Save';
  saveBtn.style.cssText = 'padding:8px 16px;background:#6366F1;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px;font-weight:600;';
  btnRow.appendChild(saveBtn);

  modal.appendChild(btnRow);
  modalBg.appendChild(modal);

  // Add blink animation
  var style = document.createElement('style');
  style.textContent = '@keyframes __ss_blink { 0%,100% { opacity:1 } 50% { opacity:0.3 } }';
  (document.head || document.documentElement).appendChild(style);

  // State
  var recordingStartTime = 0;
  var timerInterval = null;
  var actionCount = 0;

  function formatTime(ms) {
    var s = Math.floor(ms / 1000);
    var m = Math.floor(s / 60);
    s = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function updateTimer() {
    var elapsed = Date.now() - recordingStartTime;
    timerSpan.textContent = formatTime(elapsed);
  }

  function showRecordingUI() {
    startBtn.style.display = 'none';
    recPanel.style.display = 'flex';
    recordingStartTime = Date.now();
    timerInterval = setInterval(updateTimer, 1000);
  }

  function showIdleUI() {
    recPanel.style.display = 'none';
    startBtn.style.display = 'inline-flex';
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  }

  function showSavedUI() {
    recPanel.style.display = 'none';
    startBtn.style.display = 'none';
    // Show a brief "Saved!" message
    var saved = document.createElement('div');
    saved.textContent = '✅ Recording saved!';
    saved.style.cssText = 'padding:8px 16px;background:#10B981;color:#fff;border-radius:8px;font-size:13px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,0.2);';
    overlay.appendChild(saved);
    setTimeout(function() {
      saved.remove();
      showIdleUI();
    }, 2000);
  }

  // Increment action counter (called from recorder send())
  window.__sessionsnap_overlay_increment = function() {
    actionCount++;
    var el = document.getElementById('__sessionsnap_action_count');
    if (el) el.textContent = actionCount + ' action' + (actionCount !== 1 ? 's' : '');
  };

  // Start button click
  startBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    e.preventDefault();
    showRecordingUI();
    window.__sessionsnap_recording_started = true;
    // Signal Node.js
    if (typeof window.__sessionsnap_start_recording === 'function') {
      window.__sessionsnap_start_recording();
    }
  });

  // Stop button click
  stopBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    e.preventDefault();
    window.__sessionsnap_recording_started = false;
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }

    // Check if name was pre-set
    if (window.__sessionsnap_preset_name) {
      // Auto-save with preset name
      if (typeof window.__sessionsnap_stop_recording === 'function') {
        window.__sessionsnap_stop_recording(window.__sessionsnap_preset_name);
      }
      showSavedUI();
    } else {
      // Show name dialog
      modalBg.style.display = 'flex';
      nameInput.value = '';
      setTimeout(function() { nameInput.focus(); }, 100);
    }
  });

  // Modal: Save
  saveBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    e.preventDefault();
    var name = nameInput.value.trim();
    if (!name) {
      nameInput.style.borderColor = '#EF4444';
      nameInput.focus();
      return;
    }
    modalBg.style.display = 'none';
    if (typeof window.__sessionsnap_stop_recording === 'function') {
      window.__sessionsnap_stop_recording(name);
    }
    showSavedUI();
  });

  // Modal: Cancel (resume recording)
  cancelBtn.addEventListener('click', function(e) {
    e.stopPropagation();
    e.preventDefault();
    modalBg.style.display = 'none';
    window.__sessionsnap_recording_started = true;
    showRecordingUI();
  });

  // Enter key in name input
  nameInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveBtn.click();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelBtn.click();
    }
  });

  // NOTE: Overlay interactions are filtered out in the recorder via isOverlayEvent().
  // We do NOT use stopPropagation here because capture-phase stopPropagation on a parent
  // would block events from reaching child elements (startBtn, stopBtn, nameInput, etc.).

  // --- Viewport resize guard ---
  // Puppeteer/Playwright with defaultViewport emulate the CSS viewport via CDP,
  // so window.innerWidth/innerHeight may NOT change when the physical window is resized.
  // We track BOTH inner (CSS viewport) and outer (physical window) dimensions.
  var __ss_initial_innerW = window.innerWidth;
  var __ss_initial_innerH = window.innerHeight;
  var __ss_initial_outerW = window.outerWidth;
  var __ss_initial_outerH = window.outerHeight;
  var __ss_resize_warned = false;

  function __ss_checkResize() {
    if (__ss_resize_warned) return;
    if (!window.__sessionsnap_recording_started) return;

    var innerW = window.innerWidth;
    var innerH = window.innerHeight;
    var outerW = window.outerWidth;
    var outerH = window.outerHeight;

    var innerChanged = Math.abs(innerW - __ss_initial_innerW) > 10 || Math.abs(innerH - __ss_initial_innerH) > 10;
    var outerChanged = Math.abs(outerW - __ss_initial_outerW) > 30 || Math.abs(outerH - __ss_initial_outerH) > 30;

    if (!innerChanged && !outerChanged) return;

    __ss_resize_warned = true;

    var fromSize = __ss_initial_innerW + 'x' + __ss_initial_innerH;
    var toSize = innerW + 'x' + innerH;
    if (outerChanged && !innerChanged) {
      fromSize = __ss_initial_outerW + 'x' + __ss_initial_outerH + ' (window)';
      toSize = outerW + 'x' + outerH + ' (window)';
    }

    // Show warning banner
    var banner = document.createElement('div');
    banner.style.cssText = 'position:fixed;top:0;left:0;width:100%;z-index:2147483647;background:#DC2626;color:#fff;padding:14px 20px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:14px;font-weight:600;text-align:center;box-shadow:0 4px 12px rgba(0,0,0,0.3);';
    banner.textContent = '⚠ Window resized (' + fromSize + ' → ' + toSize + ')! Recording cancelled.';
    (document.body || document.documentElement).appendChild(banner);

    // Signal Node.js to cancel recording
    if (typeof window.__sessionsnap_resize_cancel === 'function') {
      window.__sessionsnap_resize_cancel(fromSize, toSize);
    }
  }

  // Listen for CSS viewport resize events
  window.addEventListener('resize', __ss_checkResize);

  // Poll for physical window (outerWidth/outerHeight) changes every 500ms
  // This catches resizes that don't trigger the 'resize' event (emulated viewport)
  var __ss_resizePoll = setInterval(__ss_checkResize, 500);

  // Auto-start if flag was set before overlay injection
  if (window.__sessionsnap_recording_started) {
    showRecordingUI();
  }

  document.body.appendChild(overlay);
  document.body.appendChild(modalBg);
  } // end __sessionsnap_initOverlay

  // Wait for DOM to be ready before appending overlay elements
  if (document.body) {
    __sessionsnap_initOverlay();
  } else {
    document.addEventListener('DOMContentLoaded', __sessionsnap_initOverlay);
    // Fallback: also check periodically in case DOMContentLoaded already fired
    var __ss_poll = setInterval(function() {
      if (document.body) {
        clearInterval(__ss_poll);
        __sessionsnap_initOverlay();
      }
    }, 50);
  }
})();
`;

// ---------------------------------------------------------------------------
// RECORDER SCRIPT — captures user actions and sends them to Node.js
// ---------------------------------------------------------------------------
const INJECTED_SCRIPT = `
(function() {
  if (window.__sessionsnap_recorder_active) return;
  window.__sessionsnap_recorder_active = true;

  // Recording state: actions only captured when this is true
  // This is set by the overlay UI or auto-start
  if (typeof window.__sessionsnap_recording_started === 'undefined') {
    window.__sessionsnap_recording_started = false;
  }

  // css-selector-generator is available as window.CssSelectorGenerator.getCssSelector

  // Walk up from the raw target to the nearest interactive/identifiable element
  var INTERACTIVE = ['A','BUTTON','INPUT','TEXTAREA','SELECT','LABEL','FORM','DETAILS','SUMMARY'];
  function closestUseful(el) {
    var cur = el;
    for (var i = 0; i < 5 && cur && cur !== document.body; i++) {
      if (INTERACTIVE.indexOf(cur.tagName) !== -1) return cur;
      if (cur.id) return cur;
      if (cur.getAttribute && (cur.getAttribute('data-testid') || cur.getAttribute('data-test') || cur.getAttribute('data-cy'))) return cur;
      if (cur.getAttribute && cur.getAttribute('role')) return cur;
      cur = cur.parentElement;
    }
    return el;
  }

  // CSS-in-JS blacklist patterns
  var cssInJsBlacklist = [
    /^\\.(css|sc|emotion|styled|tw|svelte)-/,
    /^\\.[a-z]{1,3}[A-Z][a-zA-Z]{2,}$/,
    /^\\.[a-f0-9]{5,}$/i,
    /^\\._/,
  ];

  // Hover-state class blacklist — classes added dynamically on hover/focus/active
  // that won't exist before the interaction, making selectors unreplayable.
  var hoverStateBlacklist = [
    // CSS-in-JS (same as above)
    /^\\.(css|sc|emotion|styled|tw|svelte)-/,
    /^\\.[a-z]{1,3}[A-Z][a-zA-Z]{2,}$/,
    /^\\.[a-f0-9]{5,}$/i,
    /^\\._/,
    // State classes: *-open, *-active, *-hover, *-visible, *-show, etc.
    /-(open|opened|active|hover|hovered|focus|focused|visible|show|shown|selected|highlighted|pressed|entered|expanded|collapsed)$/i,
    // Ant Design state classes
    /^\\.(ant|antd)-.*-(open|active|focused|selected|checked|disabled|loading)$/,
    /^\\.ant-dropdown-open$/,
    // Bootstrap state classes
    /^\\.(show|open|active|hover|focus|collapse|collapsing|fade)$/,
    // Material UI state classes
    /^\\.Mui-(active|focused|selected|expanded|checked|disabled|error)/,
    // Element Plus / Vuetify / general frameworks
    /^\\.(is|el|v)-[a-z]+-?(open|active|focus|hover|visible|show|selected|expanded)/i,
    // Generic state patterns
    /^\\.(active|open|show|shown|visible|hover|focus|selected|expanded|collapsed|pressed|entered)$/i,
    // aria-state driven class toggles (common pattern)
    /^\\.\\[aria-/,
  ];

  var selectorWhitelist = [
    /^#/,                      // IDs
    /data-testid/,             // test IDs
    /data-test/,
    /data-cy/,
    /\\[name=/,                 // name attributes
    /\\[aria-label=/,           // accessibility
    /\\[role=/,
    /\\[href=/,                 // links
    /\\[placeholder=/,          // inputs
  ];

  function getSelector(el) {
    if (!el || !el.tagName) return 'unknown';

    // Walk up to a meaningful element
    var useful = closestUseful(el);

    try {
      if (typeof CssSelectorGenerator !== 'undefined' && CssSelectorGenerator.getCssSelector) {
        return CssSelectorGenerator.getCssSelector(useful, {
          selectors: ['id', 'attribute', 'class', 'tag', 'nthoftype'],
          blacklist: cssInJsBlacklist,
          whitelist: selectorWhitelist,
          combineWithinSelector: true,
          combineBetweenSelectors: true,
          includeTag: false,
          maxCombinations: 50,
          maxCandidates: 10,
        });
      }
    } catch (e) {
      // library failed — use basic fallback
    }

    // Fallback: tag name
    return useful.tagName.toLowerCase();
  }

  // Hover-specific selector: excludes dynamically-added state classes
  // so the selector stays valid BEFORE the hover interaction.
  function getHoverSelector(el) {
    if (!el || !el.tagName) return 'unknown';

    try {
      if (typeof CssSelectorGenerator !== 'undefined' && CssSelectorGenerator.getCssSelector) {
        return CssSelectorGenerator.getCssSelector(el, {
          selectors: ['id', 'attribute', 'class', 'tag', 'nthoftype'],
          blacklist: hoverStateBlacklist,
          whitelist: selectorWhitelist,
          combineWithinSelector: true,
          combineBetweenSelectors: true,
          includeTag: false,
          maxCombinations: 50,
          maxCandidates: 10,
        });
      }
    } catch (e) {
      // library failed — use basic fallback
    }

    return el.tagName.toLowerCase();
  }

  // Check if the event target is inside the sessionsnap overlay/modal
  function isOverlayEvent(e) {
    var el = e.target;
    while (el) {
      if (el.id === '__sessionsnap_overlay' || el.id === '__sessionsnap_name_modal') return true;
      el = el.parentElement;
    }
    return false;
  }

  function send(action) {
    // Only send if recording is active
    if (!window.__sessionsnap_recording_started) return;

    action.timestamp = Date.now();
    action.url = location.href;
    try {
      if (typeof window.__sessionsnap_push === 'function') {
        window.__sessionsnap_push(JSON.stringify(action));
      }
      // Update overlay action counter
      if (typeof window.__sessionsnap_overlay_increment === 'function') {
        window.__sessionsnap_overlay_increment();
      }
    } catch (e) {
      // silently ignore if binding is not yet available
    }
  }

  // --- Click ---
  document.addEventListener('click', function(e) {
    if (isOverlayEvent(e)) return;
    var el = e.target;
    send({
      type: 'click',
      selector: getSelector(el),
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || '').slice(0, 100).trim(),
      x: e.clientX,
      y: e.clientY,
    });
  }, true);

  // --- Double click ---
  document.addEventListener('dblclick', function(e) {
    if (isOverlayEvent(e)) return;
    var el = e.target;
    send({
      type: 'dblclick',
      selector: getSelector(el),
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || '').slice(0, 100).trim(),
      x: e.clientX,
      y: e.clientY,
    });
  }, true);

  // --- Hover (debounced 200ms, interactive/hoverable elements only) ---
  // mouseenter does NOT bubble — use mouseover which bubbles up to document.
  // Dedicated closestHoverable: walks further up (8 levels), considers
  // nav items, menu triggers, roles, aria attributes — not just INTERACTIVE tags.
  var HOVERABLE = ['A','BUTTON','INPUT','TEXTAREA','SELECT','LABEL','FORM','DETAILS','SUMMARY','LI','NAV','HEADER','FOOTER'];
  var HOVER_ROLES = ['menuitem','tab','option','treeitem','listbox','menu','tablist','toolbar','tooltip'];
  function closestHoverable(el) {
    var cur = el;
    for (var i = 0; i < 8 && cur && cur !== document.body; i++) {
      if (HOVERABLE.indexOf(cur.tagName) !== -1) return cur;
      if (cur.id) return cur;
      if (cur.getAttribute) {
        if (cur.getAttribute('data-testid') || cur.getAttribute('data-test') || cur.getAttribute('data-cy')) return cur;
        var role = cur.getAttribute('role');
        if (role && HOVER_ROLES.indexOf(role) !== -1) return cur;
        if (cur.getAttribute('aria-haspopup') || cur.getAttribute('aria-expanded') !== null) return cur;
        if (cur.getAttribute('data-toggle') || cur.getAttribute('data-bs-toggle')) return cur;
      }
      cur = cur.parentElement;
    }
    return el;
  }

  var hoverQueue = [];
  var hoverFlushTimer = null;
  var lastHoverEl = null;
  var HOVER_DEBOUNCE = 150;
  var HOVER_FLUSH_INTERVAL = 300;

  function flushHoverQueue() {
    if (hoverQueue.length === 0) return;
    // Send all queued hovers (deduplicated by element reference)
    var seen = [];
    for (var i = 0; i < hoverQueue.length; i++) {
      var item = hoverQueue[i];
      if (seen.indexOf(item.el) === -1) {
        seen.push(item.el);
        send({
          type: 'hover',
          selector: getHoverSelector(item.el),
          tag: item.el.tagName.toLowerCase(),
          text: (item.el.innerText || '').slice(0, 100).trim(),
          x: item.x,
          y: item.y,
        });
      }
    }
    hoverQueue = [];
  }

  var hoverTimer = null;
  document.addEventListener('mouseover', function(e) {
    if (isOverlayEvent(e)) return;
    var el = e.target;
    if (!el || !el.tagName) return;
    var useful = closestHoverable(el);
    // Only record if we found a meaningful parent or the element itself is hoverable
    if (useful === el && HOVERABLE.indexOf(el.tagName) === -1 && !(el.getAttribute && el.getAttribute('role'))) return;
    // Skip if same element as last hover (unless element was detached from DOM)
    if (useful === lastHoverEl && useful.isConnected !== false) return;

    // Record mouse's actual position for hover (e.clientX, e.clientY)
    // This captures where the user actually moved the mouse
    var x = Math.round(e.clientX);
    var y = Math.round(e.clientY);

    var coords = { el: useful, x: x, y: y };

    // Debounce per transition: wait HOVER_DEBOUNCE ms, then queue
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(function() {
      lastHoverEl = useful;
      hoverQueue.push(coords);
      // Schedule a flush if not already pending
      if (!hoverFlushTimer) {
        hoverFlushTimer = setTimeout(function() {
          hoverFlushTimer = null;
          flushHoverQueue();
        }, HOVER_FLUSH_INTERVAL);
      }
    }, HOVER_DEBOUNCE);
  }, true);

  // Also flush on click/navigation so queued hovers are not lost
  document.addEventListener('click', function() {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    flushHoverQueue();
  }, true);
  window.addEventListener('beforeunload', function() {
    flushHoverQueue();
  });

  // --- Mouse Movement (strict tracking for precise replay) ---
  // Record all mouse movements with debouncing to capture precise path
  var mouseMoveQueue = [];
  var mouseMoveFlushTimer = null;
  var lastMouseMoveTime = 0;
  var MOUSE_MOVE_DEBOUNCE = 16; // ~60fps (16ms between moves)
  var MOUSE_MOVE_FLUSH_INTERVAL = 100; // Flush queue every 100ms

  function flushMouseMoveQueue() {
    if (mouseMoveQueue.length === 0) return;
    // Send all queued mouse movements
    for (var i = 0; i < mouseMoveQueue.length; i++) {
      var move = mouseMoveQueue[i];
      send({
        type: 'mousemove',
        x: move.x,
        y: move.y,
      });
    }
    mouseMoveQueue = [];
  }

  var mouseMoveTimer = null;
  document.addEventListener('mousemove', function(e) {
    if (isOverlayEvent(e)) return;
    var now = Date.now();
    // Throttle to ~60fps (16ms minimum between moves)
    if (now - lastMouseMoveTime < MOUSE_MOVE_DEBOUNCE) return;
    lastMouseMoveTime = now;

    var x = Math.round(e.clientX);
    var y = Math.round(e.clientY);

    mouseMoveQueue.push({ x: x, y: y });

    // Schedule flush if not already pending
    if (!mouseMoveFlushTimer) {
      mouseMoveFlushTimer = setTimeout(function() {
        mouseMoveFlushTimer = null;
        flushMouseMoveQueue();
      }, MOUSE_MOVE_FLUSH_INTERVAL);
    }
  }, true);

  // Flush mouse moves on click/navigation/unload
  document.addEventListener('click', function() {
    if (mouseMoveTimer) { clearTimeout(mouseMoveTimer); mouseMoveTimer = null; }
    flushMouseMoveQueue();
  }, true);
  window.addEventListener('beforeunload', function() {
    flushMouseMoveQueue();
  });

  // --- Input (debounced 500ms per element) ---
  var inputTimers = new WeakMap();
  document.addEventListener('input', function(e) {
    if (isOverlayEvent(e)) return;
    var el = e.target;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      if (inputTimers.has(el)) clearTimeout(inputTimers.get(el));
      inputTimers.set(el, setTimeout(function() {
        send({
          type: 'input',
          selector: getSelector(el),
          tag: el.tagName.toLowerCase(),
          inputType: el.type || '',
          value: el.type === 'password' ? '***' : el.value,
        });
      }, 500));
    }
  }, true);

  // --- Select / Checkbox / Radio change ---
  document.addEventListener('change', function(e) {
    if (isOverlayEvent(e)) return;
    var el = e.target;
    if (el.tagName === 'SELECT') {
      send({
        type: 'select',
        selector: getSelector(el),
        value: el.value,
        text: (el.options[el.selectedIndex] || {}).text || '',
      });
    } else if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
      send({
        type: 'checkbox',
        selector: getSelector(el),
        inputType: el.type,
        checked: el.checked,
        name: el.name || '',
        value: el.value || '',
      });
    } else if (el.tagName === 'INPUT' && el.type === 'file') {
      var names = [];
      if (el.files) {
        for (var i = 0; i < el.files.length; i++) names.push(el.files[i].name);
      }
      send({
        type: 'file',
        selector: getSelector(el),
        fileNames: names,
        fileCount: names.length,
      });
    }
  }, true);

  // --- Keydown (special keys & modifier combos only) ---
  var SPECIAL_KEYS = ['Enter','Escape','Tab','Backspace','Delete','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12'];
  document.addEventListener('keydown', function(e) {
    if (isOverlayEvent(e)) return;
    var isSpecial = SPECIAL_KEYS.indexOf(e.key) !== -1;
    var hasModifier = e.ctrlKey || e.metaKey || e.altKey;
    if (!isSpecial && !hasModifier) return;
    // Skip bare modifier key presses (Control, Meta, Alt, Shift alone)
    if (['Control','Meta','Alt','Shift'].indexOf(e.key) !== -1) return;
    var combo = '';
    if (e.ctrlKey) combo += 'Ctrl+';
    if (e.metaKey) combo += 'Meta+';
    if (e.altKey) combo += 'Alt+';
    if (e.shiftKey && !isSpecial) combo += 'Shift+';
    combo += e.key;
    var target = e.target;
    send({
      type: 'keydown',
      key: e.key,
      combo: combo,
      selector: getSelector(target),
      tag: target.tagName.toLowerCase(),
    });
  }, true);

  // --- Form submit ---
  document.addEventListener('submit', function(e) {
    if (isOverlayEvent(e)) return;
    var form = e.target;
    send({
      type: 'submit',
      selector: getSelector(form),
      action: form.action || '',
      method: form.method || 'get',
    });
  }, true);

  // --- Scroll (debounced 400ms, supports both window and inner element scrolls) ---
  // scroll events do NOT bubble, but capture phase on document catches them all.
  var scrollTimers = new WeakMap();
  var windowScrollTimer = null;
  document.addEventListener('scroll', function(e) {
    var target = e.target;

    // Window / document-level scroll
    if (target === document || target === document.documentElement) {
      if (windowScrollTimer) clearTimeout(windowScrollTimer);
      windowScrollTimer = setTimeout(function() {
        send({
          type: 'scroll',
          target: 'window',
          scrollX: Math.round(window.scrollX || window.pageXOffset || 0),
          scrollY: Math.round(window.scrollY || window.pageYOffset || 0),
          scrollHeight: document.documentElement.scrollHeight,
          viewportHeight: window.innerHeight,
        });
      }, 400);
      return;
    }

    // Inner element scroll — must be an element with overflow
    if (target && target.nodeType === 1) {
      if (scrollTimers.has(target)) clearTimeout(scrollTimers.get(target));
      scrollTimers.set(target, setTimeout(function() {
        send({
          type: 'scroll',
          target: 'element',
          selector: getSelector(target),
          tag: target.tagName.toLowerCase(),
          scrollLeft: Math.round(target.scrollLeft),
          scrollTop: Math.round(target.scrollTop),
          scrollWidth: target.scrollWidth,
          scrollHeight: target.scrollHeight,
          clientWidth: target.clientWidth,
          clientHeight: target.clientHeight,
        });
      }, 400));
    }
  }, true);

  // --- SPA navigation tracking ---
  var lastUrl = location.href;
  function checkNav() {
    if (location.href !== lastUrl) {
      send({ type: 'navigation', from: lastUrl, to: location.href });
      lastUrl = location.href;
    }
  }
  var target = document.body || document.documentElement;
  if (target) {
    var obs = new MutationObserver(checkNav);
    obs.observe(target, { childList: true, subtree: true });
  }
  window.addEventListener('popstate', checkNav);
  window.addEventListener('hashchange', checkNav);

  console.log('[sessionsnap] Action recorder active (12 action types).');
})();
`;

// Full script to inject: library + recorder + overlay
const FULL_INJECT_SCRIPT = CSS_SELECTOR_GENERATOR_LIB + ';\n' + INJECTED_SCRIPT + '\n' + OVERLAY_SCRIPT;

export function getInjectedScript() {
  return FULL_INJECT_SCRIPT;
}

function describeAction(action) {
  switch (action.type) {
    case 'click':
      return `click ${action.selector}${action.text ? ' "' + action.text.slice(0, 40) + '"' : ''}`;
    case 'dblclick':
      return `dblclick ${action.selector}${action.text ? ' "' + action.text.slice(0, 40) + '"' : ''}`;
    case 'hover':
      return `hover ${action.selector}${action.text ? ' "' + action.text.slice(0, 40) + '"' : ''} (${action.x}, ${action.y})`;
    case 'mousemove':
      return `mousemove → (${action.x}, ${action.y})`;
    case 'input':
      return `input ${action.selector} → ${action.value === '***' ? '(password)' : '"' + String(action.value).slice(0, 30) + '"'}`;
    case 'select':
      return `select ${action.selector} → "${action.text || action.value}"`;
    case 'checkbox':
      return `checkbox ${action.selector} ${action.checked ? '☑' : '☐'} (${action.inputType})`;
    case 'keydown':
      return `keydown [${action.combo}] on ${action.selector}`;
    case 'submit':
      return `submit ${action.selector}`;
    case 'scroll':
      if (action.target === 'element') return `scroll ${action.selector} → (${action.scrollLeft}, ${action.scrollTop})`;
      return `scroll window → (${action.scrollX}, ${action.scrollY})`;
    case 'file':
      return `file ${action.selector} → ${action.fileCount} file(s): ${(action.fileNames || []).join(', ')}`;
    case 'navigation':
      return `navigate → ${action.to}`;
    default:
      return `${action.type}`;
  }
}

/**
 * Set up interactive action recording on a page.
 *
 * The recorder injects an overlay UI with Start/Stop buttons.
 * Actions are only captured when recording is active.
 *
 * Options:
 *   - autoStart: If true, recording starts immediately (default: false)
 *   - name: Pre-set recording name. If provided with autoStart, no name dialog shown.
 *   - onStop: Callback when recording is stopped. Called with (name, actions, filePath).
 *
 * Actions are immediately:
 *   1. Pushed to an in-memory array
 *   2. Written to disk with writeFileSync (crash-safe)
 *   3. Logged to the console in real-time
 *
 * @param {object} page - Puppeteer or Playwright page
 * @param {'puppeteer'|'playwright'} runner
 * @param {string} profileDir - Absolute path to the profile directory
 * @param {object} [options={}] - Recording options
 * @returns {Promise<{ getActions, count, filePath, waitForStop }>}
 */
export async function setupRecorder(page, runner, profileDir, options = {}) {
  const { autoStart = false, name: presetName = null, onStop = null } = options;
  const actions = [];
  let isRecording = false;
  let currentFilePath = null;
  let stopResolve = null;

  // Promise that resolves when recording is stopped via UI
  const stopPromise = new Promise((resolve) => {
    stopResolve = resolve;
  });

  // Create initial file path (will be renamed on stop if name is given)
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const initialFileName = presetName
    ? `actions-${presetName.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`
    : `actions-recording-${ts}.json`;
  currentFilePath = join(profileDir, initialFileName);

  // Ensure profile dir exists (sync for safety)
  mkdirSync(profileDir, { recursive: true });

  // Write initial empty file so it exists even if no actions are recorded
  writeFileSync(currentFilePath, '[]', 'utf-8');

  // 1. Expose the push callback — survives navigations
  await page.exposeFunction('__sessionsnap_push', (jsonStr) => {
    if (!isRecording) return;
    try {
      const action = JSON.parse(jsonStr);
      actions.push(action);

      // IMMEDIATELY write to disk — survives any crash/SIGINT/kill
      try {
        writeFileSync(currentFilePath, JSON.stringify(actions, null, 2), 'utf-8');
      } catch { /* disk write failed — at least we have in-memory */ }

      // Real-time log
      const desc = describeAction(action);
      console.log(`[sessionsnap] 🔴 REC [${actions.length}] ${desc}`);
    } catch { /* malformed JSON — skip */ }
  });

  // 2. Expose start/stop signals from browser
  await page.exposeFunction('__sessionsnap_start_recording', () => {
    isRecording = true;
    console.log('[sessionsnap] ▶ Recording started.');
  });

  await page.exposeFunction('__sessionsnap_stop_recording', async (recordingName) => {
    isRecording = false;
    const finalName = recordingName || presetName || `recording-${ts}`;
    const safeName = finalName.replace(/[^a-zA-Z0-9_-]/g, '_');
    const finalFileName = `actions-${safeName}.json`;
    const finalFilePath = join(profileDir, finalFileName);

    // Rename file if name differs from initial
    if (finalFilePath !== currentFilePath) {
      try {
        // Write to final path
        writeFileSync(finalFilePath, JSON.stringify(actions, null, 2), 'utf-8');
        // Remove initial file (best effort)
        try {
          const { unlinkSync } = await import('node:fs');
          if (currentFilePath !== finalFilePath) {
            unlinkSync(currentFilePath);
          }
        } catch { /* ignore */ }
        currentFilePath = finalFilePath;
      } catch {
        // Keep original file path if rename fails
      }
    } else {
      // Final write to ensure latest actions are saved
      try {
        writeFileSync(currentFilePath, JSON.stringify(actions, null, 2), 'utf-8');
      } catch { /* ignore */ }
    }

    console.log(`[sessionsnap] ⏹ Recording stopped: "${finalName}" (${actions.length} actions) → ${currentFilePath}`);

    if (onStop) {
      try {
        await onStop(finalName, actions, currentFilePath);
      } catch (err) {
        console.error(`[sessionsnap] Error in onStop callback: ${err.message}`);
      }
    }

    if (stopResolve) {
      stopResolve({ name: finalName, actions, filePath: currentFilePath });
    }
  });

  // 3. Expose resize cancel handler
  let resizeCancelled = false;
  await page.exposeFunction('__sessionsnap_resize_cancel', async (originalSize, newSize) => {
    if (resizeCancelled) return;
    resizeCancelled = true;
    isRecording = false;

    console.error(`\n[sessionsnap] ⚠ RECORDING CANCELLED — Window resized from ${originalSize} to ${newSize}`);
    console.error(`[sessionsnap] Tests must be recorded at a fixed viewport to ensure reliable replay.`);
    console.error(`[sessionsnap] Recorded ${actions.length} actions have been discarded.\n`);

    // Clear actions file
    try {
      writeFileSync(currentFilePath, '[]', 'utf-8');
    } catch { /* ignore */ }

    if (stopResolve) {
      stopResolve({ name: null, actions: [], filePath: currentFilePath, cancelled: true, reason: 'resize' });
    }
  });

  // 4. Expose recording state query (for new pages after navigation)
  await page.exposeFunction('__sessionsnap_is_recording', () => {
    return isRecording;
  });

  // 5. Build the inject script with auto-start and preset name settings
  const autoStartScript = `
    window.__sessionsnap_recording_started = ${autoStart ? 'true' : 'false'};
    window.__sessionsnap_preset_name = ${presetName ? JSON.stringify(presetName) : 'null'};
  `;
  const fullScript = autoStartScript + '\n' + FULL_INJECT_SCRIPT;

  // 6. Register script for all future new-document events
  if (runner === 'puppeteer') {
    await page.evaluateOnNewDocument(fullScript);
  } else {
    await page.context().addInitScript(fullScript);
  }

  // 7. Inject into the current document right now
  await page.evaluate(fullScript).catch(() => {});

  // 8. If autoStart, set recording active on Node.js side
  if (autoStart) {
    isRecording = true;
    console.log('[sessionsnap] ▶ Recording started (auto-start).');
  }

  console.log(`[sessionsnap] Action recorder enabled. ${autoStart ? 'Recording active.' : 'Click "Start Recording" to begin.'}`);

  return {
    getActions() {
      return actions;
    },
    get count() {
      return actions.length;
    },
    get filePath() {
      return currentFilePath;
    },
    get recording() {
      return isRecording;
    },
    /** Resolves when user clicks Stop in the overlay */
    waitForStop() {
      return stopPromise;
    },
  };
}
