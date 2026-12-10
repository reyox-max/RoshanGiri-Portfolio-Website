(() => {
  const clamp01 = (n) => Math.min(1, Math.max(0, n));

  // Natural (un-stuck) document offsets of every stacked section. Cached because reading
  // layout for every section on every scroll frame is what makes pinned scenes stutter.
  const offsetCache = new Map();
  let offsetsDirty = true;
  const invalidateOffsets = () => {
    offsetsDirty = true;
  };

  function rebuildOffsets() {
    offsetCache.clear();
    let y = 0;
    document.querySelectorAll("[data-stack]").forEach((section) => {
      offsetCache.set(section, y);
      y += section.offsetHeight + parseFloat(getComputedStyle(section).marginBottom || "0");
    });
    offsetsDirty = false;
  }

  function sectionOffset(id) {
    const target = document.getElementById(id);
    const section = target?.closest("[data-stack]") || target;
    if (!section) return 0;
    if (offsetsDirty) rebuildOffsets();
    return (offsetCache.get(section) ?? 0) + (target && target !== section ? target.offsetTop : 0);
  }

  function goTo(id) {
    window.scrollTo({ top: sectionOffset(id), behavior: "smooth" });
  }

  function initPageLoader() {
    const loader = document.querySelector(".site-loader");
    if (!loader) return;

    const progress = loader.querySelector(".loader-progress");
    const images = [...document.images].filter((image) => image.loading !== "lazy");
    const hasFonts = Boolean(document.fonts && document.fonts.ready);
    const total = images.length + (hasFonts ? 1 : 0);
    const minimumDisplayTime = 2500;
    const startedAt = performance.now();
    let completed = 0;
    let ready = false;
    let finished = false;
    let fallback;
    let minimumDelay;

    const finish = () => {
      if (finished || !ready) return;
      const remaining = minimumDisplayTime - (performance.now() - startedAt);
      if (remaining > 0) {
        if (!minimumDelay) minimumDelay = window.setTimeout(finish, remaining);
        return;
      }

      finished = true;
      window.clearTimeout(fallback);
      window.clearTimeout(minimumDelay);
      if (progress) progress.textContent = "100%";
      loader.setAttribute("aria-valuenow", "100");
      loader.classList.add("is-complete");

      const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 50 : 760;
      window.setTimeout(() => {
        loader.classList.add("is-hidden");
        document.documentElement.classList.remove("is-loading");
        window.setTimeout(() => loader.remove(), 250);
      }, delay);
    };

    const settle = () => {
      if (finished) return;
      completed += 1;
      const value = total ? Math.min(99, Math.round((completed / total) * 100)) : 99;
      if (progress) progress.textContent = `${value}%`;
      loader.setAttribute("aria-valuenow", String(value));
      if (completed >= total) {
        ready = true;
        finish();
      }
    };

    document.documentElement.classList.add("is-loading");
    fallback = window.setTimeout(() => {
      ready = true;
      finish();
    }, 5000);

    images.forEach((image) => {
      if (image.complete) {
        settle();
        return;
      }
      image.addEventListener("load", settle, { once: true });
      image.addEventListener("error", settle, { once: true });
    });

    if (hasFonts) {
      Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 1500)),
      ]).then(settle, settle);
    }

    if (total === 0) {
      ready = true;
      finish();
    }
  }

  function pinProgress(section) {
    const range = pinRange(section);
    if (range <= 0) return 0;
    const progress = clamp01((window.scrollY - sectionOffset(section.id)) / range);
    if (progress <= 0.001) return 0;
    if (progress >= 0.999) return 1;
    return progress;
  }

  function pinRange(section) {
    const pin = section.querySelector(".pin");
    return Math.max(0, section.offsetHeight - (pin?.offsetHeight ?? window.innerHeight));
  }

  // Hero entrance animation once fonts are ready
  function initHeroEntrance() {
    let triggered = false;
    const ready = () => {
      if (triggered) return;
      triggered = true;
      requestAnimationFrame(() => document.documentElement.classList.add("is-ready"));
    };
    if (document.fonts && document.fonts.ready) {
      Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 900))]).then(
        ready,
        ready,
      );
    } else {
      setTimeout(ready, 100);
    }
  }

  function initSimulatorViewer() {
    const trigger = document.querySelector(".cloud-flight-trigger");
    const dialog = document.getElementById("simulator-dialog");
    const frame = dialog?.querySelector(".simulator-frame");
    const closeButton = dialog?.querySelector(".simulator-close");
    if (!trigger || !dialog || !frame || !closeButton) return;

    const open = () => {
      if (dialog.open) return;
      frame.src = frame.dataset.src;
      dialog.showModal();
    };

    const close = () => dialog.close();

    trigger.addEventListener("click", open);
    closeButton.addEventListener("click", close);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener("close", () => {
      frame.removeAttribute("src");
      trigger.focus();
    });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && dialog.open) {
        event.preventDefault();
        close();
      }
    });
    window.addEventListener("message", (event) => {
      if (event.source === frame.contentWindow && event.data?.type === "close-simulator") {
        close();
      }
    });
  }

  function initCvViewer() {
    const dialog = document.getElementById("cv-dialog");
    const openButton = document.querySelector("[data-cv-open]");
    const closeButton = dialog?.querySelector(".cv-close");
    if (!dialog || !openButton || !closeButton) return;

    const viewer = dialog.querySelector(".cv-viewer");
    const fallback = dialog.querySelector(".cv-fallback");
    let loaded = false;

    // Load the PDF only when asked for, and show a friendly message if it isn't there.
    async function loadCv() {
      if (loaded || !viewer?.dataset.src) return;
      loaded = true;
      const url = viewer.dataset.src;
      try {
        const res = await fetch(url, { method: "HEAD" });
        const type = res.headers.get("content-type") || "";
        if (!res.ok || !type.includes("pdf")) throw new Error("not a pdf");
      } catch (error) {
        // A network/file:// failure can't prove the file is missing, so only
        // hide the viewer when the server answered with something that isn't a PDF.
        if (error.message === "not a pdf") {
          dialog.classList.add("is-unavailable");
          if (fallback) fallback.hidden = false;
          return;
        }
      }
      viewer.src = `${url}#view=FitH`;
    }

    openButton.addEventListener("click", () => {
      dialog.showModal();
      loadCv();
    });
    closeButton.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  // Navigation and button click bindings
  function initNavigation() {
    document.querySelectorAll("[data-jump]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        const targetId = el.getAttribute("data-jump");
        if (targetId) goTo(targetId);
      });
    });

    document.querySelectorAll(".nav-tabs a[data-nav]").forEach((link) => {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        const id = link.getAttribute("data-nav");
        if (id) goTo(id);
      });
    });
  }

  // Stacked scroll & reveal observers
  function initScrollStack() {
    const sections = [...document.querySelectorAll("[data-stack]")];
    const main = document.querySelector("main");
    const navLinks = document.querySelectorAll(".nav-tabs a");
    const contact = document.getElementById("contact");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stackMotion = window.matchMedia(
      "(min-width: 821px) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
    );
    const sectionColors = new Map(
      sections.map((section) => [section, getComputedStyle(section).backgroundColor]),
    );
    let currentUnderlayColor = "";
    let frame = 0;
    let resizeFrame = 0;

    const layout = () => {
      const vh = window.innerHeight;
      const tops = sections.map((section) => Math.min(0, vh - section.offsetHeight));
      sections.forEach((section, i) => {
        const top = tops[i];
        section.style.setProperty("--stick-top", `${top}px`);
        if (stackMotion.matches) {
          section.style.transformOrigin = `50% ${-top + vh / 2}px`;
        }
      });
    };

    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      const tops = sections.map((section) => sectionOffset(section.id) - window.scrollY);
      const nextTops = sections.slice(1).map((section) => section.getBoundingClientRect().top);
      const contactTop = contact?.getBoundingClientRect().top;
      let active = sections[0]?.dataset.stack || "home";
      let underlaySection = sections[0];

      sections.forEach((section, i) => {
        if (tops[i] <= vh * 0.45) {
          active = section.dataset.stack || active;
        }
        let cover = 0;
        if (nextTops[i] !== undefined && stackMotion.matches && !reduce.matches) {
          cover = clamp01((vh - nextTops[i]) / vh);
        }
        section.style.setProperty("--cover", cover.toFixed(3));
      });

      if (contactTop !== undefined && contactTop <= vh * 0.6) {
        active = "contact";
      }

      underlaySection =
        sections.find((section) => section.dataset.stack === active) ||
        sections[sections.length - 1];
      const underlayColor = sectionColors.get(underlaySection);
      if (
        main &&
        underlayColor &&
        underlayColor !== "rgba(0, 0, 0, 0)" &&
        underlayColor !== currentUnderlayColor
      ) {
        currentUnderlayColor = underlayColor;
        main.style.setProperty("--stack-underlay", underlayColor);
      }

      const navActive =
        active === "aerospace" || active === "visual"
          ? "home"
          : active === "about"
            ? "contact"
            : active;

      navLinks.forEach((btn) => {
        const isCurrent = btn.getAttribute("data-nav") === navActive;
        btn.classList.toggle("active", isCurrent);
        if (isCurrent) {
          btn.setAttribute("aria-current", "true");
        } else {
          btn.removeAttribute("aria-current");
        }
      });
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    const relayout = () => {
      layout();
      schedule();
    };

    const scheduleRelayout = () => {
      if (!resizeFrame) {
        resizeFrame = requestAnimationFrame(() => {
          resizeFrame = 0;
          relayout();
        });
      }
    };

    const resizeObserver = new ResizeObserver(() => {
      invalidateOffsets();
      scheduleRelayout();
    });
    sections.forEach((sec) => resizeObserver.observe(sec));
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", () => {
      invalidateOffsets();
      relayout();
    });
    relayout();

    const revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
          } else if (entry.boundingClientRect.top > 0) {
            entry.target.classList.remove("is-visible");
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -8% 0px" },
    );
    document.querySelectorAll("[data-reveal]").forEach((el) => revealObserver.observe(el));
  }

  // Service sections: pinned scroll drives a stack of double-sided flip cards.
  // Card k has step k on its front and step k+1 on its back. Images are placed once, up
  // front, and the active card is only shown/hidden — no `src` is ever swapped mid-flip,
  // which is what used to flash blank or show a half-decoded image.
  function initServiceSections() {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const pad = (n) => String(n).padStart(2, "0");

    ["aerospace", "visual"].forEach((id) => {
      const section = document.getElementById(id);
      const frame = section?.querySelector(".service-media-frame");
      const content = frame?.querySelector(".service-media-content");
      const poster = content?.querySelector(":scope > img");
      const template = content?.querySelector(".service-image-steps");
      const stepBtns = [...(section?.querySelectorAll(".service-detail button") ?? [])];
      if (!section || !frame || !content || !poster || !template) return;

      const images = [poster, ...template.content.querySelectorAll("img")].map((img) => ({
        src: img.getAttribute("src"),
        alt: img.getAttribute("alt") || "",
      }));
      const captions = stepBtns.map((btn) => btn.dataset.caption || "");
      const count = Math.min(images.length, captions.length);
      if (count < 2) return;

      const live = document.createElement("p");
      live.className = "sr-only";
      live.setAttribute("aria-live", "polite");
      frame.append(live);

      const makeFace = (step, side) => {
        const face = document.createElement("div");
        face.className = `flip-face flip-face--${side}`;
        face.setAttribute("aria-hidden", "true");
        const img = new Image();
        img.decoding = "async";
        img.alt = "";
        img.src = images[step].src;
        const caption = document.createElement("div");
        caption.className = "service-caption";
        caption.innerHTML = "<span></span><p></p>";
        caption.firstChild.textContent = `${pad(step + 1)} / ${pad(count)}`;
        caption.lastChild.textContent = captions[step];
        face.append(img, caption);
        return { face, img };
      };

      const cards = [];
      const decodes = [];
      for (let k = 0; k < count - 1; k++) {
        const card = document.createElement("div");
        card.className = "flip-card";
        const front = makeFace(k, "front");
        const back = makeFace(k + 1, "back");
        card.append(front.face, back.face);
        cards.push(card);
        decodes.push(front.img, back.img);
      }
      frame.prepend(...cards);

      // Keep the static first frame until the first card can paint, then hand over.
      Promise.allSettled(decodes.slice(0, 2).map((img) => img.decode())).then(() => {
        content.remove();
        render(true);
      });

      let step = -1;
      let active = -1;
      let lastTransform = "";

      const setStep = (next) => {
        if (next === step) return;
        step = next;
        live.textContent = `${stepBtns[next].textContent.trim()}: ${captions[next]}`;
        stepBtns.forEach((btn, i) => {
          btn.classList.toggle("is-active", i === next);
          if (i === next) btn.setAttribute("aria-current", "step");
          else btn.removeAttribute("aria-current");
        });
      };

      const render = (force = false) => {
        const bounds = section.getBoundingClientRect();
        if (!force && (bounds.bottom < 0 || bounds.top > window.innerHeight)) return;

        const q = clamp01(pinProgress(section));
        section.style.setProperty("--progress", q.toFixed(4));

        const pos = q * (count - 1);
        const index = Math.min(count - 2, Math.floor(pos));
        const flip = pos - index;
        const eased = flip * flip * (3 - 2 * flip);
        setStep(Math.round(pos));

        if (index !== active) {
          cards[active]?.classList.remove("is-active");
          cards[index].classList.add("is-active");
          active = index;
          lastTransform = "";
        }

        let transform;
        if (reduceMotion.matches) {
          transform = flip >= 0.5 ? "rotateY(180deg)" : "none";
        } else {
          const depth = Math.sin(Math.PI * eased);
          transform =
            `translate3d(${(10 * depth).toFixed(2)}px, ${(-5 * depth).toFixed(2)}px, ${(-24 * depth).toFixed(2)}px) ` +
            `rotateY(${(180 * eased).toFixed(2)}deg) scale(${(1 - 0.025 * depth).toFixed(4)})`;
        }
        if (transform !== lastTransform) {
          cards[index].style.transform = transform;
          lastTransform = transform;
        }
      };

      let frameId = 0;
      const schedule = () => {
        if (!frameId) {
          frameId = requestAnimationFrame(() => {
            frameId = 0;
            render();
          });
        }
      };
      window.addEventListener("scroll", schedule, { passive: true });
      window.addEventListener("resize", schedule);
      render(true);

      stepBtns.forEach((btn, i) => {
        btn.addEventListener("click", () => {
          const targetY = sectionOffset(id) + (i / (count - 1)) * pinRange(section);
          window.scrollTo({ top: targetY, behavior: "smooth" });
        });
      });
    });
  }

  // Projects horizontal track section
  function initProjectsSection() {
    const section = document.getElementById("projects");
    if (!section) return;
    const track = section.querySelector(".project-track");
    const pin = section.querySelector(".pin");
    const progressSpan = section.querySelector(".projects-current");
    const totalProjects = 7;
    let distance = 0;
    let pointerId = null;
    let pointerX = 0;
    let pointerY = 0;
    let dragging = false;

    const measure = () => {
      if (!track || !pin) return;
      invalidateOffsets();
      distance = Math.max(0, track.scrollWidth - track.clientWidth);
      section.style.height = `${pin.offsetHeight + distance}px`;
    };

    let measureFrame = 0;
    const scheduleMeasure = () => {
      if (!measureFrame) {
        measureFrame = requestAnimationFrame(() => {
          measureFrame = 0;
          measure();
        });
      }
    };

    const observer = new ResizeObserver(() => {
      invalidateOffsets();
      scheduleMeasure();
    });
    if (track) observer.observe(track);
    window.addEventListener("resize", measure);
    measure();

    if (track) {
      track.addEventListener("dragstart", (event) => event.preventDefault());
      track.addEventListener(
        "wheel",
        (event) => {
          const delta =
            event.shiftKey && event.deltaY
              ? event.deltaY
              : Math.abs(event.deltaX) > Math.abs(event.deltaY)
                ? event.deltaX
                : 0;
          if (!delta) return;
          event.preventDefault();
          window.scrollBy({ top: delta, behavior: "instant" });
        },
        { passive: false },
      );

      track.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || event.target.closest("a, button, input, textarea, select")) {
          return;
        }
        pointerId = event.pointerId;
        pointerX = event.clientX;
        pointerY = event.clientY;
        dragging = false;
      });

      track.addEventListener("pointermove", (event) => {
        if (event.pointerId !== pointerId) return;
        const deltaX = event.clientX - pointerX;
        const deltaY = event.clientY - pointerY;

        if (!dragging) {
          if (Math.abs(deltaX) < 5) return;
          if (event.pointerType === "touch" && Math.abs(deltaY) > Math.abs(deltaX)) {
            pointerId = null;
            return;
          }
          dragging = true;
          track.setPointerCapture(event.pointerId);
          track.classList.add("is-dragging");
        }

        event.preventDefault();
        window.scrollBy({ top: -deltaX, behavior: "instant" });
        pointerX = event.clientX;
        pointerY = event.clientY;
      });

      const endDrag = (event) => {
        if (event.pointerId !== pointerId) return;
        pointerId = null;
        dragging = false;
        track.classList.remove("is-dragging");
      };
      track.addEventListener("pointerup", endDrag);
      track.addEventListener("pointercancel", endDrag);
      track.addEventListener("lostpointercapture", endDrag);
    }

    let frame = 0;
    const onScrollFrame = () => {
      frame = 0;
      const p = clamp01(pinProgress(section));
      if (track) {
        track.style.setProperty("--shift", `${(-p * distance).toFixed(1)}px`);
        track.style.setProperty(
          "--first-card-squeeze",
          (0.96 + 0.04 * clamp01(p / 0.12)).toFixed(3),
        );
        track.style.setProperty(
          "--last-card-squeeze",
          (0.96 + 0.04 * clamp01((1 - p) / 0.12)).toFixed(3),
        );
      }
      section.style.setProperty("--progress", p.toFixed(4));
      const current = Math.min(totalProjects, Math.round(p * (totalProjects - 1)) + 1);
      if (progressSpan) {
        progressSpan.textContent = String(current).padStart(2, "0");
      }
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(onScrollFrame);
    };

    window.addEventListener("scroll", schedule, { passive: true });
    schedule();
  }

  // Contact form submission
  function initContactForm() {
    const form = document.getElementById("contact-form");
    if (!form) return;
    const input = form.querySelector("input");
    const note = document.querySelector(".form-note");
    const contactEmail =
      document.querySelector('a[href^="mailto:"]')?.getAttribute("href").slice(7) ||
      "hello@roshangiri.com";

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const message = input.value.trim();
      if (!message) return;
      const subject = encodeURIComponent("Hello from your portfolio");
      const body = encodeURIComponent(message);
      window.location.href = `mailto:${contactEmail}?subject=${subject}&body=${body}`;
      if (note) {
        note.textContent = "Your email app is open — add your address and hit send. Thank you!";
      }
    });

    input.addEventListener("input", () => {
      if (note) {
        note.textContent = "Opens your email app — internships, projects and good jokes welcome.";
      }
    });
  }

  initPageLoader();
  document.fonts?.ready.then(invalidateOffsets);
  window.addEventListener("load", invalidateOffsets);

  const initAll = () => {
    initHeroEntrance();
    initSimulatorViewer();
    initCvViewer();
    initNavigation();
    initScrollStack();
    initServiceSections();
    initProjectsSection();
    initContactForm();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAll);
  } else {
    initAll();
  }
})();
