/*!
 * StickerPeel — an interactive die-cut vinyl sticker. Vanilla JS, no dependencies.
 *
 * Markup (progressive enhancement: without JS the <img> simply shows):
 *
 *   <div class="sticker-stage" data-sticker-peel data-shape="40,56,…">
 *     <img class="sticker-art" src="sticker.webp" alt="…" width="1200" height="1675" />
 *   </div>
 *
 * The artwork must be a transparent PNG/WebP cut to the sticker outline. Its alpha channel
 * is reused as the mask for the gloss, shadows and the back of the peeled flap, so there is
 * no second mask file and nothing is processed at runtime.
 *
 * Interaction
 *   mouse / pen   hover = corner lifts toward the pointer · press = deeper peel · drag = move
 *                 (it glides back home) · click = peel it off completely, then it pastes back
 *   touch         tap = peel · tap again = peel off · tap elsewhere = stick down
 *                 (the page still scrolls normally — nothing captures the touch)
 *   keyboard      focus = gentle lift · Enter / Space = peel off and re-paste
 *   reduced motion  no intro, swing or inertia; peeling snaps between states
 *
 * Options can be passed as the second constructor argument or as JSON in data-options.
 */
(() => {
  "use strict";

  const STEP = 1 / 120; // fixed physics step (s): identical feel at 30, 60 or 144 Hz
  const INTRO_MS = 1250; // curl-in paste
  const SWEEP_MS = 420; // gloss sweep after pasting
  const OFF_MS = 760; // peel-off
  const RESPAWN_MS = 1500; // wait before pasting back

  const DEFAULTS = {
    finish: "gloss", // "gloss" | "matte" | "holographic"
    peelBackHoverPct: 25, // how far the sticker lifts on hover (% of the peel distance)
    peelBackActivePct: 40, // …while pressed / tapped
    rotate: 0, // resting tilt in degrees
    peelDirection: 0, // degrees (0 = from the top, 90 = from the right…) steered by the pointer, or "auto" = nearest corner
    defaultCorner: 225, // corner used for auto mode without a pointer: 45 TL · 135 BL · 225 BR · 315 TR
    curlRadius: 12, // tightness of the curl highlight
    backColor: "#d9dff5", // colour of the sticker's backing paper
    lightingIntensity: 0.5, // 0–1
    shadowIntensity: 0.6, // 0–1
    followPointer: true, // gloss highlight follows the pointer
    swing: 1, // pendulum tilt while moving
    friction: 0.5, // 0–1
    bounce: 0.35, // 0–1
    draggable: true, // mouse / pen only
    returnHome: false, // true = glide back to the resting spot after being dragged (default: stays where you drop it)
    returnDelay: 2400, // ms of stillness before gliding home
    intro: true, // paste-in animation
    hint: true, // show the small usage hint until first interaction
    boundsInset: [84, 12, 12, 12], // top, right, bottom, left padding inside the bounds element
    ignore: "a, button, input, select, textarea, label, dialog, nav",
  };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const angleDiff = (target, current) => ((((target - current) % 360) + 540) % 360) - 180;
  const easeInOutCubic = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

  function el(tag, className, parent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (parent) parent.append(node);
    return node;
  }

  /** "cols,rows,base64" → packed bit grid of where the sticker really is (for hover hit-testing). */
  function parseShape(text) {
    if (!text) return null;
    try {
      const [c, r, b64] = text.split(",");
      const cols = +c;
      const rows = +r;
      const bin = atob(b64);
      const bits = new Uint8Array(cols * rows);
      for (let i = 0; i < bits.length; i++) bits[i] = (bin.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1;
      return { cols, rows, bits };
    } catch (error) {
      return null;
    }
  }

  function readDataOptions(node) {
    try {
      return node.dataset.options ? JSON.parse(node.dataset.options) : {};
    } catch (error) {
      return {};
    }
  }

  class StickerPeel {
    constructor(stage, options = {}) {
      this.stage = stage;
      this.img = stage.querySelector("img");
      if (!this.img || stage._stickerPeel) return;
      stage._stickerPeel = this;

      this.o = Object.assign({}, DEFAULTS, readDataOptions(stage), options);
      this.shape = parseShape(stage.dataset.shape);
      this.mqReduced = matchMedia("(prefers-reduced-motion: reduce)");
      this.mqFine = matchMedia("(hover: hover) and (pointer: fine)");
      this.boundsEl = stage.dataset.bounds ? stage.closest(stage.dataset.bounds) : null;
      this.ignore = stage.dataset.ignore || this.o.ignore;

      this.cache = {};
      this.timers = new Set();
      this.cleanups = [];
      this.raf = 0;
      this.last = 0;
      this.acc = 0;

      const s = (this.s = {
        phase: "hidden", // hidden → intro → live ⇄ off → gone → intro …
        t: 0,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        atHome: true,
        returning: false,
        peel: 0,
        peelV: 0,
        peelTarget: 0,
        dir: this.o.defaultCorner,
        dirTarget: this.o.defaultCorner,
        cornerX: 1,
        cornerY: 1,
        swing: 0,
        swingV: 0,
        scale: 1,
        scaleV: 0,
        scaleTarget: 1,
        elev: 0,
        elevTarget: 0,
        liftMix: 1,
        sweepT: SWEEP_MS,
        gx: 0.36,
        gy: 0.24,
        gxT: 0.36,
        gyT: 0.24,
        opacity: 0,
        hover: false,
        focus: false,
        down: false,
        dragging: false,
        moved: false,
        toggled: false,
        nudge: false,
        used: false,
        offStartPeel: 0,
        offStartSwing: 0,
        dragStartX: 0,
        dragStartY: 0,
        dragOriginX: 0,
        dragOriginY: 0,
        lastMoveT: 0,
        lastMoveX: 0,
        lastMoveY: 0,
        touchId: null,
      });
      this.W = 0;
      this.H = 0;
      this.S = 0;
      this.homeX = 0;
      this.homeY = 0;
      this.bounds = { minX: 0, maxX: 0, minY: 0, maxY: 0 };

      if (this.img.complete && this.img.naturalWidth) this.init();
      else {
        this.img.addEventListener("load", () => this.init(), { once: true });
        this.img.addEventListener("error", () => stage.classList.add("sp-failed"), { once: true });
      }
    }

    /* ------------------------------------------------------------------ setup */

    init() {
      const stage = this.stage;
      this.ar =
        (this.img.naturalHeight || this.img.height) / (this.img.naturalWidth || this.img.width);
      this.src = this.img.currentSrc || this.img.src;
      this.build();
      this.applyStatic();
      this.measure();
      this.bind();

      stage.classList.add("sp-ready");
      if (!stage.hasAttribute("role")) stage.setAttribute("role", "button");
      if (!stage.hasAttribute("tabindex")) stage.setAttribute("tabindex", "0");
      if (!stage.hasAttribute("aria-label"))
        stage.setAttribute("aria-label", "Interactive sticker. Press Enter to peel it off.");

      this.whenSiteReady(() => {
        if (this.o.intro && !this.reduced()) this.after(250, () => this.intro());
        else this.show();
      });
    }

    build() {
      const root = (this.root = el("div", "sp-root"));
      const shadow = (this.shadow = el("div", "sp-shadow", root));

      // Front: the sticker, clipped at the crease.
      const fPlane = (this.fPlane = el("div", "sp-plane", shadow));
      const front = (this.front = el("div", "sp-layer", fPlane));
      const fUp = (this.fUp = el("div", "sp-upright", front));
      this.img.classList.add("sp-art");
      this.img.draggable = false;
      fUp.append(this.img);
      this.sheen = el("div", "sp-sheen sp-masked", fUp);
      this.sheenG = el("div", "sp-sheen-g", this.sheen);
      this.sweep = el("div", "sp-sweep sp-masked", fUp);
      this.sweepG = el("div", "sp-sweep-g", this.sweep);
      const fFx = el("div", "sp-fx sp-masked", fUp);
      this.fCarrier = el("div", "sp-carrier", fFx);
      this.cast = el("div", "sp-band", this.fCarrier);

      // Back: the same outline in backing-paper colour, reflected across the crease.
      const back = (this.backWrap = el("div", "sp-back", root));
      const bPlane = (this.bPlane = el("div", "sp-plane", back));
      this.bLayer = el("div", "sp-layer", bPlane);
      const bUp = (this.bUp = el("div", "sp-upright", this.bLayer));
      const bFx = el("div", "sp-fx sp-masked", bUp);
      el("div", "sp-fill", bFx);
      this.bleed = el("img", "sp-bleed", bFx);
      this.bleed.alt = "";
      this.bleed.draggable = false;
      this.bleed.src = this.src;
      this.bCarrier = el("div", "sp-carrier", bFx);
      this.curl = el("div", "sp-band", this.bCarrier);

      this.stage.append(root);

      if (this.o.hint) {
        this.hint = el("p", "sp-hint", this.stage);
        this.hint.setAttribute("aria-hidden", "true");
        this.hint.innerHTML =
          '<span class="sp-hint-fine">Hover to peel · drag to move</span><span class="sp-hint-touch">Tap to peel</span>';
      }
    }

    applyStatic() {
      const o = this.o;
      const r = this.root.style;
      // A data: URI mask also works when the page is opened from a folder (file://), where browsers refuse file masks.
      r.setProperty("--sp-mask", `url("${this.stage.dataset.mask || this.src}")`);
      r.setProperty("--sp-back", o.backColor);
      r.setProperty("--sp-peak", (0.46 * o.lightingIntensity + 0.06).toFixed(3));
      r.setProperty("--sp-mid", (0.14 * o.lightingIntensity).toFixed(3));
      this.root.dataset.finish = o.finish;
      this.sheen.style.opacity =
        o.finish === "matte"
          ? 0.5
          : o.finish === "holographic"
            ? (0.45 + 0.45 * o.lightingIntensity).toFixed(2)
            : 1;
      this.stage.classList.toggle("sp-draggable", !!o.draggable);
      this.s.rotate = o.rotate;
    }

    /** Sizes the sticker to its stage and works out where it may be dragged. Cheap; safe to call often. */
    measure() {
      const cw = this.stage.clientWidth;
      const ch = this.stage.clientHeight;
      if (!cw || !ch || !this.ar) return;
      const s = this.s;
      const W = Math.round(Math.min(cw, ch / this.ar));
      const H = Math.round(W * this.ar);
      this.W = W;
      this.H = H;
      this.S = Math.ceil(Math.hypot(W, H)) + 24;
      this.homeX = (cw - W) / 2;
      this.homeY = (ch - H) / 2;

      const r = this.root.style;
      r.setProperty("--sp-w", `${W}px`);
      r.setProperty("--sp-h", `${H}px`);
      r.setProperty("--sp-s", `${this.S}px`);
      r.setProperty("--sp-gr", `${(0.55 * Math.hypot(W, H)).toFixed(1)}px`);

      if (this.boundsEl) {
        const b = this.boundsEl.getBoundingClientRect();
        const sr = this.stage.getBoundingClientRect();
        const k = sr.width / cw || 1;
        const [it, ir, ib, il] = this.o.boundsInset;
        this.bounds = {
          minX: (b.left - sr.left) / k + il,
          maxX: (b.right - sr.left) / k - W - ir,
          minY: (b.top - sr.top) / k + it,
          maxY: (b.bottom - sr.top) / k - H - ib,
        };
      } else {
        this.bounds = { minX: 0, maxX: cw - W, minY: 0, maxY: ch - H };
      }
      const bd = this.bounds;
      if (bd.maxX < bd.minX) bd.minX = bd.maxX = this.homeX;
      if (bd.maxY < bd.minY) bd.minY = bd.maxY = this.homeY;

      if (s.atHome) {
        s.x = this.homeX;
        s.y = this.homeY;
      } else {
        s.x = clamp(s.x, bd.minX, bd.maxX);
        s.y = clamp(s.y, bd.minY, bd.maxY);
      }
      this.wake();
    }

    bind() {
      const on = (target, type, fn, opts) => {
        target.addEventListener(type, fn, opts);
        this.cleanups.push(() => target.removeEventListener(type, fn, opts));
      };
      const stage = this.stage;

      const ro = new ResizeObserver(() => this.measure());
      ro.observe(stage);
      if (this.boundsEl) ro.observe(this.boundsEl);
      this.cleanups.push(() => ro.disconnect());

      on(document, "pointermove", (e) => this.onMove(e), { passive: true });
      on(document, "pointerdown", (e) => this.onDown(e));
      on(document, "pointerup", (e) => this.onUp(e));
      on(document, "pointercancel", (e) => this.onCancel(e));
      on(document.documentElement, "pointerleave", () => this.setHover(false));
      on(window, "blur", () => this.onCancel());
      on(document, "selectstart", (e) => {
        if (this.s.dragging) e.preventDefault();
      });
      on(stage, "focus", () => {
        this.s.focus = stage.matches(":focus-visible");
        if (this.s.focus) this.markUsed();
        this.wake();
      });
      on(stage, "blur", () => {
        this.s.focus = false;
        this.wake();
      });
      on(stage, "keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        this.markUsed();
        this.activate();
      });
      const onMotion = () => this.wake();
      this.mqReduced.addEventListener?.("change", onMotion);
      this.cleanups.push(() => this.mqReduced.removeEventListener?.("change", onMotion));
    }

    destroy() {
      this.cleanups.forEach((fn) => fn());
      this.timers.forEach((id) => clearTimeout(id));
      cancelAnimationFrame(this.raf);
      document.documentElement.classList.remove("sp-over", "sp-dragging");
      this.root?.remove();
      this.hint?.remove();
      this.stage.classList.remove("sp-ready", "sp-grabbed");
      delete this.stage._stickerPeel;
    }

    /* -------------------------------------------------------------- scheduling */

    reduced() {
      return this.mqReduced.matches;
    }

    after(ms, fn) {
      const id = setTimeout(() => {
        this.timers.delete(id);
        fn();
      }, ms);
      this.timers.add(id);
      return id;
    }

    whenSiteReady(fn) {
      const html = document.documentElement;
      if (!html.classList.contains("is-loading")) return fn();
      const mo = new MutationObserver(() => {
        if (html.classList.contains("is-loading")) return;
        mo.disconnect();
        fn();
      });
      mo.observe(html, { attributes: true, attributeFilter: ["class"] });
      this.cleanups.push(() => mo.disconnect());
    }

    markUsed() {
      if (this.s.used) return;
      this.s.used = true;
      this.stage.classList.add("sp-used");
    }

    /* ------------------------------------------------------------ public actions */

    /** Re-play the curl-in paste animation. */
    intro() {
      const s = this.s;
      this.clearReturn();
      s.phase = "intro";
      s.t = 0;
      s.peel = 100;
      s.peelV = 0;
      s.scale = 1.04;
      s.scaleV = 0;
      s.swing = -6.5 * this.o.swing;
      s.swingV = 0;
      s.sweepT = SWEEP_MS;
      s.opacity = 1;
      s.liftMix = 1;
      s.hover = s.down = s.dragging = s.toggled = false;
      s.vx = s.vy = 0;
      s.returning = false;
      // position is kept: a sticker you moved re-pastes where you left it
      s.dir = s.dirTarget = this.o.defaultCorner;
      this.setClasses();
      this.wake();
    }

    /** Skip the intro and show the sticker stuck down. */
    show() {
      const s = this.s;
      s.phase = "live";
      s.opacity = 1;
      s.peel = 0;
      s.liftMix = 0;
      this.wake();
    }

    /** Peel the sticker completely off, then paste it back. */
    peelOff() {
      const s = this.s;
      if (s.phase !== "live") return;
      this.clearReturn();
      s.phase = "off";
      s.t = 0;
      s.offStartPeel = s.peel;
      s.offStartSwing = s.swing;
      s.hover = s.down = s.dragging = s.toggled = false;
      s.vx = s.vy = 0;
      s.returning = false;
      s.liftMix = 1;
      this.setClasses();
      this.wake();
    }

    /** Enter / Space / second tap. Honours reduced motion by toggling the peel instead. */
    activate() {
      if (this.s.phase !== "live") return;
      if (this.reduced()) {
        this.s.toggled = !this.s.toggled;
        this.wake();
      } else this.peelOff();
    }

    /** Glide back to the resting spot. */
    home() {
      this.s.returning = true;
      this.wake();
    }

    update(options) {
      Object.assign(this.o, options);
      this.applyStatic();
      this.measure();
    }

    clearReturn() {
      if (this.returnTimer) {
        clearTimeout(this.returnTimer);
        this.timers.delete(this.returnTimer);
        this.returnTimer = 0;
      }
    }

    scheduleReturn() {
      this.clearReturn();
      if (!this.o.returnHome || this.s.atHome) return;
      this.returnTimer = this.after(this.o.returnDelay, () => {
        this.returnTimer = 0;
        if (this.s.dragging || this.s.down || this.s.phase !== "live") return this.scheduleReturn();
        this.home();
      });
    }

    /* -------------------------------------------------------------- pointer input */

    /** Where on the sticker (px from its top-left) is this point? null if it misses the die-cut shape. */
    hit(e) {
      const s = this.s;
      if (s.phase !== "live" && s.phase !== "intro") return null;
      const t = e.target;
      if (t && t.closest && t.closest(this.ignore)) return null;
      const r = this.stage.getBoundingClientRect();
      const k = r.width / this.stage.offsetWidth || 1;
      const W = this.W;
      const H = this.H;
      const lift = this.lift();
      const cx = r.left + k * (s.x + W / 2);
      const cy = r.top + k * (s.y + lift + H / 2);
      const rot = -((this.o.rotate + s.swing) * Math.PI) / 180;
      const dx = (e.clientX - cx) / k / s.scale;
      const dy = (e.clientY - cy) / k / s.scale;
      const lx = dx * Math.cos(rot) - dy * Math.sin(rot) + W / 2;
      const ly = dx * Math.sin(rot) + dy * Math.cos(rot) + H / 2;
      if (lx < 0 || ly < 0 || lx >= W || ly >= H) return null;
      if (this.shape) {
        const { cols, rows, bits } = this.shape;
        const cell = Math.floor((ly / H) * rows) * cols + Math.floor((lx / W) * cols);
        if (!bits[cell]) return null;
      }
      return { lx, ly };
    }

    setHover(on, hit) {
      const s = this.s;
      const html = document.documentElement;
      if (on) {
        if (!s.hover) {
          s.hover = true;
          this.markUsed();
        }
        if (hit) {
          s.gxT = hit.lx / this.W;
          s.gyT = hit.ly / this.H;
          this.pickCorner(hit);
        }
      } else if (s.hover) {
        s.hover = false;
      }
      html.classList.toggle("sp-over", on && !s.dragging);
      this.wake();
    }

    /** Auto direction: peel from the corner nearest the pointer, with a dead zone so it doesn't flicker. */
    pickCorner(hit) {
      if (this.o.peelDirection !== "auto") return;
      const s = this.s;
      const dx = hit.lx - this.W / 2;
      const dy = hit.ly - this.H / 2;
      const dz = 0.09;
      if (dx < -dz * this.W) s.cornerX = -1;
      else if (dx > dz * this.W) s.cornerX = 1;
      if (dy < -dz * this.H) s.cornerY = -1;
      else if (dy > dz * this.H) s.cornerY = 1;
      s.dirTarget = s.cornerY < 0 ? (s.cornerX < 0 ? 45 : 315) : s.cornerX < 0 ? 135 : 225;
    }

    onMove(e) {
      const s = this.s;
      if (e.pointerType === "touch") {
        if (s.down && Math.hypot(e.clientX - s.dragStartX, e.clientY - s.dragStartY) > 8)
          s.moved = true;
        return;
      }
      if (s.dragging) {
        const dx = e.clientX - s.dragStartX;
        const dy = e.clientY - s.dragStartY;
        if (Math.hypot(dx, dy) > 4) s.moved = true;
        const nx = clamp(s.dragOriginX + dx, this.bounds.minX, this.bounds.maxX);
        const ny = clamp(s.dragOriginY + dy, this.bounds.minY, this.bounds.maxY);
        const dt = Math.max(4, e.timeStamp - s.lastMoveT);
        s.vx = s.vx * 0.55 + ((nx - s.x) / dt) * 1000 * 0.45;
        s.vy = s.vy * 0.55 + ((ny - s.y) / dt) * 1000 * 0.45;
        s.x = nx;
        s.y = ny;
        s.atHome = Math.abs(nx - this.homeX) < 0.5 && Math.abs(ny - this.homeY) < 0.5;
        s.lastMoveT = e.timeStamp;
        this.wake();
        return;
      }
      const hit = this.hit(e);
      this.setHover(!!hit, hit);
    }

    onDown(e) {
      const s = this.s;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const hit = this.hit(e);
      if (!hit) {
        if (s.toggled) {
          s.toggled = false; // tap elsewhere = stick it back down
          this.wake();
        }
        return;
      }
      if (s.phase === "intro") this.cancelIntro();
      if (s.phase !== "live") return;
      this.markUsed();
      s.down = true;
      s.moved = false;
      s.dragStartX = e.clientX;
      s.dragStartY = e.clientY;
      s.touchId = e.pointerId;
      s.gxT = hit.lx / this.W;
      s.gyT = hit.ly / this.H;
      this.pickCorner(hit);
      if (e.pointerType !== "touch" && this.o.draggable) {
        s.dragging = true;
        s.dragOriginX = s.x;
        s.dragOriginY = s.y;
        s.lastMoveT = e.timeStamp;
        s.vx = s.vy = 0;
        s.returning = false;
        this.clearReturn();
        document.documentElement.classList.remove("sp-over");
        document.documentElement.classList.add("sp-dragging");
        this.stage.classList.add("sp-grabbed");
      }
      this.wake();
    }

    onUp(e) {
      const s = this.s;
      if (!s.down) return;
      const wasDragging = s.dragging;
      const clean = !s.moved;
      s.down = false;
      s.dragging = false;
      this.setClasses();
      // A pointer that stopped before release carries no momentum.
      if (wasDragging && e.timeStamp - s.lastMoveT > 90) s.vx = s.vy = 0;

      if (clean) {
        if (e.pointerType === "touch" || this.reduced()) {
          if (s.toggled && !this.reduced()) this.peelOff();
          else s.toggled = !s.toggled;
        } else this.peelOff();
      } else if (wasDragging) this.scheduleReturn();
      this.wake();
    }

    onCancel() {
      const s = this.s;
      if (!s.down && !s.dragging) return;
      s.down = false;
      s.dragging = false;
      this.setClasses();
      if (!s.atHome) this.scheduleReturn();
      this.wake();
    }

    cancelIntro() {
      const s = this.s;
      s.phase = "live";
      s.sweepT = SWEEP_MS;
      this.wake();
    }

    setClasses() {
      const html = document.documentElement;
      html.classList.toggle("sp-dragging", this.s.dragging);
      if (!this.s.dragging) this.stage.classList.remove("sp-grabbed");
    }

    /* ------------------------------------------------------------------ physics */

    wake() {
      if (this.raf || !this.root) return;
      this.last = performance.now();
      this.acc = 0;
      this.raf = requestAnimationFrame((t) => this.frame(t));
    }

    frame(now) {
      this.raf = 0;
      this.acc += clamp((now - this.last) / 1000, 0, 0.064);
      this.last = now;
      let guard = 0;
      while (this.acc >= STEP && guard++ < 10) {
        this.tick(STEP);
        this.acc -= STEP;
      }
      this.render();
      if (this.active()) this.raf = requestAnimationFrame((t) => this.frame(t));
    }

    /** Is anything still moving? When false the loop sleeps and the page costs nothing. */
    active() {
      const s = this.s;
      if (s.phase === "intro" || s.phase === "off" || s.phase === "gone") return true;
      if (s.phase === "hidden") return false;
      return (
        s.down ||
        s.dragging ||
        s.returning ||
        Math.abs(s.peel - s.peelTarget) > 0.02 ||
        Math.abs(s.peelV) > 0.05 ||
        Math.abs(s.swing) > 0.02 ||
        Math.abs(s.swingV) > 0.05 ||
        Math.abs(s.vx) > 0.5 ||
        Math.abs(s.vy) > 0.5 ||
        Math.abs(s.scale - s.scaleTarget) > 0.0005 ||
        Math.abs(s.scaleV) > 0.001 ||
        s.sweepT < SWEEP_MS ||
        Math.abs(s.elev - s.elevTarget) > 0.004 ||
        Math.abs(s.gx - s.gxT) > 0.002 ||
        Math.abs(s.gy - s.gyT) > 0.002 ||
        Math.abs(angleDiff(s.dirTarget, s.dir)) > 0.05 ||
        s.liftMix > 0.002
      );
    }

    tick(dt) {
      const s = this.s;
      const o = this.o;
      const reduced = this.reduced();
      s.t += dt * 1000;
      const motion = reduced ? 0 : 1;

      if (s.phase === "intro") {
        const u = Math.min(1, s.t / INTRO_MS);
        s.peel = 100 * (1 - easeInOutCubic(u));
        s.peelV = 0;
        s.scale = 1 + 0.04 * Math.pow(1 - u, 1.5);
        s.liftMix = 1;
        if (u >= 1) {
          s.phase = "live";
          s.peel = 0;
          s.scale = 1;
          s.scaleV = -(0.18 + 0.28 * o.bounce);
          s.swingV += (4.2 + 5.8 * o.bounce) * o.swing;
          s.sweepT = 0;
          this.afterIntro();
        }
      } else if (s.phase === "off") {
        const u = Math.min(1, s.t / OFF_MS);
        const e = 1 - Math.pow(1 - u, 2.6);
        s.peel = s.offStartPeel + (100 - s.offStartPeel) * e;
        s.scale = 1 + 0.05 * e;
        s.swing = s.offStartSwing + 7.5 * o.swing * e * motion;
        s.opacity = u < 0.58 ? 1 : Math.max(0, 1 - (u - 0.58) / 0.42);
        s.liftMix = 1;
        if (u >= 1) {
          s.phase = "gone";
          s.t = 0;
          s.opacity = 0;
        }
      } else if (s.phase === "gone") {
        if (s.t >= RESPAWN_MS) {
          if (reduced) {
            s.phase = "live";
            s.opacity = 1;
            s.peel = 0;
            s.scale = 1;
            s.liftMix = 0;
          } else this.intro();
        }
      } else if (s.phase === "live") {
        this.tickLive(dt, reduced);
      }

      // Peel direction eases toward its target.
      if (o.peelDirection !== "auto") {
        let target = Number(o.peelDirection) || 0;
        if (o.followPointer && (s.hover || s.down || s.toggled || s.focus))
          target += (s.gxT - 0.5) * 72;
        s.dirTarget = target;
      } else if (!s.hover && !s.down && !s.focus && !s.toggled) {
        // Park on the default corner so the next hover starts from a known side.
        s.dirTarget = o.defaultCorner;
        s.cornerX = 1;
        s.cornerY = 1;
      }
      s.dir += angleDiff(s.dirTarget, s.dir) * Math.min(1, dt * 14);

      // Gloss follows the pointer, or rests top-left.
      if (!(s.hover || s.down) || !o.followPointer) {
        s.gxT = 0.36;
        s.gyT = 0.24;
      }
      const ease = Math.min(1, dt * 12);
      s.gx += (s.gxT - s.gx) * ease;
      s.gy += (s.gyT - s.gy) * ease;
      if (Math.abs(s.gx - s.gxT) < 0.002 && Math.abs(s.gy - s.gyT) < 0.002) {
        s.gx = s.gxT;
        s.gy = s.gyT;
      }

      // Lift (the sticker rises while unrolling or peeling off) eases away once live.
      if (s.phase === "live") s.liftMix = Math.max(0, s.liftMix - dt * 6);

      // Shadow elevation.
      s.elevTarget = s.dragging ? 1 : 0;
      const elevBase =
        s.phase === "intro" || s.phase === "off" || s.phase === "gone" ? s.peel / 100 : 0;
      s.elev += (Math.max(s.elevTarget, elevBase) - s.elev) * Math.min(1, dt * 14);
    }

    tickLive(dt, reduced) {
      const s = this.s;
      const o = this.o;

      // --- peel amount
      let target = 0;
      if (s.toggled || s.down) target = o.peelBackActivePct;
      else if (s.hover) target = o.peelBackHoverPct;
      else if (s.focus) target = o.peelBackHoverPct * 0.8;
      else if (s.nudge) target = 9;
      s.peelTarget = target;
      if (reduced) {
        s.peel = target;
        s.peelV = 0;
      } else {
        s.peelV = (s.peelV + (target - s.peel) * 220 * dt) * Math.exp(-19 * dt);
        s.peel = clamp(s.peel + s.peelV * dt, 0, 100);
        if (Math.abs(target - s.peel) < 0.04 && Math.abs(s.peelV) < 0.08) {
          s.peel = target;
          s.peelV = 0;
        }
      }

      // --- scale: tactile micro-settle, and a slight lift while grabbed
      s.scaleTarget = s.dragging && !reduced ? 1.035 : 1;
      if (reduced) {
        s.scale = s.scaleTarget;
        s.scaleV = 0;
      } else {
        const damping = 10 + o.friction * 16;
        s.scaleV = (s.scaleV + (s.scaleTarget - s.scale) * 290 * dt) * Math.exp(-damping * dt);
        s.scale += s.scaleV * dt;
        if (Math.abs(s.scaleTarget - s.scale) < 0.0004 && Math.abs(s.scaleV) < 0.002) {
          s.scale = s.scaleTarget;
          s.scaleV = 0;
        }
      }

      // --- post-paste gloss sweep
      if (s.sweepT < SWEEP_MS) s.sweepT = Math.min(SWEEP_MS, s.sweepT + dt * 1000);

      // --- position: drag, inertia, bounce, glide home
      if (s.dragging) {
        s.vx *= Math.exp(-14 * dt); // decays if the pointer stops reporting
        s.vy *= Math.exp(-14 * dt);
      } else if (s.returning && !reduced) {
        s.vx = (s.vx + (this.homeX - s.x) * 70 * dt) * Math.exp(-13 * dt);
        s.vy = (s.vy + (this.homeY - s.y) * 70 * dt) * Math.exp(-13 * dt);
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        if (Math.hypot(this.homeX - s.x, this.homeY - s.y) < 0.4 && Math.hypot(s.vx, s.vy) < 3) {
          s.x = this.homeX;
          s.y = this.homeY;
          s.vx = s.vy = 0;
          s.returning = false;
          s.atHome = true;
        }
      } else if (s.returning) {
        s.x = this.homeX;
        s.y = this.homeY;
        s.vx = s.vy = 0;
        s.returning = false;
        s.atHome = true;
      } else if (Math.abs(s.vx) > 0.5 || Math.abs(s.vy) > 0.5) {
        if (reduced) s.vx = s.vy = 0;
        else {
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          this.constrain(true);
          const damping = Math.exp(-(3.5 + o.friction * 9) * dt);
          s.vx *= damping;
          s.vy *= damping;
          s.atHome = Math.abs(s.x - this.homeX) < 0.5 && Math.abs(s.y - this.homeY) < 0.5;
        }
      } else {
        s.vx = s.vy = 0;
      }

      // --- pendulum swing from horizontal speed
      if (reduced || !o.swing) {
        s.swing = s.swingV = 0;
      } else {
        const targetSwing = clamp(-s.vx * 0.018 * o.swing, -22, 22);
        const damping = 7 + o.friction * 9;
        s.swingV = (s.swingV + (targetSwing - s.swing) * 145 * dt) * Math.exp(-damping * dt);
        s.swing += s.swingV * dt;
        if (Math.abs(s.swing) < 0.01 && Math.abs(s.swingV) < 0.03 && !targetSwing)
          s.swing = s.swingV = 0;
      }
    }

    constrain(bounce) {
      const s = this.s;
      const b = this.bounds;
      const e = this.o.bounce;
      if (s.x < b.minX) {
        s.x = b.minX;
        if (bounce && s.vx < 0) s.vx = -s.vx * e;
      } else if (s.x > b.maxX) {
        s.x = b.maxX;
        if (bounce && s.vx > 0) s.vx = -s.vx * e;
      }
      if (s.y < b.minY) {
        s.y = b.minY;
        if (bounce && s.vy < 0) s.vy = -s.vy * e;
      } else if (s.y > b.maxY) {
        s.y = b.maxY;
        if (bounce && s.vy > 0) s.vy = -s.vy * e;
      }
    }

    /** Subtle first-visit cues: a tiny corner lift, then the hint fades after a while. */
    afterIntro() {
      if (this.s.used) return;
      this.stage.classList.add("sp-show-hint");
      this.after(1400, () => {
        if (this.s.used || this.reduced() || this.s.phase !== "live") return;
        this.s.nudge = true;
        this.wake();
        this.after(700, () => {
          this.s.nudge = false;
          this.wake();
        });
      });
      this.after(7000, () => this.stage.classList.remove("sp-show-hint"));
    }

    lift() {
      const s = this.s;
      if (s.liftMix <= 0) return 0;
      const f = clamp(s.peel / 100, 0, 1);
      let lift = f * this.H * 0.42;
      if (s.phase === "off") lift += Math.pow(Math.min(1, s.t / OFF_MS), 1.4) * this.H * 0.34 * f;
      else if (s.phase === "gone") lift += this.H * 0.34;
      return -lift * s.liftMix;
    }

    /* ---------------------------------------------------------------- rendering */

    put(key, node, prop, value) {
      if (this.cache[key] === value) return;
      this.cache[key] = value;
      node.style[prop] = value;
    }

    render() {
      if (!this.W) return;
      const s = this.s;
      const o = this.o;
      const W = this.W;
      const H = this.H;
      const S = this.S;
      const f = clamp(s.peel / 100, 0, 1);

      // Root: position, tilt, scale, opacity.
      const rot = o.rotate + s.swing;
      this.put(
        "rootT",
        this.root,
        "transform",
        `translate3d(${s.x.toFixed(2)}px, ${(s.y + this.lift()).toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg) scale(${s.scale.toFixed(4)})`,
      );
      this.put("rootO", this.root, "opacity", s.opacity.toFixed(3));
      this.put("rootV", this.root, "visibility", s.opacity <= 0.001 ? "hidden" : "visible");

      // Shadow elevation.
      this.put(
        "sy",
        this.shadow,
        "cssText",
        `--sp-sy:${(6 + s.elev * 22).toFixed(1)}px;--sp-sb:${(14 + s.elev * 24).toFixed(1)}px;--sp-sa:${(0.16 + s.elev * 0.14).toFixed(3)}`,
      );

      // Rotated planes: the crease runs along the plane's x axis; the art is counter-rotated upright.
      const dir = s.dir;
      const theta = (dir * Math.PI) / 180;
      const planeRot = `rotate(${(-dir).toFixed(3)}deg)`;
      const artRot = `rotate(${dir.toFixed(3)}deg)`;
      this.put("fp", this.fPlane, "transform", planeRot);
      this.put("bp", this.bPlane, "transform", planeRot);
      this.put("fu", this.fUp, "transform", artRot);
      this.put("bu", this.bUp, "transform", artRot);
      this.put("fc", this.fCarrier, "transform", planeRot);
      this.put("bc", this.bCarrier, "transform", planeRot);

      // Gloss highlight (moved, not repainted).
      const gx = (s.gx - 0.5) * W;
      const gy = (s.gy - 0.5) * H;
      if (o.finish === "holographic") {
        this.put(
          "sg",
          this.sheenG,
          "transform",
          `translate3d(${((s.gx - 0.5) * 0.9 * W).toFixed(1)}px, 0, 0)`,
        );
      } else {
        this.put(
          "sg",
          this.sheenG,
          "transform",
          `translate3d(${gx.toFixed(1)}px, ${gy.toFixed(1)}px, 0)`,
        );
      }

      // Post-paste gloss sweep.
      const sw = s.sweepT / SWEEP_MS;
      if (sw < 1 && sw > 0) {
        this.put(
          "sw",
          this.sweepG,
          "transform",
          `translate3d(${((-0.45 + 0.9 * sw) * W).toFixed(1)}px, 0, 0)`,
        );
        this.put(
          "swo",
          this.sweepG,
          "opacity",
          (Math.sin(sw * Math.PI) * (0.45 + 0.45 * o.lightingIntensity)).toFixed(3),
        );
      } else this.put("swo", this.sweepG, "opacity", "0");

      // Crease geometry.
      const L = W * Math.abs(Math.sin(theta)) + H * Math.abs(Math.cos(theta));
      const yStart = S / 2 - L / 2;
      const yc = yStart + f * L;

      if (f <= 0.001) {
        this.put("fclip", this.front, "clipPath", "inset(0px 0px 0px 0px)");
        this.put("bwd", this.backWrap, "display", "none");
        this.put("castO", this.cast, "opacity", "0");
        return;
      }

      // Front: everything on the far side of the crease is peeled away…
      this.put("fclip", this.front, "clipPath", `inset(${yc.toFixed(1)}px 0px 0px 0px)`);

      // …and a soft shadow falls just inside the crease.
      const bandH = Math.max(18, o.curlRadius * 1.9 + f * 28);
      const castPeak = Math.min(0.65, o.shadowIntensity * (0.34 + f * 0.85));
      this.put("castO", this.cast, "opacity", "1");
      this.put("castT", this.cast, "top", `${yc.toFixed(1)}px`);
      this.put("castH", this.cast, "height", `${bandH.toFixed(1)}px`);
      this.put(
        "castB",
        this.cast,
        "background",
        `linear-gradient(to bottom, rgba(10,15,36,${castPeak.toFixed(3)}) 0%, rgba(10,15,36,${(castPeak * 0.34).toFixed(3)}) 40%, rgba(10,15,36,0) 100%)`,
      );

      // Back: the peeled part, folded over the crease (mirror about y = yc).
      this.put("bwd", this.backWrap, "display", "block");
      this.put(
        "bclip",
        this.bLayer,
        "clipPath",
        `inset(0px 0px ${Math.max(0, S - yc).toFixed(1)}px 0px)`,
      );
      this.put("bT", this.bLayer, "transformOrigin", "50% 0px");
      this.put("bX", this.bLayer, "transform", `translateY(${(2 * yc).toFixed(1)}px) scaleY(-1)`);

      // Curl: cylindrical highlight along the fold plus occlusion at the crease.
      const span = Math.max(18, yc - yStart);
      const ridge = clamp(((o.curlRadius * 1.75) / span) * 42, 10, 54);
      const rolloff = Math.min(88, ridge * 2.15);
      const specMul = o.finish === "matte" ? 0.36 : 1;
      const spec = Math.min(0.92, (0.84 * o.lightingIntensity + 0.12) * specMul);
      const crease = Math.min(0.46, 0.32 * o.lightingIntensity + 0.06);
      const tip = Math.min(0.3, 0.18 * o.lightingIntensity + 0.04);
      this.put("curlT", this.curl, "top", `${(yc - span).toFixed(1)}px`);
      this.put("curlH", this.curl, "height", `${span.toFixed(1)}px`);
      this.put(
        "curlB",
        this.curl,
        "background",
        `linear-gradient(to top, rgba(10,15,36,${crease.toFixed(3)}) 0%, rgba(255,255,255,${spec.toFixed(3)}) ${ridge.toFixed(1)}%, rgba(255,255,255,${(spec * 0.12).toFixed(3)}) ${rolloff.toFixed(1)}%, rgba(10,15,36,${tip.toFixed(3)}) 100%)`,
      );

      // Lifted flap shadow.
      const dy = (4 + f * 14).toFixed(1);
      const blur = (5 + o.curlRadius * 0.4 + f * 9).toFixed(1);
      const alpha = Math.min(0.46, o.shadowIntensity * (0.28 + f * 0.44)).toFixed(3);
      this.put(
        "bs",
        this.backWrap,
        "filter",
        `drop-shadow(0px ${dy}px ${blur}px rgba(10,15,36,${alpha}))`,
      );
    }
  }

  window.StickerPeel = StickerPeel;

  const boot = () =>
    document.querySelectorAll("[data-sticker-peel]").forEach((node) => new StickerPeel(node));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
