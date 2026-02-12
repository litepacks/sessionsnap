/**
 * QA Toolbar — injected into browser pages for screenshot capture
 * and page annotation features.
 *
 * Used by both `open` and `record` commands.
 * The `record` command appends additional recording controls via the toolbar slot.
 */

import { saveScreenshot } from '../store.js';

// ---------------------------------------------------------------------------
// TOOLBAR SCRIPT — injected into the browser page
// ---------------------------------------------------------------------------
export const TOOLBAR_SCRIPT = `
(function() {
  if (document.getElementById('__sessionsnap_toolbar')) return;

  function __sessionsnap_initToolbar() {
    if (document.getElementById('__sessionsnap_toolbar')) return;

    // --- Styles ---
    var style = document.createElement('style');
    style.id = '__sessionsnap_toolbar_styles';
    style.textContent = [
      '@keyframes __ss_blink { 0%,100% { opacity:1 } 50% { opacity:0.3 } }',
      '@keyframes __ss_fadein { from { opacity:0; transform:translateY(-4px) } to { opacity:1; transform:translateY(0) } }',
      '.__ss_pin:hover .__ss_pin_tooltip { display:block !important; }',
      '.__ss_pin:hover .__ss_pin_delete { display:flex !important; }',
    ].join('\\n');
    (document.head || document.documentElement).appendChild(style);

    // --- Toolbar container ---
    var toolbar = document.createElement('div');
    toolbar.id = '__sessionsnap_toolbar';
    toolbar.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;display:flex;align-items:center;gap:6px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;font-size:13px;user-select:none;';

    // --- Screenshot button ---
    var screenshotBtn = document.createElement('button');
    screenshotBtn.id = '__sessionsnap_screenshot_btn';
    screenshotBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';
    screenshotBtn.title = 'Take Screenshot';
    screenshotBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;background:#1F2937;color:#9CA3AF;border:none;border-radius:8px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.2);transition:all 0.2s;';
    screenshotBtn.onmouseenter = function() { screenshotBtn.style.background = '#10B981'; screenshotBtn.style.color = '#fff'; };
    screenshotBtn.onmouseleave = function() { screenshotBtn.style.background = '#1F2937'; screenshotBtn.style.color = '#9CA3AF'; };

    // --- Annotate toggle button ---
    var annotateBtn = document.createElement('button');
    annotateBtn.id = '__sessionsnap_annotate_btn';
    annotateBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
    annotateBtn.title = 'Toggle Annotation Mode';
    annotateBtn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;background:#1F2937;color:#9CA3AF;border:none;border-radius:8px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.2);transition:all 0.2s;';

    // --- Slot for recording controls (populated by recorder.js) ---
    var slot = document.createElement('div');
    slot.id = '__sessionsnap_toolbar_slot';
    slot.style.cssText = 'display:flex;align-items:center;gap:6px;';

    toolbar.appendChild(screenshotBtn);
    toolbar.appendChild(annotateBtn);
    toolbar.appendChild(slot);

    // --- Annotation state ---
    var annotateMode = false;
    window.__sessionsnap_annotate_mode = false;
    var annotations = [];
    var annotationCounter = 0;

    // --- Annotation pin container ---
    var pinContainer = document.createElement('div');
    pinContainer.id = '__sessionsnap_annotation_container';
    pinContainer.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;z-index:2147483646;pointer-events:none;';

    // --- Annotation popup (fixed position, viewport coords) ---
    var popup = document.createElement('div');
    popup.id = '__sessionsnap_annotation_popup';
    popup.style.cssText = 'display:none;position:fixed;z-index:2147483647;background:#fff;border-radius:10px;padding:14px;box-shadow:0 4px 20px rgba(0,0,0,0.25);min-width:260px;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;animation:__ss_fadein 0.15s ease;';

    var popupLabel = document.createElement('div');
    popupLabel.textContent = 'Add Note';
    popupLabel.style.cssText = 'font-size:13px;font-weight:700;color:#111;margin-bottom:8px;';
    popup.appendChild(popupLabel);

    var popupTextarea = document.createElement('textarea');
    popupTextarea.id = '__sessionsnap_annotation_input';
    popupTextarea.placeholder = 'Describe the issue or note...';
    popupTextarea.style.cssText = 'width:100%;height:60px;padding:8px 10px;border:1px solid #D1D5DB;border-radius:6px;font-size:13px;box-sizing:border-box;outline:none;resize:vertical;font-family:inherit;';
    popupTextarea.onfocus = function() { popupTextarea.style.borderColor = '#6366F1'; };
    popupTextarea.onblur = function() { popupTextarea.style.borderColor = '#D1D5DB'; };
    popup.appendChild(popupTextarea);

    var popupBtns = document.createElement('div');
    popupBtns.style.cssText = 'display:flex;gap:6px;justify-content:flex-end;margin-top:8px;';

    var popupCancel = document.createElement('button');
    popupCancel.textContent = 'Cancel';
    popupCancel.style.cssText = 'padding:6px 12px;background:#F3F4F6;color:#374151;border:none;border-radius:6px;cursor:pointer;font-size:12px;font-weight:500;';
    popupBtns.appendChild(popupCancel);

    var popupSave = document.createElement('button');
    popupSave.textContent = 'Save';
    popupSave.style.cssText = 'padding:6px 12px;background:#4F46E5;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:12px;font-weight:600;';
    popupBtns.appendChild(popupSave);

    popup.appendChild(popupBtns);

    // --- Toast notification helper ---
    function showToast(msg, color) {
      var toast = document.createElement('div');
      toast.style.cssText = 'position:fixed;top:60px;right:12px;z-index:2147483647;padding:8px 16px;background:' + (color || '#10B981') + ';color:#fff;border-radius:8px;font-size:13px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,0.2);animation:__ss_fadein 0.15s ease;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;';
      toast.textContent = msg;
      document.body.appendChild(toast);
      setTimeout(function() { toast.remove(); }, 1500);
    }
    // Expose for external use (e.g., recording controls)
    window.__sessionsnap_showToast = showToast;

    // --- Screenshot button click ---
    screenshotBtn.addEventListener('click', function(e) {
      e.stopPropagation();
      e.preventDefault();
      screenshotBtn.style.background = '#10B981';
      screenshotBtn.style.color = '#fff';
      setTimeout(function() {
        screenshotBtn.style.background = '#1F2937';
        screenshotBtn.style.color = '#9CA3AF';
      }, 300);
      if (typeof window.__sessionsnap_take_screenshot === 'function') {
        window.__sessionsnap_take_screenshot().then(function() {
          showToast('\\u{1F4F8} Screenshot captured!', '#10B981');
        }).catch(function() {
          showToast('\\u274C Screenshot failed', '#EF4444');
        });
      }
    });

    // --- Annotation mode toggle ---
    function setAnnotateMode(active) {
      annotateMode = active;
      window.__sessionsnap_annotate_mode = active;
      if (active) {
        annotateBtn.style.background = '#4F46E5';
        annotateBtn.style.color = '#fff';
        document.body.style.cursor = 'crosshair';
        showToast('\\u{1F4CC} Click anywhere to add a note', '#4F46E5');
      } else {
        annotateBtn.style.background = '#1F2937';
        annotateBtn.style.color = '#9CA3AF';
        document.body.style.cursor = '';
        popup.style.display = 'none';
      }
    }

    annotateBtn.onmouseenter = function() { if (!annotateMode) { annotateBtn.style.background = '#4F46E5'; annotateBtn.style.color = '#fff'; } };
    annotateBtn.onmouseleave = function() { if (!annotateMode) { annotateBtn.style.background = '#1F2937'; annotateBtn.style.color = '#9CA3AF'; } };

    annotateBtn.addEventListener('click', function(e) {
      e.stopPropagation();
      e.preventDefault();
      setAnnotateMode(!annotateMode);
    });

    // --- Place annotation on page click ---
    var pendingAnnotation = null;

    document.addEventListener('click', function(e) {
      if (!annotateMode) return;
      // Ignore clicks on sessionsnap elements
      var el = e.target;
      while (el) {
        if (el.id && el.id.indexOf('__sessionsnap_') === 0) return;
        if (el.classList && el.classList.contains('__ss_pin')) return;
        el = el.parentElement;
      }
      e.preventDefault();

      var pageX = e.clientX + (window.scrollX || window.pageXOffset || 0);
      var pageY = e.clientY + (window.scrollY || window.pageYOffset || 0);

      // Try to get a selector for reference
      var selector = '';
      try {
        if (typeof CssSelectorGenerator !== 'undefined' && CssSelectorGenerator.getCssSelector) {
          selector = CssSelectorGenerator.getCssSelector(e.target, {
            selectors: ['id', 'attribute', 'class', 'tag'],
            maxCombinations: 20,
            maxCandidates: 5,
          });
        } else {
          var t = e.target;
          selector = t.id ? '#' + t.id : t.tagName ? t.tagName.toLowerCase() : '';
        }
      } catch(err) {
        selector = e.target.tagName ? e.target.tagName.toLowerCase() : '';
      }

      pendingAnnotation = {
        pageX: pageX,
        pageY: pageY,
        clientX: e.clientX,
        clientY: e.clientY,
        selector: selector,
        url: location.href,
      };

      // Show popup near click (fixed position)
      var popX = Math.min(e.clientX + 10, window.innerWidth - 290);
      var popY = Math.min(e.clientY + 10, window.innerHeight - 180);
      popup.style.left = popX + 'px';
      popup.style.top = popY + 'px';
      popup.style.display = 'block';
      popupTextarea.value = '';
      setTimeout(function() { popupTextarea.focus(); }, 50);
    }, true);

    // --- Popup save ---
    popupSave.addEventListener('click', function(e) {
      e.stopPropagation();
      e.preventDefault();
      var text = popupTextarea.value.trim();
      if (!text || !pendingAnnotation) {
        popupTextarea.style.borderColor = '#EF4444';
        return;
      }

      annotationCounter++;
      var id = 'ann_' + Date.now() + '_' + annotationCounter;
      var annotation = {
        id: id,
        x: pendingAnnotation.pageX,
        y: pendingAnnotation.pageY,
        text: text,
        url: pendingAnnotation.url,
        selector: pendingAnnotation.selector,
        timestamp: new Date().toISOString(),
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };

      createPin(annotation);

      if (typeof window.__sessionsnap_save_annotation === 'function') {
        window.__sessionsnap_save_annotation(JSON.stringify(annotation)).then(function(result) {
          try {
            var res = JSON.parse(result);
            if (res.screenshotFile) {
              // Update local annotation reference
              annotation.screenshotFile = res.screenshotFile;
            }
          } catch(err) {}
          showToast('\\u{1F4CC} Note saved!', '#4F46E5');
        }).catch(function() {});
      }

      popup.style.display = 'none';
      pendingAnnotation = null;
    });

    // --- Popup cancel ---
    popupCancel.addEventListener('click', function(e) {
      e.stopPropagation();
      e.preventDefault();
      popup.style.display = 'none';
      pendingAnnotation = null;
    });

    // Keyboard shortcuts in popup
    popupTextarea.addEventListener('keydown', function(e) {
      e.stopPropagation(); // Prevent recorder from capturing keystrokes in popup
      if (e.key === 'Escape') { e.preventDefault(); popupCancel.click(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); popupSave.click(); }
    });

    // --- Create annotation pin ---
    function createPin(ann) {
      var pinNum = annotations.length + 1;
      var pin = document.createElement('div');
      pin.className = '__ss_pin';
      pin.id = '__sessionsnap_pin_' + ann.id;
      pin.style.cssText = 'position:absolute;left:' + (ann.x - 12) + 'px;top:' + (ann.y - 12) + 'px;width:24px;height:24px;background:#4F46E5;color:#fff;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;cursor:pointer;box-shadow:0 2px 6px rgba(79,70,229,0.4);pointer-events:auto;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;transition:transform 0.15s;z-index:2147483646;';
      pin.appendChild(document.createTextNode(pinNum));
      pin.onmouseenter = function() { pin.style.transform = 'scale(1.2)'; };
      pin.onmouseleave = function() { pin.style.transform = 'scale(1)'; };

      // Tooltip
      var tooltip = document.createElement('div');
      tooltip.className = '__ss_pin_tooltip';
      tooltip.style.cssText = 'display:none;position:absolute;bottom:32px;left:50%;transform:translateX(-50%);background:#1F2937;color:#fff;padding:8px 12px;border-radius:6px;font-size:12px;font-weight:400;white-space:pre-wrap;max-width:250px;min-width:120px;box-shadow:0 4px 12px rgba(0,0,0,0.3);pointer-events:none;line-height:1.4;';
      tooltip.textContent = ann.text;
      pin.appendChild(tooltip);

      // Delete button
      var delBtn = document.createElement('div');
      delBtn.className = '__ss_pin_delete';
      delBtn.style.cssText = 'display:none;position:absolute;top:-6px;right:-6px;width:16px;height:16px;background:#EF4444;color:#fff;border-radius:50%;align-items:center;justify-content:center;font-size:10px;font-weight:700;cursor:pointer;line-height:16px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,0.3);';
      delBtn.textContent = '\\u00D7';
      delBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        e.preventDefault();
        pin.remove();
        annotations = annotations.filter(function(a) { return a.id !== ann.id; });
        if (typeof window.__sessionsnap_delete_annotation === 'function') {
          window.__sessionsnap_delete_annotation(ann.id);
        }
        showToast('\\u{1F5D1} Note removed', '#6B7280');
        renumberPins();
      });
      pin.appendChild(delBtn);

      pinContainer.appendChild(pin);
      annotations.push(ann);
    }

    function renumberPins() {
      var pins = pinContainer.querySelectorAll('.__ss_pin');
      for (var i = 0; i < pins.length; i++) {
        var textNode = pins[i].childNodes[0];
        if (textNode && textNode.nodeType === 3) {
          textNode.textContent = (i + 1);
        }
      }
    }

    // --- Load existing annotations for current URL ---
    function loadExistingAnnotations() {
      if (typeof window.__sessionsnap_load_annotations === 'function') {
        window.__sessionsnap_load_annotations().then(function(json) {
          try {
            var saved = JSON.parse(json);
            if (!Array.isArray(saved)) return;
            var currentUrl = location.href;
            for (var i = 0; i < saved.length; i++) {
              if (saved[i].url === currentUrl) {
                createPin(saved[i]);
              }
            }
          } catch(e) {}
        }).catch(function() {});
      }
    }

    // --- Append to DOM ---
    document.body.appendChild(toolbar);
    document.body.appendChild(pinContainer);
    document.body.appendChild(popup);

    setTimeout(loadExistingAnnotations, 300);

  } // end __sessionsnap_initToolbar

  if (document.body) {
    __sessionsnap_initToolbar();
  } else {
    document.addEventListener('DOMContentLoaded', __sessionsnap_initToolbar);
    var __ss_tb_poll = setInterval(function() {
      if (document.body) {
        clearInterval(__ss_tb_poll);
        __sessionsnap_initToolbar();
      }
    }, 50);
  }
})();
`;

