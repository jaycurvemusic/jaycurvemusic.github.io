/* Curved Sounds — Minimal Progressive Enhancement
 * 1. Accessible mobile navigation toggle.
 * 2. Development Journal loader from data/journal.json:
 *    - Safe DOM construction only (no innerHTML).
 *    - Supports both top-level JSON arrays ([...]) and { "entries": [...] }.
 *    - Strips optional UTF-8 BOM before JSON parsing.
 *    - Supports undated entries, optional YYYY-MM-DD dates, and optional
 *      quarter labels (e.g. "Q4 2026").
 *    - Hides entries explicitly marked unpublished/draft/hidden/private/archived;
 *      shows published entries (and entries without an opt-out flag).
 *    - Supports both field naming variants:
 *        technicalDetails / technicalNotes (array or string)
 *        validationResults / validation (array or string)
 *        knownLimitations (array or string)
 *        screenshot / image
 *        url / articleUrl
 *    - Supports explicit editorial ordering ("order", ascending), falling back
 *      to newest date/quarter.
 *    - Supports optional authentic screenshots with a simple enlarged view.
 *    - Preserves static fallback HTML without console errors if unavailable.
 */
(function () {
  "use strict";

  // 1. Mobile navigation toggle
  var toggle = document.querySelector(".nav-toggle");
  var nav = document.getElementById("primary-navigation");

  if (toggle && nav) {
    var closeNav = function () {
      nav.classList.remove("is-open");
      toggle.setAttribute("aria-expanded", "false");
    };

    toggle.addEventListener("click", function () {
      var expanded = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!expanded));
      nav.classList.toggle("is-open", !expanded);
    });

    nav.addEventListener("click", function (event) {
      if (event.target.tagName === "A") {
        closeNav();
      }
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && nav.classList.contains("is-open")) {
        closeNav();
        toggle.focus();
      }
    });
  }

  // 2. Development Journal loader
  var journalContainer = document.getElementById("journal-entries");
  if (!journalContainer || typeof window.fetch !== "function") {
    return;
  }

  var dataUrl = journalContainer.getAttribute("data-source") || "data/journal.json";
  var maxItems = parseInt(journalContainer.getAttribute("data-limit") || "0", 10);

  // Lazy-initialized accessible screenshot lightbox
  var lightboxState = null;

  function createEl(tag, className, text) {
    var el = document.createElement(tag);
    if (className) {
      el.className = className;
    }
    if (typeof text === "string") {
      el.textContent = text;
    }
    return el;
  }

  function clearEl(el) {
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function isValidIsoDate(value) {
    if (typeof value !== "string") {
      return false;
    }
    var trimmed = value.trim();
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) {
      return false;
    }
    var year = parseInt(match[1], 10);
    var month = parseInt(match[2], 10);
    var day = parseInt(match[3], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return false;
    }
    var dt = new Date(Date.UTC(year, month - 1, day));
    return (
      dt.getUTCFullYear() === year &&
      dt.getUTCMonth() === month - 1 &&
      dt.getUTCDate() === day
    );
  }

  function parseQuarterLabel(value) {
    if (typeof value !== "string") {
      return null;
    }
    var trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    var match = /^Q([1-4])[\s-]+(\d{4})$/i.exec(trimmed);
    if (match) {
      var q = parseInt(match[1], 10);
      var y = parseInt(match[2], 10);
      return { label: "Q" + q + " " + y, sortKey: y * 10 + q };
    }
    var revMatch = /^(\d{4})[\s-]+Q([1-4])$/i.exec(trimmed);
    if (revMatch) {
      var yr = parseInt(revMatch[1], 10);
      var qr = parseInt(revMatch[2], 10);
      return { label: "Q" + qr + " " + yr, sortKey: yr * 10 + qr };
    }
    return null;
  }

  function isEntryPublished(raw) {
    var hiddenTokens = {
      unpublished: true,
      draft: true,
      hidden: true,
      private: true,
      archived: true,
      "false": true,
      no: true
    };
    var publicTokens = {
      published: true,
      public: true,
      "true": true,
      yes: true
    };

    // Explicit opt-out flags always keep an entry hidden
    if (raw.published === false || raw.draft === true) {
      return false;
    }

    var hasExplicitFlag = false;
    var pubSignal = false;

    if (raw.published === true) {
      hasExplicitFlag = true;
      pubSignal = true;
    } else if (typeof raw.published === "string") {
      var pubStr = raw.published.trim().toLowerCase();
      if (hiddenTokens[pubStr]) {
        return false;
      }
      if (publicTokens[pubStr]) {
        hasExplicitFlag = true;
        pubSignal = true;
      }
    }

    var pubFields = [raw.publicationStatus, raw.publishStatus, raw.visibility];
    for (var i = 0; i < pubFields.length; i++) {
      if (typeof pubFields[i] === "string") {
        var tok = pubFields[i].trim().toLowerCase();
        if (hiddenTokens[tok]) {
          return false;
        }
        if (publicTokens[tok]) {
          hasExplicitFlag = true;
          pubSignal = true;
        }
      }
    }

    if (typeof raw.status === "string") {
      var statusTok = raw.status.trim().toLowerCase();
      if (hiddenTokens[statusTok]) {
        return false;
      }
      if (statusTok === "published") {
        hasExplicitFlag = true;
        pubSignal = true;
      }
    }

    // If an entry carries no explicit publication flag, display it unless opted out
    if (!hasExplicitFlag) {
      return true;
    }

    return pubSignal;
  }

  function parseOrder(raw) {
    var candidate = raw.order;
    if (typeof candidate !== "number" || !isFinite(candidate)) {
      candidate = raw.sortOrder;
    }
    if (typeof candidate === "number" && isFinite(candidate)) {
      return candidate;
    }
    return null;
  }

  function isSafeUrl(raw) {
    if (typeof raw !== "string") {
      return false;
    }
    var url = raw.trim();
    if (!url || /[\u0000-\u001f\u007f\\]/.test(url)) {
      return false;
    }
    // Reject protocol-relative URLs and Windows drive paths
    if (url.indexOf("//") === 0 || /^[a-zA-Z]:/.test(url)) {
      return false;
    }
    // Allow explicit http(s) URLs only when scheme is present
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
      return /^https?:\/\//i.test(url);
    }
    // Allow clean relative paths without parent directory traversal
    if (/(^|\/)\.\.(\/|$)/.test(url)) {
      return false;
    }
    return true;
  }

  function isExternalUrl(url) {
    return /^https?:\/\//i.test(url);
  }

  function normalizeTextOrArray(value) {
    if (typeof value === "string") {
      var single = value.trim();
      return single ? [single] : [];
    }
    if (!Array.isArray(value)) {
      return [];
    }
    var result = [];
    for (var i = 0; i < value.length; i++) {
      if (typeof value[i] === "string") {
        var text = value[i].trim();
        if (text) {
          result.push(text);
        }
      }
    }
    return result;
  }

  function firstNonEmptyList(primary, fallback) {
    var a = normalizeTextOrArray(primary);
    return a.length > 0 ? a : normalizeTextOrArray(fallback);
  }

  function normalizeMeasurements(value) {
    if (!Array.isArray(value)) {
      return [];
    }
    var result = [];
    for (var i = 0; i < value.length; i++) {
      var item = value[i];
      if (
        isPlainObject(item) &&
        typeof item.label === "string" &&
        typeof item.value === "string" &&
        item.label.trim() &&
        item.value.trim()
      ) {
        result.push({ label: item.label.trim(), value: item.value.trim() });
      }
    }
    return result;
  }

  function normalizeScreenshot(entry) {
    var media = entry.screenshot !== undefined && entry.screenshot !== null
      ? entry.screenshot
      : entry.image;
    var src = "";
    var alt = "";
    var caption = "";

    if (typeof media === "string") {
      src = media.trim();
      alt = typeof entry.screenshotAlt === "string"
        ? entry.screenshotAlt.trim()
        : (typeof entry.imageAlt === "string" ? entry.imageAlt.trim() : "");
      caption = typeof entry.screenshotCaption === "string"
        ? entry.screenshotCaption.trim()
        : (typeof entry.imageCaption === "string" ? entry.imageCaption.trim() : "");
    } else if (isPlainObject(media)) {
      src = typeof media.src === "string" ? media.src.trim() : "";
      alt = typeof media.alt === "string" ? media.alt.trim() : "";
      caption = typeof media.caption === "string" ? media.caption.trim() : "";
    } else {
      return null;
    }

    if (!src || !isSafeUrl(src)) {
      return null;
    }

    return {
      src: src,
      alt: alt || entry.title.trim(),
      caption: caption
    };
  }

  function statusModifier(statusText) {
    var key = statusText.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (key === "implemented" || key === "testing" || key === "in-development" || key === "planned") {
      return "journal-status--" + key;
    }
    return "";
  }

  function parseEntry(raw) {
    if (!isPlainObject(raw)) {
      return null;
    }
    if (!isEntryPublished(raw)) {
      return null;
    }
    if (typeof raw.title !== "string" || !raw.title.trim()) {
      return null;
    }

    var title = raw.title.trim();

    // Exact date is optional; undated entries and quarter labels are supported
    var exactDate = isValidIsoDate(raw.date) ? raw.date.trim() : "";
    var quarterInfo =
      parseQuarterLabel(raw.quarter) ||
      parseQuarterLabel(raw.period) ||
      parseQuarterLabel(raw.dateLabel) ||
      (!exactDate ? parseQuarterLabel(raw.date) : null);

    var rawStatus = typeof raw.status === "string" ? raw.status.trim() : "";
    var devStatus = "";
    if (rawStatus) {
      var lowStatus = rawStatus.toLowerCase();
      // Do not duplicate publication-state words as a development-status badge
      if (lowStatus !== "published" && lowStatus !== "public" && lowStatus !== "unpublished" && lowStatus !== "draft") {
        devStatus = rawStatus;
      }
    }

    var summary = typeof raw.summary === "string" ? raw.summary.trim() : "";
    var validationNote = typeof raw.validationNote === "string" ? raw.validationNote.trim() : "";
    var rawUrl = typeof raw.url === "string" && raw.url.trim()
      ? raw.url.trim()
      : (typeof raw.articleUrl === "string" ? raw.articleUrl.trim() : "");
    var url = rawUrl && isSafeUrl(rawUrl) ? rawUrl : "";

    return {
      id: typeof raw.id === "string" ? raw.id.trim() : "",
      order: parseOrder(raw),
      date: exactDate,
      quarterLabel: quarterInfo ? quarterInfo.label : "",
      quarterSortKey: quarterInfo ? quarterInfo.sortKey : 0,
      title: title,
      status: devStatus,
      summary: summary,
      technicalDetails: firstNonEmptyList(raw.technicalDetails, raw.technicalNotes),
      validationResults: firstNonEmptyList(raw.validationResults, raw.validation),
      validationNote: validationNote,
      knownLimitations: normalizeTextOrArray(raw.knownLimitations),
      measurements: normalizeMeasurements(raw.measurements),
      screenshot: normalizeScreenshot({
        title: title,
        screenshot: raw.screenshot,
        screenshotAlt: raw.screenshotAlt,
        screenshotCaption: raw.screenshotCaption,
        image: raw.image,
        imageAlt: raw.imageAlt,
        imageCaption: raw.imageCaption
      }),
      url: url
    };
  }

  function compareEntries(a, b) {
    var aHasOrder = a.order !== null;
    var bHasOrder = b.order !== null;

    if (aHasOrder && bHasOrder) {
      if (a.order !== b.order) {
        return a.order - b.order;
      }
    } else if (aHasOrder !== bHasOrder) {
      return aHasOrder ? -1 : 1;
    }

    // Fallback for unordered or tied entries: exact date desc, quarter desc, undated last
    if (a.date !== b.date) {
      if (!a.date) {
        return 1;
      }
      if (!b.date) {
        return -1;
      }
      return b.date.localeCompare(a.date);
    }

    if (a.quarterSortKey !== b.quarterSortKey) {
      return b.quarterSortKey - a.quarterSortKey;
    }

    return a.title.localeCompare(b.title);
  }

  function ensureLightbox() {
    if (lightboxState) {
      return lightboxState;
    }

    var overlay = createEl("div", "journal-lightbox");
    overlay.id = "screenshot-lightbox";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "lightbox-caption");
    overlay.hidden = true;

    var inner = createEl("div", "lightbox-inner");
    var bar = createEl("div", "lightbox-bar");

    var captionEl = createEl("p", "lightbox-caption", "");
    captionEl.id = "lightbox-caption";

    var closeBtn = createEl("button", "lightbox-close", "Close");
    closeBtn.setAttribute("type", "button");
    closeBtn.setAttribute("aria-label", "Close enlarged screenshot");

    var imgEl = createEl("img", "lightbox-img");
    imgEl.setAttribute("alt", "");

    bar.appendChild(captionEl);
    bar.appendChild(closeBtn);
    inner.appendChild(bar);
    inner.appendChild(imgEl);
    overlay.appendChild(inner);
    document.body.appendChild(overlay);

    var state = {
      overlay: overlay,
      captionEl: captionEl,
      imgEl: imgEl,
      closeBtn: closeBtn,
      lastTrigger: null
    };

    function closeLightbox() {
      if (state.overlay.hidden) {
        return;
      }
      state.overlay.hidden = true;
      document.body.classList.remove("lightbox-open");
      state.imgEl.removeAttribute("src");
      state.imgEl.setAttribute("alt", "");
      if (state.lastTrigger && typeof state.lastTrigger.focus === "function") {
        state.lastTrigger.focus();
      }
      state.lastTrigger = null;
    }

    closeBtn.addEventListener("click", closeLightbox);

    overlay.addEventListener("click", function (event) {
      if (event.target === overlay || event.target === inner) {
        closeLightbox();
      }
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !state.overlay.hidden) {
        closeLightbox();
      }
    });

    state.close = closeLightbox;
    lightboxState = state;
    return state;
  }

  function openLightbox(shot, triggerBtn) {
    var lb = ensureLightbox();
    lb.lastTrigger = triggerBtn;
    lb.imgEl.setAttribute("src", shot.src);
    lb.imgEl.setAttribute("alt", shot.alt);
    lb.captionEl.textContent = shot.caption || shot.alt;
    lb.overlay.hidden = false;
    document.body.classList.add("lightbox-open");
    lb.closeBtn.focus();
  }

  function appendListSection(parent, headingText, items, noteText) {
    if (!items || items.length === 0) {
      return;
    }
    var block = createEl("div", "journal-block");
    block.appendChild(createEl("h4", null, headingText));
    var list = createEl("ul", "journal-points");
    for (var i = 0; i < items.length; i++) {
      list.appendChild(createEl("li", null, items[i]));
    }
    block.appendChild(list);
    if (noteText) {
      block.appendChild(createEl("p", "journal-validation-note", noteText));
    }
    parent.appendChild(block);
  }

  function renderEntries(rawEntries) {
    if (!Array.isArray(rawEntries)) {
      return;
    }

    var valid = [];
    for (var i = 0; i < rawEntries.length; i++) {
      var parsed = parseEntry(rawEntries[i]);
      if (parsed) {
        valid.push(parsed);
      }
    }

    if (valid.length === 0) {
      return; // Keep static empty-state HTML intact
    }

    valid.sort(compareEntries);

    var visible = maxItems > 0 ? valid.slice(0, maxItems) : valid;
    var fragment = document.createDocumentFragment();

    for (var j = 0; j < visible.length; j++) {
      var entry = visible[j];
      var article = createEl("article", "journal-entry");
      if (entry.id) {
        article.setAttribute("data-entry-id", entry.id);
      }

      var header = createEl("div", "journal-header");
      if (entry.date) {
        var timeEl = createEl("time", "journal-meta", entry.date);
        timeEl.setAttribute("datetime", entry.date);
        header.appendChild(timeEl);
      } else if (entry.quarterLabel) {
        header.appendChild(createEl("span", "journal-meta", entry.quarterLabel));
      }

      if (entry.status) {
        var mod = statusModifier(entry.status);
        var badgeClass = mod ? "journal-status " + mod : "journal-status";
        header.appendChild(createEl("span", badgeClass, entry.status));
      }

      if (header.childNodes.length > 0) {
        article.appendChild(header);
      }

      var heading = createEl("h3");
      if (entry.url) {
        var titleLink = createEl("a", null, entry.title);
        titleLink.setAttribute("href", entry.url);
        if (isExternalUrl(entry.url)) {
          titleLink.setAttribute("target", "_blank");
          titleLink.setAttribute("rel", "noopener noreferrer");
        }
        heading.appendChild(titleLink);
      } else {
        heading.textContent = entry.title;
      }
      article.appendChild(heading);

      if (entry.summary) {
        article.appendChild(createEl("p", null, entry.summary));
      }

      appendListSection(article, "Technical Details", entry.technicalDetails, "");
      appendListSection(article, "Validation Results", entry.validationResults, entry.validationNote);
      appendListSection(article, "Known Limitations", entry.knownLimitations, "");

      if (entry.measurements.length > 0) {
        var measWrap = createEl("div", "journal-measurements");
        for (var m = 0; m < entry.measurements.length; m++) {
          measWrap.appendChild(
            createEl("span", null, entry.measurements[m].label + ": " + entry.measurements[m].value)
          );
        }
        article.appendChild(measWrap);
      }

      if (entry.screenshot) {
        (function (shot) {
          var figure = createEl("figure", "journal-figure");
          var btn = createEl("button", "journal-screenshot-trigger");
          btn.setAttribute("type", "button");
          btn.setAttribute("aria-label", "Enlarge screenshot: " + shot.alt);

          var img = createEl("img", "journal-screenshot");
          img.setAttribute("src", shot.src);
          img.setAttribute("alt", shot.alt);
          img.setAttribute("loading", "lazy");
          img.setAttribute("decoding", "async");

          // Gracefully hide missing or unreadable images without breaking layout
          img.addEventListener("error", function () {
            if (figure.parentNode) {
              figure.parentNode.removeChild(figure);
            }
          });

          btn.addEventListener("click", function () {
            openLightbox(shot, btn);
          });

          btn.appendChild(img);
          figure.appendChild(btn);

          if (shot.caption) {
            figure.appendChild(createEl("figcaption", "journal-caption", shot.caption));
          }
          article.appendChild(figure);
        })(entry.screenshot);
      }

      if (entry.url) {
        var readMore = createEl("p", "journal-read-more");
        var moreLink = createEl("a", "text-link", "Read note");
        moreLink.setAttribute("href", entry.url);
        if (isExternalUrl(entry.url)) {
          moreLink.setAttribute("target", "_blank");
          moreLink.setAttribute("rel", "noopener noreferrer");
        }
        readMore.appendChild(moreLink);
        article.appendChild(readMore);
      }

      fragment.appendChild(article);
    }

    if (fragment.childNodes.length > 0) {
      clearEl(journalContainer);
      journalContainer.appendChild(fragment);
    }
  }

  window
    .fetch(dataUrl, { headers: { Accept: "application/json" } })
    .then(function (response) {
      if (!response.ok) {
        return null;
      }
      return response.text();
    })
    .then(function (rawText) {
      if (!rawText) {
        return;
      }
      var cleanText = rawText.replace(/^\uFEFF/, "");
      var data;
      try {
        data = JSON.parse(cleanText);
      } catch (_parseErr) {
        return;
      }
      // Accept both top-level array ([...]) and { "entries": [...] }
      if (Array.isArray(data)) {
        renderEntries(data);
      } else if (isPlainObject(data) && Array.isArray(data.entries)) {
        renderEntries(data.entries);
      }
    })
    .catch(function () {
      // Silent fallback: static empty-state HTML remains intact.
    });
})();
