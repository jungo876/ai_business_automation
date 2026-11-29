/*!
 * Website chat widget loader.
 * Usage: <script src="https://YOUR-APP/embed.js" data-key="wk_..." async></script>
 * Optional: data-color="#4f46e5" data-position="left|right" data-label="Chat with us"
 * The chat itself runs in a sandboxed iframe on the platform's origin, so the host
 * page's cookies and DOM are never exposed to it (and vice versa).
 */
(function () {
  "use strict";
  if (window.__sahayakWidgetLoaded) return;
  window.__sahayakWidgetLoaded = true;

  var script = document.currentScript || document.querySelector("script[data-key][src*='embed.js']");
  if (!script) return;
  var key = script.getAttribute("data-key") || "";
  if (!/^wk_[a-f0-9]{64}$/.test(key)) {
    console.warn("[chat widget] invalid or missing data-key");
    return;
  }
  var origin = new URL(script.src).origin;
  var color = script.getAttribute("data-color") || "#4f46e5";
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) color = "#4f46e5";
  var left = script.getAttribute("data-position") === "left";
  var label = (script.getAttribute("data-label") || "Chat with us").slice(0, 40);

  var side = left ? "left:20px;" : "right:20px;";
  var btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("aria-label", label);
  btn.style.cssText =
    "position:fixed;bottom:20px;" + side + "z-index:2147483646;height:56px;min-width:56px;padding:0 18px;border-radius:28px;border:0;cursor:pointer;" +
    "background:" + color + ";color:#fff;font:600 14px/1 system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 10px 25px rgba(0,0,0,.18);display:flex;align-items:center;gap:8px;";
  btn.innerHTML =
    '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var text = document.createElement("span");
  text.textContent = label;
  if (window.innerWidth < 480) text.style.display = "none";
  btn.appendChild(text);

  var frame = null;
  var open = false;

  function ensureFrame() {
    if (frame) return frame;
    frame = document.createElement("iframe");
    frame.src = origin + "/widget/" + encodeURIComponent(key);
    frame.title = "Chat";
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups");
    frame.setAttribute("allow", "clipboard-write");
    var mobile = window.innerWidth < 480;
    frame.style.cssText =
      "position:fixed;z-index:2147483647;border:0;background:#fff;box-shadow:0 20px 50px rgba(0,0,0,.25);display:none;" +
      (mobile
        ? "inset:0;width:100%;height:100%;border-radius:0;"
        : "bottom:88px;" + side + "width:380px;height:600px;max-height:calc(100vh - 110px);border-radius:16px;");
    document.body.appendChild(frame);
    return frame;
  }

  function toggle() {
    open = !open;
    ensureFrame().style.display = open ? "block" : "none";
    btn.setAttribute("aria-expanded", String(open));
  }

  btn.addEventListener("click", toggle);
  document.addEventListener("keydown", function (e) {
    if (open && e.key === "Escape") toggle();
  });

  function mount() {
    document.body.appendChild(btn);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