/**
 * Inject the QA toolbar into a browser page.
 * Sets up screenshot and annotation exposed functions.
 *
 * @param {object} page - Puppeteer or Playwright page
 * @param {string} runner - 'puppeteer' or 'playwright'
 * @param {string} profile - Profile name
 */
/**
 * Hide the toolbar UI elements before taking a screenshot,
 * then restore them afterwards.
 */
async function screenshotWithoutToolbar(page, profile, label) {
  // Hide toolbar, popup, and modal — keep pins visible
  await page.evaluate(() => {
    const ids = [
      '__sessionsnap_toolbar',
      '__sessionsnap_annotation_popup',
      '__sessionsnap_name_modal',
    ];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    }
  }).catch(() => {});

  const filePath = await saveScreenshot(page, profile, label);

  // Restore toolbar
  await page.evaluate(() => {
    const tb = document.getElementById('__sessionsnap_toolbar');
    if (tb) tb.style.display = 'flex';
    // popup & modal stay hidden (they are only shown on demand)
  }).catch(() => {});

  return filePath;
}

/**
 * Show the annotation note text as a visible label next to the pin
 * so it appears in the screenshot, then remove it afterwards.
 */
async function screenshotWithAnnotationLabel(page, profile, annotation) {
  // 1. Hide toolbar, show a label next to the pin
  await page.evaluate((ann) => {
    // Hide toolbar & popup
    const ids = ['__sessionsnap_toolbar', '__sessionsnap_annotation_popup', '__sessionsnap_name_modal'];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    }

    // Add a visible label next to the pin
    const pin = document.getElementById('__sessionsnap_pin_' + ann.id);
    if (pin) {
      const label = document.createElement('div');
      label.id = '__sessionsnap_ann_label';
      label.style.cssText = 'position:absolute;left:30px;top:-4px;background:#1F2937;color:#fff;padding:6px 12px;border-radius:6px;font-size:12px;font-weight:500;white-space:pre-wrap;max-width:300px;min-width:80px;box-shadow:0 2px 8px rgba(0,0,0,0.3);line-height:1.4;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;pointer-events:none;z-index:2147483646;';
      label.textContent = ann.text;
      pin.appendChild(label);
    }
  }, annotation).catch(() => {});

  const filePath = await saveScreenshot(page, profile, `annotation-${annotation.id}`);

  // 2. Remove the label and restore toolbar
  await page.evaluate(() => {
    const label = document.getElementById('__sessionsnap_ann_label');
    if (label) label.remove();
    const tb = document.getElementById('__sessionsnap_toolbar');
    if (tb) tb.style.display = 'flex';
  }).catch(() => {});

  return filePath;
}

