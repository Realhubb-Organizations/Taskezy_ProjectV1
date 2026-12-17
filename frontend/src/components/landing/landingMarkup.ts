// Landing page (taskezy.in) styles and markup, from the supplied design
// ("Taskezy real estate CRM 1.zip"). Every style is limited to #tz-landing so
// it can't touch the CRM. Behaviour and animation live in startLanding.js.
export const LANDING_CSS = `
#tz-landing{color-scheme:light;--bg:#eef1f6;--bg2:#f7f8fb;--ink:#0b1220;--soft:#4a5468;--mute:#8790a2;--line:#dde2eb;--navy:#0b2346;--blue:#1974b9;--glow:#3ea6ff;--sky:#e3eefa;--green:#14875a;--mint:#e3f5ec;--red:#c2410c;--ease:cubic-bezier(.19,1,.22,1)}
:where(#tz-landing) *{box-sizing:border-box;min-width:0}
html{scroll-padding-top:90px}
html.lenis,html.lenis body{height:auto}
.lenis.lenis-smooth{scroll-behavior:auto!important}
#tz-landing{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 Geist,Inter,system-ui,sans-serif;overflow-x:clip;-webkit-font-smoothing:antialiased}
:where(#tz-landing) h1,:where(#tz-landing) h2,:where(#tz-landing) h3{margin:0;font-weight:500;letter-spacing:-.045em;line-height:1}
:where(#tz-landing) h2{font-size:clamp(30px,3.4vw,50px);letter-spacing:-.035em;line-height:1.08}
:where(#tz-landing) h3{font-size:clamp(20px,1.7vw,24px);letter-spacing:-.025em;line-height:1.2}
:where(#tz-landing) p{margin:0}
:where(#tz-landing) a{color:inherit}
:where(#tz-landing) img{max-width:100%;display:block}
:where(#tz-landing) .mono{font-family:"Geist Mono",ui-monospace,monospace;font-size:13px;letter-spacing:.01em}
:where(#tz-landing) .band{position:relative;padding:clamp(88px,12vw,180px) max(4vw,16px)}
:where(#tz-landing) .wrap{max-width:1360px;margin-inline:auto}
:where(#tz-landing) .sub{font-size:clamp(17px,1.4vw,20px);color:var(--soft);max-width:44ch;line-height:1.5}
:where(#tz-landing) .lbl{display:flex;align-items:center;gap:10px;font:500 14px Geist;color:var(--soft);margin-bottom:28px}
:where(#tz-landing) .lbl::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--blue)}
:where(#tz-landing) :focus-visible{outline:2px solid var(--blue);outline-offset:3px;border-radius:10px}

/* buttons */
:where(#tz-landing) .btn{position:relative;display:inline-flex;align-items:center;gap:14px;min-height:56px;padding:0 10px 0 26px;border-radius:999px;font:500 16px Geist;text-decoration:none;border:0;cursor:pointer;overflow:hidden;isolation:isolate;white-space:nowrap;transition:color .5s var(--ease)}
:where(#tz-landing) .btn .ic{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;flex:none;transition:transform .5s var(--ease)}
:where(#tz-landing) .btn .ic svg{width:16px;height:16px}
:where(#tz-landing) .btn::before{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;transform:translateY(101%);transition:transform .6s var(--ease)}
:where(#tz-landing) .btn:hover::before{transform:none}
:where(#tz-landing) .btn:hover .ic{transform:rotate(-45deg)}
:where(#tz-landing) .b1{background:var(--blue);color:#fff}:where(#tz-landing) .b1 .ic{background:#fff;color:var(--blue)}:where(#tz-landing) .b1::before{background:var(--navy)}
:where(#tz-landing) .b2{background:#fff;color:var(--ink);box-shadow:inset 0 0 0 1px var(--line)}:where(#tz-landing) .b2 .ic{background:var(--ink);color:#fff}:where(#tz-landing) .b2::before{background:var(--ink)}:where(#tz-landing) .b2:hover{color:#fff}:where(#tz-landing) .b2:hover .ic{background:#fff;color:var(--ink)}
:where(#tz-landing) .b3{background:#fff;color:var(--navy)}:where(#tz-landing) .b3 .ic{background:var(--blue);color:#fff}:where(#tz-landing) .b3::before{background:var(--glow)}
:where(#tz-landing) .plain{min-height:48px;padding:0 18px;background:none;font:500 15px Geist;color:var(--ink);text-decoration:none;display:inline-flex;align-items:center;border-radius:999px;transition:background .3s}
:where(#tz-landing) .plain:hover{background:rgba(11,18,32,.06)}

/* loader */
:where(#tz-landing) #ld{display:none}
@media (scripting: enabled) and (prefers-reduced-motion: no-preference){
:where(#tz-landing) #ld{display:flex;position:fixed;inset:0;z-index:100;background:var(--navy);color:#fff;flex-direction:column;justify-content:space-between;padding:max(4vw,20px)}}
:where(#tz-landing) #ld .n{font:300 clamp(72px,12vw,180px)/.8 Geist;letter-spacing:-.06em;font-variant-numeric:tabular-nums}
:where(#tz-landing) #ld .t{display:flex;justify-content:space-between;align-items:center;font-size:15px;color:#a9bad2}
:where(#tz-landing) #ld img{height:30px;width:auto}

/* cursor */
:where(#tz-landing) .cur{position:fixed;left:0;top:0;z-index:90;pointer-events:none;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:var(--blue);transition:width .4s var(--ease),height .4s var(--ease),margin .4s var(--ease),background .3s;display:grid;place-items:center;color:#fff;font:500 13px Geist;opacity:0}
:where(#tz-landing) .cur span{opacity:0;transition:opacity .3s}
:where(#tz-landing) .cur.big{width:84px;height:84px;margin:-42px 0 0 -42px;background:rgba(25,116,185,.92)}
:where(#tz-landing) .cur.big span{opacity:1}
@media(pointer:coarse){:where(#tz-landing) .cur{display:none}}

/* nav */
:where(#tz-landing) nav{position:fixed;inset:0 0 auto;z-index:50;padding:16px max(4vw,16px);display:flex;align-items:center;gap:20px;transition:padding .4s var(--ease),background .3s,box-shadow .3s}
/* once scrolled: a solid white bar, readable over every section */
:where(#tz-landing) nav.solid{padding-block:8px;background:#fff;box-shadow:0 1px 0 var(--line),0 10px 30px -18px rgba(11,35,70,.35)}
:where(#tz-landing) nav.solid .links,:where(#tz-landing) nav.solid .act{background:none;backdrop-filter:none}
:where(#tz-landing) nav.solid .links a:hover{background:var(--sky)}
:where(#tz-landing) nav .logo{display:flex;align-items:center}
:where(#tz-landing) nav .logo .alogo{height:36px}

/* animated logo: same loop as the mobile app (mobile/src/components/AnimatedLogo.tsx) */
:where(#tz-landing) .alogo{position:relative;display:block;aspect-ratio:560/145;--logo:url(/landing/logo-dark.webp);--shine:rgba(255,255,255,.6);animation:logo-loop 4.5s linear infinite}
:where(#tz-landing) .alogo.light{aspect-ratio:1186/314;--logo:url(/landing/logo-light-large.webp);--shine:rgba(62,166,255,.75)}
:where(#tz-landing) .alogo img{width:100%;height:100%}
:where(#tz-landing) .alogo::after{content:"";position:absolute;inset:0;background:linear-gradient(110deg,transparent 40%,var(--shine) 50%,transparent 60%) 150% 0/250% 100% no-repeat;-webkit-mask:var(--logo) center/100% 100% no-repeat;mask:var(--logo) center/100% 100% no-repeat;animation:logo-shine 2.2s cubic-bezier(.4,0,.2,1) infinite}
@keyframes logo-loop{0%{clip-path:inset(0 100% 0 0);opacity:0;transform:translateX(-20px) scale(.96)}15%{clip-path:inset(0);opacity:1;transform:none}45%{transform:translateY(-2px) scale(1.02)}60%{transform:none}85%{clip-path:inset(0);opacity:1;transform:none}95%{clip-path:inset(0 100% 0 0);opacity:0;transform:translateX(10px) scale(.98)}100%{clip-path:inset(0 100% 0 0);opacity:0;transform:translateX(-20px) scale(.96)}}
@keyframes logo-shine{0%{background-position:150% 0}40%,100%{background-position:-50% 0}}
:where(#tz-landing) nav .links{display:flex;gap:2px;padding:5px;border-radius:999px;background:rgba(255,255,255,.75);backdrop-filter:blur(14px);margin-inline:auto}
:where(#tz-landing) nav .links a{padding:10px 16px;border-radius:999px;text-decoration:none;font-size:15px;color:var(--soft);transition:background .3s,color .3s}
:where(#tz-landing) nav .links a:hover{background:#fff;color:var(--ink)}
:where(#tz-landing) nav .act{display:flex;gap:6px;align-items:center;padding:5px;border-radius:999px;background:rgba(255,255,255,.75);backdrop-filter:blur(14px)}
:where(#tz-landing) nav .act .btn{min-height:46px;padding:0 6px 0 18px;font-size:15px;gap:10px}
:where(#tz-landing) nav .act .btn .ic{width:34px;height:34px}
:where(#tz-landing) #mb{display:none;width:46px;height:46px;border-radius:50%;border:0;background:var(--ink);cursor:pointer;place-items:center}
:where(#tz-landing) #mb i{display:block;width:16px;height:1.5px;background:#fff;box-shadow:0 5px 0 #fff,0 -5px 0 #fff}
@media(max-width:1020px){:where(#tz-landing) nav .links{display:none}:where(#tz-landing) nav .act{margin-left:auto}}
@media(max-width:620px){:where(#tz-landing) nav .act .btn{display:none}:where(#tz-landing) #mb{display:grid}:where(#tz-landing) .hfoot{margin-top:240px}:where(#tz-landing) .hfoot>span:last-child{display:none}}
:where(#tz-landing) #menu{position:fixed;inset:0;z-index:60;background:var(--navy);color:#fff;padding:90px max(6vw,20px) 40px;display:flex;flex-direction:column;gap:10px;clip-path:inset(0 0 100% 0);transition:clip-path .8s var(--ease);visibility:hidden}
:where(#tz-landing) #menu.on{clip-path:inset(0);visibility:visible}
:where(#tz-landing) #menu a{font:500 clamp(36px,10vw,56px)/1.15 Geist;letter-spacing:-.04em;text-decoration:none}
:where(#tz-landing) #menu .x{position:absolute;top:20px;right:max(4vw,16px);width:46px;height:46px;border-radius:50%;border:1px solid rgba(255,255,255,.3);background:none;color:#fff;font-size:22px;cursor:pointer}

/* hero */
:where(#tz-landing) #hero{min-height:100svh;padding-top:130px;padding-bottom:40px;display:grid;grid-template-rows:1fr auto;overflow:hidden;background:radial-gradient(70% 70% at 80% 30%,#f8fbff 0%,var(--bg) 70%)}
:where(#tz-landing) #gl{position:absolute;inset:0;width:100%;height:100%;z-index:0}
:where(#tz-landing) #hero .wrap{position:relative;z-index:1;width:100%;display:grid;align-content:end;gap:34px;pointer-events:none}
:where(#tz-landing) #hero .wrap>*{pointer-events:auto}
:where(#tz-landing) #hero h1{font-size:clamp(38px,5.2vw,76px);letter-spacing:-.045em;line-height:1.02;max-width:14ch}
:where(#tz-landing) .ln{display:block;overflow:hidden;padding-bottom:.06em;margin-bottom:-.06em}
:where(#tz-landing) .ln>span{display:inline-block}
:where(#tz-landing) #hero h1 em{font-style:normal;color:var(--blue)}
:where(#tz-landing) .hrow{display:flex;flex-wrap:wrap;gap:28px 56px;align-items:end;justify-content:space-between}
:where(#tz-landing) .hrow .sub{max-width:40ch}
:where(#tz-landing) .cta{display:flex;flex-wrap:wrap;gap:10px}
:where(#tz-landing) .proof{display:flex;flex-wrap:wrap;gap:10px}
:where(#tz-landing) .proof span{font-size:14px;padding:8px 14px;border-radius:999px;background:rgba(255,255,255,.7);backdrop-filter:blur(8px);color:var(--soft)}
:where(#tz-landing) .proof b{color:var(--ink);font-weight:500}
:where(#tz-landing) .hfoot{position:relative;z-index:1;display:flex;justify-content:space-between;align-items:center;margin-top:48px;color:var(--mute);font-size:14px}
:where(#tz-landing) .scr{display:flex;align-items:center;gap:12px}
:where(#tz-landing) .scr i{width:22px;height:34px;border-radius:12px;border:1.5px solid var(--mute);position:relative}
:where(#tz-landing) .scr i::after{content:"";position:absolute;left:50%;top:7px;width:3px;height:7px;margin-left:-1.5px;border-radius:2px;background:var(--mute);animation:sc 1.8s var(--ease) infinite}
@keyframes sc{60%{transform:translateY(10px);opacity:0}}

/* manifesto */
:where(#tz-landing) #why .big{font-size:clamp(22px,2.6vw,38px);line-height:1.25;letter-spacing:-.04em;font-weight:500;max-width:22ch}
:where(#tz-landing) #why .big .w{opacity:1}
@media (scripting: enabled) and (prefers-reduced-motion: no-preference){
:where(#tz-landing) #why .big .w{opacity:.16}}
:where(#tz-landing) #why .big b{font-weight:500;color:var(--blue)}

/* marquee */
:where(#tz-landing) .mq{overflow:hidden;padding:20px 0;background:var(--navy);color:#fff;border-block:1px solid rgba(255,255,255,.08)}
:where(#tz-landing) .mrow{display:flex;gap:.5em;width:max-content;font:500 clamp(32px,4.4vw,68px)/1.1 Geist;letter-spacing:-.05em;white-space:nowrap;will-change:transform}
:where(#tz-landing) .mrow span{display:inline-flex;align-items:center;gap:.4em}
:where(#tz-landing) .mrow span::after{content:"";width:.28em;height:.28em;border-radius:50%;background:var(--glow)}
:where(#tz-landing) .mrow.o{color:transparent;-webkit-text-stroke:1.5px rgba(255,255,255,.55)}

/* chat story */
:where(#tz-landing) #flow .grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:clamp(32px,6vw,100px);align-items:center;min-height:min(820px,calc(100vh - 74px))}
@media(max-width:900px){:where(#tz-landing) #flow .grid{grid-template-columns:minmax(0,1fr)}}
:where(#tz-landing) .steps{list-style:none;margin:40px 0 0;padding:0;display:grid;gap:4px}
:where(#tz-landing) .steps li{display:grid;grid-template-columns:56px minmax(0,1fr);gap:8px;padding:18px 0;border-top:1px solid var(--line);opacity:.35;transition:opacity .5s}
:where(#tz-landing) .steps li.on{opacity:1}
:where(#tz-landing) .steps .mono{color:var(--blue);padding-top:4px}
:where(#tz-landing) .steps h3{margin-bottom:4px}
:where(#tz-landing) .steps p{color:var(--soft)}
:where(#tz-landing) .stage{position:relative;display:grid;place-items:center;min-height:640px}
:where(#tz-landing) .halo{position:absolute;width:80%;aspect-ratio:1;border-radius:50%;background:radial-gradient(circle,#cfe3f7 0%,transparent 65%)}
:where(#tz-landing) .phone{position:relative;width:min(360px,92%);height:620px;border:8px solid #fff;border-radius:52px;background:#f3f5f9;box-shadow:0 0 0 1.5px #d3d9e3,0 60px 100px -40px rgba(11,35,70,.45);overflow:hidden;display:flex;flex-direction:column}
:where(#tz-landing) .pbar{display:flex;justify-content:space-between;align-items:center;padding:16px 24px 8px;font-size:14px;color:#8d94a3}
:where(#tz-landing) .isl{width:100px;height:28px;border-radius:20px;background:#0b1220;display:block}
:where(#tz-landing) .chead{display:flex;align-items:center;gap:10px;padding:8px 14px 12px;border-bottom:1px solid #e4e8ef;background:#fff}
:where(#tz-landing) .pav{width:38px;height:38px;border-radius:50%;background:#1877f2;color:#fff;display:grid;place-items:center;font-weight:600;font-size:14px;flex:none}
:where(#tz-landing) .cname{display:grid;line-height:1.25;margin-right:auto}
:where(#tz-landing) .cname b{font-weight:500;font-size:16px}
:where(#tz-landing) .cname small{font-size:12.5px;color:#7a8291;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
:where(#tz-landing) .hot{white-space:nowrap;flex:none;font:500 11px "Geist Mono",monospace;color:var(--red);background:#fdeee6;padding:4px 8px;border-radius:6px}
:where(#tz-landing) .chat{flex:1;padding:14px;display:flex;flex-direction:column;justify-content:flex-end;gap:8px;overflow:hidden}
:where(#tz-landing) .sys{align-self:center;font:500 11px "Geist Mono",monospace;color:#8a90a0;text-align:center;padding:4px 8px;border-radius:8px;background:#e8ecf3}
:where(#tz-landing) .m{max-width:84%;padding:10px 13px;border-radius:18px;font-size:14.5px;line-height:1.4;animation:pop .5s var(--ease) both}
:where(#tz-landing) .m.c{align-self:flex-start;background:#fff;border:1px solid #e4e8ef;border-bottom-left-radius:6px}
:where(#tz-landing) .m.s{align-self:flex-end;background:var(--blue);color:#fff;border-bottom-right-radius:6px}
:where(#tz-landing) .bk{align-self:flex-end;width:84%;background:#fff;border:1px solid #e4e8ef;border-radius:16px;padding:12px;display:flex;gap:10px;align-items:center;animation:pop .5s var(--ease) both}
:where(#tz-landing) .bk i{width:36px;height:36px;border-radius:10px;background:var(--navy);flex:none;display:grid;place-items:center}
:where(#tz-landing) .bk i::after{content:"";width:12px;height:7px;border-left:2.5px solid #fff;border-bottom:2.5px solid #fff;transform:rotate(-45deg) translate(1px,-1px)}
:where(#tz-landing) .bk b{display:block;font-weight:500;font-size:14.5px}
:where(#tz-landing) .bk small{font:12px "Geist Mono",monospace;color:#6b7383}
:where(#tz-landing) .typing{align-self:flex-start;display:flex;gap:4px;padding:11px 13px;background:#fff;border:1px solid #e4e8ef;border-radius:16px}
:where(#tz-landing) .typing i{width:6px;height:6px;border-radius:50%;background:#9aa1ae;animation:bl 1.2s infinite}
:where(#tz-landing) .typing i:nth-child(2){animation-delay:.15s}:where(#tz-landing) .typing i:nth-child(3){animation-delay:.3s}
@keyframes bl{50%{opacity:.25}}
@keyframes pop{from{opacity:0;transform:translateY(12px) scale(.96)}}
:where(#tz-landing) .float{position:absolute;background:#fff;border-radius:16px;padding:12px 14px;font-size:13.5px;box-shadow:0 20px 40px -20px rgba(11,35,70,.35);display:flex;gap:10px;align-items:center}
:where(#tz-landing) .float small{display:block;color:var(--mute);font-size:12px}
:where(#tz-landing) .f1{left:-2%;top:18%}:where(#tz-landing) .f2{right:-2%;bottom:16%}
@media(max-width:600px){:where(#tz-landing) .f1,:where(#tz-landing) .f2{display:none}}

/* horizontal gallery */
:where(#tz-landing) #feat{background:var(--navy);color:#fff;overflow:hidden;padding-bottom:clamp(64px,8vw,120px)}
:where(#tz-landing) #feat .sub{color:#a9bad2}
:where(#tz-landing) #feat .lbl{color:#a9bad2}
:where(#tz-landing) .hz{display:flex;gap:20px;padding:56px max(4vw,16px) 8px;width:max-content}
:where(#tz-landing) .no-pin .hzw{overflow-x:auto;scroll-snap-type:x mandatory}
:where(#tz-landing) .no-pin .hz>*{scroll-snap-align:start}
:where(#tz-landing) .fc{width:min(440px,82vw);min-height:520px;border-radius:28px;padding:30px;background:linear-gradient(170deg,#133461,#0d2850 60%);border:1px solid rgba(255,255,255,.1);display:flex;flex-direction:column;gap:14px}
:where(#tz-landing) .fc .mono{color:var(--glow)}
:where(#tz-landing) .fc h3{font-size:clamp(20px,1.7vw,24px)}
:where(#tz-landing) .fc p{color:#b9c8dc}
:where(#tz-landing) .ui{margin-top:auto;border-radius:18px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08);padding:14px;display:grid;gap:8px;font-size:14px}
:where(#tz-landing) .ui .r{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.05)}
:where(#tz-landing) .ok{color:#5ee0a8}:where(#tz-landing) .cut{color:#ff9a7a}
:where(#tz-landing) .tk{height:6px;flex:1;max-width:120px;border-radius:6px;background:rgba(255,255,255,.1);overflow:hidden}
:where(#tz-landing) .tk i{display:block;height:100%;background:var(--glow);border-radius:6px}

/* computer: heading and whole cards fit under the fixed header while this section is pinned */
@media(min-width:901px){:where(#tz-landing) #feat{padding-top:calc(74px + 3vh)}:where(#tz-landing) #feat .lbl{margin-bottom:20px}:where(#tz-landing) #feat .hz{padding-top:32px}:where(#tz-landing) #feat .fc{min-height:min(520px,calc(100vh - 310px))}}

/* product frame */
:where(#tz-landing) .fwrap{position:relative;margin-top:56px}
:where(#tz-landing) .frame{border-radius:24px;background:#fff;box-shadow:0 0 0 1px var(--line),0 60px 100px -50px rgba(11,35,70,.4);overflow:hidden;transform-origin:50% 0}
:where(#tz-landing) .chrome{display:flex;align-items:center;gap:7px;padding:12px 16px;border-bottom:1px solid #eef0f4;background:#fafbfc}
:where(#tz-landing) .chrome i{width:11px;height:11px;border-radius:50%;background:#e1e5ec}
:where(#tz-landing) .chrome span{margin-left:12px;font-size:13px;color:var(--mute)}
:where(#tz-landing) .app{display:grid;grid-template-columns:200px minmax(0,1fr) 300px;min-height:460px}
:where(#tz-landing) .side{border-right:1px solid #eef0f4;padding:16px 12px;display:grid;gap:2px;align-content:start;font-size:14px;color:var(--soft)}
:where(#tz-landing) .side div{padding:8px 10px;border-radius:8px;display:flex;justify-content:space-between}
:where(#tz-landing) .side .on{background:var(--sky);color:var(--navy);font-weight:500}
:where(#tz-landing) .side small{font-size:12px;color:var(--mute)}
:where(#tz-landing) .inbox{padding:16px;display:grid;gap:10px;align-content:start}
:where(#tz-landing) .ih{display:flex;justify-content:space-between;align-items:center;font-size:14px;padding:0 4px 6px}
:where(#tz-landing) .ih b{font-weight:600;font-size:16px}
:where(#tz-landing) .live{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--green)}
:where(#tz-landing) .live::before{content:"";width:7px;height:7px;border-radius:50%;background:#22c55e}
:where(#tz-landing) #rows{display:grid;gap:8px}
:where(#tz-landing) .ld{display:grid;grid-template-columns:36px minmax(0,1fr) auto;gap:12px;align-items:center;padding:10px 12px;border:1px solid #eef0f4;border-radius:12px;background:#fff;font-size:14px}
:where(#tz-landing) .ld.new{animation:pop .6s var(--ease);border-color:#cfe2f3;background:#fbfdff}
:where(#tz-landing) .av{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;font-weight:600;font-size:13px;color:#fff;flex:none}
:where(#tz-landing) .ld .n{font-weight:500}
:where(#tz-landing) .ld .mm{color:var(--mute);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
:where(#tz-landing) .src{font-size:12px;font-weight:500;padding:3px 8px;border-radius:6px;white-space:nowrap}
:where(#tz-landing) .panel{border-left:1px solid #eef0f4;padding:16px;display:grid;gap:14px;align-content:start;background:#fbfcfd}
:where(#tz-landing) .panel h4{margin:0;font-size:13px;font-weight:500;color:var(--mute)}
:where(#tz-landing) .bigv{font-size:34px;font-weight:600;letter-spacing:-.03em}
:where(#tz-landing) .delta{font-size:13px;color:var(--green);font-weight:500}
:where(#tz-landing) .br{display:grid;gap:4px;font-size:13px}
:where(#tz-landing) .br div:first-child{display:flex;justify-content:space-between;color:var(--soft)}
:where(#tz-landing) .tr{height:6px;border-radius:6px;background:#eef1f5;overflow:hidden}
:where(#tz-landing) .tr i{display:block;height:100%;border-radius:6px;background:var(--navy)}
@media(max-width:1000px){:where(#tz-landing) .app{grid-template-columns:minmax(0,1fr) 260px}:where(#tz-landing) .side{display:none}}
@media(max-width:700px){:where(#tz-landing) .app{grid-template-columns:minmax(0,1fr)}:where(#tz-landing) .panel{border-left:0;border-top:1px solid #eef0f4}}
:where(#tz-landing) .note{font-size:13px;color:var(--mute);margin-top:14px}

/* numbers */
:where(#tz-landing) .nums{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-top:1px solid var(--line);margin-top:64px}
:where(#tz-landing) .nums div{padding:28px 24px 0 0;display:grid;gap:8px}
:where(#tz-landing) .nums b{font:500 clamp(34px,3.6vw,56px)/1 Geist;letter-spacing:-.05em}
:where(#tz-landing) .nums span{color:var(--soft);max-width:22ch}
@media(max-width:800px){:where(#tz-landing) .nums{grid-template-columns:repeat(2,minmax(0,1fr))}}

/* who */
:where(#tz-landing) .who{margin-top:56px;border-top:1px solid var(--line)}
:where(#tz-landing) .wr{position:relative;display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.3fr) 56px;gap:24px;align-items:center;padding:34px 0;border-bottom:1px solid var(--line);cursor:pointer;isolation:isolate}
:where(#tz-landing) .wr::before{content:"";position:absolute;inset:0 calc(-1*max(4vw,16px));z-index:-1;background:#fff;transform:scaleY(0);transform-origin:bottom;transition:transform .6s var(--ease)}
:where(#tz-landing) .wr:hover::before,:where(#tz-landing) .wr.on::before{transform:none}
:where(#tz-landing) .wr h3{font-size:clamp(22px,2.2vw,32px);letter-spacing:-.045em;line-height:1}
:where(#tz-landing) .wr p{color:var(--soft);font-size:17px}
:where(#tz-landing) .wr .ar{width:56px;height:56px;border-radius:50%;border:1px solid var(--line);display:grid;place-items:center;transition:transform .5s var(--ease),background .3s}
:where(#tz-landing) .wr:hover .ar,:where(#tz-landing) .wr.on .ar{background:var(--blue);border-color:var(--blue);color:#fff;transform:rotate(-45deg)}
:where(#tz-landing) .wd{grid-column:1/-1;display:grid;grid-template-rows:0fr;transition:grid-template-rows .6s var(--ease)}
:where(#tz-landing) .wr.on .wd{grid-template-rows:1fr}
:where(#tz-landing) .wd>div{overflow:hidden}
:where(#tz-landing) .wd ul{list-style:none;margin:0;padding:12px 0 0;display:flex;flex-wrap:wrap;gap:8px}
:where(#tz-landing) .wd li{padding:10px 16px;border-radius:999px;background:var(--sky);color:var(--navy);font-size:15px}
@media(max-width:700px){:where(#tz-landing) .wr{grid-template-columns:minmax(0,1fr) 48px}:where(#tz-landing) .wr p{grid-column:1/-1;grid-row:2}:where(#tz-landing) .wr .ar{grid-row:1;grid-column:2;width:48px;height:48px}}

/* pricing */
:where(#tz-landing) #pricing{background:var(--bg2)}
:where(#tz-landing) .pg{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:20px;margin-top:64px}
@media(max-width:900px){:where(#tz-landing) .pg{grid-template-columns:minmax(0,1fr)}}
:where(#tz-landing) .pc{border-radius:28px;padding:clamp(26px,3vw,44px);display:grid;gap:22px;align-content:start}
:where(#tz-landing) .pc.a{background:var(--navy);color:#fff}
:where(#tz-landing) .pc.b{background:#fff;box-shadow:0 0 0 1px var(--line)}
:where(#tz-landing) .price{font:500 clamp(52px,5.4vw,84px)/.95 Geist;letter-spacing:-.06em}
:where(#tz-landing) .price small{display:block;font-size:17px;letter-spacing:0;color:#a9bad2;font-weight:400;margin-top:12px}
:where(#tz-landing) .chk{list-style:none;margin:0;padding:0;display:grid;gap:12px}
:where(#tz-landing) .chk li{display:grid;grid-template-columns:22px minmax(0,1fr);gap:12px;color:#cfdbea}
:where(#tz-landing) .chk li::before{content:"";width:20px;height:20px;margin-top:2px;border-radius:50%;background:var(--glow) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%230b2346' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 12.5l4 4L18 8'/%3E%3C/svg%3E") center/13px no-repeat}
:where(#tz-landing) .pc label{display:flex;justify-content:space-between;align-items:baseline;font-weight:500}
:where(#tz-landing) .pc output{font:500 28px Geist;letter-spacing:-.03em}
:where(#tz-landing) input[type=range]{width:100%;height:40px;accent-color:var(--blue);cursor:pointer}
:where(#tz-landing) .cr{display:grid;gap:8px}
:where(#tz-landing) .cr div:first-child{display:flex;justify-content:space-between;font-size:15px}
:where(#tz-landing) .cr b{font-weight:600;font-variant-numeric:tabular-nums}
:where(#tz-landing) .ct{height:12px;border-radius:8px;background:#eef1f5;overflow:hidden}
:where(#tz-landing) .ct i{display:block;height:100%;border-radius:8px;transition:width .6s var(--ease)}
:where(#tz-landing) .save{display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;padding:20px;border-radius:18px;background:var(--mint)}
:where(#tz-landing) .save b{font:500 clamp(28px,2.8vw,40px)/1 Geist;letter-spacing:-.04em;color:var(--green)}
:where(#tz-landing) .fine{font-size:13px;color:var(--mute)}

/* faq */
:where(#tz-landing) .fq{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:clamp(32px,6vw,100px)}
@media(max-width:900px){:where(#tz-landing) .fq{grid-template-columns:minmax(0,1fr)}}
:where(#tz-landing) details{border-bottom:1px solid var(--line)}
:where(#tz-landing) summary{list-style:none;cursor:pointer;padding:22px 48px 22px 0;font-size:clamp(17px,1.3vw,19px);font-weight:500;letter-spacing:-.02em;position:relative}
:where(#tz-landing) summary::-webkit-details-marker{display:none}
:where(#tz-landing) summary::after{content:"";position:absolute;right:0;top:50%;width:36px;height:36px;margin-top:-18px;border-radius:50%;background:#fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%230b1220' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M12 6v12M6 12h12'/%3E%3C/svg%3E") center/16px no-repeat;transition:transform .5s var(--ease)}
:where(#tz-landing) details[open] summary::after{transform:rotate(45deg)}
:where(#tz-landing) details p{padding:0 0 26px;color:var(--soft);max-width:60ch;font-size:17px}

/* final */
:where(#tz-landing) #demo{background:var(--navy);color:#fff;overflow:hidden}
:where(#tz-landing) #demo .huge{font:500 clamp(40px,5.6vw,84px)/1 Geist;letter-spacing:-.06em}
:where(#tz-landing) #demo .huge em{font-style:normal;color:var(--glow)}
:where(#tz-landing) .dg{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:clamp(32px,6vw,100px);align-items:end;margin-top:64px}
@media(max-width:900px){:where(#tz-landing) .dg{grid-template-columns:minmax(0,1fr)}}
:where(#tz-landing) #demo .sub{color:#a9bad2}
:where(#tz-landing) form{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
:where(#tz-landing) form .full{grid-column:1/-1}
:where(#tz-landing) form label{display:grid;gap:6px;font-size:14px;color:#a9bad2}
:where(#tz-landing) input,:where(#tz-landing) select{width:100%;min-height:54px;border-radius:14px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);color:#fff;font:16px Geist;padding:0 16px}
:where(#tz-landing) select option{color:#000}
:where(#tz-landing) .msg{display:none;padding:14px 16px;border-radius:14px;background:rgba(94,224,168,.14);color:#c9f7e2}
/* keep the dark field when Chrome autofills it */
:where(#tz-landing) #df input:-webkit-autofill{-webkit-text-fill-color:#fff;caret-color:#fff;box-shadow:0 0 0 60px #1d3454 inset}
:where(#tz-landing) .msg.err{background:rgba(255,154,122,.16);color:#ffd9cc}
:where(#tz-landing) .hp{position:absolute;left:-9999px}
@media(max-width:600px){:where(#tz-landing) form{grid-template-columns:minmax(0,1fr)}}

:where(#tz-landing) footer{background:var(--navy);color:#a9bad2;padding:0 max(4vw,16px) 32px;overflow:hidden}
:where(#tz-landing) .fl{display:grid;grid-template-columns:minmax(0,1.4fr) repeat(3,minmax(0,1fr));gap:32px;padding-top:56px;border-top:1px solid rgba(255,255,255,.12)}
:where(#tz-landing) .fl h4{margin:0 0 12px;color:#fff;font-weight:500;font-size:15px}
:where(#tz-landing) .fl a{display:block;text-decoration:none;padding:4px 0;font-size:15px}
:where(#tz-landing) .fl a:hover{color:#fff}
:where(#tz-landing) .fl p{max-width:36ch;font-size:15px}
:where(#tz-landing) .word{margin-top:72px}
:where(#tz-landing) .word .alogo{width:clamp(240px,42vw,593px)}
:where(#tz-landing) .copy{display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-top:28px;font-size:14px}
@media(max-width:700px){:where(#tz-landing) .fl{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}:where(#tz-landing) .fl>div:first-child{grid-column:1/-1}}

:where(#tz-landing) .mcta{display:none}
@media(max-width:620px){:where(#tz-landing) .mcta{display:flex;position:fixed;left:12px;right:12px;bottom:12px;z-index:55;gap:8px;padding:6px;border-radius:999px;background:rgba(255,255,255,.9);backdrop-filter:blur(12px);box-shadow:0 10px 30px -10px rgba(0,0,0,.3)}:where(#tz-landing) .mcta a{flex:1;justify-content:center;min-height:48px;padding:0 16px}:where(#tz-landing) footer{padding-bottom:100px}}
@media(prefers-reduced-motion:reduce){:where(#tz-landing) *,:where(#tz-landing) *::before,:where(#tz-landing) *::after{animation:none!important;transition:none!important}}

/* Safety net: if the page's script never runs, the loading screen still goes away. */
@keyframes ld-out{to{opacity:0;visibility:hidden}}
:where(#tz-landing) #ld{animation:ld-out .5s 9s forwards}
/* Animation libraries failed to load: show everything as plain text. */
#tz-landing.plain-mode #manifesto .w{opacity:1}
`;

