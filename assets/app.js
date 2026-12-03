(function () {
  "use strict";

  var doc = document;
  var root = doc.documentElement;

  /* ---------- 主题切换 ---------- */
  var THEME_KEY = "laravel-docs-theme";
  var themeBtn = doc.querySelector("[data-theme-toggle]");
  if (themeBtn) {
    themeBtn.setAttribute(
      "aria-label",
      root.getAttribute("data-theme") === "dark" ? "切换浅色模式" : "切换深色模式"
    );
    themeBtn.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      themeBtn.setAttribute("aria-label", next === "dark" ? "切换浅色模式" : "切换深色模式");
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch (e) {}
    });
  }

  /* ---------- 版本切换 ---------- */
  var switcher = doc.querySelector("[data-version-switcher]");
  if (switcher) {
    var versionBtn = switcher.querySelector("[data-version-toggle]");
    var versionMenu = switcher.querySelector("[data-version-menu]");
    var setVersionMenu = function (open) {
      switcher.classList.toggle("open", open);
      if (versionBtn) versionBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (versionMenu) versionMenu.hidden = !open;
    };
    if (versionBtn) {
      versionBtn.addEventListener("click", function (event) {
        event.stopPropagation();
        setVersionMenu(versionMenu && versionMenu.hidden);
      });
    }
    doc.addEventListener("click", function (event) {
      if (!switcher.contains(event.target)) setVersionMenu(false);
    });
    doc.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && versionMenu && !versionMenu.hidden) {
        setVersionMenu(false);
        if (versionBtn) versionBtn.focus();
      }
    });
  }

  /* ---------- Mac 快捷键提示 ---------- */
  if (/Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)) {
    doc.querySelectorAll(".search-trigger kbd").forEach(function (kbd) {
      kbd.textContent = "⌘ K";
    });
  }

  /* ---------- 移动端侧边栏 ---------- */
  var menuBtn = doc.querySelector("[data-menu-btn]");
  function setNav(open) {
    doc.body.classList.toggle("nav-open", open);
    if (menuBtn) menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  if (menuBtn) {
    menuBtn.addEventListener("click", function () {
      setNav(!doc.body.classList.contains("nav-open"));
    });
  }
  var backdrop = doc.querySelector("[data-sidebar-close]");
  if (backdrop) {
    backdrop.addEventListener("click", function () {
      setNav(false);
    });
  }

  /* ---------- 阅读进度 ---------- */
  var progress = doc.querySelector("[data-progress]");
  var ticking = false;
  function updateProgress() {
    ticking = false;
    if (!progress || doc.body.classList.contains("home-page")) return;
    var height = doc.documentElement.scrollHeight - window.innerHeight;
    var ratio = height > 0 ? window.scrollY / height : 0;
    progress.style.width = Math.min(100, Math.max(0, ratio * 100)) + "%";
  }
  window.addEventListener(
    "scroll",
    function () {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(updateProgress);
      }
    },
    { passive: true }
  );
  updateProgress();

  /* ---------- 返回顶部 ---------- */
  var backTop = doc.querySelector("[data-back-to-top]");
  if (backTop) {
    backTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    var toggleBackTop = function () {
      backTop.classList.toggle("visible", window.scrollY > 600);
    };
    window.addEventListener("scroll", toggleBackTop, { passive: true });
    toggleBackTop();
  }

  /* ---------- 代码复制 ---------- */
  doc.querySelectorAll(".copy-code").forEach(function (button) {
    button.addEventListener("click", function () {
      var block = button.closest(".code-block");
      var code = block ? block.querySelector("pre") : null;
      if (!code) return;
      var text = code.innerText;
      var done = function () {
        var old = button.textContent;
        button.textContent = "已复制";
        button.classList.add("copied");
        window.setTimeout(function () {
          button.textContent = old;
          button.classList.remove("copied");
        }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () {
          fallbackCopy(text, done);
        });
      } else {
        fallbackCopy(text, done);
      }
    });
  });

  function fallbackCopy(text, done) {
    var area = doc.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    doc.body.appendChild(area);
    area.select();
    try {
      doc.execCommand("copy");
      done();
    } catch (e) {}
    doc.body.removeChild(area);
  }

  /* ---------- 本页目录高亮 ---------- */
  var tocLinks = Array.prototype.slice.call(doc.querySelectorAll(".toc-list a[href^='#']"));
  if (tocLinks.length) {
    var headings = tocLinks
      .map(function (link) {
        var id = decodeURIComponent(link.getAttribute("href").slice(1));
        return doc.getElementById(id);
      })
      .filter(Boolean);

    var setActive = function (id) {
      tocLinks.forEach(function (link) {
        link.classList.toggle("active", link.getAttribute("href") === "#" + id);
      });
    };

    var spy = function () {
      var current = headings[0];
      for (var i = 0; i < headings.length; i += 1) {
        if (headings[i].getBoundingClientRect().top <= 120) current = headings[i];
      }
      if (current) setActive(current.id);
    };

    window.addEventListener("scroll", throttle(spy, 120), { passive: true });
    spy();

    tocLinks.forEach(function (link) {
      link.addEventListener("click", function () {
        var id = decodeURIComponent(link.getAttribute("href").slice(1));
        setActive(id);
      });
    });
  }

  function throttle(fn, wait) {
    var last = 0;
    var timer = null;
    return function () {
      var now = Date.now();
      var remaining = wait - (now - last);
      if (remaining <= 0) {
        window.clearTimeout(timer);
        timer = null;
        last = now;
        fn();
      } else if (!timer) {
        timer = window.setTimeout(function () {
          last = Date.now();
          timer = null;
          fn();
        }, remaining);
      }
    };
  }

  /* ---------- 搜索 ---------- */
  var overlay = doc.querySelector("[data-search-overlay]");
  var input = doc.querySelector("[data-search-input]");
  var resultsBox = doc.querySelector("[data-search-results]");
  var openBtn = doc.querySelector("[data-search-open]");
  var closeBtn = doc.querySelector("[data-search-close]");
  var indexPromise = null;
  var searchData = [];
  var activeIndex = -1;
  var currentResults = [];

  var basePath = (function () {
    var script = doc.querySelector('script[src*="assets/app.js"]');
    var src = script ? script.getAttribute("src") : "assets/app.js";
    return src.replace(/app\.js(\?.*)?$/, "");
  })();

  var searchIndexUrl = root.getAttribute("data-search-index") || basePath + "search-index.json";

  function loadIndex() {
    if (indexPromise) return indexPromise;
    indexPromise = fetch(searchIndexUrl)
      .then(function (response) {
        return response.json();
      })
      .then(function (data) {
        searchData = Array.isArray(data) ? data : [];
        return searchData;
      })
      .catch(function () {
        searchData = [];
        return searchData;
      });
    return indexPromise;
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function highlight(text, terms) {
    var out = escapeHtml(text);
    terms.forEach(function (term) {
      if (!term) return;
      var safe = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      try {
        out = out.replace(new RegExp("(" + safe + ")", "gi"), "<mark>$1</mark>");
      } catch (e) {}
    });
    return out;
  }

  function snippetOf(text, terms) {
    var lower = text.toLowerCase();
    var position = -1;
    for (var i = 0; i < terms.length; i += 1) {
      var found = lower.indexOf(terms[i]);
      if (found >= 0 && (position < 0 || found < position)) position = found;
    }
    if (position < 0) position = 0;
    var start = Math.max(0, position - 42);
    var end = Math.min(text.length, position + 130);
    return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
  }

  function runSearch(query) {
    var q = query.trim().toLowerCase();
    if (!q) {
      currentResults = searchData.slice(0, 8).map(function (page) {
        return { page: page, score: 0, snippet: page.headings.slice(0, 3).join(" · ") };
      });
      renderResults(currentResults, []);
      return;
    }
    var terms = q.split(/\s+/).filter(Boolean);
    var scored = [];
    searchData.forEach(function (page) {
      var title = page.title.toLowerCase();
      var headings = page.headings.join(" ").toLowerCase();
      var text = (page.text || "").toLowerCase();
      var score = 0;
      if (title === q) score += 300;
      if (title.indexOf(q) >= 0) score += 120;
      if (headings.indexOf(q) >= 0) score += 45;
      var occurrences = 0;
      var pos = text.indexOf(q);
      while (pos >= 0 && occurrences < 6) {
        occurrences += 1;
        pos = text.indexOf(q, pos + q.length);
      }
      score += occurrences * 6;
      terms.forEach(function (term) {
        if (title.indexOf(term) >= 0) score += 40;
        if (headings.indexOf(term) >= 0) score += 18;
        if (text.indexOf(term) >= 0) score += 4;
      });
      if (score > 0) {
        scored.push({ page: page, score: score, snippet: snippetOf(page.text || "", terms.concat(q)) });
      }
    });
    scored.sort(function (a, b) {
      return b.score - a.score;
    });
    currentResults = scored.slice(0, 12);
    renderResults(currentResults, terms.concat(q));
  }

  function renderResults(results, terms) {
    if (!resultsBox) return;
    activeIndex = -1;
    if (!results.length) {
      resultsBox.innerHTML = '<div class="search-empty">没有找到匹配的内容，换个关键词试试。</div>';
      return;
    }
    var html = results
      .map(function (item, index) {
        var page = item.page;
        return (
          '<a class="search-result" href="' +
          page.slug +
          '.html" data-result-index="' +
          index +
          '"><span class="search-result-meta"><span class="search-result-title">' +
          highlight(page.title, terms) +
          '</span><span class="search-result-section">' +
          escapeHtml(page.section) +
          '</span></span><span class="search-result-snippet">' +
          highlight(item.snippet, terms) +
          "</span></a>"
        );
      })
      .join("");
    resultsBox.innerHTML = html;
    Array.prototype.slice.call(resultsBox.querySelectorAll(".search-result")).forEach(function (link) {
      link.addEventListener("mousemove", function () {
        setActiveResult(Number(link.getAttribute("data-result-index")));
      });
    });
  }

  function setActiveResult(index) {
    if (!resultsBox) return;
    var items = resultsBox.querySelectorAll(".search-result");
    if (!items.length) return;
    if (index < 0) index = items.length - 1;
    if (index >= items.length) index = 0;
    activeIndex = index;
    items.forEach(function (item, i) {
      item.classList.toggle("active", i === index);
      if (i === index && item.scrollIntoView) {
        item.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function openSearch() {
    if (!overlay) return;
    setNav(false);
    overlay.hidden = false;
    doc.body.style.overflow = "hidden";
    if (input) {
      input.value = "";
      input.focus();
    }
    if (resultsBox) {
      resultsBox.innerHTML = '<div class="search-empty">正在加载索引…</div>';
    }
    loadIndex().then(function () {
      runSearch("");
      if (input) input.focus();
    });
  }

  function closeSearch() {
    if (!overlay) return;
    overlay.hidden = true;
    doc.body.style.overflow = "";
  }

  if (openBtn) openBtn.addEventListener("click", openSearch);
  if (closeBtn) closeBtn.addEventListener("click", closeSearch);
  if (overlay) {
    overlay.addEventListener("mousedown", function (event) {
      if (event.target === overlay) closeSearch();
    });
  }

  if (input) {
    var timer = null;
    input.addEventListener("input", function () {
      window.clearTimeout(timer);
      var value = input.value;
      timer = window.setTimeout(function () {
        runSearch(value);
      }, 100);
    });
    input.addEventListener("keydown", function (event) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveResult(activeIndex + 1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveResult(activeIndex - 1);
      } else if (event.key === "Enter") {
        var item = currentResults[activeIndex] || currentResults[0];
        if (item) window.location.href = item.page.slug + ".html";
      }
    });
  }

  doc.addEventListener("keydown", function (event) {
    var key = event.key.toLowerCase();
    var isTyping =
      doc.activeElement &&
      (doc.activeElement.tagName === "INPUT" ||
        doc.activeElement.tagName === "TEXTAREA" ||
        doc.activeElement.isContentEditable);
    if ((event.ctrlKey || event.metaKey) && key === "k") {
      event.preventDefault();
      if (overlay && overlay.hidden) openSearch();
      else closeSearch();
    } else if (key === "escape") {
      if (overlay && !overlay.hidden) closeSearch();
      setNav(false);
    } else if (key === "/" && !isTyping && overlay && overlay.hidden) {
      event.preventDefault();
      openSearch();
    }
  });

  /* 预加载搜索索引 */
  if (window.requestIdleCallback) {
    window.requestIdleCallback(function () {
      loadIndex();
    }, { timeout: 4000 });
  }
})();