export async function injectToolbar(page, runner, profile) {
  const { saveAnnotation, loadAnnotations, deleteAnnotation } = await import('../store.js');

  // Screenshot (hides toolbar, takes clean screenshot)
  await page.exposeFunction('__sessionsnap_take_screenshot', async () => {
    const filePath = await screenshotWithoutToolbar(page, profile, 'manual');
    console.log(`[sessionsnap] 📸 Manual screenshot: ${filePath}`);
  });

  // Save annotation (pin + label visible, toolbar hidden)
  await page.exposeFunction('__sessionsnap_save_annotation', async (jsonStr) => {
    const annotation = JSON.parse(jsonStr);
    const screenshotPath = await screenshotWithAnnotationLabel(page, profile, annotation);
    annotation.screenshotFile = screenshotPath.split('/').pop();
    await saveAnnotation(profile, annotation);
    console.log(`[sessionsnap] 📌 Annotation: "${annotation.text.slice(0, 50)}"`);
    return JSON.stringify({ screenshotFile: annotation.screenshotFile });
  });

  // Delete annotation
  await page.exposeFunction('__sessionsnap_delete_annotation', async (id) => {
    await deleteAnnotation(profile, id);
    console.log(`[sessionsnap] 🗑 Annotation deleted: ${id}`);
  });

  // Load annotations
  await page.exposeFunction('__sessionsnap_load_annotations', async () => {
    const all = await loadAnnotations(profile);
    return JSON.stringify(all);
  });

  // Register for future navigations
  if (runner === 'puppeteer') {
    await page.evaluateOnNewDocument(TOOLBAR_SCRIPT);
  } else {
    await page.context().addInitScript(TOOLBAR_SCRIPT);
  }

  // Inject into current page
  await page.evaluate(TOOLBAR_SCRIPT).catch(() => {});

  console.log('[sessionsnap] QA toolbar injected (screenshot + annotations).');
}