export const LANDING_HTML = `<div id="ld" aria-hidden="true">
  <div class="t"><img src="/landing/logo-light.webp" alt="" width="560" height="145"><span>Real estate CRM</span></div>
  <div class="n"><span id="ldn">0</span></div>
  <div class="t"><span>Loading your leads</span><span>From ₹499 / user</span></div>
</div>
<div class="cur" id="cur"><span id="curt">View</span></div>

<nav id="nav" aria-label="Main">
  <a class="logo" href="#top" aria-label="Taskezy home"><span class="alogo"><img src="/landing/logo-dark.webp" alt="Taskezy logo" width="560" height="145"></span></a>
  <div class="links">
    <a href="#flow">How it works</a>
    <a href="#feat">Features</a>
    <a href="#who">Who it's for</a>
    <a href="#pricing">Pricing</a>
    <a href="#faq">FAQ</a>
  </div>
  <div class="act">
    <a class="plain" href="/auth/login">Log in</a>
    <a class="btn b1" href="#demo">Book a demo<span class="ic"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8h10M9 4l4 4-4 4"/></svg></span></a>
  </div>
  <button id="mb" type="button" aria-label="Open menu" aria-expanded="false"><i></i></button>
</nav>
<div id="menu" role="dialog" aria-label="Menu">
  <button class="x" id="mx" type="button" aria-label="Close menu">×</button>
  <a href="#flow">How it works</a><a href="#feat">Features</a><a href="#who">Who it's for</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a><a href="#demo">Book a demo</a><a href="/auth/login">Log in</a>
</div>

<main>
<header id="top">
<section id="hero" class="band" aria-label="Introduction">
  <canvas id="gl" aria-hidden="true"></canvas>
  <div class="wrap">
    <h1 data-lines><span class="ln"><span>More bookings</span></span><span class="ln"><span>from leads you</span></span><span class="ln"><span><em>already</em> pay for.</span></span></h1>
    <div class="hrow">
      <div style="display:grid;gap:26px">
        <p class="sub hf">Taskezy is the real estate CRM that pulls every lead from Meta, Google, ChatGPT and affiliate ads into one system, gets your team on it in seconds, and shows which rupee turned into a booking.</p>
        <div class="cta hf">
          <a class="btn b1" href="#demo" data-c="Book">Book a free demo<span class="ic"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8h10M9 4l4 4-4 4"/></svg></span></a>
          <a class="btn b2" href="#flow" data-c="See">See how it works<span class="ic"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3v10M4 9l4 4 4-4"/></svg></span></a>
        </div>
      </div>
      <div class="proof hf"><span>From <b>₹499</b> per user</span><span><b>Role-based</b> lead access</span><span>Finance, payroll and <b>HRMS</b> built in</span></div>
    </div>
  </div>
  <div class="hfoot wrap" style="width:100%"><span class="scr"><i></i>Scroll to explore</span><span>For developers, channel partners and agents</span></div>
</section>
</header>

<section id="why" class="band">
  <div class="wrap">
    <div class="lbl">The real problem</div>
    <p class="big" id="manifesto">You pay for leads every month. Half are never called back. Your best salesperson gets the worst leads. Nobody can say which campaign sold the last flat. That isn't a lead problem. <b>It's a system problem.</b></p>
  </div>
</section>

<div class="mq" aria-hidden="true">
  <div class="mrow" id="mq1"></div>
  <div class="mrow o" id="mq2"></div>
</div>

<section id="flow" class="band">
  <div class="wrap grid">
    <div>
      <div class="lbl">How it works</div>
      <h2 data-words>From ad click to site visit, in one chat.</h2>
      <ol class="steps" id="steps">
        <li class="on"><span class="mono">01</span><div><h3>Capture</h3><p>A lead from any connected ad account lands in Taskezy, tagged with source, campaign and project.</p></div></li>
        <li><span class="mono">02</span><div><h3>Respond</h3><p>It reaches the right salesperson instantly, who replies and calls from the CRM.</p></div></li>
        <li><span class="mono">03</span><div><h3>Book</h3><p>The site visit is booked and tracked against the lead and the salesperson.</p></div></li>
        <li><span class="mono">04</span><div><h3>Measure</h3><p>The booking is credited to the campaign that paid for it, so you know what to scale.</p></div></li>
      </ol>
    </div>
    <div class="stage" aria-label="Phone showing a salesperson chatting with a client inside Taskezy">
      <div class="halo"></div>
      <div class="phone">
        <div class="pbar"><span>9:41</span><i class="isl"></i><span>5G</span></div>
        <div class="chead"><span class="pav">RM</span><div class="cname"><b>Rohan Mehta</b><small>Meta Ads · Skyline 3 BHK</small></div><span class="hot">● HOT</span></div>
        <div class="chat" id="chat"></div>
      </div>
      <div class="float f1"><span class="av" style="background:#1877f2;width:30px;height:30px;font-size:12px">M</span><div>New lead, Meta Ads<small>Assigned to Priya</small></div></div>
      <div class="float f2"><span class="av" style="background:#14875a;width:30px;height:30px;font-size:12px">₹</span><div>Booking credited<small>Skyline Meta campaign</small></div></div>
    </div>
  </div>
</section>

<section id="feat" class="band" aria-label="Features">
  <div class="wrap">
    <div class="lbl">What's inside</div>
    <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:24px;align-items:end">
      <h2 data-words style="max-width:12ch">Everything a sales floor needs.</h2>
      <p class="sub">And this is only about 10% of Taskezy. Drag or scroll through.</p>
    </div>
  </div>
  <div class="hzw"><div class="hz" id="hz" data-c="Drag">
    <article class="fc"><span class="mono">01 · Lead sources</span><h3>Plug and play, every ad account.</h3><p>Connect Meta Ads, Google Ads, ChatGPT ads, affiliates and more. As many accounts as you run, all in one inbox.</p><div class="ui"><div class="r"><span>Meta · Skyline 3 BHK</span><span class="ok">Live</span></div><div class="r"><span>Google · Skyline Search</span><span class="ok">Live</span></div><div class="r"><span>ChatGPT ads · Greens</span><span class="ok">Live</span></div><div class="r"><span>Affiliate network</span><span class="ok">Live</span></div></div></article>
    <article class="fc"><span class="mono">02 · Reporting</span><h3>Deep-dive reports that say what to cut.</h3><p>By source, campaign, project and salesperson. See the campaign that sold three flats and the one that burned money.</p><div class="ui"><div class="r"><span>Google Search</span><span class="ok">Scale up</span></div><div class="r"><span>Meta Lead Form</span><span class="ok">Keep</span></div><div class="r"><span>Portal listing</span><span class="cut">Cut it</span></div></div></article>
    <article class="fc"><span class="mono">03 · Finance</span><h3>Real ROI, plus payroll.</h3><p>Ad spend, salaries and revenue together, so ROI includes the true cost of selling. Payroll runs from the same data.</p><div class="ui"><div class="r"><span>Ad spend</span><b>₹4.8 L</b></div><div class="r"><span>Sales salaries</span><b>₹6.2 L</b></div><div class="r"><span>Real ROI</span><b class="ok">8.3×</b></div></div></article>
    <article class="fc"><span class="mono">04 · HRMS</span><h3>Attendance joined to performance.</h3><p>Deep attendance tracking with each salesperson's performance built in. Keep the closers, coach the rest.</p><div class="ui" id="team"></div></article>
    <article class="fc"><span class="mono">05 · Security</span><h3>Everyone sees only their leads.</h3><p>Salespeople see their own leads and managers see their team's. A manager's lead export needs a reason and is recorded.</p><div class="ui"><div class="r"><span>Salesperson</span><span class="ok">Own leads</span></div><div class="r"><span>Manager</span><span class="ok">Team leads</span></div><div class="r"><span>Admin</span><span class="ok">All leads</span></div><div class="r"><span>Manager export</span><span class="ok">Reason required</span></div></div></article>
    <article class="fc"><span class="mono">06 · Calling & campaigns</span><h3>Call and run campaigns from the CRM.</h3><p>Data calling and campaigns live inside Taskezy, so every call and message is tracked against the lead.</p><div class="ui"><div class="r"><span>Calls today</span><b>146</b></div><div class="r"><span>Campaigns running</span><b>9</b></div></div></article>
  </div></div>
  <p class="note wrap" style="color:#7f93b2;padding-inline:max(4vw,16px)">Figures in these cards are sample data.</p>
</section>

<section id="product" class="band">
  <div class="wrap">
    <div class="lbl">The product</div>
    <h2 data-words style="max-width:14ch">Your whole sales floor on one screen.</h2>
    <div class="fwrap">
      <div class="frame" id="frame">
        <div class="chrome"><i></i><i></i><i></i><span>Taskezy · Leads</span></div>
        <div class="app">
          <div class="side"><div class="on">Leads <small>2,140</small></div><div>Campaigns</div><div>Data calling</div><div>Site visits</div><div>Reports</div><div>Finance</div><div>Payroll</div><div>HRMS</div></div>
          <div class="inbox"><div class="ih"><b>All leads</b><span class="live">Live, 6 sources connected</span></div><div id="rows"></div></div>
          <div class="panel"><div><h4>Cost per booking, this month</h4><div class="bigv">₹26,667</div><div class="delta">↓ 18% from last month</div></div><div style="display:grid;gap:9px" id="bars"></div></div>
        </div>
      </div>
      <p class="note">Sample data in product previews.</p>
    </div>
    <div class="nums">
      <div><b data-n="499" data-p="₹">₹499</b><span>starting price per user, per month</span></div>
      <div><b data-n="6" data-s="+">6+</b><span>lead source types, plug and play</span></div>
      <div><b data-n="3">3</b><span>verticals: Sales, Finance and HRMS</span></div>
      <div><b data-n="10" data-s="%">10%</b><span>of Taskezy is all this page shows</span></div>
    </div>
  </div>
</section>

<section id="who" class="band" style="padding-top:0">
  <div class="wrap">
    <div class="lbl">Who it's for</div>
    <h2 data-words style="max-width:13ch">Built for the way you sell property.</h2>
    <div class="who" id="wl"></div>
  </div>
</section>

<section id="pricing" class="band">
  <div class="wrap">
    <div class="lbl">Pricing</div>
    <h2 data-words style="max-width:14ch">Start at ₹499. Compare for yourself.</h2>
    <div class="pg">
      <div class="pc a">
        <span style="color:#a9bad2">Taskezy, starting price</span>
        <div class="price">₹499<small>per user, per month</small></div>
        <ul class="chk"><li>Unlimited ad accounts and lead sources</li><li>Role-based lead access</li><li>Deep reporting and analytics</li><li>Data calling and campaigns</li><li>Finance, payroll and HRMS verticals</li></ul>
        <div><a class="btn b3" href="#demo" data-c="Book">Get my exact price<span class="ic"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8h10M9 4l4 4-4 4"/></svg></span></a></div>
      </div>
      <div class="pc b">
        <label for="seats">Your team size <output id="seatv">20 users</output></label>
        <input type="range" id="seats" min="5" max="150" step="5" value="20">
        <div style="display:grid;gap:16px" id="cmp"></div>
        <div class="save"><span>You keep every year</span><b id="saving">₹0</b></div>
        <p class="fine">Competitor price from a public software listing: US$16.99 to $24.99 per user per month by team size, checked Dec 2026, converted at ₹88 per US$. Taskezy at its ₹499 starting price.</p>
      </div>
    </div>
  </div>
</section>

<section id="faq" class="band">
  <div class="wrap fq">
    <div><div class="lbl">FAQ</div><h2 data-words>Questions, answered.</h2></div>
    <div id="faqs"></div>
  </div>
</section>

<section id="demo" class="band" aria-label="Book a demo">
  <div class="wrap">
    <p class="huge" data-lines><span class="ln"><span>Let's grow</span></span><span class="ln"><span>your <em>bookings.</em></span></span></p>
    <div class="dg">
      <p class="sub">Twenty minutes. We connect a live ad account and show you your own leads, your own cost per booking and your own team inside Taskezy.</p>
      <form id="df" novalidate>
        <label>Name<input id="dn" autocomplete="name" maxlength="80" required></label>
        <label>Phone or WhatsApp<input id="dp" type="tel" autocomplete="tel" maxlength="20" required></label>
        <label class="hp" aria-hidden="true">Website<input id="dw" tabindex="-1" autocomplete="off"></label>
        <label>You are a<select id="dr"><option>Developer</option><option>Channel partner</option><option>Small business</option><option>Individual agent</option></select></label>
        <label>Team size<select id="ds"><option>1 to 5</option><option>6 to 20</option><option>21 to 50</option><option>51 to 200</option><option>200+</option></select></label>
        <div class="full"><button class="btn b3" type="submit" data-c="Send">Book my free demo<span class="ic"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 8h10M9 4l4 4-4 4"/></svg></span></button></div>
        <p class="msg full" id="dmsg" role="status"></p>
      </form>
    </div>
  </div>
</section>
</main>

<footer>
  <div class="fl">
    <div><h4>Taskezy</h4><p>The real estate CRM for developers, channel partners, small businesses and agents across India. Lead management, reporting, finance, payroll and HRMS in one system.</p></div>
    <div><h4>Product</h4><a href="#feat">Lead sources</a><a href="#feat">Reporting</a><a href="#feat">Finance & payroll</a><a href="#feat">HRMS</a></div>
    <div><h4>Company</h4><a href="#pricing">Pricing</a><a href="#faq">FAQ</a><a href="#demo">Book a demo</a></div>
    <div><h4>Account</h4><a href="/auth/login">Log in</a><a href="#demo">Talk to sales</a></div>
  </div>
  <div class="word" aria-hidden="true"><span class="alogo light"><img src="/landing/logo-light-large.webp" alt="" width="1186" height="314"></span></div>
  <div class="copy"><span>© 2026 Taskezy. All rights reserved.</span><span>Real estate CRM, made in India.</span></div>
</footer>

<div class="mcta"><a class="btn b2" href="/auth/login" style="padding:0 16px">Log in</a><a class="btn b1" href="#demo" style="padding:0 16px">Book a demo</a></div>`;
