// Behaviour and animation of the landing page: fills the sample content,
// price calculator, FAQ and menu, then loads GSAP / Lenis / Three.js (only on
// this page) for the scroll and 3D effects. From the supplied design.
// Returns a function that undoes everything, for when the visitor leaves.
export function startLanding(root) {
  const original = root.innerHTML;
  const stop = new AbortController(),
    cleanups = [];
  const onWin = (type, fn, opts) => window.addEventListener(type, fn, { ...opts, signal: stop.signal });
  const onDoc = (type, fn) => document.addEventListener(type, fn, { signal: stop.signal });
  const every = (fn, ms) => {
    const t = setInterval(fn, ms);
    cleanups.push(() => clearInterval(t));
    return t;
  };
  const later = (fn, ms) => {
    const t = setTimeout(fn, ms);
    cleanups.push(() => clearTimeout(t));
    return t;
  };
  let ctx = null;

  // Looked up inside root, so cleanup still works after the page has left the screen.
  const $ = (id) => root.querySelector("#" + id);
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let G = null,
    ST = null;
  const fine = matchMedia("(pointer:fine)").matches;
  const wide = () => innerWidth > 900;
  const ld = $("ld");
  const done = () => {
    ld && ld.remove();
  };
  later(done, 8000);

  /* ---------- content ---------- */
  const words = (t) =>
    t
      .split(" ")
      .map((w) => `<span class="w">${w}</span>`)
      .join(" ");
  const man = $("manifesto");
  man.innerHTML = man.innerHTML
    .replace(/<b>(.*?)<\/b>/, "§$1§")
    .split("§")
    .map((p, i) => (i == 1 ? `<b>${words(p)}</b>` : words(p.trim())))
    .join(" ");

  const srcs = "Meta Ads,Google Ads,ChatGPT ads,Affiliates,Portals,Website forms".split(",");
  $("mq1").innerHTML = $("mq2").innerHTML = [...srcs, ...srcs].map((s) => `<span>${s}</span>`).join("");

  $("team").innerHTML = [
    ["Aman", 92, "7 bookings"],
    ["Priya", 81, "5 bookings"],
    ["Ravi", 64, "2 bookings"],
    ["Neha", 47, "1 booking"],
  ]
    .map((t) => `<div class="r"><span>${t[0]} · ${t[2]}</span><span class="tk"><i style="width:${t[1]}%"></i></span></div>`)
    .join("");

  /* chat */
  const C = [
    ["sys", "10:02 AM · New lead from Meta Ads"],
    ["s", "Hi Rohan, Priya from Skyline Homes. Saw your enquiry for a 3 BHK. Is ₹1.1 to 1.3 Cr your range?"],
    ["c", "Yes. Can I see the flat this Saturday?"],
    ["bk", "Site visit booked|Sat 11:00 AM · Tower B"],
    ["c", "Perfect, bringing my parents too 🙂"],
    ["sys", "Booking credited to Meta · Skyline campaign"],
  ];
  const stepAt = [1, 2, 4, 6];
  const chat = $("chat");
  let shown = -1;
  const draw = (n) => {
    if (n === shown) return;
    shown = n;
    chat.innerHTML =
      C.slice(0, n)
        .map((m) =>
          m[0] == "sys"
            ? `<div class="sys">${m[1]}</div>`
            : m[0] == "bk"
              ? `<div class="bk"><i></i><div><b>${m[1].split("|")[0]}</b><small>${m[1].split("|")[1]}</small></div></div>`
              : `<div class="m ${m[0]}">${m[1]}</div>`,
        )
        .join("") + (n < C.length && n > 0 ? '<div class="typing"><i></i><i></i><i></i></div>' : "");
    const s = stepAt.findIndex((v) => n <= v);
    document.querySelectorAll("#steps li").forEach((li, i) => li.classList.toggle("on", i <= (s < 0 ? 3 : s)));
  };
  draw(RM ? C.length : 1);

  /* inbox */
  const L = [
    ["Rohan Mehta", "3 BHK · ₹1.2 Cr · Skyline", "Meta", "#1877f2", "#e8f0fe"],
    ["Sneha Iyer", "Plot · Hinjewadi", "Google", "#c5221f", "#fde8e7"],
    ["Arjun Rao", "2 BHK · ₹78 L · Greens", "ChatGPT", "#0d7a5f", "#e3f5ef"],
    ["Fatima Shaikh", "Villa · ₹2.4 Cr", "Affiliate", "#b45309", "#fef3e2"],
    ["Vikram Joshi", "Office · Baner", "Portal", "#6d28d9", "#f1ebfd"],
    ["Neha Kulkarni", "3 BHK · Skyline", "Website", "#0b2346", "#e8eef6"],
  ];
  const own = ["Priya", "Aman", "Ravi", "Neha"],
    cols = ["#0b2346", "#1974b9", "#7c3aed", "#0d7a5f", "#b45309"];
  const row = (l, i, f) =>
    `<div class="ld${f ? " new" : ""}"><span class="av" style="background:${cols[i % 5]}">${l[0]
      .split(" ")
      .map((w) => w[0])
      .join(
        "",
      )}</span><div><div class="n">${l[0]}</div><div class="mm">${l[1]} · ${own[i % 4]}</div></div><span class="src" style="color:${l[3]};background:${l[4]}">${l[2]}</span></div>`;
  $("rows").innerHTML = L.slice(0, 5)
    .map((l, i) => row(l, i))
    .join("");
  let k = 5;
  if (!RM)
    every(() => {
      const r = $("rows");
      r.insertAdjacentHTML("afterbegin", row(L[k % 6], k, true));
      r.lastElementChild.remove();
      k++;
    }, 3200);
  $("bars").innerHTML = [
    ["Google Search", "₹14.2k", 38],
    ["Meta Lead Form", "₹22.9k", 62],
    ["Affiliate", "₹31.0k", 84],
    ["Portal listing", "No bookings", 100],
  ]
    .map(
      (b) =>
        `<div class="br"><div><span>${b[0]}</span><span>${b[1]}</span></div><div class="tr"><i style="width:${b[2]}%;${b[2] == 100 ? "background:#c2410c" : ""}"></i></div></div>`,
    )
    .join("");

  /* who */
  const W = [
    [
      "Developers",
      "Five projects, big ad budgets, and no clear answer on which one pays for itself.",
      ["Project-wise ROI", "Role-based lead access", "HRMS and payroll for the sales floor"],
    ],
    [
      "Channel partners",
      "Leads from ten places and a small team that forgets half the follow-ups.",
      ["One inbox for every source", "Instant assignment", "From ₹499 per user"],
    ],
    [
      "Small businesses",
      "You can't hire five more people to manage leads. The system has to do it.",
      ["Less workforce to manage", "Reports anyone can read", "Add users as you grow"],
    ],
    [
      "Individual agents",
      "You are the marketer, the salesperson and the accountant.",
      ["Your own ad accounts, connected", "Your real cost per client", "One place for everything"],
    ],
  ];
  $("wl").innerHTML = W.map(
    (w, i) =>
      `<div class="wr${i == 0 ? " on" : ""}" tabindex="0" role="button" aria-expanded="${i == 0}" data-c="Open"><h3>${w[0]}</h3><p>${w[1]}</p><span class="ar"><svg viewBox="0 0 16 16" width="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8h10M9 4l4 4-4 4"/></svg></span><div class="wd"><div><ul>${w[2].map((x) => `<li>${x}</li>`).join("")}</ul></div></div></div>`,
  ).join("");
  const tog = (el) => {
    document.querySelectorAll(".wr").forEach((r) => {
      const on = r === el && !r.classList.contains("on");
      r.classList.toggle("on", on);
      r.setAttribute("aria-expanded", on);
    });
    later(() => ST && ST.refresh(), 650);
  };
  $("wl").addEventListener("click", (e) => {
    const r = e.target.closest(".wr");
    if (r) tog(r);
  });
  $("wl").addEventListener("keydown", (e) => {
    if ((e.key == "Enter" || e.key == " ") && e.target.classList.contains("wr")) {
      e.preventDefault();
      tog(e.target);
    }
  });

  /* pricing */
  const fx = 88,
    ours = 499,
    rate = (n) => (n <= 10 ? 24.99 : n <= 20 ? 22.99 : n <= 30 ? 20.99 : n <= 50 ? 18.99 : 16.99),
    inr = (v) => "₹" + Math.round(v).toLocaleString("en-IN");
  const calc = () => {
    const n = +$("seats").value,
      lr = rate(n) * fx * n,
      tz = ours * n;
    $("seatv").textContent = n + " users";
    $("cmp").innerHTML = [
      ["Taskezy", tz, "var(--blue)"],
      ["Competitor", lr, "#a3abb9"],
    ]
      .map(
        (r) =>
          `<div class="cr"><div><span>${r[0]}, per month</span><b>${inr(r[1])}</b></div><div class="ct"><i style="width:${(r[1] / lr) * 100}%;background:${r[2]}"></i></div></div>`,
      )
      .join("");
    $("saving").textContent = inr((lr - tz) * 12);
  };
  $("seats").addEventListener("input", calc);
  calc();

  /* faq */
  const F = [
    [
      "How much does Taskezy cost?",
      "Taskezy starts at ₹499 per user per month. Your final price depends on team size and the verticals you switch on, such as Finance, payroll and HRMS. We confirm it in writing after the demo.",
    ],
    [
      "Which ad platforms can I connect?",
      "Meta Ads, Google Ads, ChatGPT ads, affiliate networks and other lead sources, plug and play, with as many ad accounts per platform as you run.",
    ],
    ["How secure are my leads?", "Access follows each person's role: salespeople see only their own leads and managers see their team's. A manager's lead export needs a reason and is recorded."],
    [
      "Can Taskezy replace my payroll and attendance tools?",
      "Yes. The Finance vertical includes payroll, and the HRMS vertical tracks attendance in depth along with each salesperson's performance.",
    ],
    [
      "How does Taskezy compare with a competitor?",
      "Taskezy starts at ₹499 per user per month and adds finance ROI, payroll and HRMS to lead management and reporting. Use the calculator above to compare prices for your team size.",
    ],
    [
      "What happens in the demo?",
      "We connect a live ad account, walk through your leads, reports and team inside Taskezy, and answer pricing and setup questions for your business.",
    ],
  ];
  $("faqs").innerHTML = F.map((f, i) => `<details${i == 0 ? " open" : ""}><summary>${f[0]}</summary><p>${f[1]}</p></details>`).join("");
  $("faqs").addEventListener("toggle", () => ST && ST.refresh(), true);

  /* forms + menu */
  $("df").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target,
      n = $("dn"),
      p = $("dp"),
      send = form.querySelector("button"),
      say = (text, isError) => {
        const m = $("dmsg");
        m.textContent = text;
        m.classList.toggle("err", isError);
        m.style.display = "block";
      };
    const digits = p.value.replace(/\D/g, "").length;
    if (n.value.trim().length < 2) return (say("Please enter your name.", true), n.focus());
    if (digits < 10 || digits > 15 || !/^\+?[\d\s()-]+$/.test(p.value.trim()))
      return (say("Please enter a valid phone number, with at least 10 digits.", true), p.focus());
    if (send.disabled) return;
    send.disabled = true;
    say("Sending…", false);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"}/api/v1/demo-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: n.value, phone: p.value, role: $("dr").value, teamSize: $("ds").value, website: $("dw").value }),
        signal: stop.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      form.reset();
      say("Thanks! We've got your request and will call you to set up the demo.", false);
    } catch {
      if (stop.signal.aborted) return;
      say("Sorry, that didn't go through. Please try again, or email taskezysupport@gmail.com.", true);
    } finally {
      send.disabled = false;
    }
  });
  const menu = $("menu");
  const setM = (o) => {
    menu.classList.toggle("on", o);
    $("mb").setAttribute("aria-expanded", o);
    if (o) $("mx").focus();
  };
  $("mb").addEventListener("click", () => setM(true));
  $("mx").addEventListener("click", () => setM(false));
  menu.addEventListener("click", (e) => {
    if (e.target.tagName == "A") setM(false);
  });
  onWin("keydown", (e) => {
    if (e.key == "Escape") setM(false);
  });

  /* header: always on screen; turns into a solid white bar once scrolled */
  const solid = () => $("nav").classList.toggle("solid", scrollY > 20);
  onWin("scroll", solid, { passive: true });
  solid();

  /* ---------- motion ---------- */
  const motion = (Lenis, T) => {
    if (RM || !G || !ST) {
      done();
      root.classList.add("plain-mode");
      if (!RM) {
        let n = 1;
        every(() => {
          n = n >= C.length ? 1 : n + 1;
          draw(n);
        }, 1600);
      }
      document.querySelector(".hzw").parentElement.classList.add("no-pin");
    } else {
      G.registerPlugin(ST);

      /* smooth scroll */
      let lenis = null;
      if (Lenis) {
        lenis = new Lenis({ lerp: 0.09, smoothWheel: true });
        lenis.on("scroll", ST.update);
        const raf = (t) => lenis.raf(t * 1000);
        G.ticker.add(raf);
        cleanups.push(() => {
          G.ticker.remove(raf);
          lenis.destroy();
        });
        G.ticker.lagSmoothing(0);
        document.querySelectorAll('a[href^="#"]').forEach((a) =>
          a.addEventListener("click", (e) => {
            const h = a.getAttribute("href");
            if (h.length > 1 && document.querySelector(h)) {
              e.preventDefault();
              lenis.scrollTo(h, { offset: -20, duration: 1.6 });
            }
          }),
        );
      }

      /* split headings into words */
      document.querySelectorAll("[data-words]").forEach((h) => {
        h.innerHTML = h.textContent
          .split(" ")
          .map((w) => `<span class="ln" style="display:inline-block"><span>${w}</span></span>`)
          .join(" ");
        G.from(h.querySelectorAll(".ln>span"), {
          yPercent: 110,
          duration: 1.2,
          ease: "expo.out",
          stagger: 0.05,
          scrollTrigger: { trigger: h, start: "top 85%" },
        });
      });

      /* loader then hero intro */
      const intro = G.timeline({ paused: true });
      intro
        .from("#hero h1 .ln>span", { yPercent: 110, duration: 1.4, ease: "expo.out", stagger: 0.1 })
        .from("#hero .hf, #hero .proof", { y: 30, opacity: 0, duration: 1.1, ease: "expo.out", stagger: 0.08 }, "-=1")
        .from("nav>*", { y: -30, opacity: 0, duration: 1, ease: "expo.out", stagger: 0.06 }, "-=1.1")
        .from(".hfoot", { opacity: 0, duration: 1 }, "-=.6");
      const o = { v: 0 },
        counter = $("ldn");
      G.timeline({ onComplete: done })
        .to(o, {
          v: 100,
          duration: 1.6,
          ease: "power2.inOut",
          onUpdate: () => {
            counter.textContent = Math.round(o.v);
          },
        })
        .to("#ld .n", { yPercent: -40, opacity: 0, duration: 0.6, ease: "power3.in" })
        .to("#ld", { clipPath: "inset(0 0 100% 0)", duration: 1, ease: "expo.inOut" }, "-=.2")
        .add(() => intro.play(), "-=.6");

      /* hero parallax out */
      G.to("#hero .wrap", {
        yPercent: -18,
        opacity: 0.2,
        ease: "none",
        scrollTrigger: { trigger: "#hero", start: "top top", end: "bottom top", scrub: true },
      });

      /* manifesto word scrub */
      G.to("#manifesto .w", {
        opacity: 1,
        stagger: 0.1,
        ease: "none",
        scrollTrigger: { trigger: "#manifesto", start: "top 80%", end: "bottom 45%", scrub: true },
      });

      /* marquee with scroll velocity */
      const m1 = G.to("#mq1", { xPercent: -50, duration: 30, ease: "none", repeat: -1 });
      const m2 = G.fromTo("#mq2", { xPercent: -50 }, { xPercent: 0, duration: 30, ease: "none", repeat: -1 });
      ST.create({
        trigger: ".mq",
        start: "top bottom",
        end: "bottom top",
        onUpdate: (s) => {
          const v = 1 + Math.min(Math.abs(s.getVelocity()) / 400, 6);
          G.to([m1, m2], { timeScale: v, duration: 0.2, overwrite: true });
          G.to([m1, m2], { timeScale: 1, duration: 1, delay: 0.2 });
        },
      });

      const mm = G.matchMedia();
      mm.add("(min-width:901px)", () => {
        /* pinned chat story */
        ST.create({
          trigger: "#flow .grid",
          start: "center center+=37",
          end: "+=170%",
          pin: true,
          scrub: true,
          onUpdate: (s) => draw(Math.max(1, Math.min(C.length, Math.ceil(s.progress * C.length + 0.01)))),
        });
        G.from(".f1", { x: -60, opacity: 0, scrollTrigger: { trigger: "#flow", start: "top 60%", end: "top 20%", scrub: true } });
        G.from(".f2", { x: 60, opacity: 0, scrollTrigger: { trigger: "#flow", start: "top 40%", end: "top 0%", scrub: true } });
        /* horizontal gallery */
        const hz = $("hz");
        G.to(hz, {
          x: () => -(hz.scrollWidth - innerWidth),
          ease: "none",
          scrollTrigger: {
            trigger: "#feat",
            start: "top top",
            end: () => "+=" + (hz.scrollWidth - innerWidth),
            pin: true,
            scrub: 1,
            invalidateOnRefresh: true,
          },
        });
        G.from(".fc", {
          rotate: 4,
          y: 80,
          opacity: 0,
          stagger: 0.08,
          duration: 1.2,
          ease: "expo.out",
          scrollTrigger: { trigger: "#feat", start: "top 60%" },
        });
        return () => {};
      });
      mm.add("(max-width:900px)", () => {
        document.querySelector(".hzw").parentElement.classList.add("no-pin");
        let n = 1;
        const t = every(() => {
          n = n >= C.length ? 1 : n + 1;
          draw(n);
        }, 1600);
        return () => {
          clearInterval(t);
          document.querySelector(".hzw").parentElement.classList.remove("no-pin");
        };
      });

      /* product frame scale */
      G.fromTo(
        "#frame",
        { scale: 0.86, rotateX: 12, borderRadius: 48 },
        {
          scale: 1,
          rotateX: 0,
          borderRadius: 24,
          ease: "none",
          scrollTrigger: { trigger: "#frame", start: "top 95%", end: "top 35%", scrub: true },
        },
      );
      G.set(".fwrap", { perspective: 1400 });

      /* counters */
      document.querySelectorAll("[data-n]").forEach((el) => {
        const n = +el.dataset.n,
          p = el.dataset.p || "",
          s = el.dataset.s || "",
          v = { x: 0 };
        G.to(v, {
          x: n,
          duration: 2,
          ease: "expo.out",
          scrollTrigger: { trigger: el, start: "top 90%" },
          onUpdate: () => (el.textContent = p + Math.round(v.x) + s),
        });
      });

      /* section reveals */
      G.utils
        .toArray(".lbl,.sub:not(.hf),.steps li,.pc,.wr,details,.nums div,.dg form")
        .forEach((el) =>
          G.from(el, { y: 40, opacity: 0, duration: 1.2, ease: "expo.out", scrollTrigger: { trigger: el, start: "top 90%" } }),
        );
      G.from("#demo .huge .ln>span", {
        yPercent: 110,
        duration: 1.4,
        ease: "expo.out",
        stagger: 0.1,
        scrollTrigger: { trigger: "#demo", start: "top 70%" },
      });
      G.from(".word", {
        yPercent: 60,
        ease: "none",
        scrollTrigger: { trigger: "footer", start: "top bottom", end: "bottom bottom", scrub: true },
      });

      /* magnetic buttons + cursor */
      if (fine) {
        document.querySelectorAll(".btn").forEach((b) => {
          b.addEventListener("pointermove", (e) => {
            const r = b.getBoundingClientRect();
            G.to(b, {
              x: (e.clientX - r.left - r.width / 2) * 0.25,
              y: (e.clientY - r.top - r.height / 2) * 0.3,
              duration: 0.6,
              ease: "power3.out",
            });
          });
          b.addEventListener("pointerleave", () => G.to(b, { x: 0, y: 0, duration: 0.9, ease: "elastic.out(1,.4)" }));
        });
        const cur = $("cur"),
          cx = G.quickTo(cur, "x", { duration: 0.5, ease: "power3" }),
          cy = G.quickTo(cur, "y", { duration: 0.5, ease: "power3" });
        onWin("pointermove", (e) => {
          cur.style.opacity = 1;
          cx(e.clientX);
          cy(e.clientY);
        });
        onDoc("pointerover", (e) => {
          const t = e.target.closest("[data-c]");
          cur.classList.toggle("big", !!t);
          if (t) $("curt").textContent = t.dataset.c;
        });
      }

      /* ---------- hero 3D ---------- */
      const cv = $("gl");
      if (T)
        try {
          const R = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
          R.setPixelRatio(Math.min(devicePixelRatio, 1.75));
          R.outputEncoding = T.sRGBEncoding;
          R.toneMapping = T.ACESFilmicToneMapping;
          R.toneMappingExposure = 0.95;
          const sc = new T.Scene(),
            cam = new T.PerspectiveCamera(35, 1, 0.1, 100);
          cam.position.set(0, 0, 16);
          /* studio environment for glossy reflections */
          const env = new T.Scene();
          const room = new T.Mesh(new T.SphereGeometry(20, 32, 16), new T.MeshBasicMaterial({ color: 0x7f8da3, side: T.BackSide }));
          env.add(room);
          [
            [0, 12, 0, 14, 4, 0xffffff],
            [-10, 2, 6, 4, 10, 0xffffff],
            [10, -2, 4, 3, 8, 0xbcd8ff],
            [0, -10, 0, 16, 3, 0x9fb6d6],
          ].forEach((p) => {
            const m = new T.Mesh(new T.PlaneGeometry(p[3], p[4]), new T.MeshBasicMaterial({ color: p[5], side: T.DoubleSide }));
            m.position.set(p[0], p[1], p[2]);
            m.lookAt(0, 0, 0);
            env.add(m);
          });
          const pm = new T.PMREMGenerator(R);
          sc.environment = pm.fromScene(env, 0.04).texture;
          sc.add(new T.DirectionalLight(0xffffff, 1.2).translateX(5).translateY(8).translateZ(6));
          const mats = [
            new T.MeshPhysicalMaterial({ color: 0x1974b9, roughness: 0.18, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.08 }),
            new T.MeshPhysicalMaterial({ color: 0x061428, roughness: 0.25, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1 }),
            new T.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05 }),
            new T.MeshPhysicalMaterial({ color: 0x3ea6ff, roughness: 0.1, metalness: 0, clearcoat: 1, transmission: 0, opacity: 1 }),
          ];
          const geos = [
            new T.SphereGeometry(1, 64, 32),
            new T.TorusGeometry(0.8, 0.34, 32, 96),
            T.CapsuleGeometry ? new T.CapsuleGeometry(0.55, 1.2, 16, 32) : new T.CylinderGeometry(0.55, 0.55, 1.6, 48),
            new T.IcosahedronGeometry(1, 8),
            new T.TorusKnotGeometry(0.6, 0.22, 160, 24),
          ];
          /* a check-box: the Taskezy "E" motif */
          const box = new T.Group();
          {
            const s = new T.Shape();
            const r = 0.25,
              w = 1.6;
            s.moveTo(-w / 2 + r, -w / 2);
            s.lineTo(w / 2 - r, -w / 2);
            s.quadraticCurveTo(w / 2, -w / 2, w / 2, -w / 2 + r);
            s.lineTo(w / 2, w / 2 - r);
            s.quadraticCurveTo(w / 2, w / 2, w / 2 - r, w / 2);
            s.lineTo(-w / 2 + r, w / 2);
            s.quadraticCurveTo(-w / 2, w / 2, -w / 2, w / 2 - r);
            s.lineTo(-w / 2, -w / 2 + r);
            s.quadraticCurveTo(-w / 2, -w / 2, -w / 2 + r, -w / 2);
            box.add(
              new T.Mesh(
                new T.ExtrudeGeometry(s, {
                  depth: 0.35,
                  bevelEnabled: true,
                  bevelSize: 0.08,
                  bevelThickness: 0.08,
                  bevelSegments: 6,
                  curveSegments: 16,
                }),
                mats[2],
              ),
            );
            const ck = new T.Mesh(
              new T.TubeGeometry(
                new T.CatmullRomCurve3([new T.Vector3(-0.45, 0, 0.55), new T.Vector3(-0.1, -0.35, 0.55), new T.Vector3(0.5, 0.4, 0.55)]),
                40,
                0.12,
                16,
              ),
              mats[0],
            );
            box.add(ck);
          }
          const items = [];
          const spots = [
            [4.2, 2.2, 0, 1.25, 0, 0],
            [6.6, -0.6, -2, 1, 1, 1],
            [4.4, -3.2, 1, 0.8, 2, 3],
            [7.8, 2.8, -4, 0.9, 3, 2],
            [5.3, 0.4, 2, 0.75, 4, 0],
            [8.4, -2.9, -1, 0.85, 1, 0],
            [3.4, -0.2, -5, 1.1, 3, 3],
            [9.6, 4.2, -8, 0.7, 0, 2],
            [10.5, 0.8, -7, 0.9, 1, 1],
          ];
          spots.forEach((s, i) => {
            const m = new T.Mesh(geos[s[4]], mats[s[5]]);
            m.position.set(s[0], s[1], s[2]);
            m.scale.setScalar(s[3]);
            m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
            sc.add(m);
            items.push({ m, b: m.position.clone(), p: Math.random() * 6, r: (Math.random() - 0.5) * 0.6 });
          });
          box.position.set(5.4, 0.6, 3.2);
          box.rotation.set(-0.3, -0.5, 0.15);
          sc.add(box);
          items.push({ m: box, b: box.position.clone(), p: 1, r: 0.2, box: 1 });
          let mx = 0,
            my = 0,
            tx = 0,
            ty = 0,
            sp = 0;
          onWin(
            "pointermove",
            (e) => {
              tx = e.clientX / innerWidth - 0.5;
              ty = e.clientY / innerHeight - 0.5;
            },
            { passive: true },
          );
          const size = () => {
            const w = cv.clientWidth,
              h = cv.clientHeight;
            R.setSize(w, h, false);
            cam.aspect = w / h;
            cam.updateProjectionMatrix();
            const mob = w < 900;
            sc.position.set(mob ? -5.8 : 0, mob ? -7.4 : 0, mob ? -5 : 0);
          };
          const ro = new ResizeObserver(size);
          ro.observe(cv);
          size();
          let frame = 0;
          cleanups.push(() => {
            cancelAnimationFrame(frame);
            ro.disconnect();
            io.disconnect();
            pm.dispose();
            R.dispose();
          });
          let vis = true;
          const io = new IntersectionObserver((es) => {
            vis = es[0].isIntersecting;
          });
          io.observe(cv);
          ST.create({ trigger: "#hero", start: "top top", end: "bottom top", scrub: true, onUpdate: (s) => (sp = s.progress) });
          G.from(sc.scale, { x: 0.001, y: 0.001, z: 0.001, duration: 2.2, ease: "expo.out", delay: 2.1 });
          const clock = new T.Clock();
          const tick = () => {
            frame = requestAnimationFrame(tick);
            if (!vis) return;
            const t = clock.getElapsedTime();
            mx += (tx - mx) * 0.04;
            my += (ty - my) * 0.04;
            items.forEach((o, i) => {
              o.m.position.x = o.b.x + mx * (1 + (i % 3)) * 0.6;
              o.m.position.y = o.b.y + Math.sin(t * 0.8 + o.p) * 0.25 - my * (1 + (i % 3)) * 0.5 + sp * (3 + (i % 4));
              o.m.rotation.y += o.box ? 0 : 0.004 + o.r * 0.01;
              o.m.rotation.x += o.box ? 0 : 0.002;
              if (o.box) {
                o.m.rotation.y = -0.5 + mx * 0.8 + Math.sin(t * 0.6) * 0.12;
                o.m.rotation.x = -0.3 + my * 0.5;
              }
            });
            cam.position.x = mx * 1.2;
            cam.position.y = -my * 0.8;
            cam.lookAt(0, 0, 0);
            R.render(sc, cam);
          };
          tick();
        } catch (err) {
          console.log(err);
        }
    }
  };

  (async () => {
    let Lenis = null,
      T = null;
    if (!RM)
      try {
        const [g, s, l, three] = await Promise.all([
          import("gsap"),
          import("gsap/ScrollTrigger"),
          import("lenis"),
          import("three").catch(() => null),
        ]);
        G = g.gsap;
        ST = s.ScrollTrigger;
        Lenis = l.default;
        T = three;
      } catch (err) {
        console.error("Landing animations could not load", err);
        G = ST = null;
      }
    if (stop.signal.aborted) return;
    if (G) ctx = G.context(() => motion(Lenis, T));
    else motion(null, null);
  })();

  return () => {
    stop.abort();
    cleanups.reverse().forEach((fn) => fn());
    ctx && ctx.revert();
    root.classList.remove("plain-mode");
    root.innerHTML = original;
  };
}
