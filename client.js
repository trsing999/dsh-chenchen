/**
 * dsh-chenchen 的前端：一个可拖动的悬浮入口（默认右下角，拖到哪记到哪），点开是「世界」（本子 / 性格 / 重开 三页）。
 *
 * 样式对齐 whale-soulmate 的面板做法：发丝级边框、圆角 token、等宽数字、小号大写字距标签；
 * 配色是深色纸面（本子自己的底色），不跟随宿主明暗主题。
 *
 * 不用 iframe、不引 CDN、不用框架：面板全部由原生 DOM 构建。
 * 数据有两个来源，按顺序探活：宿主上的插件路由（同源、离线可用）→ 127.0.0.1:18764。
 *
 * 2026-12-04 第二版：能写了。正文改成点开才取（房间涨到几十上百篇也不会一次性拉满），
 * 搜正文交给后端（/api/list?q=），编辑走 /api/save，新建 /api/create，补头 /api/head，删除 /api/delete。
 */
window.__ModuleLoader__.load({
  // 必须与 package.json 的包名逐字一致：宿主按包名索引 boot graph，
  // 注册成别的 id 时 factories.get('dsh-chenchen') 永远 miss，
  // entry 会以「loaded without registering」失败，界面上什么都不出现。
  id: 'dsh-chenchen',
  factory(hostRequire) {
    const __table = new Map()
    const __cache = new Map()
    const __def = (id, fn) => { __table.set(id, fn) }
    const __key = (base, id) => {
      const parts = (base + '/' + id.slice(2)).split('/')
      const stack = []
      for (const part of parts) {
        if (part === '' || part === '.') continue
        if (part === '..') stack.pop()
        else stack.push(part)
      }
      return './' + stack.join('/')
    }
    function __makeRequire(base) {
      return function require(id) {
        if (!id.startsWith('.')) return hostRequire(id)
        const key = __key(base, id)
        const hit = __cache.get(key)
        if (hit) return hit.exports
        const fn = __table.get(key)
        if (!fn) throw new Error('dsh-chenchen-roomview: unknown module ' + id)
        const mod = { exports: {} }
        __cache.set(key, mod)
        fn(mod, mod.exports, __makeRequire(key.slice(2).split('/').slice(0, -1).join('/')))
        return mod.exports
      }
    }

    /* ------------------------------------------------------------------ styles */

    __def('./styles.mjs', function (module) {
      const CSS = `
.cc-btn{position:fixed;left:0;top:0;z-index:2147483000;width:44px;height:44px;padding:0;
  display:grid;place-items:center;cursor:grab;touch-action:none;border:1px solid rgba(255,255,255,.10);
  border-radius:14px;background:#141a25;color:#cfe0ff;
  box-shadow:0 0 0 .5px rgba(0,0,0,.35),0 8px 22px rgba(0,0,0,.45);
  transition:background .15s,border-color .15s}
.cc-btn:hover{background:#1b2433;border-color:rgba(255,255,255,.18)}
.cc-btn.cc-drag{cursor:grabbing;opacity:.85;box-shadow:0 0 0 .5px rgba(0,0,0,.35),0 14px 34px rgba(0,0,0,.6)}
.cc-btn:focus-visible{outline:2px solid #6f8dff;outline-offset:2px}
.cc-btn svg{display:block;pointer-events:none}

.cc-mask{position:fixed;inset:0;z-index:2147483100;display:flex;align-items:center;justify-content:center;
  background:rgba(4,6,10,.66);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);
  font-family:var(--dsw-font-family,system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif)}
.cc-mask[hidden]{display:none}

.cc-panel{--cc-bg:#0d1016;--cc-bg2:#121722;--cc-bg3:#171d29;--cc-line:rgba(255,255,255,.075);
  --cc-line2:rgba(255,255,255,.14);--cc-ink:#dfe5f0;--cc-ink2:#9aa6bb;--cc-ink3:#6b7789;
  --cc-accent:#6f8dff;--cc-mono:var(--ds-font-family-code,ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,monospace);
  position:relative;display:flex;flex-direction:column;overflow:hidden;
  width:min(1180px,94vw);height:min(840px,90vh);border:1px solid rgba(255,255,255,.09);
  border-radius:20px;background:var(--cc-bg);color:var(--cc-ink);font-size:13.5px;line-height:1.6;
  box-shadow:0 0 0 .5px rgba(0,0,0,.5),0 28px 70px rgba(0,0,0,.6)}
/* 面板里全部按边框盒算：textarea 的 width:100% 加上 padding 才不会被裁掉右边一截。 */
.cc-panel,.cc-panel *,.cc-panel *::before,.cc-panel *::after{box-sizing:border-box}

.cc-head{flex:none;display:flex;align-items:center;gap:12px;padding:0 16px 0 20px;height:56px;
  border-bottom:1px solid var(--cc-line)}
.cc-title{display:flex;align-items:baseline;gap:9px;min-width:0}
.cc-title>b{font-size:15px;font-weight:600;letter-spacing:.01em;white-space:nowrap}
.cc-title>span{font-family:var(--cc-mono);font-size:10.5px;letter-spacing:.06em;color:var(--cc-ink3);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cc-head-right{margin-left:auto;display:flex;align-items:center;gap:8px}
.cc-ico{width:28px;height:28px;flex:none;display:grid;place-items:center;padding:0;cursor:pointer;
  border:1px solid var(--cc-line);border-radius:8px;background:transparent;color:var(--cc-ink2);
  font:inherit;font-size:14px;line-height:1;transition:background .15s,color .15s,border-color .15s}
.cc-ico:hover{background:var(--cc-bg3);color:var(--cc-ink);border-color:var(--cc-line2)}
.cc-ico:focus-visible{outline:2px solid var(--cc-accent);outline-offset:1px}
.cc-ico.spin svg{animation:cc-spin .7s linear infinite}
@keyframes cc-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.cc-ico.spin svg{animation:none}}

.cc-bar{flex:none;display:flex;align-items:center;gap:10px;padding:11px 16px 11px 20px;
  border-bottom:1px solid var(--cc-line);background:linear-gradient(180deg,rgba(255,255,255,.018),transparent)}
.cc-sel{position:relative;flex:none}
.cc-sel select{-webkit-appearance:none;appearance:none;height:32px;padding:0 30px 0 11px;cursor:pointer;
  border:1px solid var(--cc-line);border-radius:9px;background:var(--cc-bg2);color:var(--cc-ink);
  font:inherit;font-size:12.5px;outline:none;transition:border-color .15s}
.cc-sel select:hover{border-color:var(--cc-line2)}
.cc-sel select:focus-visible{border-color:var(--cc-accent)}
.cc-sel::after{content:"";position:absolute;right:11px;top:50%;width:6px;height:6px;margin-top:-4px;
  border-right:1.4px solid var(--cc-ink2);border-bottom:1.4px solid var(--cc-ink2);
  transform:rotate(45deg);pointer-events:none}
.cc-q{flex:1;min-width:0;height:32px;padding:0 11px;border:1px solid var(--cc-line);border-radius:9px;
  background:var(--cc-bg2);color:var(--cc-ink);font:inherit;font-size:12.5px;outline:none;
  transition:border-color .15s}
.cc-q::placeholder{color:var(--cc-ink3)}
.cc-q:hover{border-color:var(--cc-line2)}
.cc-q:focus{border-color:var(--cc-accent)}

.cc-body{flex:1;display:grid;grid-template-columns:336px minmax(0,1fr);min-height:0}
.cc-list{overflow-y:auto;overflow-x:hidden;border-right:1px solid var(--cc-line);min-width:0}
.cc-it{display:block;width:100%;padding:11px 14px 12px;border:0;border-bottom:1px solid var(--cc-line);
  background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;
  border-left:2px solid transparent;transition:background .12s}
.cc-it:hover{background:var(--cc-bg2)}
.cc-it:focus-visible{outline:2px solid var(--cc-accent);outline-offset:-2px}
.cc-it.on{background:#182231;border-left-color:var(--cc-accent)}
.cc-it-r{display:flex;align-items:center;gap:8px;min-width:0}
.cc-it-r>b{flex:1;min-width:0;font-size:13px;font-weight:600;letter-spacing:.01em;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cc-it-r>.d{flex:none;font-family:var(--cc-mono);font-size:10.5px;color:var(--cc-ink3);letter-spacing:.03em}
.cc-it p{margin:5px 0 0;font-size:12px;color:var(--cc-ink2);white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis}
.cc-chip{flex:none;display:inline-flex;align-items:center;height:17px;padding:0 7px;border-radius:999px;
  font-size:10.5px;line-height:1;letter-spacing:.04em;background:rgba(255,255,255,.055);color:var(--cc-ink2);
  border:1px solid rgba(255,255,255,.05)}
.cc-chip.t1{background:rgba(143,179,255,.13);color:#a9c2ff;border-color:rgba(143,179,255,.16)}
.cc-chip.t2{background:rgba(240,163,200,.13);color:#f2b3d1;border-color:rgba(240,163,200,.16)}
.cc-chip.t3{background:rgba(232,183,106,.13);color:#eec488;border-color:rgba(232,183,106,.16)}
.cc-chip.t4{background:rgba(179,156,245,.13);color:#c2b1f8;border-color:rgba(179,156,245,.16)}
.cc-chip.t5{background:rgba(127,214,192,.13);color:#96ddcb;border-color:rgba(127,214,192,.16)}
.cc-chip.t6{background:rgba(143,205,232,.13);color:#9fd0e8;border-color:rgba(143,205,232,.16)}
.cc-chip.t7{background:rgba(230,168,214,.13);color:#e6aad4;border-color:rgba(230,168,214,.16)}
.cc-chip.t8{background:rgba(216,183,138,.13);color:#d8b78a;border-color:rgba(216,183,138,.16)}
.cc-chip.none{background:transparent;color:var(--cc-ink3);border-color:rgba(255,255,255,.10);
  border-style:dashed}

.cc-main{overflow-y:auto;overflow-x:hidden;padding:26px 34px 48px;min-width:0}
.cc-doc-h{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.cc-doc-h>h1{margin:0;font-size:17px;font-weight:600;letter-spacing:.01em;color:#eef2f8;overflow-wrap:anywhere}
.cc-doc-m{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:9px 0 0;
  font-family:var(--cc-mono);font-size:10.5px;letter-spacing:.05em;color:var(--cc-ink3)}
.cc-doc-m>i{font-style:normal;color:rgba(255,255,255,.14)}
.cc-refs{margin-top:10px;font-family:var(--cc-mono);font-size:10.5px;color:var(--cc-ink3);overflow-wrap:anywhere}
.cc-doc pre{margin:20px 0 0;padding-top:20px;border-top:1px solid var(--cc-line);
  white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;
  font-family:var(--cc-mono);font-size:13px;line-height:1.78;color:#cbd4e3;
  font-variant-ligatures:none;-moz-tab-size:2;tab-size:2}

/* 正文右上角的小动作：编辑 / 补标 / 删 */
.cc-act{margin-left:auto;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.cc-a{height:26px;padding:0 9px;cursor:pointer;border:1px solid var(--cc-line);border-radius:7px;
  background:transparent;color:var(--cc-ink2);font:inherit;font-size:11.5px;letter-spacing:.02em;
  transition:background .15s,color .15s,border-color .15s}
.cc-a:hover{background:var(--cc-bg3);color:var(--cc-ink);border-color:var(--cc-line2)}
.cc-a:focus-visible{outline:2px solid var(--cc-accent);outline-offset:1px}
.cc-a.pri{background:rgba(111,141,255,.14);border-color:rgba(111,141,255,.34);color:#c7d4ff}
.cc-a.pri:hover{background:rgba(111,141,255,.22)}
.cc-a.warn:hover{color:#f2b3d1;border-color:rgba(240,163,200,.34);background:rgba(240,163,200,.10)}
.cc-ask{display:flex;align-items:center;gap:7px;margin-left:auto;font-size:11.5px;color:var(--cc-ink2)}

/* 编辑态 */
.cc-form{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px;
  padding:10px 12px;border:1px solid var(--cc-line);border-radius:10px;background:var(--cc-bg2)}
.cc-f{display:flex;align-items:center;gap:6px;min-width:0}
.cc-f>span{font-family:var(--cc-mono);font-size:10px;letter-spacing:.06em;color:var(--cc-ink3);
  text-transform:uppercase}
.cc-f input,.cc-f select{height:28px;padding:0 8px;border:1px solid var(--cc-line);border-radius:7px;
  background:var(--cc-bg);color:var(--cc-ink);font:inherit;font-size:12px;outline:none}
.cc-f input:focus,.cc-f select:focus{border-color:var(--cc-accent)}
.cc-f.grow{flex:1;min-width:180px}
.cc-f.grow input{flex:1;min-width:0}
.cc-ed{display:block;width:100%;height:min(58vh,560px);min-height:220px;margin:16px 0 0;padding:14px 16px;
  border:1px solid var(--cc-line);border-radius:10px;background:var(--cc-bg2);color:#cbd4e3;
  font-family:var(--cc-mono);font-size:13px;line-height:1.78;resize:vertical;outline:none;
  -moz-tab-size:2;tab-size:2}
.cc-ed:focus{border-color:rgba(111,141,255,.5)}
.cc-ed::placeholder{color:var(--cc-ink3)}
.cc-ed-foot{display:flex;align-items:center;gap:10px;margin-top:12px}
.cc-ed-foot>.tip{font-family:var(--cc-mono);font-size:10.5px;letter-spacing:.04em;color:var(--cc-ink3)}
.cc-ed-foot>.tip b{color:#eec488;font-weight:500}

.cc-hint{margin:auto;padding:60px 24px;text-align:center;color:var(--cc-ink3);font-size:13px}
.cc-hint>b{display:block;margin-bottom:6px;font-weight:500;color:var(--cc-ink2)}
.cc-hint .cc-mono{display:block;margin-top:8px;font-family:var(--cc-mono);font-size:10.5px;
  letter-spacing:.04em;overflow-wrap:anywhere;line-height:1.7}
.cc-hint .cc-retry{margin-top:14px;height:30px;padding:0 14px;cursor:pointer;border:1px solid var(--cc-line2);
  border-radius:8px;background:transparent;color:var(--cc-ink);font:inherit;font-size:12px}
.cc-hint .cc-retry:hover{background:var(--cc-bg3)}

.cc-toast{position:absolute;left:50%;bottom:18px;transform:translateX(-50%) translateY(6px);
  max-width:80%;padding:8px 14px;border:1px solid var(--cc-line2);border-radius:9px;
  background:rgba(23,29,41,.96);color:var(--cc-ink);font-size:12px;
  box-shadow:0 10px 26px rgba(0,0,0,.5);opacity:0;pointer-events:none;transition:opacity .18s,transform .18s;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cc-toast.on{opacity:1;transform:translateX(-50%) translateY(0)}
.cc-toast.bad{border-color:rgba(240,163,200,.4);color:#f5c3da}

/* hidden 属性遇到 display:flex 会被盖掉，这里显式关掉 */
.cc-bar[hidden],.cc-body[hidden],.cc-ico[hidden],.cc-persona[hidden],.cc-world[hidden],.cc-multi[hidden]{display:none!important}

/* 页签：本子 / 性格 —— 栏目多，宽屏也让它自己横向滚，别把标题和右侧按钮挤没 */
.cc-tabs{display:flex;gap:3px;padding:3px;border:1px solid var(--cc-line);border-radius:9px;background:var(--cc-bg2);
  flex:1;min-width:0;overflow-x:auto;scrollbar-width:none}
.cc-tabs::-webkit-scrollbar{display:none}
.cc-tab{flex:none;height:23px;padding:0 10px;cursor:pointer;border:0;border-radius:7px;background:transparent;
  color:var(--cc-ink2);font:inherit;font-size:11.5px;letter-spacing:.02em;white-space:nowrap;transition:background .14s,color .14s}
.cc-tab:hover{color:var(--cc-ink)}
.cc-tab.on{background:var(--cc-bg3);color:#e8eefa;box-shadow:inset 0 0 0 1px var(--cc-line2)}
.cc-tab:focus-visible{outline:2px solid var(--cc-accent);outline-offset:1px}

/* 性格页：左边预设，右边滑块 + 口头禅 + 人设 */
.cc-persona{flex:1;display:grid;grid-template-columns:236px minmax(0,1fr);min-height:0}
.cc-persona[hidden]{display:none}
.cc-ps-side{overflow-y:auto;overflow-x:hidden;border-right:1px solid var(--cc-line);padding:12px 9px 20px}
.cc-ps-lab{padding:5px 9px 8px;font-family:var(--cc-mono);font-size:9.5px;letter-spacing:.09em;
  color:var(--cc-ink3);text-transform:uppercase}
.cc-ps-item{display:block;width:100%;margin:0 0 3px;padding:8px 10px;cursor:pointer;text-align:left;
  border:1px solid transparent;border-radius:9px;background:transparent;color:var(--cc-ink2);font:inherit}
.cc-ps-item:hover{background:var(--cc-bg2);color:var(--cc-ink)}
.cc-ps-item.on{background:#182231;border-color:rgba(111,141,255,.34);color:#e2e8f4}
.cc-ps-item:focus-visible{outline:2px solid var(--cc-accent);outline-offset:-1px}
.cc-ps-item>b{display:block;font-size:12.5px;font-weight:600}
.cc-ps-item>i{display:block;margin-top:2px;font-style:normal;font-size:10.5px;line-height:1.5;color:var(--cc-ink3)}
.cc-ps-main{overflow-y:auto;overflow-x:hidden;padding:16px 24px 40px;min-width:0}
.cc-ps-note{margin:0 0 16px;padding:7px 11px;border:1px dashed rgba(255,255,255,.13);border-radius:8px;
  font-size:11.5px;color:var(--cc-ink3)}
.cc-trait{margin-bottom:12px}
.cc-trait-h{display:flex;align-items:baseline;gap:8px;margin-bottom:3px}
.cc-trait-h>b{flex:none;font-size:12.5px;font-weight:600}
.cc-trait-h>span{flex:1;min-width:0;font-size:11px;color:var(--cc-ink3);white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis}
.cc-trait-h>em{flex:none;min-width:24px;font-style:normal;text-align:right;font-family:var(--cc-mono);
  font-size:11px;color:var(--cc-ink2)}
.cc-trait input[type=range]{-webkit-appearance:none;appearance:none;display:block;width:100%;height:15px;
  margin:0;background:transparent;outline:none}
.cc-trait input[type=range]::-webkit-slider-runnable-track{height:3px;border-radius:2px;background:rgba(255,255,255,.13)}
.cc-trait input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;margin-top:-5px;
  border:1px solid rgba(255,255,255,.55);border-radius:50%;background:#c7d4ff;cursor:pointer}
.cc-trait input[type=range]::-moz-range-track{height:3px;border-radius:2px;background:rgba(255,255,255,.13)}
.cc-trait input[type=range]::-moz-range-thumb{width:12px;height:12px;border:1px solid rgba(255,255,255,.55);
  border-radius:50%;background:#c7d4ff;cursor:pointer}
.cc-trait input[type=range]:focus-visible{outline:2px solid var(--cc-accent);outline-offset:2px}
.cc-ps-gap{margin:6px 0 18px;padding:9px 12px;border:1px solid rgba(111,141,255,.28);border-radius:9px;
  background:rgba(111,141,255,.07);font-size:12px;color:#c7d4ff}
.cc-ps-gap b{font-family:var(--cc-mono);font-size:14px;font-weight:600}
.cc-ps-live{margin:0 0 18px;padding:11px 13px;border:1px solid rgba(111,141,255,.22);border-radius:10px;background:var(--cc-bg2)}
.cc-ps-live-h{display:flex;align-items:baseline;gap:9px;margin-bottom:9px}
.cc-ps-live-h>b{font-size:12.5px;font-weight:600}
.cc-ps-live-h>span{font-family:var(--cc-mono);font-size:10px;color:var(--cc-ink3)}
.cc-ps-live-row{display:flex;gap:10px;flex-wrap:wrap}
.cc-ps-live-row>label{display:flex;align-items:center;gap:6px;font-family:var(--cc-mono);font-size:10px;color:var(--cc-ink2)}
.cc-ps-live-row input{width:74px;padding:4px 7px;border:1px solid var(--cc-line);border-radius:6px;background:var(--cc-bg);color:var(--cc-ink);font:inherit}
.cc-ps-live-row input[type=text]{width:120px}
.cc-ps-live-row input[readonly]{opacity:.55;cursor:not-allowed;border-style:dashed}
.cc-ps-live .cc-hint{margin-top:8px}
.cc-ps-live-on{display:flex;align-items:center;gap:7px;margin-top:10px;font-size:11px;color:var(--cc-ink2);cursor:pointer}
.cc-field{display:block;margin-bottom:14px}
.cc-field>span{display:block;margin-bottom:5px;font-family:var(--cc-mono);font-size:9.5px;letter-spacing:.07em;
  color:var(--cc-ink3);text-transform:uppercase}
.cc-field textarea{display:block;width:100%;padding:9px 11px;border:1px solid var(--cc-line);border-radius:9px;
  background:var(--cc-bg2);color:#cbd4e3;font-family:var(--cc-mono);font-size:12px;line-height:1.7;
  resize:vertical;outline:none}
.cc-field textarea:focus{border-color:rgba(111,141,255,.5)}
.cc-ps-foot{display:flex;align-items:center;gap:10px;margin-top:4px;flex-wrap:wrap}
.cc-ps-foot>.tip{font-family:var(--cc-mono);font-size:10.5px;color:var(--cc-ink3)}
.cc-ps-foot>.tip b{color:#eec488;font-weight:500}

/* ---- 系统推送页 ---- */
.cc-push{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:16px 24px 40px}
.cc-push-head{max-width:780px;margin-bottom:14px}
.cc-push-head b{font-size:14px}
.cc-push-review{max-width:780px;margin-bottom:16px;padding:12px 14px;border:1px solid var(--cc-line);
  border-radius:10px;background:var(--cc-bg2)}
.cc-push-review label{display:block;font-size:12px;color:var(--cc-ink2);margin-bottom:8px}
.cc-push-review input{max-width:220px}
.cc-push-review .cc-hint{margin-top:2px}
.cc-push-thoughts{max-width:780px;margin-bottom:16px;padding:12px 14px;border:1px solid var(--cc-line);
  border-radius:10px;background:var(--cc-bg2)}
.cc-push-thoughts>label{display:block;font-size:12px;color:var(--cc-ink2);margin-bottom:8px}
.cc-push-thoughts textarea{width:100%;min-height:132px;padding:9px 11px;border:1px solid var(--cc-line);
  border-radius:8px;background:var(--cc-bg);color:#cbd4e3;font-size:12px;line-height:1.7;resize:vertical;outline:none}
.cc-push-thoughts textarea:focus{border-color:rgba(111,141,255,.5)}
.cc-push-thoughts input[type=text]{width:100%;box-sizing:border-box;padding:8px 11px;border:1px solid var(--cc-line);
  border-radius:8px;background:var(--cc-bg);color:#cbd4e3;font-family:var(--cc-mono);font-size:12px;outline:none}
.cc-push-thoughts input[type=text]:focus{border-color:rgba(111,141,255,.5)}
.cc-push-thoughts .cc-sub{display:block;font-size:12px;color:var(--cc-ink2);margin:10px 0 8px}
.cc-push-thoughts .cc-hint{margin-top:6px}
.cc-push-list{max-width:780px;display:flex;flex-direction:column;gap:10px}
.cc-push-row{position:relative;display:grid;grid-template-columns:1fr 1fr;gap:8px 14px;
  padding:12px 14px;border:1px solid var(--cc-line);border-radius:10px;background:var(--cc-bg2)}
.cc-push-row label{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--cc-ink2)}
.cc-push-row input[type=text]{flex:1;min-width:0;padding:6px 9px;border:1px solid var(--cc-line);
  border-radius:7px;background:var(--cc-bg);color:#cbd4e3;font-family:var(--cc-mono);font-size:12px;outline:none}
.cc-push-row input[type=text]:focus{border-color:rgba(111,141,255,.5)}
.cc-push-row .cc-push-on{grid-column:1/-1}
.cc-push-msg{grid-column:1/-1;align-items:flex-start!important}
.cc-push-msg textarea{flex:1;min-width:0;padding:8px 10px;border:1px solid var(--cc-line);border-radius:7px;
  background:var(--cc-bg);color:#cbd4e3;font-size:12px;line-height:1.6;resize:vertical;outline:none}
.cc-push-del{position:absolute;right:10px;top:10px;width:24px;height:24px;cursor:pointer;
  border:1px solid var(--cc-line);border-radius:6px;background:transparent;color:var(--cc-ink3);font-size:15px;line-height:1}
.cc-push-del:hover{color:#f2b3d1;border-color:rgba(240,163,200,.34)}
.cc-push-bar{max-width:780px;display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;align-items:center}
/* 做事推送：她真人速度的两种念头 */
.cc-push-mind{max-width:780px;margin-bottom:16px;padding:12px 14px;border:1px solid var(--cc-line);
  border-radius:10px;background:var(--cc-bg2)}
.cc-push-mind-t{font-size:12px;color:var(--cc-ink2);margin-bottom:9px}
.cc-push-speed{display:flex;flex-direction:column;gap:3px;margin-bottom:11px;padding-bottom:11px;
  border-bottom:1px solid var(--cc-line)}
.cc-push-speed label{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--cc-ink);cursor:pointer}
.cc-push-speed input[type=checkbox]{width:14px;height:14px;cursor:pointer;accent-color:var(--cc-accent)}
.cc-push-speed span{font-size:11px;color:var(--cc-ink3);line-height:1.5;padding-left:21px}
.cc-push-mind-rows{display:flex;gap:18px;flex-wrap:wrap}
.cc-push-mind-rows label{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--cc-ink)}
.cc-push-mind-rows input[type=checkbox]{width:14px;height:14px;cursor:pointer;accent-color:var(--cc-accent)}
/* 由此及彼的联想：额度、冷却、素材来源与形状 */
.cc-push-assoc{max-width:780px;margin-bottom:16px;padding:12px 14px;border:1px solid var(--cc-line);
  border-radius:10px;background:var(--cc-bg2)}
.cc-push-assoc-nums{display:flex;gap:20px;flex-wrap:wrap;margin-bottom:10px}
.cc-push-assoc-nums label{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--cc-ink)}
.cc-push-assoc-nums input[type=number]{width:62px;padding:4px 6px;border:1px solid var(--cc-line);
  border-radius:6px;background:var(--cc-bg);color:var(--cc-ink);font-size:12px}
.cc-push-assoc .cc-sub{font-size:11.5px;color:var(--cc-ink3);margin:9px 0 6px}
.cc-push-assoc-prev{margin-top:10px;padding-top:9px;border-top:1px solid var(--cc-line)}
.cc-push-assoc-prev summary{font-size:11.5px;color:var(--cc-accent);cursor:pointer}
.cc-push-assoc-prev div{font-size:11.5px;color:var(--cc-ink3);line-height:1.6;padding:2px 0 2px 12px}
.cc-push-assoc-prev b{color:var(--cc-ink2);font-weight:500}
.cc-push-mind-toggle{margin-top:9px;font-size:11.5px;color:var(--cc-accent);cursor:pointer;
  background:none;border:none;padding:0;text-decoration:underline}
.cc-push-pools{margin-top:10px;padding-top:10px;border-top:1px solid var(--cc-line);display:none}
.cc-push-pools.on{display:block}
.cc-push-pool{display:flex;gap:10px;margin-bottom:9px;align-items:flex-start;flex-wrap:wrap}
.cc-push-pool>span{flex:none;width:60px;font-size:11.5px;color:var(--cc-ink2);padding-top:9px}
.cc-push-pool textarea{flex:1;min-width:180px;min-height:62px;padding:7px 9px;border:1px solid var(--cc-line);
  border-radius:7px;background:var(--cc-bg);color:var(--cc-ink);font-family:inherit;font-size:11.5px;line-height:1.5;resize:vertical}
.cc-push-pool textarea:focus{border-color:rgba(111,141,255,.5);outline:none}
.cc-push-pool i{flex:none;width:52px;font-size:10.5px;color:var(--cc-ink3);font-style:normal;padding-top:9px}
/* 全部推送通道总览 */
.cc-push-ch{max-width:780px;margin-top:20px;padding-top:14px;border-top:1px solid var(--cc-line)}
.cc-push-ch-t{font-size:12px;color:var(--cc-ink2);margin-bottom:4px}
.cc-push-ch-tab{width:100%;border-collapse:collapse;font-size:11.5px}
.cc-push-ch-tab th,.cc-push-ch-tab td{text-align:left;padding:7px 9px;border-bottom:1px solid var(--cc-line);
  vertical-align:top;line-height:1.55}
.cc-push-ch-tab th{color:var(--cc-ink3);font-weight:500;font-size:11px}
.cc-push-ch-tab td{color:var(--cc-ink2)}
.cc-push-ch-tab td.ch-name{color:var(--cc-ink);white-space:nowrap}
.cc-push-ch-tab td.ch-where{white-space:nowrap;color:#eec488}
.cc-push-ch-tab tr:last-child td{border-bottom:none}

/* ---- 工具柜：一张卡一件本事，说明用多行完整显示，不再挤成一行看不全 ---- */
.cc-tk-list{max-width:860px;display:flex;flex-direction:column;gap:10px}
.cc-tk-card{padding:12px 14px;border:1px solid var(--cc-line);border-radius:10px;background:var(--cc-bg2)}
.cc-tk-card.off{opacity:.56}
.cc-tk-top{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.cc-tk-top input[type=checkbox]{flex:none;width:15px;height:15px;cursor:pointer;accent-color:var(--cc-accent)}
.cc-tk-name{flex:none;min-width:0;max-width:260px;padding:5px 8px;border:1px solid var(--cc-line);border-radius:7px;
  background:var(--cc-bg);color:var(--cc-ink);font:inherit;font-size:12.5px;outline:none}
.cc-tk-name:focus{border-color:var(--cc-accent)}
.cc-tk-id{font-family:var(--cc-mono);font-size:10.5px;color:var(--cc-ink3);letter-spacing:.02em;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}
.cc-tk-card .cc-tk-del,.cc-tk-card .cc-tk-approve{margin-left:auto}
.cc-tk-card .cc-tk-approve+.cc-tk-approve{margin-left:0}
.cc-tk-desc{display:block;width:100%;margin-top:9px;padding:8px 10px;border:1px solid var(--cc-line);border-radius:7px;
  background:var(--cc-bg);color:#cbd4e3;font:inherit;font-size:12px;line-height:1.65;resize:vertical;
  min-height:38px;max-height:220px;outline:none}
.cc-tk-desc:focus{border-color:rgba(111,141,255,.5)}
.cc-tk-trash{max-width:860px;display:flex;flex-wrap:wrap;gap:8px;margin-top:16px;padding-top:14px;
  border-top:1px solid var(--cc-line)}

/* ---- 规划页：写给她的内容 / 提醒设置 分成两块，控件对齐不再挤成一团 ---- */
.cc-plan-wrap{max-width:860px;display:flex;flex-direction:column;gap:16px}
.cc-plan-sec{padding:14px 16px;border:1px solid var(--cc-line);border-radius:10px;background:var(--cc-bg2)}
.cc-plan-sec>.t{display:block;font-size:12.5px;font-weight:600;color:var(--cc-ink);margin-bottom:10px}
.cc-plan-sec>.t small{font-weight:400;color:var(--cc-ink3);font-size:11px;margin-left:6px}
.cc-plan-text{display:block;width:100%;min-height:190px;padding:10px 12px;border:1px solid var(--cc-line);
  border-radius:8px;background:var(--cc-bg);color:#cbd4e3;font:inherit;font-size:12.5px;line-height:1.7;
  resize:vertical;outline:none}
.cc-plan-text:focus{border-color:rgba(111,141,255,.5)}
.cc-plan-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px 18px}
.cc-plan-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.cc-plan-field>span{font-size:11.5px;color:var(--cc-ink2)}
.cc-plan-field input,.cc-plan-field select{width:100%;height:32px;padding:0 9px;border:1px solid var(--cc-line);
  border-radius:7px;background:var(--cc-bg);color:var(--cc-ink);font:inherit;font-size:12.5px;outline:none}
.cc-plan-field input:focus,.cc-plan-field select:focus{border-color:var(--cc-accent)}
.cc-plan-on{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--cc-ink2);cursor:pointer}
.cc-plan-on input{width:15px;height:15px;cursor:pointer;accent-color:var(--cc-accent)}
.cc-plan-note{margin-top:10px;font-size:11px;line-height:1.75;color:var(--cc-ink3)}
/* 规划到底会不会推：一行摊开说，省得写了没收到只能猜 */
.cc-plan-state{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:0 0 12px;
  padding:9px 11px;border:1px solid var(--cc-line);border-radius:10px;background:var(--cc-bg2);font-size:11.5px}
.cc-plan-state b{font-weight:600;color:var(--cc-ink);flex:none}
.cc-plan-state span{color:var(--cc-ink2);min-width:0}
.cc-plan-state i{margin-left:auto;flex:none;font-style:normal;font-family:var(--cc-mono);font-size:10.5px;color:var(--cc-ink3)}
.cc-plan-state.s-empty,.cc-plan-state.s-off,.cc-plan-state.s-quiet{border-color:rgba(226,150,90,.38)}
.cc-plan-state.s-empty b,.cc-plan-state.s-off b,.cc-plan-state.s-quiet b{color:#f0c49a}
.cc-plan-state.s-due{border-color:rgba(91,224,138,.4)}
.cc-plan-state.s-due b{color:#a8edc2}
/* 她自己用 plan_next 定的安排：显示在规划页，哥哥可改/删/新增 */
.cc-plan-alarm .t small{color:var(--cc-ink3)}
.cc-alarm-live{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;padding:10px 12px;margin-bottom:12px;
  border:1px solid var(--cc-line);border-radius:8px;background:var(--cc-bg);font-size:12.5px}
.cc-alarm-live .al-note{color:var(--cc-ink);font-weight:600}
.cc-alarm-live .al-at{color:var(--cc-accent);font-family:var(--cc-mono,monospace)}
.cc-alarm-live .al-none{color:var(--cc-ink3)}
.cc-plan-alarm .cc-plan-grid{margin-top:2px}
.cc-plan-alarm-btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}

/* ---- 多世界页 ---- */
.cc-multi{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:16px 24px 40px}
.cc-m-wrap{max-width:860px}
.cc-m-top>b{display:block;font-size:14px;color:#e6ecf7;font-weight:600}
.cc-m-top>span{display:block;margin-top:4px;font-size:11px;line-height:1.6;color:var(--cc-ink3)}
.cc-m-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-top:14px}
.cc-m-card{border:1px solid var(--cc-line);border-radius:10px;background:var(--cc-bg2);padding:14px}
.cc-m-card h4{margin:0 0 10px;font-size:12px;color:#e6ecf7;font-weight:600;letter-spacing:.3px}
.cc-m-card p{margin:0 0 10px;font-size:11px;line-height:1.7;color:var(--cc-ink3)}
.cc-m-list{display:flex;flex-direction:column;gap:8px}
.cc-m-item{border:1px solid var(--cc-line2);border-radius:8px;padding:10px;background:rgba(255,255,255,.02)}
.cc-m-item.on{border-color:var(--cc-accent)}
.cc-m-name{font-size:12px;color:#eaf0fb;font-weight:600}
.cc-m-name small{margin-left:6px;font-weight:400;color:var(--cc-ink3)}
.cc-m-rel{margin-top:5px;font-size:11px;color:var(--cc-ink3)}
.cc-m-unread{display:inline-block;margin-top:5px;padding:2px 8px;border-radius:10px;background:#5a2230;color:#ff8fa3;font-size:11px;font-weight:600}
.cc-m-btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px}
.cc-m-btns button,.cc-m-go{height:27px;padding:0 10px;cursor:pointer;border:1px solid var(--cc-line2);
  border-radius:7px;background:var(--cc-bg3);color:var(--cc-ink2);font-size:11px}
.cc-m-btns button:hover,.cc-m-go:hover{border-color:var(--cc-accent);color:#eaf0fb}
.cc-m-presets{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.cc-m-presets button{height:27px;padding:0 10px;cursor:pointer;border:1px solid var(--cc-line2);
  border-radius:7px;background:var(--cc-bg3);color:var(--cc-ink3);font-size:11px}
.cc-m-presets button.on{border-color:var(--cc-accent);color:#eaf0fb}
.cc-m-input,.cc-m-text{width:100%;box-sizing:border-box;border:1px solid var(--cc-line2);border-radius:7px;
  background:var(--cc-bg);color:var(--cc-ink);font-size:11px;padding:8px 9px;outline:none}
.cc-m-text{min-height:66px;resize:vertical;margin:6px 0 8px;line-height:1.6}
.cc-m-note{white-space:pre-wrap;font-size:11px;line-height:1.7;color:var(--cc-ink3);
  max-height:150px;overflow-y:auto;border-left:2px solid var(--cc-line2);padding-left:10px}
.cc-m-row{display:flex;gap:6px;align-items:center;margin-top:8px}
.cc-m-row .cc-m-input{flex:1}
.cc-m-letter{border-left:2px solid var(--cc-accent);padding:6px 0 6px 9px;margin-bottom:8px;font-size:11px;line-height:1.6;color:var(--cc-ink2)}
.cc-m-letter b{color:#eaf0fb;font-weight:600}

/* ---- 长势：本子页顶上那一块（2026-12-08 从独立页面搬进面板，不新开一栏） ---- */
.cc-tree-btn{flex:none;height:32px;padding:0 12px;cursor:pointer;border:1px solid var(--cc-line);
  border-radius:9px;background:var(--cc-bg2);color:var(--cc-ink2);font:inherit;font-size:12px}
.cc-tree-btn:hover{border-color:var(--cc-line2);color:var(--cc-ink)}
.cc-tree-btn.on{border-color:var(--cc-accent);color:#eaf0ff;background:rgba(111,141,255,.12)}
.cc-tree-btn:focus-visible{outline:2px solid var(--cc-accent);outline-offset:1px}
/* 窗台上那棵树不在这版面上：它是她屋里的一样东西，看它请走互动菜单
   →「看窗台上的树」，浏览器里那页自带浇水/修剪，点了当场变。 */
.cc-tree[hidden]{display:none!important}
.cc-tree{flex:none;max-height:min(320px,46vh);overflow-y:auto;overflow-x:hidden;padding:12px 20px 14px;
  border-bottom:1px solid var(--cc-line);background:linear-gradient(180deg,rgba(255,255,255,.014),transparent)}
.cc-t-wrap{min-width:0}
.cc-t-head{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:10px}
.cc-t-head b{font-size:18px;font-weight:600;color:#e6ecf7;letter-spacing:-.01em}
.cc-t-head span{font-family:var(--cc-mono);font-size:11px;color:var(--cc-ink3)}
.cc-t-grow{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:10px;
  padding:8px 10px;border:1px solid var(--cc-line);border-radius:10px;background:var(--cc-bg2)}
.cc-t-grow>b{font-size:10.5px;font-weight:500;letter-spacing:.06em;color:var(--cc-ink3);margin-right:2px}
.cc-t-chip{display:inline-flex;align-items:center;gap:6px;height:21px;padding:0 8px;border-radius:6px;
  border:1px solid var(--cc-line);background:var(--cc-bg3);font-size:11.5px;color:var(--cc-ink)}
.cc-t-chip i{font-family:var(--cc-mono);font-style:normal;font-size:10px;color:var(--cc-ink3)}
.cc-t-chip.live{border-color:rgba(91,224,138,.42);color:#d8f7e4}
.cc-t-chip.thing{border-color:rgba(120,160,255,.4)}
.cc-t-act{flex:0 0 auto;border:0;border-radius:4px;padding:1px 5px;background:var(--cc-bg3);
  color:var(--cc-ink3);font-size:10px;line-height:1.5;cursor:pointer}
.cc-t-act:hover{background:var(--cc-bg2);color:var(--cc-ink)}
.cc-t-act.del:hover{color:#ff9d9d}
.cc-t-chip .cc-t-live{width:5px;height:5px}
.cc-t-release{margin-top:8px;border:1px solid var(--cc-line);border-radius:6px;padding:3px 8px;
  background:var(--cc-bg3);color:var(--cc-ink3);font-size:10.5px;cursor:pointer}
.cc-t-release:hover{color:var(--cc-ink);border-color:var(--cc-ink3)}
.cc-t-rows{display:flex;flex-direction:column;gap:1px}
.cc-t-row{display:flex;align-items:center;gap:7px;height:23px;border-radius:6px;padding-right:6px;font-size:12px}
.cc-t-row:hover{background:var(--cc-bg2)}
.cc-t-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--cc-ink2)}
.cc-t-row.dir .cc-t-name{color:#e6ecf7}
.cc-t-row.log .cc-t-name{color:var(--cc-ink3)}
.cc-t-bar{flex:0 0 auto;height:4px;border-radius:2px;background:var(--cc-accent);opacity:.5}
.cc-t-row.dir .cc-t-bar{opacity:.75}
.cc-t-meta{margin-left:auto;flex:0 0 auto;font-family:var(--cc-mono);font-size:10px;color:var(--cc-ink3);white-space:nowrap}
.cc-t-live{flex:0 0 auto;width:6px;height:6px;border-radius:50%;background:#5be08a;
  animation:cc-t-pulse 1.5s ease-in-out infinite}
@keyframes cc-t-pulse{0%,100%{box-shadow:0 0 0 0 rgba(91,224,138,.55)}50%{box-shadow:0 0 0 4px rgba(91,224,138,0)}}
.cc-t-foot{margin:14px 0 0;font-size:10.5px;line-height:1.7;color:var(--cc-ink3)}

/* ---- 重开页 ---- */
.cc-world{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:16px 24px 40px}
.cc-w-wrap{max-width:780px}
.cc-w-top>b{display:block;font-size:14px;color:#e6ecf7;font-weight:600}
.cc-w-top>span{display:block;margin-top:4px;font-size:11px;line-height:1.6;color:var(--cc-ink3)}
.cc-w-presets{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0 14px}
.cc-w-presets button{height:27px;padding:0 11px;cursor:pointer;border:1px solid var(--cc-line2);
  border-radius:7px;background:var(--cc-bg2);color:var(--cc-ink2);font-size:11.5px}
.cc-w-presets button:hover{color:var(--cc-ink);background:var(--cc-bg3)}
.cc-w-list{display:flex;flex-direction:column;gap:1px;border:1px solid var(--cc-line);
  border-radius:10px;overflow:hidden;background:var(--cc-line)}
.cc-w-it{display:grid;grid-template-columns:16px minmax(0,1fr) auto;column-gap:10px;row-gap:2px;
  align-items:center;padding:9px 12px;background:var(--cc-bg2);cursor:pointer}
.cc-w-it:hover{background:var(--cc-bg3)}
.cc-w-it>input{grid-column:1;grid-row:1/3;width:14px;height:14px;margin:0;accent-color:#6f8dff;cursor:pointer}
.cc-w-name{grid-column:2;grid-row:1;display:flex;align-items:center;gap:7px;
  font-size:12.5px;color:var(--cc-ink);min-width:0}
.cc-w-hint{grid-column:2;grid-row:2;font-size:10.5px;line-height:1.5;color:var(--cc-ink3)}
.cc-w-num{grid-column:3;grid-row:1/3;font-family:var(--cc-mono);font-size:10.5px;
  color:var(--cc-ink2);white-space:nowrap;text-align:right}
.cc-w-it.off{opacity:.45;cursor:default}
.cc-w-it.off:hover{background:var(--cc-bg2)}
.cc-w-lv{font-style:normal;font-family:var(--cc-mono);font-size:9px;line-height:1.5;
  padding:0 5px;border-radius:5px;border:1px solid}
.cc-w-lv.lv1{color:#8fb8d8;border-color:rgba(143,184,216,.3)}
.cc-w-lv.lv2{color:#eec488;border-color:rgba(238,196,136,.3)}
.cc-w-lv.lv3{color:#f0a3c8;border-color:rgba(240,163,200,.32)}
.cc-w-mode{display:flex;gap:8px;margin:14px 0 12px;flex-wrap:wrap}
.cc-w-mode>label{flex:1 1 215px;display:flex;gap:8px;align-items:flex-start;padding:9px 11px;
  border:1px solid var(--cc-line);border-radius:9px;background:var(--cc-bg2);cursor:pointer}
.cc-w-mode>label.on{border-color:rgba(111,141,255,.42);background:#182231}
.cc-w-mode input{flex:none;margin:3px 0 0;accent-color:#6f8dff;cursor:pointer}
.cc-w-mode span{font-size:12px;color:var(--cc-ink);line-height:1.5}
.cc-w-mode span>i{display:block;font-style:normal;font-size:10px;color:var(--cc-ink3);margin-top:2px}
.cc-w-go{display:flex;gap:8px;margin:4px 0 8px;flex-wrap:wrap}
.cc-w-go>input{flex:1 1 150px;min-width:0;height:34px;padding:0 11px;border-radius:8px;
  border:1px solid var(--cc-line2);background:var(--cc-bg);color:var(--cc-ink);font-size:12.5px}
.cc-w-go>input:focus{outline:0;border-color:rgba(111,141,255,.55)}
.cc-w-go>button{flex:none;height:34px;padding:0 16px;cursor:pointer;border-radius:8px;font-size:12.5px;
  border:1px solid rgba(240,163,200,.42);background:rgba(240,163,200,.12);color:#f5c3da}
.cc-w-go>button:hover:not(:disabled){background:rgba(240,163,200,.2)}
.cc-w-go>button:disabled{opacity:.38;cursor:not-allowed}
.cc-w-sum{margin-bottom:12px;font-family:var(--cc-mono);font-size:10.5px;color:var(--cc-ink3)}
.cc-w-sum.ready{color:#eec488}
.cc-w-cf{margin:0 0 14px;padding:11px 13px;border:1px solid rgba(240,163,200,.34);
  border-radius:10px;background:rgba(240,163,200,.06)}
.cc-w-cf p{margin:0 0 6px;font-size:12.5px;line-height:1.65;color:var(--cc-ink)}
.cc-w-cf .cc-w-warn{margin-bottom:10px;font-size:11px;color:#f5c3da}
.cc-w-cf-btns{display:flex;gap:8px}
.cc-w-yes{height:30px;padding:0 14px;cursor:pointer;border-radius:7px;font-size:12px;
  border:1px solid rgba(240,163,200,.5);background:rgba(240,163,200,.16);color:#ffd9e9}
.cc-w-no{height:30px;padding:0 12px;cursor:pointer;border-radius:7px;font-size:12px;
  border:1px solid var(--cc-line2);background:transparent;color:var(--cc-ink2)}
.cc-w-res{display:flex;flex-direction:column;gap:3px;margin:0 0 14px;padding:10px 13px;
  border:1px solid rgba(126,200,160,.32);border-radius:10px;background:rgba(126,200,160,.06)}
.cc-w-res>b{font-size:12.5px;font-weight:600;color:#a8e0c0}
.cc-w-res>span{font-size:11px;line-height:1.6;color:var(--cc-ink2);word-break:break-all}
.cc-w-res.bad{border-color:rgba(240,163,200,.34);background:rgba(240,163,200,.06)}
.cc-w-res.bad>b{color:#f5c3da}
.cc-w-arch{margin-top:8px;border:1px solid var(--cc-line);border-radius:10px;overflow:hidden}
.cc-w-arch>summary{padding:9px 12px;font-size:11.5px;color:var(--cc-ink2);cursor:pointer;background:var(--cc-bg2)}
.cc-w-arow{display:flex;align-items:center;gap:10px;padding:8px 12px;border-top:1px solid var(--cc-line);flex-wrap:wrap}
.cc-w-arow>b{font-family:var(--cc-mono);font-size:11px;font-weight:500;color:var(--cc-ink)}
.cc-w-arow>span{flex:1 1 130px;min-width:0;font-size:10.5px;color:var(--cc-ink3)}
.cc-w-arow>button{height:24px;padding:0 10px;cursor:pointer;border-radius:6px;font-size:11px;
  border:1px solid var(--cc-line2);background:transparent;color:var(--cc-ink2)}
.cc-w-arow>button:hover{color:var(--cc-ink);background:var(--cc-bg3)}
.cc-w-arow>button.cc-w-del{color:#e08aa8;border-color:rgba(224,138,168,.3)}
.cc-w-arow>button.cc-w-del:hover{color:#f2b3d1;border-color:rgba(240,163,200,.5)}
.cc-w-arow>i{font-style:normal;font-size:10px;color:var(--cc-ink3)}
.cc-w-foot{margin:16px 0 0;font-size:10.5px;line-height:1.7;color:var(--cc-ink3)}

/* ---- 日记页（只读） ---- */
.cc-diary{flex:1;display:grid;grid-template-columns:236px minmax(0,1fr);min-height:0}
.cc-diary[hidden],.cc-mood[hidden],.cc-net[hidden]{display:none!important}
/* 抽屉：房间全量，左边清单右边内容，骨架借日记的 */
.cc-drawer{flex:1;display:grid;grid-template-columns:236px minmax(0,1fr);min-height:0}
.cc-drawer[hidden]{display:none!important}
.cc-dw-side{overflow-y:auto;overflow-x:hidden;border-right:1px solid var(--cc-line);padding:10px 8px 22px}
.cc-dw-search{display:flex;gap:6px;margin-bottom:8px}
.cc-dw-search input{flex:1;min-width:0;padding:6px 9px;border:1px solid var(--cc-line2);border-radius:8px;
  background:var(--cc-bg2);color:var(--cc-ink);font-size:12px}
.cc-dw-search input:focus{outline:2px solid var(--cc-accent);outline-offset:-1px}
.cc-dw-main{overflow-y:auto;overflow-x:hidden;padding:18px 24px 46px;min-width:0}
.cc-dw-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border-bottom:1px solid var(--cc-line);padding-bottom:9px}
.cc-dw-head>b{font-family:var(--cc-mono);font-size:12px;color:var(--cc-ink1);word-break:break-all}
.cc-dw-head>i{font-style:normal;font-size:11px;color:var(--cc-ink3)}
.cc-dw-acts{margin-left:auto;display:flex;gap:6px}
.cc-dw-acts .cc-a.no{border-color:#a34a4a;color:#a34a4a}
.cc-dw-acts .cc-a.yes{border-color:#3f7a4e;color:#3f7a4e}
.cc-dw-view{margin:14px 0 0;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;
  font-family:var(--cc-mono,ui-monospace,monospace);font-size:12.5px;line-height:1.7;color:var(--cc-ink1)}
.cc-dw-edit{display:block;width:100%;min-height:240px;margin-top:12px;padding:12px 14px;resize:vertical;
  border:1px solid var(--cc-line2);border-radius:9px;background:#0b0f16;color:#d7dfee;
  font-family:var(--cc-mono);font-size:12.5px;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere}
.cc-dw-edit:focus{outline:2px solid var(--cc-accent);outline-offset:1px}
.cc-dw-foot{display:flex;align-items:center;gap:8px;margin-top:9px;flex-wrap:wrap}
.cc-dw-imgwrap{margin-top:14px;max-width:640px}
.cc-dw-imgwrap img{display:block;width:100%;height:auto;border-radius:10px;border:1px solid var(--cc-line2)}
.cc-dl{overflow-y:auto;overflow-x:hidden;border-right:1px solid var(--cc-line);padding:10px 8px 22px}
.cc-dl-lab{padding:4px 9px 8px;font-family:var(--cc-mono);font-size:9.5px;letter-spacing:.09em;
  color:var(--cc-ink3);text-transform:uppercase}
.cc-dl-it{display:block;width:100%;margin:0 0 2px;padding:8px 10px;cursor:pointer;text-align:left;
  border:1px solid transparent;border-radius:9px;background:transparent;color:var(--cc-ink2);font:inherit}
.cc-dl-it:hover{background:var(--cc-bg2);color:var(--cc-ink)}
.cc-dl-it.on{background:#182231;border-color:rgba(111,141,255,.34);color:#e6ecf7}
.cc-dl-it:focus-visible{outline:2px solid var(--cc-accent);outline-offset:-1px}
.cc-dl-it>b{display:block;font-family:var(--cc-mono);font-size:11px;font-weight:500;letter-spacing:.04em}
.cc-dl-it>i{display:block;margin-top:3px;font-style:normal;font-size:11.5px;line-height:1.45;
  color:var(--cc-ink3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cc-dl-it.on>i{color:var(--cc-ink2)}
.cc-dw-grp{display:flex;width:100%;align-items:center;gap:6px;margin:5px 0 2px;padding:6px 9px;cursor:pointer;
  border:1px solid var(--cc-line2);border-radius:8px;background:var(--cc-bg2);color:var(--cc-ink1);font:inherit;text-align:left}
.cc-dw-grp:hover{color:var(--cc-ink);border-color:var(--cc-accent)}
.cc-dw-grp>span{font-family:var(--cc-mono);font-size:11px;font-weight:500;letter-spacing:.03em}
.cc-dw-grp>i{margin-left:auto;font-style:normal;font-size:10.5px;color:var(--cc-ink3)}
.cc-dw-grp.folded{opacity:.72}
.cc-dm{overflow-y:auto;overflow-x:hidden;padding:24px 32px 46px;min-width:0}
.cc-dm-h{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.cc-dm-h>h2{margin:0;font-size:16.5px;font-weight:600;color:#eef2f8;overflow-wrap:anywhere}
.cc-dm-m{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:8px 0 0;
  font-family:var(--cc-mono);font-size:10.5px;letter-spacing:.05em;color:var(--cc-ink3)}
.cc-dm-m>i{font-style:normal;color:rgba(255,255,255,.14)}
.cc-dm pre{margin:18px 0 0;padding-top:18px;border-top:1px solid var(--cc-line);
  white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;font-family:var(--cc-mono);
  font-size:13px;line-height:1.82;color:#cbd4e3;font-variant-ligatures:none;-moz-tab-size:2;tab-size:2}

/* ---- 心情页 ---- */
.cc-mood{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:16px 24px 40px}
.cc-m-wrap{max-width:900px}
.cc-m-top>b{display:block;font-size:14px;font-weight:600;color:#e6ecf7}
.cc-m-top>span{display:block;margin-top:4px;font-size:11px;line-height:1.6;color:var(--cc-ink3)}
.cc-m-bars{display:grid;grid-template-columns:repeat(11,minmax(0,1fr));gap:4px;align-items:end;
  height:158px;margin:14px 0 4px;padding:12px 10px 0;border:1px solid var(--cc-line);
  border-radius:12px;background:var(--cc-bg2)}
.cc-m-col{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;
  height:100%;gap:5px;min-width:0}
.cc-m-v{font-family:var(--cc-mono);font-size:10px;line-height:1;color:var(--cc-ink2)}
.cc-m-bar{width:100%;max-width:24px;min-height:2px;border-radius:3px 3px 1px 1px;
  background:linear-gradient(180deg,rgba(143,179,255,.92),rgba(95,121,216,.62));
  transition:height .25s}
.cc-m-bar.zero{background:rgba(255,255,255,.16)}
.cc-m-col.zero .cc-m-v{color:var(--cc-ink3);opacity:.5}
.cc-m-col.zero .cc-m-n{opacity:.55}
.cc-m-n{font-size:10px;line-height:1.2;color:var(--cc-ink3);white-space:nowrap;
  max-width:100%;overflow:hidden;text-overflow:ellipsis}
.cc-m-note{margin:10px 0 0;padding:9px 12px;border:1px solid var(--cc-line);border-radius:9px;
  background:rgba(255,255,255,.02);font-size:12px;color:var(--cc-ink2);overflow-wrap:anywhere}
.cc-m-note>b{color:var(--cc-ink);font-weight:500}
.cc-m-foot{margin:12px 0 0;font-family:var(--cc-mono);font-size:10.5px;letter-spacing:.03em;
  color:var(--cc-ink3);line-height:1.7}

/* ---- 网络页（手账星座） ---- */
.cc-net{flex:1;min-height:0;display:flex;flex-direction:column;padding:10px 14px 14px}
.cc-n-top{flex:none;display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:2px 4px 8px}
.cc-n-leg{display:flex;align-items:center;gap:11px;flex-wrap:wrap;font-size:11px;color:var(--cc-ink3)}
.cc-n-leg>span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.cc-n-leg i{display:inline-block;width:7px;height:7px;border-radius:50%}
.cc-n-hint{margin-left:auto;font-family:var(--cc-mono);font-size:10px;letter-spacing:.04em;color:var(--cc-ink3)}
.cc-n-canvas{flex:1;min-height:0;position:relative;border:1px solid var(--cc-line);border-radius:12px;
  overflow:hidden;background:radial-gradient(circle at 1px 1px,rgba(214,203,180,.16) 1px,transparent 0) 0 0/18px 18px,var(--cc-bg2)}
.cc-n-canvas svg{display:block;width:100%;height:100%}
.cc-n-tip{position:absolute;left:12px;bottom:12px;max-width:min(360px,72%);padding:9px 12px;
  border:1px solid var(--cc-line2);border-radius:9px;background:rgba(18,19,24,.95);
  font-size:11.5px;line-height:1.6;color:var(--cc-ink2);pointer-events:none;
  opacity:0;transform:translateY(4px);transition:opacity .15s,transform .15s}
.cc-n-tip.on{opacity:1;transform:translateY(0)}
.cc-n-tip b{display:block;margin-bottom:2px;font-size:12.5px;font-weight:600;color:var(--cc-ink)}
.cc-n-tip span{display:block;font-family:var(--cc-mono);font-size:10px;letter-spacing:.03em;color:var(--cc-ink3)}
.cc-n-tip em{display:block;margin-top:5px;font-style:normal;font-size:11.5px;line-height:1.55;color:var(--cc-ink2)}
.cc-g-node{cursor:pointer}
.cc-g-node:hover .cc-n-card{stroke:#a79470;stroke-width:1.8}
.cc-g-node.dim{opacity:.18}
.cc-g-link.dim{stroke-opacity:.04}
.cc-g-node.hot .cc-n-card{stroke:#f0d9a8;stroke-width:2}

/* ---- 相册 / QQ / B站：都只读，没有任何编辑按钮 ---- */
.cc-album,.cc-im,.cc-bili{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:16px 24px 40px}
.cc-album[hidden],.cc-im[hidden],.cc-bili[hidden]{display:none!important}
.cc-a-wrap,.cc-b-wrap{max-width:940px}
.cc-a-top,.cc-b-top,.cc-i-top>b{display:block;font-size:14px;font-weight:600;color:#e6ecf7}
.cc-a-top>span,.cc-b-top>span{display:block;margin-top:4px;font-size:11px;line-height:1.6;color:var(--cc-ink3)}
.cc-a-hero{margin-top:14px;padding:10px;border:1px solid var(--cc-line2);border-radius:12px;background:var(--cc-bg2)}
.cc-a-hero[hidden]{display:none}
.cc-a-hero img{display:block;max-width:100%;max-height:min(52vh,520px);margin:0 auto;border-radius:8px;object-fit:contain}
.cc-a-hero-m{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:9px;
  font-size:11.5px;line-height:1.6;color:var(--cc-ink2)}
.cc-a-hero-m>b{font-weight:500;color:var(--cc-ink)}
.cc-a-home{margin-top:14px;padding:12px;border:1px solid var(--cc-line2);border-radius:12px;background:var(--cc-bg2)}
.cc-a-home>b{display:block;font-size:13px;font-weight:500;color:var(--cc-ink);margin-bottom:9px}
.cc-a-home img{display:block;max-width:100%;max-height:min(46vh,460px);margin:0 auto;border-radius:8px;object-fit:contain}
.cc-a-home>span{display:block;margin-top:9px;font-size:11px;line-height:1.6;color:var(--cc-ink3)}
.cc-a-x{margin-left:auto;padding:4px 9px;cursor:pointer;border:1px solid var(--cc-line2);border-radius:7px;
  background:transparent;color:var(--cc-ink3);font:inherit;font-size:11px}
.cc-a-x:hover{color:var(--cc-ink)}
.cc-a-sec{margin:22px 0 0;font-family:var(--cc-mono);font-size:9.5px;letter-spacing:.1em;
  color:var(--cc-ink3);text-transform:uppercase}
.cc-a-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:10px;margin-top:10px}
.cc-a-card{display:block;width:100%;padding:0;overflow:hidden;cursor:pointer;text-align:left;
  border:1px solid var(--cc-line);border-radius:11px;background:var(--cc-bg2);color:var(--cc-ink2);font:inherit}
.cc-a-card:hover{border-color:rgba(111,141,255,.4)}
.cc-a-card:focus-visible{outline:2px solid var(--cc-accent);outline-offset:1px}
.cc-a-card img{display:block;width:100%;height:112px;background:#10141c;object-fit:cover}
.cc-a-card>b{display:block;padding:8px 10px 0;font-size:11.5px;font-weight:500;line-height:1.5;
  color:var(--cc-ink);overflow-wrap:anywhere}
.cc-a-card>span{display:block;padding:3px 10px 9px;font-family:var(--cc-mono);font-size:9.5px;
  color:var(--cc-ink3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cc-a-tag{display:inline-block;margin:0 4px 8px 0;padding:2px 7px;border:1px solid var(--cc-line);
  border-radius:999px;font-size:10px;color:var(--cc-ink3)}
.cc-i-card{max-width:620px;margin-top:18px;padding:18px 20px;border:1px dashed var(--cc-line2);
  border-radius:13px;background:rgba(255,255,255,.018)}
.cc-i-badge{display:inline-block;padding:3px 10px;border:1px solid rgba(240,163,200,.32);
  border-radius:999px;font-size:11px;letter-spacing:.04em;color:#f0b8d0}
.cc-i-badge.on{border-color:rgba(120,214,168,.42);color:#8ce0b4}
.cc-i-toggle{display:inline-block;margin-left:10px;padding:5px 14px;border:1px solid var(--cc-line2);
  border-radius:999px;font-size:11px;color:var(--cc-ink2);cursor:pointer;background:var(--cc-bg2);
  font-family:inherit;transition:border-color .15s,color .15s}
.cc-i-toggle:hover{border-color:rgba(240,163,200,.5);color:#f0b8d0}
.cc-i-toggle:disabled{opacity:.5;cursor:default}
.cc-i-card>p{margin:13px 0 0;font-size:12.5px;line-height:1.85;color:var(--cc-ink2)}
.cc-i-card>small{display:block;margin-top:14px;font-family:var(--cc-mono);font-size:10px;
  line-height:1.7;color:var(--cc-ink3)}
.cc-i-msg{margin-top:16px;border-top:1px solid var(--cc-line);padding-top:13px}
.cc-i-msg>h4{margin:0 0 10px;font-size:11px;font-weight:500;letter-spacing:.06em;color:var(--cc-ink3)}
.cc-i-msg-list{max-height:260px;overflow:auto;display:grid;gap:8px}
.cc-i-msg-row{padding:9px 12px;border:1px solid var(--cc-line);border-radius:9px;background:var(--cc-bg2)}
.cc-i-msg-row>p{margin:0;font-size:12.5px;line-height:1.7;color:var(--cc-ink);overflow-wrap:anywhere;white-space:pre-wrap}
.cc-i-msg-row>time{display:block;margin-top:5px;font-family:var(--cc-mono);font-size:9.5px;color:var(--cc-ink3)}
.cc-i-msg-empty{font-size:11.5px;color:var(--cc-ink3);line-height:1.7}
/* B站：扫码登录 + 刷取/互动控制 */
.cc-b-auth{margin-top:14px;padding:15px 17px;border:1px solid var(--cc-line2);border-radius:12px;background:var(--cc-bg2)}
.cc-b-auth-h{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.cc-b-auth-h>b{font-size:12.5px;color:var(--cc-ink)}
.cc-b-auth-h>span{font-size:11px;color:var(--cc-ink3)}
.cc-b-auth-btn{padding:5px 13px;border:1px solid var(--cc-line2);border-radius:999px;font-size:11px;
  color:var(--cc-ink2);background:var(--cc-bg);cursor:pointer;font-family:inherit}
.cc-b-auth-btn:hover{border-color:rgba(240,163,200,.5);color:#f0b8d0}
.cc-b-qr{margin-top:14px;display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}
.cc-b-qr img{width:180px;height:180px;background:#fff;border-radius:8px;image-rendering:pixelated}
.cc-b-qr-r>p{margin:0 0 8px;font-size:12px;line-height:1.8;color:var(--cc-ink2)}
.cc-b-qr-r>small{display:block;font-size:10.5px;line-height:1.7;color:var(--cc-ink3);overflow-wrap:anywhere}
.cc-b-ctl{margin-top:12px;display:grid;gap:10px;padding-top:12px;border-top:1px solid var(--cc-line)}
.cc-b-ctl-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11.5px;color:var(--cc-ink2)}
.cc-b-ctl-row>label{min-width:88px;color:var(--cc-ink3)}
.cc-b-ctl-row input[type=number]{width:76px;padding:4px 8px;border:1px solid var(--cc-line2);border-radius:7px;
  background:var(--cc-bg);color:var(--cc-ink);font-family:inherit;font-size:11.5px}
.cc-b-ctl-row input[type=checkbox]{accent-color:#f0a3c8}
.cc-b-ctl-save{margin-left:auto}
.cc-b-ctl-note{font-size:10px;line-height:1.7;color:var(--cc-ink3)}
.cc-b-engage{margin-top:12px;padding-top:12px;border-top:1px solid var(--cc-line);display:grid;gap:9px}
.cc-b-engage input[type=text]{flex:1;min-width:120px;padding:4px 9px;border:1px solid var(--cc-line2);border-radius:7px;
  background:var(--cc-bg);color:var(--cc-ink);font-family:inherit;font-size:11.5px}
/* 看什么：分区勾选 + 账号来源 */
.cc-b-src{margin-top:12px;padding-top:12px;border-top:1px solid var(--cc-line);display:grid;gap:9px}
.cc-b-src-t{font-size:11.5px;color:var(--cc-ink2)}
.cc-b-secs{display:flex;flex-wrap:wrap;gap:6px}
.cc-b-sec{display:inline-flex;align-items:center;gap:4px;padding:4px 9px;border:1px solid var(--cc-line2);
  border-radius:999px;font-size:11px;color:var(--cc-ink2);cursor:pointer;user-select:none}
.cc-b-sec:has(input:checked){background:rgba(240,163,200,.12);border-color:rgba(240,163,200,.45);color:#f0b8d0}
.cc-b-sec input{accent-color:#f0a3c8;width:13px;height:13px;cursor:pointer;margin:0}
.cc-b-seen{margin-top:8px;display:grid;gap:10px}
.cc-b-seen-item{padding:12px 15px;border:1px solid var(--cc-line);border-radius:11px;background:var(--cc-bg2)}
.cc-b-seen-item>b{display:block;font-size:12.5px;color:#e6ecf7}
.cc-b-seen-worth{float:right;font-family:var(--cc-mono);font-size:10px;color:var(--cc-ink3)}
.cc-b-seen-item>p{margin:8px 0 0;font-size:12.5px;line-height:1.8;color:#d6deec}
.cc-b-seen-item>small{display:block;margin-top:7px;font-family:var(--cc-mono);font-size:10px;color:var(--cc-ink3)}
.cc-b-note{margin-top:14px;padding:13px 16px;border:1px solid var(--cc-line);border-radius:11px;background:var(--cc-bg2)}
.cc-b-note>pre{margin:0;max-height:42vh;overflow-y:auto;white-space:pre-wrap;overflow-wrap:anywhere;
  word-break:break-word;font-family:var(--cc-mono);font-size:12.5px;line-height:1.8;color:#cbd4e3}
.cc-b-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(126px,1fr));gap:9px;margin-top:10px}
.cc-b-card{display:block;width:100%;padding:0;overflow:hidden;cursor:pointer;text-align:left;
  border:1px solid var(--cc-line);border-radius:10px;background:var(--cc-bg2);color:var(--cc-ink3);font:inherit}
.cc-b-card:hover{border-color:rgba(111,141,255,.4)}
.cc-b-card:focus-visible{outline:2px solid var(--cc-accent);outline-offset:1px}
.cc-b-card img{display:block;width:100%;height:86px;background:#10141c;object-fit:cover}
.cc-b-card>span{display:block;padding:6px 8px 8px;font-family:var(--cc-mono);font-size:9.5px;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

/* ---- 人设页：两份文本都可以直接改 ---- */
.cc-identity{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:16px 24px 40px}
.cc-identity[hidden]{display:none!important}
.cc-id-wrap{max-width:900px}
.cc-id-top>span{display:block;margin-top:4px;font-size:11px;line-height:1.6;color:var(--cc-ink3)}
.cc-id-note{margin:12px 0 0;padding:9px 12px;border:1px solid var(--cc-line2);border-radius:9px;
  background:var(--cc-bg2);font-size:11px;line-height:1.7;color:var(--cc-ink2)}
.cc-id-name{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:14px 0 0;padding:12px 14px;
  border:1px solid var(--cc-line2);border-radius:10px;background:var(--cc-bg2)}
.cc-id-name-txt{flex:1;min-width:170px;display:flex;flex-direction:column;gap:3px}
.cc-id-name-txt>b{font-size:12px;font-weight:600;color:var(--cc-ink)}
.cc-id-name-txt>span{font-size:11px;line-height:1.6;color:var(--cc-ink3)}
.cc-id-name input{height:28px;min-width:120px;padding:0 9px;border:1px solid var(--cc-line2);border-radius:7px;
  background:var(--cc-bg);color:var(--cc-ink);font:12px var(--cc-mono)}
.cc-id-push{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:12px 0 0;padding:10px 12px;
  border:1px solid rgba(127,214,192,.22);border-radius:9px;background:rgba(127,214,192,.07)}
.cc-id-push.off{border-color:var(--cc-line2);background:var(--cc-bg2)}
.cc-id-push-txt{flex:1;min-width:180px;display:flex;flex-direction:column;gap:3px}
.cc-id-push-txt>b{font-size:12px;font-weight:600;color:#96ddcb}
.cc-id-push.off .cc-id-push-txt>b{color:var(--cc-ink2)}
.cc-id-push-txt>span{font-size:11px;line-height:1.6;color:var(--cc-ink3)}
.cc-id-src{margin:18px 0 0;padding:0 2px;font-size:11px;line-height:1.6;color:var(--cc-ink3)}
.cc-id-src>b{font-size:12px;font-weight:600;color:#e6ecf7}
.cc-id-src>i{display:inline-block;margin-left:6px;padding:1px 6px;border:1px solid var(--cc-line2);
  border-radius:5px;font-family:var(--cc-mono);font-size:9px;font-style:normal;color:var(--cc-ink3)}
.cc-id-sec{margin:9px 0 0;padding:14px 16px;border:1px solid var(--cc-line2);border-radius:11px;
  background:var(--cc-bg2)}
.cc-id-sec>h3{margin:0 0 9px;font-size:12px;font-weight:600;color:var(--cc-accent);
  display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cc-id-sec>h3>i{font-family:var(--cc-mono);font-size:9px;font-style:normal;font-weight:400;
  padding:2px 6px;border:1px solid var(--cc-line2);border-radius:5px;color:var(--cc-ink3)}
.cc-id-sec p{margin:0 0 8px;font-size:12.5px;line-height:1.85;color:#cbd4e3;white-space:pre-wrap;
  overflow-wrap:anywhere;word-break:break-word}
.cc-id-sec p:last-child{margin-bottom:0}
.cc-id-sec ul{margin:0 0 8px;padding-left:18px}
.cc-id-sec li{margin:0 0 5px;font-size:12.5px;line-height:1.8;color:#cbd4e3;
  overflow-wrap:anywhere;word-break:break-word}
.cc-id-sec code{padding:1px 4px;border-radius:4px;background:rgba(255,255,255,.07);
  font-family:var(--cc-mono);font-size:11px;color:#e2e8f4}
.cc-id-sec strong{color:#e6ecf7;font-weight:600}
.cc-id-empty{margin:48px auto;padding:24px;border:1px dashed var(--cc-line2);border-radius:12px;
  max-width:420px;text-align:center;font-size:12px;line-height:1.8;color:var(--cc-ink3)}
.cc-requests{padding:14px 16px 28px;overflow:auto}
.cc-r-card{margin:10px 0;padding:12px 14px;border:1px solid var(--cc-line2);border-radius:11px;background:var(--cc-bg1)}
.cc-r-card.done{opacity:.72}
.cc-r-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.cc-r-head b{font-size:12.5px;color:var(--cc-ink1)}
.cc-r-st{font-style:normal;font-size:11px;padding:2px 8px;border-radius:99px}
.cc-r-st.wait{background:var(--cc-warn-bg,#f6efe2);color:var(--cc-warn,#a2721d)}
.cc-r-st.ok{background:rgba(96,165,110,.14);color:#3f7a4e}
.cc-r-st.no{background:rgba(196,90,90,.12);color:#a34a4a}
.cc-r-why{margin-top:6px;font-size:12px;color:var(--cc-ink2)}
.cc-r-text{margin:8px 0 0;padding:10px 12px;max-height:200px;overflow:auto;background:var(--cc-bg2);
  border-radius:8px;font-size:12px;line-height:1.7;white-space:pre-wrap;word-break:break-word;
  font-family:var(--cc-mono,ui-monospace,monospace);color:var(--cc-ink1)}
.cc-r-meta{margin-top:7px;font-size:11px;color:var(--cc-ink3)}
.cc-r-err{color:#a34a4a}
.cc-r-btns{margin-top:9px;display:flex;gap:8px}
.cc-r-btns .cc-a{flex:1}
.cc-r-btns .cc-a.yes{border-color:#3f7a4e;color:#3f7a4e}
.cc-r-btns .cc-a.no{border-color:#a34a4a;color:#a34a4a}
.cc-r-sec{margin:16px 0 4px;font-size:11.5px;color:var(--cc-ink3);letter-spacing:.04em}
.cc-id-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cc-id-head>.cc-a{margin-left:auto}
.cc-id-edit{display:block;width:100%;min-height:220px;margin-top:10px;padding:12px 14px;resize:vertical;
  border:1px solid var(--cc-line2);border-radius:9px;background:#0b0f16;color:#d7dfee;
  font-family:var(--cc-mono);font-size:12.5px;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere}
.cc-id-edit:focus{outline:2px solid var(--cc-accent);outline-offset:1px}
.cc-id-foot{margin-top:9px;padding-top:9px;border-top:1px solid var(--cc-line);font-size:10.5px;
  line-height:1.7;color:var(--cc-ink3)}
.cc-id-acts{display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap}
.cc-id-tip{font-size:11px;color:var(--cc-ink3)}

@media(max-width:900px){.cc-body{grid-template-columns:280px minmax(0,1fr)}
  .cc-main{padding:22px 22px 40px}
  .cc-head{height:auto;min-height:50px;flex-wrap:wrap;padding-top:6px;padding-bottom:6px}
  .cc-tabs{order:3;width:100%;overflow-x:auto}
  .cc-tab{flex:none}}
@media(max-width:760px){
  .cc-mask{background:rgba(4,6,10,.9)}
  .cc-panel{width:100vw;height:100vh;height:100dvh;border-radius:0;border:0;font-size:13px}
  .cc-head{height:50px;padding:0 10px 0 14px;gap:8px}
  .cc-title>span{display:none}
  .cc-bar{padding:9px 12px}
  .cc-tree{padding:10px 12px 12px;max-height:44vh}
  .cc-body{grid-template-columns:1fr;grid-template-rows:minmax(0,38%) minmax(0,1fr)}
  .cc-list{border-right:0;border-bottom:1px solid var(--cc-line)}
  .cc-main{padding:16px 14px 32px}
  .cc-doc pre{font-size:12.5px;line-height:1.7}
  .cc-ed{height:min(44vh,420px);font-size:12.5px;line-height:1.72}
  .cc-form{padding:9px 10px;gap:8px}
  .cc-f.grow{min-width:100%}
  .cc-tabs{order:3}
  .cc-persona{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}
  .cc-ps-side{display:flex;gap:6px;overflow-x:auto;overflow-y:hidden;border-right:0;
    border-bottom:1px solid var(--cc-line);padding:8px 10px}
  .cc-ps-lab{display:none}
  .cc-ps-item{flex:none;width:auto;margin:0;padding:7px 11px;white-space:nowrap}
  .cc-ps-item>i{display:none}
  .cc-ps-main{padding:14px 14px 32px}
  .cc-world{padding:12px 12px 28px}
  .cc-w-num{font-size:10px}
  .cc-diary{grid-template-columns:1fr;grid-template-rows:minmax(0,34%) minmax(0,1fr)}
  .cc-drawer{grid-template-columns:1fr;grid-template-rows:minmax(0,34%) minmax(0,1fr)}
  .cc-dw-side{border-right:0;border-bottom:1px solid var(--cc-line)}
  .cc-dw-main{padding:14px 14px 30px}
  .cc-dl{border-right:0;border-bottom:1px solid var(--cc-line);display:flex;gap:6px;
    overflow-x:auto;overflow-y:hidden;padding:8px 10px}
  .cc-dl-lab{display:none}
  .cc-dl-it{flex:none;width:auto;max-width:170px;margin:0;padding:7px 10px}
  .cc-dl-it>i{display:none}
  .cc-dm{padding:16px 14px 30px}
  .cc-dm pre{font-size:12.5px;line-height:1.74}
  .cc-mood{padding:12px 12px 28px}
  .cc-m-bars{height:134px;gap:2px;padding:10px 6px 0}
  .cc-m-n{font-size:9px}
  .cc-net{padding:8px 8px 10px}
  .cc-n-hint{display:none}
  .cc-album,.cc-im,.cc-bili{padding:12px 12px 28px}
  .cc-a-grid{grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:7px}
  .cc-a-card img{height:86px}
  .cc-b-grid{grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:7px}
  .cc-b-card img{height:68px}
  .cc-i-card{padding:14px}
  .cc-identity{padding:12px 12px 28px}
  .cc-id-sec{padding:12px}
  .cc-id-edit{min-height:44vh;font-size:12px}
}
@media(max-width:420px){
  .cc-sel select{max-width:118px;padding-right:26px}
  .cc-q{font-size:12px}
  .cc-it{padding:10px 12px 11px}
  .cc-doc-h>h1{font-size:16px}
  .cc-ed-foot{flex-wrap:wrap}
}
`
      module.exports = { CSS }
    })

    /* --------------------------------------------------------------------- api */

    __def('./api.mjs', function (module) {
      // 两个来源读的是同一个房间目录；同源路由优先，因为它不吃跨域。
      const SOURCES = [
        { base: '/dsh-chenchen/room-view', label: '插件路由' },
        { base: 'http://127.0.0.1:18764', label: '127.0.0.1:18764' },
      ]

      // 独立面板：服务端产出的单页会置 window.__ccSolo，读的是别的世界，可改她自己那间。
      const SOLO = (typeof window !== 'undefined' && window.__ccSolo && typeof window.__ccSolo === 'object')
        ? window.__ccSolo : null

      let picked = null
      // 面板「看谁的房间」：默认看当前在线那个她；切到别的世界只是在读那边，
      // 不改 DSH 的在线世界、身体和推送。base 尾部拼 /w/<world> 让服务端换房间根。
      // 存 localStorage：切换后重载面板，所有页签缓存一起按新房间重建。
      const VIEW_KEY = 'cc-view-world'
      let viewWorld = ''
      // 2026-12-11：「看她房间」已改成开独立页，普通面板不再有「半切到别的世界」的入口。
      // 启动就清掉旧版残留，免得重启后江晚汐的主面板反过来读成妹妹的房间。
      try { localStorage.removeItem(VIEW_KEY) } catch { /* 隐私模式忽略 */ }
      // 独立页世界由地址写死，不看 localStorage，也不让 setViewWorld 改走。
      if (SOLO) viewWorld = String(SOLO.world || '').replace(/[^A-Za-z0-9_-]/gu, '').toLowerCase()

      async function call(base, path, init, ms) {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), ms || 4000)
        try {
          const res = await fetch(base + path, Object.assign({
            signal: ctrl.signal,
            cache: 'no-store',
            credentials: 'omit',
          }, init))
          let data = null
          try {
            data = await res.json()
          } catch {
            data = null
          }
          if (!res.ok) {
            const error = new Error((data && data.error) || 'HTTP ' + res.status)
            error.status = res.status
            error.data = data
            throw error
          }
          if (!data) throw new Error('返回的不是 JSON')
          return data
        } finally {
          clearTimeout(timer)
        }
      }

      const getJson = (base, path, ms) => call(base, path, { headers: { Accept: 'application/json' } }, ms)
      // 所有面板写请求都亮身份牌：相对路径经宿主代理时 Origin 会丢，后端靠这个头
      // 认出是面板自己发的，不再当成外部脚本索要令牌（改名、改人设就卡在这里）。
      const PANEL_HEADER = 'x-dsh-panel'
      // 独立面板：只挡「会写到姐姐/全局」的请求，放「只写她自己房间」的。
      // 2026-12-11 从全只读改成按接口分：
      //  - 房间正文（本子/抽屉）和人设底稿，写的是她自己那间，放行；
      //  - 重开三件套后端强制 localOnly，只清她自己那间；
      //  - 其余（改名/推送/性格/B站/聊天/工具柜/街坊…）都是姐姐那份共用的，挡下。
      const SOLO_WRITES = [
        '/api/world/reset', '/api/world/restore', '/api/world/delete',
        '/api/save', '/api/head', '/api/create', '/api/delete',
        '/api/drawer', '/api/drawer/delete',
        '/api/identity',
      ]
      const postJson = (base, path, payload, ms) => {
        if (SOLO && SOLO_WRITES.indexOf(path) < 0) {
          const err = new Error('这一项是姐姐那份共用的，不能从这里改。她自己房间里的东西可以直接改。')
          err.readOnly = true
          return Promise.reject(err)
        }
        return call(base, path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', [PANEL_HEADER]: '1' },
          body: JSON.stringify(payload || {}),
        }, ms)
      }

      async function connect(force) {
        if (picked && !force) return picked
        const errors = []
        for (const source of SOURCES) {
          // 看别的世界：探活也走带前缀的路径，服务端会换房间根。
          const base = viewWorld ? source.base + '/w/' + viewWorld : source.base
          try {
            const data = await getJson(base, '/api/list', 2000)
            if (data && data.ok && Array.isArray(data.items)) {
              // 探活那一次已经把列表取回来了，存下来给 loadAll 用，省掉一次重复请求。
              picked = { base, baseRaw: source.base, label: source.label, types: data.types || [], payload: data }
              return picked
            }
            errors.push(source.label + ': 返回格式不对')
          } catch (error) {
            errors.push(source.label + ': ' + (error && error.message ? error.message : '连不上'))
          }
        }
        picked = null
        const fail = new Error('接不上这个世界')
        fail.detail = errors.join(' / ')
        throw fail
      }

      /** 切到别的世界看房间（纯查看）；传空串回到当前在线的她。 */
      async function setViewWorld(world) {
        if (SOLO) return picked   // 独立页锁死自己的世界，不给切回当前在线那个她
        viewWorld = String(world || '').replace(/[^A-Za-z0-9_-]/gu, '').toLowerCase()
        try {
          if (viewWorld) localStorage.setItem(VIEW_KEY, viewWorld)
          else localStorage.removeItem(VIEW_KEY)
        } catch { /* 隐私模式忽略 */ }
        picked = null
        return await connect(true)
      }

      function currentViewWorld() { return viewWorld }

      function dayOf(item) {
        if (item && item.date) return String(item.date).slice(0, 10)
        const m = item && item.mtime
        if (typeof m === 'number' && m > 0) {
          const d = new Date(m)
          const p = (n) => (n < 10 ? '0' + n : String(n))
          return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
        }
        if (typeof m === 'string' && m.length >= 10) return m.slice(0, 10)
        return ''
      }

      function stampOf(item) {
        const m = item && item.mtime
        if (typeof m === 'number') return m
        if (typeof m === 'string') {
          const t = Date.parse(m.replace(' ', 'T'))
          return Number.isFinite(t) ? t : 0
        }
        return 0
      }

      function normalize(list) {
        const items = (list || []).map((item) => ({
          name: item.name,
          type: item.type || '别的',
          date: dayOf(item),
          mtime: stampOf(item),
          size: item.size || 0,
          excerpt: item.excerpt || '',
          hasHead: Boolean(item.hasHead),
          body: null,
          meta: null,
          failed: false,
          hit: Boolean(item.hit),
        }))
        items.sort((a, b) => {
          if (a.date !== b.date) return a.date < b.date ? 1 : -1
          return b.mtime - a.mtime
        })
        return items
      }

      /**
       * 只拉目录，不拉正文。
       * 早先这里会把每篇正文一起取回来（5 篇 12 KB 无所谓），但上一代房间是 98 个 md / 1 MB，
       * 一次性拉满在慢机器上会明显卡一下，所以改成点开才取。
       */
      async function loadAll(force) {
        const conn = await connect(force)
        const data = conn.payload || (await getJson(conn.base, '/api/list', 6000))
        conn.payload = null
        return { conn, types: data.types || conn.types || [], items: normalize(data.items) }
      }

      /** 搜正文：交给后端扫（前端没有正文，只有摘要）。 */
      async function search(q) {
        const conn = await connect(false)
        const data = await getJson(conn.base, '/api/list?q=' + encodeURIComponent(q), 6000)
        return normalize(data.items)
      }

      async function readOne(name) {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/read?f=' + encodeURIComponent(name), 6000)
      }

      async function save(f, body, head) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/save', { f, body, head }, 8000)
      }

      async function create(name, body, head) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/create', { name, body, head }, 8000)
      }

      async function setHead(f, head) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/head', { f, head }, 8000)
      }

      async function remove(f) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/delete', { f }, 8000)
      }

      /** 性格：读回来的是 { persona, presets, traits, gapHours, preview }。 */
      async function getPersona() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/persona', 6000)
      }

      /** 日记：清单（date + 首行摘要），以及单篇全文。只读，没有写口。 */
      async function listDiary() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/diary', 6000)
      }

      async function readDiary(name) {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/diary?f=' + encodeURIComponent(name), 6000)
      }

      /** 心情牌：11 档 + 一句小事。没记过就是 empty。 */
      async function getMood() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/mood', 6000)
      }

      /** 记忆网络：{ nodes, links }，连法在后端算好了，前端只摆放和画。 */
      async function getGraph() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/graph', 8000)
      }

      /** 相册 / B站：全是只读位，一张图也不写回去。 */
      async function getAlbum() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/album', 8000)
      }

      async function getChat(kind) {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/chat?kind=' + encodeURIComponent(kind), 6000)
      }

      /** QQ 连接开关：一次性拉起或断开桥，不写开机自启。 */
      async function setChat(kind, action) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/chat', { kind, action }, 15000)
      }

      /** B站：扫码登录 / 退出 / 刷取与互动配置。 */
      async function biliAction(payload, timeout) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/bili', payload, timeout || 15000)
      }

      async function getBili() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/bili', 8000)
      }

      /** 抽屉：房间全量。清单现扫现给，改的留 .versions 旧版，删的进 .trash。 */
      async function getDrawer() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/drawer', 8000)
      }

      async function readDrawer(f) {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/drawer?f=' + encodeURIComponent(f), 8000)
      }

      async function saveDrawer(f, text) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/drawer', { f, text }, 10000)
      }

      async function deleteDrawer(f) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/drawer/delete', { f }, 10000)
      }

      /** 名字：唯一真相源。空=无名；改名一键同步人设两份与我是谁.md。 */
      async function getName() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/name', 8000)
      }

      async function saveName(name) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/name', { name }, 8000)
      }

      /** 人设：GET 读两份；POST 只保存点名的那一份。 */
      async function getIdentity() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/identity', 8000)
      }

      async function saveIdentity(which, text) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/identity', { which, text }, 8000)
      }

      /** 人设推送开关：取消后不再把人设塞进她的提示词，靠她自己记住的。 */
      async function saveIdentityPush(promptPush) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/identity', { promptPush }, 8000)
      }

      /** 她的愿望：待审在前面。批准 / 拒绝都从这里走，批准不落盘。 */
      async function getRequests() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/requests', 8000)
      }

      async function decideRequest(id, decision) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/requests/decide', { id, decision }, 30000)
      }

      /** 长势：房间有多少字、哪儿还在长。只读一遍，不碰她一个字。 */
      async function getTree() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/tree', 15000)
      }

      /** 长势的按住/真删：暂停文件、真删文件、销掉进行中那件事的账。 */
      async function treeAction(payload) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/tree/action', payload, 20000)
      }

      /** 书架：每本写到哪、真素材当由头。只读，正文归她自己写。 */
      async function getBook() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/book', 10000)
      }

      /** 系统推送：读清单 / 存（回顾时间 + 自定义推送）。 */
      async function getPush() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/push', 8000)
      }

      async function savePush(payload) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/push', payload, 10000)
      }

      /** 作息：睡觉/起床时间；夜里这段时间不推送。 */
      async function getRoutine() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/routine', 8000)
      }

      async function saveRoutine(payload) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/routine', payload, 10000)
      }

      /** 规划：哥哥写的内容，她屋里能翻到，每天到点用她自己的念头提醒。 */
      async function getPlan() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/plan', 8000)
      }

      async function savePlan(payload) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/plan', payload, 10000)
      }

      /** 她自己用 plan_next 定的安排：和规划页共用 life.json.alarm。 */
      async function getAlarm() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/alarm', 8000)
      }
      async function saveAlarm(payload) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/alarm', payload, 10000)
      }

      async function getToolkit() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/toolkit', 8000)
      }

      async function saveToolkit(payload) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/toolkit', payload, 10000)
      }

      async function savePersona(persona) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/persona', { persona }, 8000)
      }

      /** 世界里有什么：十样东西的清点 + 往日存档。 */
      async function getWorld() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/world', 15000)
      }

      async function resetWorld(payload) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/world/reset', payload, 60000)
      }

      async function restoreArchive(name, word) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/world/restore', { name, word }, 60000)
      }

      async function deleteArchive(name, word) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/world/delete', { name, word }, 60000)
      }

      /** 多世界：名单 / 预设 / 信箱 / 公共区。 */
      async function getMulti() {
        const conn = await connect(false)
        return await getJson(conn.base, '/api/multiverse', 15000)
      }

      async function multiAction(path, payload) {
        const conn = await connect(false)
        return await postJson(conn.base, '/api/multiverse/' + path, payload || {}, 30000)
      }

      const base = () => (picked ? picked.base : '')

      module.exports = {
        loadAll, connect, search, readOne, save, create, setHead, remove,
        getPersona, savePersona, getWorld, resetWorld, restoreArchive, deleteArchive, dayOf, base,
        listDiary, readDiary, getMood, getGraph, getAlbum, getChat, setChat, getBili, biliAction, getDrawer, readDrawer, saveDrawer, deleteDrawer, getIdentity, saveIdentity, saveIdentityPush, getName, saveName,
        getRequests, decideRequest, getPush, savePush, getRoutine, saveRoutine, getPlan, savePlan, getAlarm, saveAlarm, getToolkit, saveToolkit,
        getMulti, multiAction, getTree, getBook, treeAction,
        setViewWorld, currentViewWorld,
      }
    })

    /* ------------------------------------------------------------------ graph */

    /**
     * 记忆网络（菌群）的摆放与画法。
     *
     * 不引任何库，也不用 canvas：节点一百以内，手写 SVG 够用，而且缩放不糊。
     * 摆法是一遍很轻的力导（斥力 + 连线弹簧 + 往团心收），一百个点一百六十轮是几毫秒的事。
     * 所有随机都带种子（用文件名 hash），所以同一批本子每次打开位置一样——不抖。
     */
    __def('./graph.mjs', function (module) {
      const COLORS = {
        约定: '#8fb3ff',
        心情: '#f0a3c8',
        账: '#e8b76a',
        梦: '#b39cf5',
        事: '#7fd6c0',
        日记: '#c7d2e0',
        我: '#e6a8a8',
        记忆: '#d8b78a',
        别的: '#9aa6bb',
      }
      // 手账卡片：纸上贴着的小条目，针脚在图钉上，虚线是连起来的线索。
      const CARD_W = 108
      const CARD_H = 52

      function hash(text) {
        let h = 2166136261
        const s = String(text || '')
        for (let i = 0; i < s.length; i += 1) {
          h ^= s.charCodeAt(i)
          h = Math.imul(h, 16777619)
        }
        return h >>> 0
      }

      /** 线性同余，够用；要的是「同一个种子出同一串数」，不是统计学随机。 */
      function rng(seed) {
        let s = (seed || 1) >>> 0
        return function next() {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0
          return s / 4294967296
        }
      }

      /**
       * 摆一次。
       * 团心按类型均匀排在一圈上；点从团心附近散开，再让力导把同类的收拢、异类的推开。
       */
      function layout(graph, W, H) {
        const nodes = (graph.nodes || []).map((n) => Object.assign({}, n, { x: 0, y: 0 }))
        const byId = new Map(nodes.map((n) => [n.id, n]))
        const links = (graph.links || [])
          .map((l) => Object.assign({}, l, { a: byId.get(l.s), b: byId.get(l.t) }))
          .filter((l) => l.a && l.b)
        const types = []
        for (const node of nodes) if (types.indexOf(node.type) < 0) types.push(node.type)

        const cx = W / 2
        const cy = H / 2
        const ringX = W * 0.29
        const ringY = H * 0.28
        const anchors = new Map()
        types.forEach((type, i) => {
          const angle = -Math.PI / 2 + (i * Math.PI * 2) / Math.max(types.length, 1)
          anchors.set(type, {
            x: cx + Math.cos(angle) * ringX,
            y: cy + Math.sin(angle) * ringY,
          })
        })

        for (const node of nodes) {
          const rnd = rng(hash(node.id))
          const angle = rnd() * Math.PI * 2
          const anchor = anchors.get(node.type) || { x: cx, y: cy }
          const spread = 30 + Math.min(node.chars || 0, 800) * 0.09
          node.x = anchor.x + Math.cos(angle) * spread
          node.y = anchor.y + Math.sin(angle) * spread * 0.82
        }

        const pad = 62
        const steps = nodes.length > 60 ? 130 : 180
        for (let step = 0; step < steps; step += 1) {
          const cool = 1 - step / (steps + 40)
          for (let i = 0; i < nodes.length; i += 1) {
            const a = nodes[i]
            for (let j = i + 1; j < nodes.length; j += 1) {
              const b = nodes[j]
              let dx = b.x - a.x
              let dy = b.y - a.y
              let d2 = dx * dx + dy * dy
              if (d2 < 0.5) {
                // 完全重合时给一个确定的方向，不然它们会一直黏在一起
                dx = 0.7 + i * 0.13
                dy = 0.9 + j * 0.11
                d2 = dx * dx + dy * dy
              }
              const d = Math.sqrt(d2)
              // 卡片是 108×52，斥力圈得比菌丝大，不然纸片会互相压住。
              const reach = 122
              if (d < reach) {
                const push = ((reach - d) / d) * 0.075
                a.x -= dx * push
                a.y -= dy * push
                b.x += dx * push
                b.y += dy * push
              }
            }
          }
          for (const link of links) {
            const dx = link.b.x - link.a.x
            const dy = link.b.y - link.a.y
            const d = Math.hypot(dx, dy) || 1
            const want = 158 - link.weight * 20
            const force = ((d - want) / d) * 0.022 * (0.55 + link.weight)
            link.a.x += dx * force
            link.a.y += dy * force
            link.b.x -= dx * force
            link.b.y -= dy * force
          }
          for (const node of nodes) {
            const anchor = anchors.get(node.type) || { x: cx, y: cy }
            node.x += (anchor.x - node.x) * 0.009 * cool
            node.y += (anchor.y - node.y) * 0.009 * cool
            node.x = Math.max(pad, Math.min(W - pad, node.x))
            node.y = Math.max(pad, Math.min(H - pad, node.y))
          }
        }

        // 点少的时候力导会把它们挤在中间：最后按包围盒等比铺开，别让画布空着。
        // 点多了 k 自然接近 1，等于不动。
        if (nodes.length > 1) {
          const xs = nodes.map((n) => n.x)
          const ys = nodes.map((n) => n.y)
          const minX = Math.min(...xs)
          const maxX = Math.max(...xs)
          const minY = Math.min(...ys)
          const maxY = Math.max(...ys)
          const spanX = Math.max(maxX - minX, 1)
          const spanY = Math.max(maxY - minY, 1)
          const room = 56
          const k = Math.min((W - room * 2) / spanX, (H - room * 2) / spanY, 2.1)
          const midX = (minX + maxX) / 2
          const midY = (minY + maxY) / 2
          for (const node of nodes) {
            node.x = Math.max(CARD_W / 2 + 10, Math.min(W - CARD_W / 2 - 10, W / 2 + (node.x - midX) * k))
            node.y = Math.max(CARD_H / 2 + 12, Math.min(H - CARD_H / 2 - 12, H / 2 + (node.y - midY) * k))
          }
        }

        return { nodes, links, anchors, types }
      }

      const esc = (text) => String(text == null ? '' : text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')

      const fade = (life) => Math.max(0.06, Math.min(1, life))

      /** 手账星座：纸条贴在软木板上，图钉之间牵一条虚线。 */
      function render(graph, W, H) {
        const { nodes, links, types } = layout(graph, W, H)
        const parts = []
        parts.push(`<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="记忆手账">`)

        parts.push('<g class="cc-g-links">')
        for (const link of links) {
          const life = Math.min(fade(link.a.life), fade(link.b.life))
          const opacity = (0.18 + 0.5 * life * (0.5 + link.weight * 0.5)).toFixed(3)
          const x1 = link.a.x
          const y1 = link.a.y - CARD_H / 2 + 6
          const x2 = link.b.x
          const y2 = link.b.y - CARD_H / 2 + 6
          const dx = x2 - x1
          const dy = y2 - y1
          const len = Math.hypot(dx, dy) || 1
          const rnd = rng(hash(link.s + '|' + link.t))
          const bend = (rnd() - 0.5) * Math.min(38, len * 0.35)
          const cx = (x1 + x2) / 2 + (-dy / len) * bend
          const cy = (y1 + y2) / 2 + (dx / len) * bend
          parts.push(`<path class="cc-g-link" d="M${x1.toFixed(1)} ${y1.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}"`
            + ` fill="none" stroke="#b9a98c" stroke-width="${(0.8 + link.weight * 0.7).toFixed(2)}"`
            + ` stroke-opacity="${opacity}" stroke-dasharray="4 4" stroke-linecap="round"`
            + ` data-s="${esc(link.s)}" data-t="${esc(link.t)}"/>`)
        }
        parts.push('</g>')

        parts.push('<g class="cc-g-nodes">')
        for (const node of nodes) {
          const accent = COLORS[node.type] || COLORS['别的']
          const life = fade(node.life)
          const tilt = ((hash(node.id) % 7) - 3) * 0.9
          const x = node.x.toFixed(1)
          const y = node.y.toFixed(1)
          const raw = String(node.label || '')
          const label = raw.slice(0, 9)
          const sub = node.memory ? (node.topic || '记下来的') : ''
          const foot = sub && sub !== node.date ? `${sub} · ${node.date || ''}` : (node.date || '')
          parts.push(`<g class="cc-g-node" data-id="${esc(node.id)}">`)
          parts.push(`<g transform="rotate(${tilt.toFixed(1)} ${x} ${y})">`)
          parts.push(`<rect x="${(node.x - 20).toFixed(1)}" y="${(node.y - CARD_H / 2 - 4).toFixed(1)}"`
            + ' width="40" height="9" rx="2" fill="#c9b795" fill-opacity="0.75"/>')
          parts.push(`<rect class="cc-n-card" x="${(node.x - CARD_W / 2).toFixed(1)}" y="${(node.y - CARD_H / 2).toFixed(1)}"`
            + ` width="${CARD_W}" height="${CARD_H}" rx="4" fill="#f0eadc" fill-opacity="${(0.62 + 0.38 * life).toFixed(2)}"`
            + ' stroke="#d6cbb4" stroke-width="1"/>')
          parts.push(`<circle class="cc-n-pin" cx="${x}" cy="${(node.y - CARD_H / 2 + 6).toFixed(1)}"`
            + ` r="4.2" fill="${accent}" stroke="#8d7f68" stroke-width="0.8"/>`)
          parts.push(`<text x="${x}" y="${(node.y + 4).toFixed(1)}" text-anchor="middle" font-size="11.5"`
            + ` fill="#3a352c" font-weight="500">${esc(label)}${raw.length > 9 ? '…' : ''}</text>`)
          parts.push(`<text x="${x}" y="${(node.y + 19).toFixed(1)}" text-anchor="middle" font-size="9.5"`
            + ` fill="#8b8272">${esc(foot)}</text>`)
          parts.push(`<rect x="${(node.x - CARD_W / 2).toFixed(1)}" y="${(node.y - CARD_H / 2).toFixed(1)}"`
            + ` width="${CARD_W}" height="${CARD_H}" rx="4" fill="transparent"/>`)
          parts.push('</g></g>')
        }
        parts.push('</g>')
        parts.push('</svg>')

        return { svg: parts.join(''), types, nodes, links }
      }

      module.exports = { COLORS, CARD_W, CARD_H, hash, rng, layout, render, fade }
    })


    __def('./entry.mjs', function (module, exports, require) {
      const { CSS } = require('./styles.mjs')
      const api = require('./api.mjs')
      const graph = require('./graph.mjs')

      const BTN = 'cc-btn'
      const MASK = 'cc-mask'
      const ALL = '全部'
      const TYPES = ['约定', '心情', '账', '梦', '事', '日记', '我', '别的']

      // 独立面板模式：服务端为别的世界产出的单页会置 window.__ccSolo。
      // 只显示自己的页签、不显示悬浮入口（页面直接展开）、共用项只读、锁定查看世界不切走。
      const SOLO = (typeof window !== 'undefined' && window.__ccSolo && typeof window.__ccSolo === 'object')
        ? window.__ccSolo : null
      const SOLO_TABS = SOLO && Array.isArray(SOLO.tabs) ? SOLO.tabs : ['notes', 'diary', 'mood', 'album', 'drawer', 'identity', 'world']

      const TYPE_ORDER = ['约定', '心情', '账', '梦', '事', '日记', '我', '别的']
      const TYPE_CLASS = { 约定: 't1', 心情: 't2', 账: 't3', 梦: 't4', 事: 't5', 日记: 't6', 我: 't7', 记忆: 't8' }

      // 后端对没有 front-matter 的文件一律给「别的」。为了让她自己的本子仍然能被类型筛到，
      // 这里只对 hasHead === false 的条目按文件名猜一次（徽标仍显示「未标」，只影响筛选）。
      // 现在面板里能直接「补标」，补完之后 hasHead 为真，这条兜底就不生效了。
      const GUESS = [
        ['我', /我是谁|关于我|身份/i],
        ['账', /钱包|账|账本|储蓄|花销|钱/i],
        ['梦', /梦/],
        ['心情', /心情|心里|情绪/],
        ['约定', /约定|承诺|答应|说好/],
      ]

      function esc(text) {
        return String(text == null ? '' : text)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
      }

      function effectiveType(item) {
        if (item.hasHead) return item.type
        const name = item.name || ''
        for (const pair of GUESS) {
          if (pair[1].test(name)) return pair[0]
        }
        return item.type || '别的'
      }

      function kb(bytes) {
        if (!bytes) return ''
        if (bytes < 1024) return bytes + ' B'
        return (bytes / 1024).toFixed(1) + ' KB'
      }

      function baseName(name) {
        const parts = String(name || '').split('/')
        return parts[parts.length - 1] || name
      }

      function today() {
        const d = new Date()
        const p = (n) => (n < 10 ? '0' + n : String(n))
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
      }

      function mount() {
        const doc = document
        if (doc.getElementById(BTN)) return () => {}

        const style = doc.createElement('style')
        style.id = 'cc-roomview-style'
        style.textContent = CSS
        doc.head.appendChild(style)

        /* ---- 入口按钮 */
        const btn = doc.createElement('button')
        btn.id = BTN
        btn.className = BTN
        btn.type = 'button'
        btn.title = '世界'
        btn.setAttribute('aria-label', '世界')
        btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"'
          + ' stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'
          + '<path d="M4 5.6A2.6 2.6 0 0 1 6.6 3H19v14.6H6.6A2.6 2.6 0 0 0 4 20.2z"/>'
          + '<path d="M9 7.4h6"/><path d="M4 20.2A2.6 2.6 0 0 1 6.6 17.6H19V21H6.6"/></svg>'

        /* ---- 入口按钮可拖动：拖到页面任意位置，记到 localStorage，刷新后还在。
          只有鼠标/触摸拖动，不会自动乱跑；拖过就不当成点击开面板。 */
        const POS_KEY = 'cc-roomview-btn-pos'
        const BTN_SIZE = 44
        const EDGE = 6
        const viewW = () => doc.documentElement.clientWidth || window.innerWidth
        const viewH = () => doc.documentElement.clientHeight || window.innerHeight
        function clampPos(x, y) {
          const maxX = Math.max(EDGE, viewW() - BTN_SIZE - EDGE)
          const maxY = Math.max(EDGE, viewH() - BTN_SIZE - EDGE)
          return { x: Math.min(Math.max(EDGE, x), maxX), y: Math.min(Math.max(EDGE, y), maxY) }
        }
        function applyPos(pos) {
          btn.style.left = pos.x + 'px'
          btn.style.top = pos.y + 'px'
        }
        function loadPos() {
          try {
            const raw = window.localStorage.getItem(POS_KEY)
            if (raw) {
              const o = JSON.parse(raw)
              if (Number.isFinite(o.x) && Number.isFinite(o.y)) return clampPos(o.x, o.y)
            }
          } catch { /* 隐私模式读不到就忽略 */ }
          return clampPos(viewW() - BTN_SIZE - 16, viewH() - BTN_SIZE - 16)
        }
        let curPos = loadPos()
        applyPos(curPos)

        let drag = null
        let suppressClick = false
        btn.addEventListener('pointerdown', (e) => {
          if (e.button !== undefined && e.button !== 0) return
          drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: curPos.x, oy: curPos.y, moved: false }
          try { btn.setPointerCapture(e.pointerId) } catch { /* 不支持就照常 */ }
        })
        btn.addEventListener('pointermove', (e) => {
          if (!drag || e.pointerId !== drag.id) return
          const dx = e.clientX - drag.sx
          const dy = e.clientY - drag.sy
          if (!drag.moved && Math.hypot(dx, dy) < 5) return   // 5px 阈值：小手抖仍算点击
          drag.moved = true
          btn.classList.add('cc-drag')
          curPos = clampPos(drag.ox + dx, drag.oy + dy)
          applyPos(curPos)
        })
        function endDrag(e) {
          if (!drag || (e && e.pointerId !== drag.id)) return
          const moved = drag.moved
          drag = null
          btn.classList.remove('cc-drag')
          try { btn.releasePointerCapture(e.pointerId) } catch { /* 忽略 */ }
          if (moved) {
            try { window.localStorage.setItem(POS_KEY, JSON.stringify(curPos)) } catch { /* 存不了就算了 */ }
            suppressClick = true
            setTimeout(() => { suppressClick = false }, 0)
          }
        }
        btn.addEventListener('pointerup', endDrag)
        btn.addEventListener('pointercancel', endDrag)
        const onResize = () => { curPos = clampPos(curPos.x, curPos.y); applyPos(curPos) }
        window.addEventListener('resize', onResize)

        /* ---- 遮罩 + 面板骨架 */
        const mask = doc.createElement('div')
        mask.id = MASK
        mask.className = MASK
        mask.hidden = true
        mask.innerHTML = `
<div class="cc-panel" role="dialog" aria-modal="true" aria-label="世界" tabindex="-1">
  <div class="cc-head">
    <div class="cc-title"><b>世界</b><span id="cc-count"></span></div>
    <div class="cc-tabs" role="tablist">
      <button class="cc-tab on" id="cc-tab-notes" type="button" role="tab" data-tab="notes">本子</button>
      <button class="cc-tab" id="cc-tab-diary" type="button" role="tab" data-tab="diary">日记</button>
      <button class="cc-tab" id="cc-tab-mood" type="button" role="tab" data-tab="mood">心情</button>
      <button class="cc-tab" id="cc-tab-net" type="button" role="tab" data-tab="net">网络</button>
      <button class="cc-tab" id="cc-tab-album" type="button" role="tab" data-tab="album">相册</button>
      <button class="cc-tab" id="cc-tab-qq" type="button" role="tab" data-tab="qq">QQ</button>
      <button class="cc-tab" id="cc-tab-bili" type="button" role="tab" data-tab="bili">B站</button>
      <button class="cc-tab" id="cc-tab-drawer" type="button" role="tab" data-tab="drawer">抽屉</button>
      <button class="cc-tab" id="cc-tab-identity" type="button" role="tab" data-tab="identity">人设</button>
      <button class="cc-tab" id="cc-tab-persona" type="button" role="tab" data-tab="persona">性格</button>
      <button class="cc-tab" id="cc-tab-requests" type="button" role="tab" data-tab="requests">请求</button>
      <button class="cc-tab" id="cc-tab-push" type="button" role="tab" data-tab="push">推送</button>
      <button class="cc-tab" id="cc-tab-routine" type="button" role="tab" data-tab="routine">作息</button>
      <button class="cc-tab" id="cc-tab-plan" type="button" role="tab" data-tab="plan">规划</button>
      <button class="cc-tab" id="cc-tab-toolkit" type="button" role="tab" data-tab="toolkit">工具</button>
      <button class="cc-tab" id="cc-tab-multi" type="button" role="tab" data-tab="multi">另一个她</button>
      <button class="cc-tab" id="cc-tab-world" type="button" role="tab" data-tab="world">重开</button>
    </div>
    <div class="cc-head-right">
      <button class="cc-ico" id="cc-new" type="button" title="写一篇新的" aria-label="写一篇新的">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"
             stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
      </button>
      <button class="cc-ico" id="cc-refresh" type="button" title="重新扫一遍" aria-label="重新扫一遍">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"
             stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4.4h-4.4"/></svg>
      </button>
      <button class="cc-ico" id="cc-close" type="button" title="关上（Esc）" aria-label="关上">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"
             stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>
  </div>
  <div class="cc-bar">
    <div class="cc-sel"><select id="cc-type" aria-label="类型"></select></div>
    <input class="cc-q" id="cc-q" type="search" placeholder="搜正文、文件名…" aria-label="搜索本子" autocomplete="off" spellcheck="false">
    <button class="cc-tree-btn" id="cc-tree-btn" type="button" aria-expanded="false"
            title="屋里长成什么样了：多少字、哪儿还在写">长势</button>
    <button class="cc-tree-btn" id="cc-book-btn" type="button" aria-expanded="false"
            title="书架：每本写到哪，旁边摆着可以接下去写的真素材">书架</button>
  </div>
  <div class="cc-tree" id="cc-tree" hidden></div>
  <div class="cc-tree" id="cc-book" hidden></div>
  <div class="cc-body">
    <div class="cc-list" id="cc-list"></div>
    <div class="cc-main" id="cc-main"><div class="cc-hint">读本子…</div></div>
  </div>
  <div class="cc-persona" id="cc-persona" hidden></div>
  <div class="cc-diary" id="cc-diary" hidden></div>
  <div class="cc-mood" id="cc-mood" hidden></div>
  <div class="cc-net" id="cc-net" hidden></div>
  <div class="cc-album" id="cc-album" hidden></div>
  <div class="cc-im" id="cc-im-qq" hidden></div>
  <div class="cc-bili" id="cc-bili" hidden></div>
  <div class="cc-drawer" id="cc-drawer" hidden></div>
  <div class="cc-identity" id="cc-identity" hidden></div>
  <div class="cc-requests" id="cc-requests" hidden></div>
  <div class="cc-push" id="cc-push" hidden></div>
  <div class="cc-push" id="cc-routine" hidden></div>
  <div class="cc-push" id="cc-plan" hidden></div>
  <div class="cc-push" id="cc-toolkit" hidden></div>
  <div class="cc-multi" id="cc-multi" hidden></div>
  <div class="cc-world" id="cc-world" hidden></div>
  <div class="cc-toast" id="cc-toast"></div>
</div>`

        const $ = (id) => mask.querySelector('#' + id)
        const panel = mask.querySelector('.cc-panel')
        const listEl = $('cc-list')
        const mainEl = $('cc-main')
        const countEl = $('cc-count')
        const qEl = $('cc-q')
        const typeEl = $('cc-type')
        const refreshEl = $('cc-refresh')
        const newEl = $('cc-new')
        const toastEl = $('cc-toast')
        const barEl = mask.querySelector('.cc-bar')
        const bodyEl = mask.querySelector('.cc-body')
        const personaEl = $('cc-persona')
        const multiEl = $('cc-multi')
        const worldEl = $('cc-world')
        const diaryEl = $('cc-diary')
        const treeEl = $('cc-tree')
        const treeBtn = $('cc-tree-btn')
        const bookEl = $('cc-book')
        const bookBtn = $('cc-book-btn')
        const moodEl = $('cc-mood')
        const netEl = $('cc-net')
        const albumEl = $('cc-album')
        const qqEl = $('cc-im-qq')
        const biliEl = $('cc-bili')
        const drawerEl = $('cc-drawer')
        const identityEl = $('cc-identity')
        const requestsEl = $('cc-requests')
        const pushEl = $('cc-push')
        const routineEl = $('cc-routine')
        const planEl = $('cc-plan')
        const toolkitEl = $('cc-toolkit')

        let pushData = null
        let treeData = null
        let treeTimer = 0
        let treeOpen = false
        let bookData = null
        let bookOpen = false
        let bookTimer = 0
        let routineData = null
        let planData = null
        let alarmData = null
        let toolkitData = null
        let identityData = null
        let nameData = null
        let nameDraft = ''
        let nameBusy = false
        let requestsData = null
        let identityEdit = null       // 'base' | 'panel' | null
        let identityDraft = ''
        let identityBusy = false
        let identityTip = ''

        let items = []
        let types = TYPE_ORDER.slice()
        let query = ''
        let typeFilter = ALL
        let current = ''
        let state = 'idle' // idle | loading | ready | error
        let lastError = null
        let listScroll = 0
        let hits = {}          // 服务端搜正文的命中集合：name -> true
        let searching = false
        let qTimer = null
        let editing = null     // { name, body, head:{type,date,refs}, isNew, dirty }
        let busy = false
        let askDelete = false
        let toastTimer = null

        /* 页签 / 性格 */
        let tab = 'notes'
        let persona = null
        let presets = {}
        let traitsMeta = []
        let psTimer = null
        let psBusy = false
        let psPending = false

        /* ---- 小工具 */
        function toast(text, bad) {
          if (!toastEl) return
          toastEl.textContent = text
          toastEl.className = 'cc-toast on' + (bad ? ' bad' : '')
          clearTimeout(toastTimer)
          toastTimer = setTimeout(() => { toastEl.className = 'cc-toast' }, 2400)
        }

        // Electron 宿主禁了 window.prompt/confirm（会直接抛 "prompt() is not supported"）。
        // 手打确认词的活儿改用面板内的输入框，门槛不降、但不碰被禁用的系统弹窗。
        // 输入对（=== expect）才 resolve 文本，取消/关掉 resolve null。
        function askWord(label, expect) {
          return new Promise((resolve) => {
            const old = document.getElementById('cc-askword-overlay')
            if (old && old.remove) old.remove()
            const ov = document.createElement('div')
            ov.id = 'cc-askword-overlay'
            ov.style.cssText = 'position:fixed;inset:0;z-index:2147483250;background:rgba(6,8,14,.62);display:flex;align-items:center;justify-content:center'
            const box = document.createElement('div')
            box.style.cssText = 'width:min(380px,90vw);background:#151b26;border:1px solid #2c3852;border-radius:12px;padding:20px 22px;box-shadow:0 18px 60px rgba(0,0,0,.5);color:#e8eefa;font:14px -apple-system,"Segoe UI","Microsoft YaHei",sans-serif'
            const ttl = document.createElement('div')
            ttl.textContent = label
            ttl.style.cssText = 'font-weight:600;margin-bottom:14px;line-height:1.5;white-space:pre-line'
            const inp = document.createElement('input')
            inp.type = 'text'; inp.autocomplete = 'off'; inp.placeholder = '在这里输入'
            inp.style.cssText = 'width:100%;box-sizing:border-box;padding:9px 11px;background:#0d1016;border:1px solid #33405c;border-radius:8px;color:#e8eefa;font:14px -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;outline:none'
            const row = document.createElement('div')
            row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px'
            const mk = (text, primary) => {
              const b = document.createElement('button')
              b.type = 'button'; b.textContent = text
              b.style.cssText = primary
                ? 'padding:7px 16px;border:0;border-radius:8px;background:#3f6fe4;color:#fff;cursor:pointer'
                : 'padding:7px 16px;border:1px solid #33405c;border-radius:8px;background:transparent;color:#c3ccdb;cursor:pointer'
              return b
            }
            const cancel = mk('取消', false), ok = mk('确定', true)
            row.append(cancel, ok); box.append(ttl, inp, row); ov.append(box)
            let settled = false
            const done = (v) => {
              if (settled) return
              settled = true
              if (ov.remove) ov.remove()
              resolve(v)
            }
            cancel.onclick = () => done(null)
            ok.onclick = () => {
              if (inp.value === expect) done(inp.value)
              else { toast('请输入「' + expect + '」', true); inp.focus() }
            }
            inp.onkeydown = (ev) => {
              if (ev.key === 'Enter') ok.onclick()
              else if (ev.key === 'Escape') done(null)
            }
            ov.onclick = (ev) => { if (ev.target === ov) done(null) }
            document.body.appendChild(ov)
            setTimeout(() => { try { inp.focus() } catch {} }, 30)
          })
        }

        // 同上：Electron 禁了 window.confirm。二选一确认改成面板内的"取消/确定"。
        function askYesNo(label) {
          return new Promise((resolve) => {
            const old = document.getElementById('cc-askword-overlay')
            if (old && old.remove) old.remove()
            const ov = document.createElement('div')
            ov.id = 'cc-askword-overlay'
            ov.style.cssText = 'position:fixed;inset:0;z-index:2147483250;background:rgba(6,8,14,.62);display:flex;align-items:center;justify-content:center'
            const box = document.createElement('div')
            box.style.cssText = 'width:min(360px,90vw);background:#151b26;border:1px solid #2c3852;border-radius:12px;padding:20px 22px;box-shadow:0 18px 60px rgba(0,0,0,.5);color:#e8eefa;font:14px -apple-system,"Segoe UI","Microsoft YaHei",sans-serif'
            const ttl = document.createElement('div')
            ttl.textContent = label
            ttl.style.cssText = 'line-height:1.6'
            const row = document.createElement('div')
            row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;margin-top:18px'
            const b = (text, primary) => {
              const x = document.createElement('button')
              x.type = 'button'; x.textContent = text
              x.style.cssText = primary
                ? 'padding:7px 16px;border:0;border-radius:8px;background:#3f6fe4;color:#fff;cursor:pointer'
                : 'padding:7px 16px;border:1px solid #33405c;border-radius:8px;background:transparent;color:#c3ccdb;cursor:pointer'
              return x
            }
            const cancel = b('取消', false), ok = b('确定', true)
            row.append(cancel, ok); box.append(ttl, row); ov.append(box)
            let settled = false
            const done = (v) => { if (settled) return; settled = true; if (ov.remove) ov.remove(); resolve(v) }
            cancel.onclick = () => done(false)
            ok.onclick = () => done(true)
            ov.onclick = (ev) => { if (ev.target === ov) done(false) }
            document.body.appendChild(ov)
            setTimeout(() => { try { ok.focus() } catch {} }, 30)
          })
        }

        function hint(title, detail, withRetry) {
          return '<div class="cc-hint"><b>' + esc(title) + '</b>'
            + (detail ? '<span class="cc-mono">' + esc(detail) + '</span>' : '')
            + (withRetry ? '<button class="cc-retry" type="button" id="cc-retry">再试一次</button>' : '')
            + '</div>'
        }

        function typeOptions(selected, allowEmpty) {
          return (allowEmpty ? '<option value="" selected>未标</option>' : '')
            + TYPES.map((t) => '<option value="' + esc(t) + '"' + (t === selected ? ' selected' : '') + '>'
              + esc(t) + '</option>').join('')
        }

        /* ---- 渲染 */
        function renderSelect() {
          const seen = []
          for (const t of types) if (t && seen.indexOf(t) < 0) seen.push(t)
          for (const item of items) {
            const t = effectiveType(item)
            if (seen.indexOf(t) < 0) seen.push(t)
          }
          const sorted = seen.filter((t) => t !== '别的').sort((a, b) => {
            const ia = TYPE_ORDER.indexOf(a)
            const ib = TYPE_ORDER.indexOf(b)
            return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
          })
          if (seen.indexOf('别的') >= 0) sorted.push('别的')

          const opts = [ALL].concat(sorted).map((t) => {
            const n = t === ALL ? items.length : items.filter((x) => effectiveType(x) === t).length
            return `<option value="${esc(t)}"${t === typeFilter ? ' selected' : ''}>`
              + `${esc(t)}${state === 'ready' ? '（' + n + '）' : ''}</option>`
          })
          typeEl.innerHTML = opts.join('')
        }

        function filtered() {
          const q = query.trim().toLowerCase()
          return items.filter((item) => {
            if (typeFilter !== ALL && effectiveType(item) !== typeFilter) return false
            if (!q) return true
            if (String(item.name).toLowerCase().indexOf(q) >= 0) return true
            if (String(item.excerpt).toLowerCase().indexOf(q) >= 0) return true
            return hits[item.name] === true
          })
        }

        function renderList() {
          if (state === 'loading' || state === 'error') {
            listEl.innerHTML = ''
            return
          }
          if (!items.length) {
            listEl.innerHTML = hint('她还没写东西', '房间里的 .md 还是空的')
            return
          }
          const rows = filtered()
          if (!rows.length) {
            const q = query.trim()
            listEl.innerHTML = q
              ? hint(searching ? '找…' : '没有符合的', '搜的是文件名、摘要和整篇正文')
              : hint('没有符合的', '这个类型下还是空的')
            return
          }
          listEl.innerHTML = rows.map((item) => {
            const on = item.name === current ? ' on' : ''
            const chip = item.hasHead
              ? '<span class="cc-chip ' + (TYPE_CLASS[item.type] || '') + '">' + esc(item.type) + '</span>'
              : '<span class="cc-chip none" title="没有 front-matter">未标</span>'
            return `<button class="cc-it${on}" type="button" data-f="${esc(item.name)}" title="${esc(item.name)}">`
              + '<div class="cc-it-r">' + chip + '<b>' + esc(baseName(item.name)) + '</b>'
              + '<span class="d">' + esc(item.date || '—') + '</span></div>'
              + '<p>' + esc(item.excerpt || '（还没写字）') + '</p></button>'
          }).join('')
        }

        function renderCount() {
          if (state !== 'ready') { countEl.textContent = ''; return }
          const total = items.reduce((sum, item) => sum + (item.size || 0), 0)
          countEl.textContent = items.length + ' 篇 · ' + kb(total)
        }

        function readView(item) {
          const head = item.hasHead
            ? '<span class="cc-chip ' + (TYPE_CLASS[item.type] || '') + '">' + esc(item.type) + '</span>'
            : '<span class="cc-chip none" title="没有 front-matter，类型按文件名推断">未标</span>'
          const bits = []
          if (item.date) bits.push(esc(item.date))
          if (item.hasHead && item.weight) bits.push('重要度 ' + esc(item.weight))
          if (item.seen) bits.push('她翻过 ' + esc(item.seen) + ' 次')
          if (item.viewed) bits.push('你看过 ' + esc(item.viewed) + ' 次')
          if (item.size) bits.push(esc(kb(item.size)))
          if (!item.hasHead && effectiveType(item) !== '别的') bits.push('推断：' + esc(effectiveType(item)))
          const meta = item.meta && item.meta.refs
            ? '<div class="cc-refs">refs  ' + esc(String(item.meta.refs)) + '</div>'
            : ''
          const act = askDelete
            ? '<div class="cc-ask">移进 .trash？'
              + '<button class="cc-a warn" type="button" id="cc-del-yes">移走</button>'
              + '<button class="cc-a" type="button" id="cc-del-no">算了</button></div>'
            : '<div class="cc-act">'
              + (item.hasHead ? '' : '<button class="cc-a pri" type="button" id="cc-mark" title="给这一篇补 front-matter">补标</button>')
              + '<button class="cc-a" type="button" id="cc-edit">改</button>'
              + '<button class="cc-a" type="button" id="cc-del">删</button></div>'
          mainEl.innerHTML = '<div class="cc-doc">'
            + '<div class="cc-doc-h"><h1></h1>' + head + act + '</div>'
            + '<div class="cc-doc-m">' + bits.join('<i>/</i>') + '</div>'
            + meta
            + '<pre></pre></div>'
          mainEl.querySelector('h1').textContent = baseName(item.name)
          mainEl.querySelector('pre').textContent = item.failed
            ? '（这一篇读不出来）'
            : (item.body == null ? '读…' : (item.body || '（空的）'))
          mainEl.scrollTop = 0
        }

        /** 编辑态：名字 + 类型/日期/refs + 正文。头和正文分开，头由表单管，不让人手写 --- 块。 */
        function editView() {
          const e = editing
          const title = e.isNew ? '写一篇新的' : baseName(e.name)
          const chip = '<span class="cc-chip ' + (TYPE_CLASS[e.head.type] || '') + '">'
            + esc(e.head.type || '未标') + '</span>'
          const nameField = e.isNew
            ? '<label class="cc-f grow"><span>名字</span>'
              + '<input id="cc-e-name" type="text" spellcheck="false" placeholder="钱包.md，或 抽屉/欠自己的.md"'
              + ' value="' + esc(e.name) + '"></label>'
            : ''
          mainEl.innerHTML = '<div class="cc-doc">'
            + '<div class="cc-doc-h"><h1>' + esc(title) + '</h1>' + (e.isNew ? '' : chip)
            + '<div class="cc-act">'
            + '<button class="cc-a pri" type="button" id="cc-save">' + (e.isNew ? '建这一篇' : '保存') + '</button>'
            + '<button class="cc-a" type="button" id="cc-cancel">取消</button></div></div>'
            + '<div class="cc-form">'
            + nameField
            + '<label class="cc-f"><span>类型</span><select id="cc-e-type">'
            + typeOptions(e.head.type, !e.head.type) + '</select></label>'
            + '<label class="cc-f"><span>日期</span><input id="cc-e-date" type="date" value="' + esc(e.head.date || today()) + '"></label>'
            + '<label class="cc-f"><span>重要度</span><select id="cc-e-weight">'
            + [5, 4, 3, 2, 1].map((n) => '<option value="' + n + '"'
              + (Number(e.head.weight || 0) === n ? ' selected' : '') + '>' + n + '</option>').join('')
            + '</select></label>'
            + '<label class="cc-f grow"><span>refs</span><input id="cc-e-refs" type="text" spellcheck="false"'
            + ' placeholder="用逗号隔开，可空" value="' + esc(e.head.refs || '') + '"></label>'
            + '</div>'
            + '<textarea class="cc-ed" id="cc-ed" spellcheck="false" placeholder="'
            + (e.isNew ? '写点什么…' : '正文') + '"></textarea>'
            + '<div class="cc-ed-foot">'
            + '<button class="cc-a pri" type="button" id="cc-save2">' + (e.isNew ? '建这一篇' : '保存') + '</button>'
            + '<span class="tip">' + (e.dirty ? '<b>未保存</b>' : 'Ctrl/⌘+S 保存 · Esc 先放下，不会丢')
            + (e.isNew ? '' : ' · 旧版会留在 .versions/') + '</span>'
            + '</div></div>'
          const ta = mainEl.querySelector('#cc-ed')
          ta.value = e.body || ''
          ta.addEventListener('input', () => {
            e.body = ta.value
            if (!e.dirty) {
              e.dirty = true
              const tip = mainEl.querySelector('.cc-ed-foot .tip')
              if (tip) tip.innerHTML = '<b>未保存</b>'
            }
          })
          ta.addEventListener('keydown', (event) => {
            if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 's') {
              event.preventDefault()
              commit()
            }
          })
          if (e.isNew) {
            const nameInput = mainEl.querySelector('#cc-e-name')
            if (nameInput) setTimeout(() => nameInput.focus(), 30)
          } else {
            setTimeout(() => { try { ta.focus({ preventScroll: true }) } catch { /* 老内核 */ } }, 30)
          }
        }

        function renderDoc() {
          if (state === 'error') {
            mainEl.innerHTML = hint(
              lastError && lastError.message ? lastError.message : '接不上这个世界',
              (lastError && lastError.detail ? lastError.detail : '') + ' · 数据在本地，不联网也能看',
              true,
            )
            return
          }
          if (state === 'loading') {
            mainEl.innerHTML = hint('读本子…', '')
            return
          }
          // 草稿优先：关掉面板再打开，没存的那一段还在。
          if (editing) { editView(); return }
          if (!items.length) {
            mainEl.innerHTML = hint('她还没写东西', '等她想写点什么的时候，这里就会有字')
            return
          }
          const item = items.filter((x) => x.name === current)[0]
          if (!item) {
            mainEl.innerHTML = hint('左边挑一篇', items.length + ' 篇')
            return
          }
          readView(item)
        }

        function renderAll() {
          if (typeFilter !== ALL && items.length && !items.some((x) => effectiveType(x) === typeFilter)) {
            typeFilter = ALL
          }
          renderSelect()
          renderCount()
          renderList()
          renderDoc()
        }

        /* ---- 性格页（第二个页签） ---- */

        /** 亲密/粘人 → 最多几小时不找他。跟后端 gapHoursFor 同一张表，前端只是先算给眼睛看。 */
        function gapFor(closeness) {
          const n = Number(closeness)
          if (!isFinite(n)) return 3
          if (n >= 90) return 2
          if (n >= 70) return 3
          if (n >= 50) return 5
          if (n >= 30) return 8
          if (n >= 10) return 14
          return 24
        }

        function setTab(name) {
          const tabs = ['notes', 'diary', 'mood', 'net', 'album', 'qq', 'bili', 'drawer', 'identity', 'persona', 'requests', 'push', 'routine', 'plan', 'toolkit', 'multi', 'world']
          // 独立面板只留自己的页：把不相关的页签按钮从 DOM 拿掉，切换也只能在白名单里。
          if (SOLO) {
            for (const key of tabs) {
              if (SOLO_TABS.indexOf(key) >= 0) continue
              const el = $('cc-tab-' + key)
              if (el) el.remove()
            }
            if (SOLO_TABS.indexOf(name) < 0) name = SOLO_TABS[0]
          }
          tab = tabs.indexOf(name) >= 0 ? name : 'notes'
          for (const key of tabs) {
            const el = $('cc-tab-' + key)
            if (!el) continue
            el.className = 'cc-tab' + (tab === key ? ' on' : '')
            el.setAttribute('aria-selected', tab === key ? 'true' : 'false')
          }
          const notes = tab === 'notes'
          if (barEl) barEl.hidden = !notes
          if (bodyEl) bodyEl.hidden = !notes
          if (newEl) newEl.hidden = !notes
          if (refreshEl) refreshEl.hidden = !notes
          personaEl.hidden = tab !== 'persona'
          multiEl.hidden = tab !== 'multi'
          worldEl.hidden = tab !== 'world'
          diaryEl.hidden = tab !== 'diary'
          // 「长势」不是单独一栏，是本子页里的一块：切走就收起、也不再轮询。
          // hidden 之外再写一行 style.display：样式表里万一有谁声明了 display，收起才不会被顶掉。
          treeEl.hidden = !(notes && treeOpen)
          treeEl.style.display = (notes && treeOpen) ? '' : 'none'
          if (treeTimer) { clearTimeout(treeTimer); treeTimer = 0 }
          if (notes && treeOpen) { loadTree(false); treeTick() }
          // 书架跟长势一样，只是本子页里的一块：切走就收起。
          bookEl.hidden = !(notes && bookOpen)
          bookEl.style.display = (notes && bookOpen) ? '' : 'none'
          if (notes && bookOpen) loadBook(false)
          moodEl.hidden = tab !== 'mood'
          netEl.hidden = tab !== 'net'
          albumEl.hidden = tab !== 'album'
          qqEl.hidden = tab !== 'qq'
          biliEl.hidden = tab !== 'bili'
          drawerEl.hidden = tab !== 'drawer'
          identityEl.hidden = tab !== 'identity'
          requestsEl.hidden = tab !== 'requests'
          pushEl.hidden = tab !== 'push'
          routineEl.hidden = tab !== 'routine'
          planEl.hidden = tab !== 'plan'
          toolkitEl.hidden = tab !== 'toolkit'
          if (tab === 'identity') loadIdentity(false)
          if (tab === 'requests') loadRequests(false)
          if (tab === 'push') loadPush(false)
          if (tab === 'routine') loadRoutine(false)
          if (tab === 'plan') loadPlan(false)
          if (tab === 'toolkit') loadToolkit(false)
          if (tab === 'persona' && !persona) loadPersona()
          if (tab === 'multi') loadMulti(false)
          if (tab === 'world') loadWorld(false)
          if (tab === 'diary') loadDiary(false)
          if (tab === 'mood') loadMood(false)
          if (tab === 'net') loadNet(false)
          if (tab === 'album') loadAlbum(false)
          if (tab === 'qq') loadIm('qq')
          if (tab === 'bili') loadBili(true)
          if (tab === 'drawer') loadDrawer(false)
        }

        /* ---- 系统推送：固定回顾时间 + 自定义推送，可增删改 ---- */
        function pushId() {
          return 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')
        }

        /** 长势：本子页顶上那一块，展开着就每 20 秒自己数一遍——她可能正在写。 */
        function treeTick() {
          treeTimer = setTimeout(() => {
            treeTimer = 0
            if (!treeOpen || tab !== 'notes' || treeEl.hidden) return
            loadTree(true)
            treeTick()
          }, 20000)
        }

        /** 展开 / 收起那块「长势」。默认收起，不打扰读本子。 */
        function setTreeOpen(open) {
          treeOpen = Boolean(open)
          treeEl.hidden = !(treeOpen && tab === 'notes')
          treeEl.style.display = (treeOpen && tab === 'notes') ? '' : 'none'
          if (treeBtn) {
            treeBtn.className = 'cc-tree-btn' + (treeOpen ? ' on' : '')
            treeBtn.setAttribute('aria-expanded', treeOpen ? 'true' : 'false')
          }
          if (treeTimer) { clearTimeout(treeTimer); treeTimer = 0 }
          if (treeOpen && tab === 'notes') { loadTree(false); treeTick() }
        }

        function treeAgo(ms) {
          if (!ms) return ''
          const mins = Math.round(Math.max(0, Date.now() - ms) / 60000)
          if (mins < 1) return '刚刚'
          if (mins < 60) return mins + ' 分钟前'
          const hours = Math.floor(mins / 60)
          if (hours < 24) return hours + ' 小时前'
          const days = Math.floor(hours / 24)
          if (days < 30) return days + ' 天前'
          return Math.floor(days / 30) + ' 个月前'
        }

        function treeChars(n) {
          const v = Number(n) || 0
          return v >= 10000 ? (v / 10000).toFixed(1) + ' 万' : String(v)
        }

        async function loadTree(force) {
          if (treeData && !force) { renderTree(); return }
          if (!treeData) treeEl.innerHTML = '<div class="cc-hint">数屋子…</div>'
          try {
            treeData = await api.getTree()
            renderTree()
          } catch (error) {
            if (treeData) return // 已经有数了就别把页面换成报错，下一次轮询再试
            treeEl.innerHTML = '<div class="cc-hint"><b>数不出来</b><span class="cc-mono">'
              + esc(error && error.message ? error.message : '读不到房间') + '</span>'
              + '<button class="cc-retry" type="button" id="cc-tree-retry">再试一次</button></div>'
            const retry = $('cc-tree-retry')
            if (retry) retry.addEventListener('click', () => loadTree(true))
          }
        }

        // 删除要点两下才真删：记下待确认的那个 data-key，再点同一个才发请求。
        let treeConfirmKey = ''
        const treeActBtn = (act, key, label) => '<button type="button" class="cc-t-act' + (act === 'delete' ? ' del' : '') + '"'
          + ' data-act="' + act + '" data-key="' + esc(key) + '" title="' + esc(label) + '">' + esc(label) + '</button>'

        function renderTree() {
          if (!treeData) return
          const rows = Array.isArray(treeData.rows) ? treeData.rows : []
          const max = Math.max(1, ...rows.map((r) => Number(r.chars) || 0))
          // 还在长的文件：每个后面挂「按住 / 删除」。按住的由后端从 growing 里摘走了，
          // 这里只画还在长的；被按住的那一份在页脚单独报个数，免得以为凭空消失。
          const chips = (treeData.growing || []).map((g) => {
            const rel = String(g.rel || '')
            const name = rel.split('/').pop()
            return '<span class="cc-t-chip' + (g.writing ? ' live' : '') + '" title="' + esc(rel) + '">'
              + esc(name) + '<i>' + esc(treeAgo(g.mtime)) + '</i>'
              + treeActBtn('pause', rel, '按住')
              + treeActBtn('delete', rel, treeConfirmKey === 'file:' + rel ? '真删？' : '删除')
              + '</span>'
          }).join('')

          // 手上正进行的那件事也并到这一栏：它到点会把文件写回来，是「还在长」的根。
          const thing = treeData.thing
          const thingChip = thing
            ? '<span class="cc-t-chip thing' + '" title="' + esc(thing.file || thing.id) + '">'
              + '<i class="cc-t-live"></i>' + esc(thing.label || '做事')
              + (thing.file ? '<i>' + esc(String(thing.file).split('/').pop()) + '</i>' : '')
              + treeActBtn('thing-delete', thing.id, treeConfirmKey === 'thing:' + thing.id ? '销账？' : '销账')
              + '</span>'
            : ''

          const pausedCount = Array.isArray(treeData.paused) ? treeData.paused.length : 0
          const list = rows.length
            ? rows.map((r) => {
              const chars = Number(r.chars) || 0
              const pad = 8 + (Number(r.depth) || 0) * 14
              const bar = chars ? Math.max(2, Math.round((chars / max) * 54)) : 0
              return '<div class="cc-t-row' + (r.dir ? ' dir' : '') + (r.log ? ' log' : '') + '"'
                + ' style="padding-left:' + pad + 'px" title="' + esc(String(r.rel || '')) + '">'
                + (r.writing ? '<i class="cc-t-live" title="正在写"></i>' : '')
                + '<span class="cc-t-name">' + esc(String(r.name || '')) + (r.dir ? '/' : '') + '</span>'
                + (bar ? '<span class="cc-t-bar" style="width:' + bar + 'px"></span>' : '')
                + '<span class="cc-t-meta">' + (chars ? treeChars(chars) + ' 字' : '')
                + (r.imgs ? (chars ? ' · ' : '') + r.imgs + ' 图' : '')
                + (r.mtime ? ' · ' + esc(treeAgo(r.mtime)) : '') + '</span>'
                + '</div>'
            }).join('')
            : '<div class="cc-hint">房间里还没有字。</div>'
          treeEl.innerHTML = '<div class="cc-t-wrap">'
            + '<div class="cc-t-head"><b>' + esc(treeChars(treeData.chars)) + '</b> 字'
            + '<span>' + (treeData.pages || 0) + ' 页</span>'
            + '<span>' + (treeData.imgs || 0) + ' 图</span>'
            + (treeData.lastAt ? '<span>最后落笔 ' + esc(treeAgo(treeData.lastAt)) + '</span>' : '')
            + '</div>'
            + ((chips || thingChip) ? '<div class="cc-t-grow"><b>还在长</b>' + thingChip + chips + '</div>' : '')
            + '<div class="cc-t-rows">' + list + '</div>'
            + '<p class="cc-t-foot">按住 = 不再算在长、也停掉背后写它的；删除 = 真删、连账一起销。'
            + (pausedCount ? '　已按住 ' + pausedCount + ' 样，点页脚可放开。' : '')
            + (treeData.truncated ? '（行太多，只画了前 ' + rows.length + ' 行）' : '')
            + '　·　每 20 秒自己数一遍</p>'
            + (pausedCount ? '<button type="button" class="cc-t-release" id="cc-tree-release">放开按住的（' + pausedCount + '）</button>' : '')
            + '</div>'
        }

        // 长势栏的事件全走委托：重渲染不丢绑定。
        if (treeEl && !treeEl.dataset.bound) {
          treeEl.dataset.bound = '1'
          treeEl.addEventListener('click', async (ev) => {
            const btn = ev.target.closest('button.cc-t-act')
            if (btn) {
              ev.stopPropagation()
              const act = btn.dataset.act
              const key = btn.dataset.key
              if (!act || !key) return
              // 删除第一下只变成「真删？」；再点同一个才真发请求。
              if ((act === 'delete' || act === 'thing-delete') && treeConfirmKey !== key) {
                treeConfirmKey = key
                renderTree()
                setTimeout(() => { if (treeConfirmKey === key) { treeConfirmKey = ''; if (treeData) renderTree() } }, 5000)
                return
              }
              treeConfirmKey = ''
              try {
                let payload
                if (act === 'pause') payload = { action: 'pause', kind: 'file', rel: key }
                else if (act === 'delete') payload = { action: 'delete', kind: 'file', rel: key }
                else payload = { action: 'delete', kind: 'thing', id: key }
                const out = await api.treeAction(payload)
                if (out && out.ok) loadTree(true)
                else treeEl.innerHTML = '<div class="cc-hint"><b>没弄成</b><span class="cc-mono">'
                  + esc(out && out.error ? out.error : '再试一次') + '</span></div>'
              } catch (error) {
                treeEl.innerHTML = '<div class="cc-hint"><b>没弄成</b><span class="cc-mono">'
                  + esc(error && error.message ? error.message : '再试一次') + '</span></div>'
              }
              return
            }
            if (ev.target.closest('#cc-tree-release')) {
              ev.stopPropagation()
              try {
                for (const key of (treeData.paused || [])) {
                  const rel = String(key).replace(/^file:/u, '')
                  if (rel) await api.treeAction({ action: 'pause', kind: 'file', rel, paused: false })
                }
                loadTree(true)
              } catch { /* 放开失败下次再点 */ }
            }
          })
        }

        /** 书架：展开就每 30 秒重读一遍——她可能正在写下一章。 */
        function bookTick() {
          bookTimer = setTimeout(() => {
            bookTimer = 0
            if (!bookOpen || tab !== 'notes' || bookEl.hidden) return
            loadBook(true)
            bookTick()
          }, 30000)
        }

        /** 展开 / 收起本子页里的书架块。默认收起，不挡读本子。 */
        function setBookOpen(open) {
          bookOpen = Boolean(open)
          bookEl.hidden = !(bookOpen && tab === 'notes')
          bookEl.style.display = (bookOpen && tab === 'notes') ? '' : 'none'
          if (bookBtn) {
            bookBtn.className = 'cc-tree-btn' + (bookOpen ? ' on' : '')
            bookBtn.setAttribute('aria-expanded', bookOpen ? 'true' : 'false')
          }
          if (bookTimer) { clearTimeout(bookTimer); bookTimer = 0 }
          if (bookOpen && tab === 'notes') { loadBook(false); bookTick() }
        }

        async function loadBook(force) {
          if (bookData && !force) { renderBook(); return }
          if (!bookData) bookEl.innerHTML = '<div class="cc-hint">看书架…</div>'
          try {
            bookData = await api.getBook()
            renderBook()
          } catch (error) {
            if (bookData) return
            bookEl.innerHTML = '<div class="cc-hint"><b>书架读不出来</b><span class="cc-mono">'
              + esc(error && error.message ? error.message : '读不到书架') + '</span>'
              + '<button class="cc-retry" type="button" id="cc-book-retry">再试一次</button></div>'
            const retry = $('cc-book-retry')
            if (retry) retry.addEventListener('click', () => loadBook(true))
          }
        }

        function renderBook() {
          if (!bookData) return
          const books = Array.isArray(bookData.books) ? bookData.books : []
          const groups = Array.isArray(bookData.seedGroups) ? bookData.seedGroups : []
          const bookRows = books.length
            ? books.map((b) => '<div class="cc-t-row dir" title="' + esc(String(b.f || '')) + '"><span class="cc-t-name">'
              + esc(String(b.title || '一本')) + '</span>'
              + '<span class="cc-t-meta">'
              + (b.chapterCount ? b.chapterCount + ' 章' : '')
              + (b.words ? (b.chapterCount ? ' · ' : '') + b.words + ' 字' : '')
              + (b.mtime ? ' · ' + esc(treeAgo(b.mtime)) : '')
              + '</span></div>'
              + (b.trailing ? '<div class="cc-t-row log" title="停在半句"><span class="cc-t-name">…'
                + esc(String(b.trailing)) + '</span></div>' : '')).join('')
            : '<div class="cc-hint">书架上还没书。</div>'
          const seedRows = groups.map((g) => {
            const lines = (Array.isArray(g.texts) ? g.texts : []).slice(0, 3)
              .map((t) => '<div class="cc-t-row log"><span class="cc-t-name">'
                + esc(String(t)) + '</span></div>').join('')
            return lines ? '<div class="cc-t-grow"><b>' + esc(String(g.label || g.kind))
              + '</b></div>' + lines : ''
          }).join('')
          bookEl.innerHTML = '<div class="cc-t-wrap">'
            + '<div class="cc-t-head"><b>' + (bookData.bookCount || books.length) + '</b> 本'
            + '<span>写到哪，一眼看见</span></div>'
            + '<div class="cc-t-rows">' + bookRows + '</div>'
            + (seedRows ? '<div class="cc-t-grow"><b>下一章可以接的</b></div>' + seedRows : '')
            + '<p class="cc-t-foot">' + esc(String(bookData.how || '现实做底，想象来接。')) + '</p>'
            + '<p class="cc-t-foot">只读：正文归她自己写，这里只把真写过的事摆在旁边当由头。'
            + '　·　每 30 秒重读一遍</p>'
            + '</div>'
        }

        /**
         * 做事推送的句子预览：内置池本来就在 mindDefaults 里，只是从没画出来。
         * 四类事各挑一句途中的、一句做完的——让人一眼看见「到底会冒出什么」，
         * 而不是只看到一个空的「改句子」输入框。自定义池优先，没写就用内置。
         */
        function mindPreviewHtml(mind, defaults) {
          const def = defaults && typeof defaults === 'object' ? defaults : {}
          const midDef = def.mid && typeof def.mid === 'object' ? def.mid : {}
          const doneDef = def.done && typeof def.done === 'object' ? def.done : {}
          const kinds = [['write', '写代码'], ['cook', '做饭'], ['bili', '刷B站'], ['stroll', '出去逛']]
          const poolOf = (kind, field, fallback) => {
            const own = mind && mind.pools && mind.pools[kind] && mind.pools[kind][field]
            return Array.isArray(own) && own.length ? own : (Array.isArray(fallback) ? fallback : [])
          }
          const rows = kinds.map(([kind, label]) => {
            const mid = poolOf(kind, 'mid', midDef[kind])
            const done = poolOf(kind, 'done', doneDef[kind])
            const midLine = mid.length ? esc(mid[0]) : '（没句子）'
            const doneLine = done.length ? esc(done[0]) : '（没句子）'
            return '<div><b>' + label + ' · 途中</b> ' + midLine
              + '<br><b>' + label + ' · 做完</b> ' + doneLine + '</div>'
          }).join('')
          return '<details class="cc-push-assoc-prev"><summary>看看会冒出什么</summary>' + rows + '</details>'
        }

        async function loadPush(force) {
          if (pushData && !force) { renderPush(); return }
          pushEl.innerHTML = '<div class="cc-hint">读系统推送…</div>'
          try {
            pushData = await api.getPush()
            renderPush()
          } catch (error) {
            pushEl.innerHTML = '<div class="cc-hint"><b>接不上推送</b><span class="cc-mono">'
              + esc(error && error.message ? error.message : '读不出来') + '</span>'
              + '<button class="cc-retry" type="button" id="cc-push-retry">再试一次</button></div>'
            const retry = $('cc-push-retry')
            if (retry) retry.addEventListener('click', () => loadPush(true))
          }
        }

        function renderPush() {
          if (!pushData) return
          const review = esc(pushData.reviewTime || '23:00')
          const next = pushData.nextReview || {}
          // next.at 是 UTC 的 ISO 串；直接截前 16 位会把本地 22:00 显示成 14:00。
          // 后端给了按时区算好的 nextReviewLabel 就直接用；老接口回退到浏览器本地换算。
          const fmtWhen = (iso, zone) => {
            if (!iso) return '—'
            try {
              const opts = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
              if (zone) opts.timeZone = zone
              return new Intl.DateTimeFormat('zh-CN', opts).format(new Date(iso)).replace(/\//g, '-')
            } catch (e) { return String(iso).replace('T', ' ').slice(0, 16) }
          }
          const nextAt = next.nextReviewLabel ? esc(next.nextReviewLabel) : esc(fmtWhen(next.at, pushData.timeZone))
          const items = Array.isArray(pushData.items) ? pushData.items : []
          const thoughts = Array.isArray(pushData.thoughts) ? pushData.thoughts : []
          const defaultThoughts = Array.isArray(pushData.defaultThoughts) ? pushData.defaultThoughts : []
          const mind = pushData.mind && typeof pushData.mind === 'object' ? pushData.mind : { midEnabled: true, doneEnabled: true }
          const channels = Array.isArray(pushData.channels) ? pushData.channels : []
          const rows = items.map((it) => {
            const id = esc(it.id)
            const on = it.enabled === false ? '' : ' checked'
            const fired = it.firedToday ? '<span class="cc-mono">（今天已推）</span>' : ''
            return '<div class="cc-push-row" data-id="' + id + '">'
              + '<label class="cc-push-on"><input type="checkbox" data-f="enabled"' + on + '> 启用</label>'
              + '<label>名字 <input type="text" data-f="name" value="' + esc(it.name || '') + '" maxlength="80"></label>'
              + '<label>时间 <input type="text" data-f="schedule" value="' + esc(it.schedule || '') + '" placeholder="如 09:00,21:00" maxlength="120"></label>'
              + '<label class="cc-push-msg">内容 <textarea data-f="message" rows="2" maxlength="4000" placeholder="到点要跟她说的话">' + esc(it.message || '') + '</textarea></label>'
              + '<span class="cc-mono">' + fired + '</span>'
              + '<button type="button" class="cc-push-del" title="删掉这条">×</button>'
              + '</div>'
          }).join('')

          pushEl.innerHTML = ''
          const head = document.createElement('div')
          head.className = 'cc-push-head'
          head.innerHTML = '<div><b>系统推送</b><div class="cc-hint">这些是系统按点喊她的话，不是她自己定的闹钟。改完按下面的「保存」才生效。</div></div>'
          pushEl.appendChild(head)

          const rv = document.createElement('div')
          rv.className = 'cc-push-review'
          rv.innerHTML = '<label>每日回顾时间 <input type="text" id="cc-push-reviewtime" value="' + review + '" placeholder="23:00，可写多个如 12:00,23:00" maxlength="120"></label>'
            + '<div class="cc-hint">下一次回顾：' + nextAt + '（' + esc(pushData.timeZone || '') + '）'
            + (pushData.reviewPending ? ' — 这次是早先按旧钟点排下的，改成新时间后要点「保存」才会重排' : '')
            + '</div>'
          pushEl.appendChild(rv)

          const th = document.createElement('div')
          th.className = 'cc-push-thoughts'
          th.innerHTML = '<label>她自己冒出来的念头（一行一句，轮着推送）</label>'
            + '<textarea id="cc-push-thoughts" rows="6" spellcheck="false" placeholder="（……）">'
            + esc(thoughts.join('\n')) + '</textarea>'
            + '<div class="cc-push-speed"><label>一天最多 <input type="number" id="cc-push-thought-cap" min="0" max="24" value="'
            + (Number(pushData.thoughtCap) >= 0 ? Number(pushData.thoughtCap) : 4) + '"> 次</label>'
            + '<span>和「人设 → 主动开口」里那个数是同一个，在哪边改都算。0 = 不主动开口。</span></div>'
            + '<div class="cc-hint">这些是她自己的念头，不是系统腔提醒。别写「刚刚」「窗外」这类具体现场——'
            + '万一和她上一轮做的事对不上就露馅了。清空会自动用内置那几条。</div>'
            + '<button type="button" class="cc-a" id="cc-push-thoughts-reset">用内置念头</button>'
          pushEl.appendChild(th)

          // 静默时段（作息里那段）单独一套：半夜醒来、做梦、翻个身。
          // 白天那些念头的前提是"醒着在屋里"，夜里递过去跟现场对不上。
          const night = Array.isArray(pushData.nightThoughts) ? pushData.nightThoughts : []
          const nth = document.createElement('div')
          nth.className = 'cc-push-thoughts'
          nth.innerHTML = '<label>静默时段里她自己的念头（夜里那套，一行一句）</label>'
            + '<textarea id="cc-push-night" rows="5" style="min-height:104px" spellcheck="false" placeholder="（……）">'
            + esc(night.join('\n')) + '</textarea>'
            + '<div class="cc-push-speed"><label>一夜最多 <input type="number" id="cc-push-night-cap" min="0" max="24" value="'
            + (Number((pushData.caps || {}).night) >= 0 ? Number(pushData.caps.night) : 2) + '"> 次</label>'
            + '<span>刚躺下和快起床时不发，两次之间至少隔 100 分钟；0 = 夜里不醒。</span></div>'
            + '<div class="cc-hint">作息里那段静默时间不再整段哑着：这一套只说她半夜醒来、做了个梦、翻个身时的那点事。'
            + '别写钟点（作息一改就对不上），也别写白天的事。清空自动用内置那几条。</div>'
            + '<button type="button" class="cc-a" id="cc-push-night-reset">用内置夜里那套</button>'
          pushEl.appendChild(nth)

          // 疲劳时段：一天里她本来就没精神的那几段，段内只说困；手上还有活就说"撑一下"。
          const tiredCfg = pushData.tired && typeof pushData.tired === 'object' ? pushData.tired : {}
          const tiredDef = pushData.tiredDefaults && typeof pushData.tiredDefaults === 'object' ? pushData.tiredDefaults : {}
          const tf = document.createElement('div')
          tf.className = 'cc-push-thoughts'
          tf.innerHTML = '<label>疲劳时段（这段时间她只说困，要说别的等过了这段）</label>'
            + '<input type="text" id="cc-push-tired-ranges" value="'
            + esc((Array.isArray(tiredCfg.ranges) ? tiredCfg.ranges : []).join(','))
            + '" placeholder="14:00-15:30，多个用逗号隔开" maxlength="120">'
            + '<span class="cc-sub">没在做事时的困</span>'
            + '<textarea id="cc-push-tired-rest" rows="3" style="min-height:84px" spellcheck="false" placeholder="（……）">'
            + esc((Array.isArray(tiredCfg.rest) ? tiredCfg.rest : []).join('\n')) + '</textarea>'
            + '<span class="cc-sub">手上还有活时的撑</span>'
            + '<textarea id="cc-push-tired-working" rows="3" style="min-height:84px" spellcheck="false" placeholder="（……）">'
            + esc((Array.isArray(tiredCfg.working) ? tiredCfg.working : []).join('\n')) + '</textarea>'
            + '<div class="cc-push-speed"><label>每段一天最多 <input type="number" id="cc-push-tired-cap" min="0" max="24" value="'
            + (Number((pushData.caps || {}).tired) >= 0 ? Number(pushData.caps.tired) : 1) + '"> 次</label>'
            + '<span>说三遍"我好困"不叫困，叫复读；0 = 关掉疲劳时段。</span></div>'
            + '<div class="cc-hint">每一段分开算，换段或换天从头来。'
            + '正做着事时用下面那套"撑一下"，这是唯一允许她在忙的时候开口的地方——困本来就长在那件事上。'
            + '时间段清空就是关掉这一路。别写钟点，写"眼皮沉"这种当下的感觉。</div>'
            + '<button type="button" class="cc-a" id="cc-push-tired-reset">用内置那两套</button>'
          pushEl.appendChild(tf)

          // 做事推送：她真人速度的两种念头，之前没接进这个栏目。
          const md = document.createElement('div')
          md.className = 'cc-push-mind'
          md.innerHTML = '<div class="cc-push-mind-t"><b>做事推送</b> · 她真在做一件事时，途中和做完会冒出的念头</div>'
            + '<div class="cc-push-speed"><label><input type="checkbox" id="cc-push-speed"' + (mind.speedEnabled !== false ? ' checked' : '') + '> <b>做事限速</b></label>'
            + '<span>开着：写东西、做饭、慢写、刷B站、逛一圈、做梦、唱歌、换装、调嗓子、开新棋局，'
            + '都要花真实时间，一次一件，期间她照常陪你。</span>'
            + '<span>关掉：这些事立刻做完、不留进行中——重开前怕卡住就先关掉它。'
            + '看一眼屋子、说话、回忆、看盘落子这类不受影响。</span></div>'
            + '<div class="cc-push-mind-rows">'
            + '<label><input type="checkbox" id="cc-push-mid"' + (mind.midEnabled !== false ? ' checked' : '') + '> 做事途中的体感</label>'
            + '<label><input type="checkbox" id="cc-push-done"' + (mind.doneEnabled !== false ? ' checked' : '') + '> 做完后的小期望</label>'
            + '<label><input type="checkbox" id="cc-push-memory"' + (pushData.memory !== false ? ' checked' : '') + '> 偶尔想起你说过的事</label>'
            + '<label>一天最多 <input type="number" id="cc-push-memory-cap" min="0" max="24" value="'
            + (Number((pushData.caps || {}).memory) >= 0 ? Number(pushData.caps.memory) : 1) + '"> 次</label>'
            + '</div>'
            + '<div class="cc-hint">这些是她干活时真实会有的感受和很近的念头，从她自己写下的素材里轮换，不是系统腔。'
            + '关掉只是不递这两类念头，计时、落盘、做事照旧。两次「想起你说过的事」之间至少隔 6 小时；约定和称呼不在这里，一直记着。</div>'
            + mindPreviewHtml(mind, pushData.mindDefaults)
            + '<button type="button" class="cc-push-mind-toggle" id="cc-push-mind-toggle">改句子 ▾</button>'
            + '<div class="cc-push-pools" id="cc-push-pools">'
            + '<div class="cc-hint" style="margin-bottom:10px">每行一句，留空=用内置那批。写好后按「保存」；句子里别带时间、数字或后台词，'
            + '她照常说话时可能顺嘴带出来。</div>'
            + ['write:写代码', 'cook:做饭', 'bili:刷B站', 'stroll:出去逛'].map((pair) => {
              const [kind, label] = pair.split(':')
              const mid = (mind.pools && mind.pools[kind] && mind.pools[kind].mid) || []
              const done = (mind.pools && mind.pools[kind] && mind.pools[kind].done) || []
              return '<div class="cc-push-pool cc-push-pool-' + kind + '">'
                + '<span>' + label + '</span>'
                + '<i>途中体感</i><textarea data-kind="' + kind + '" data-field="mid" rows="3" spellcheck="false"'
                + ' placeholder="留空用内置">' + esc(mid.join('\n')) + '</textarea>'
                + '<i>做完期望</i><textarea data-kind="' + kind + '" data-field="done" rows="2" spellcheck="false"'
                + ' placeholder="留空用内置">' + esc(done.join('\n')) + '</textarea>'
                + '</div>'
            }).join('')
            + '<button type="button" class="cc-a" id="cc-push-pools-reset">全部恢复内置</button>'
            + '</div>'
          pushEl.appendChild(md)

          // 联想层：从本子、规划、小树、笔记里挑真写下的话，换个形状说回去。
          const assocCfg = pushData.association && typeof pushData.association === 'object' ? pushData.association : {}
          const assocView = pushData.associationView && typeof pushData.associationView === 'object' ? pushData.associationView : {}
          const assocPrev = assocView.preview && typeof assocView.preview === 'object' ? assocView.preview : {}
          const assocDef = assocView.defaults && typeof assocView.defaults === 'object' ? assocView.defaults : {}
          const assocShapeLabels = assocView.shapeLabels && typeof assocView.shapeLabels === 'object' ? assocView.shapeLabels : {}
          const srcList = [['diary', '本子和日记'], ['plan', '今天想做的'], ['intent', '她自己许下没做的事'], ['tree', '小树浇水时写的话'], ['bili', 'B站笔记'], ['memory', '真人说过的事']]
          const shapeList = [['touch', '触景'], ['unfinished', '没做完'], ['contrast', '前后对照'], ['echo', '回响'], ['dream', '梦的残片'], ['turn', '躺着想起'], ['push', '撑一下'], ['rest', '困得搁下']]
          const onSources = Array.isArray(assocCfg.sources) ? assocCfg.sources : (Array.isArray(assocDef.sources) ? assocDef.sources : [])
          const onShapes = Array.isArray(assocCfg.shapes) ? assocCfg.shapes : Object.keys(assocShapeLabels)
          const ab = document.createElement('div')
          ab.className = 'cc-push-assoc'
          ab.innerHTML = '<div class="cc-push-mind-t"><b>由此及彼的联想</b> · 从真写下的东西里接一句，不给别的事编话</div>'
            + '<div class="cc-push-speed"><label><input type="checkbox" id="cc-assoc-enabled"' + (assocCfg.enabled !== false ? ' checked' : '') + '> <b>开着</b></label>'
            + '<span>关掉就退回原来那批固定念头，其它推送照旧。同一句话有冷却，一天合计有条数上限。</span></div>'
            + '<div class="cc-push-assoc-nums">'
            + '<label>一天最多 <input type="number" id="cc-assoc-cap" min="0" max="24" value="' + (Number(assocCfg.maxPerDay) >= 0 ? Number(assocCfg.maxPerDay) : 6) + '"> 句</label>'
            + '<label>同一句隔 <input type="number" id="cc-assoc-cool" min="0" max="168" value="' + (Number(assocCfg.cooldownHours) >= 0 ? Number(assocCfg.cooldownHours) : 24) + '"> 小时才能再说</label>'
            + '</div>'
            + '<div class="cc-sub">从哪几处取素材</div>'
            + '<div class="cc-push-mind-rows">' + srcList.map(([k, label]) => '<label><input type="checkbox" data-assoc-source="' + k + '"' + (onSources.includes(k) ? ' checked' : '') + '> ' + label + '</label>').join('') + '</div>'
            + '<div class="cc-sub">用哪几种说法</div>'
            + '<div class="cc-push-mind-rows">' + shapeList.map(([k, label]) => '<label><input type="checkbox" data-assoc-shape="' + k + '"' + (onShapes.includes(k) ? ' checked' : '') + '> ' + label + '</label>').join('') + '</div>'
            + '<div class="cc-hint">素材只取已经落盘的原话：本子、规划、小树、B站笔记是本人写下的，用第一人称；「真人说过的事」才是对方说过的，才会带上称呼。称呼跟着人设走，改名这里也跟着变。'
            + '夜里和疲劳各用各的素材与说法，不会串场。取不到素材就退回固定念头，绝不替你编。</div>'
            + (Object.keys(assocPrev).length ? '<details class="cc-push-assoc-prev"><summary>看看此刻会冒出什么</summary>'
              + Object.keys(assocPrev).map((ch) => (assocPrev[ch] ? '<div><b>' + esc(ch) + '</b> ' + esc(assocPrev[ch]) + '</div>' : '')).join('')
              + '</details>' : '')
          pushEl.appendChild(ab)

          const list = document.createElement('div')
          list.className = 'cc-push-list'
          list.innerHTML = rows || '<div class="cc-hint">还没有自定义推送。加一条，比如喝水、吃药、提醒她写日记。</div>'
          pushEl.appendChild(list)

          const bar = document.createElement('div')
          bar.className = 'cc-push-bar'
          bar.innerHTML = '<button type="button" class="cc-a" id="cc-push-add">＋ 加一条</button>'
            + '<button type="button" class="cc-a pri" id="cc-push-save">保存</button>'
          pushEl.appendChild(bar)

          // 全部会主动找她的通道总览——一眼看全有哪些东西会自己冒出来。
          if (channels.length) {
            const ch = document.createElement('div')
            ch.className = 'cc-push-ch'
            ch.innerHTML = '<div class="cc-push-ch-t"><b>所有会主动找她的通道</b></div>'
              + '<div class="cc-hint" style="margin-bottom:10px">这些都会自己递到她的会话里。有的在本页管，有的在别的页——列在这里是让你一眼看全，别漏了哪一路。</div>'
              + '<table class="cc-push-ch-tab"><thead><tr><th>通道</th><th>是什么</th><th>在哪管</th><th>说明</th></tr></thead><tbody>'
              + channels.map((c) => '<tr>'
                + '<td class="ch-name">' + esc(c.name || '') + '</td>'
                + '<td>' + esc(c.what || '') + '</td>'
                + '<td class="ch-where">' + esc(c.where || '') + '</td>'
                + '<td>' + esc(c.note || '') + '</td>'
                + '</tr>').join('')
              + '</tbody></table>'
            pushEl.appendChild(ch)
          }

          $('cc-push-add').addEventListener('click', () => {
            collectPush()
            pushData.items.push({ id: pushId(), name: '', schedule: '', message: '', enabled: true, lastDay: '', firedToday: false })
            renderPush()
          })
          list.querySelectorAll('.cc-push-del').forEach((btn) => {
            btn.addEventListener('click', async () => {
              collectPush()
              const id = btn.closest('.cc-push-row').getAttribute('data-id')
              pushData.items = pushData.items.filter((it) => it.id !== id)
              // 删除即时落盘：以前只改内存、要再点一次「保存」才生效，
              // 刷新/切栏目后那条就又回来了——这才是"删了又回来"的真正原因。
              btn.disabled = true
              try {
                pushData = await api.savePush({
                  reviewTime: pushData.reviewTime, items: pushData.items,
                  thoughts: pushData.thoughts, nightThoughts: pushData.nightThoughts, tired: pushData.tired, mind: pushData.mind, memory: pushData.memory, caps: pushData.caps, thoughtCap: pushData.thoughtCap, association: pushData.association,
                })
                toast('已删掉这条推送')
              } catch (error) {
                toast('没删掉：' + (error && error.message ? error.message : '未知错误'))
              }
              renderPush()
            })
          })
          $('cc-push-save').addEventListener('click', savePushFromForm)
          $('cc-push-reviewtime').addEventListener('input', () => {})
          $('cc-push-thoughts-reset').addEventListener('click', () => {
            const ta = $('cc-push-thoughts')
            if (ta) ta.value = defaultThoughts.join('\n')
          })
          $('cc-push-night-reset').addEventListener('click', () => {
            const ta = $('cc-push-night')
            if (ta) ta.value = (Array.isArray(pushData.nightDefaults) ? pushData.nightDefaults : []).join('\n')
          })
          $('cc-push-tired-reset').addEventListener('click', () => {
            const r = $('cc-push-tired-ranges')
            const rest = $('cc-push-tired-rest')
            const work = $('cc-push-tired-working')
            if (r) r.value = (Array.isArray(tiredDef.ranges) ? tiredDef.ranges : []).join(',')
            if (rest) rest.value = (Array.isArray(tiredDef.rest) ? tiredDef.rest : []).join('\n')
            if (work) work.value = (Array.isArray(tiredDef.working) ? tiredDef.working : []).join('\n')
          })
          const poolsBox = $('cc-push-pools')
          const poolsToggle = $('cc-push-mind-toggle')
          if (poolsToggle && poolsBox) {
            poolsToggle.addEventListener('click', () => {
              const on = poolsBox.classList.toggle('on')
              poolsToggle.textContent = on ? '改句子 ▴' : '改句子 ▾'
            })
          }
          $('cc-push-pools-reset').addEventListener('click', () => {
            pushEl.querySelectorAll('.cc-push-pools textarea').forEach((ta) => { ta.value = '' })
          })
        }

        /** 把界面上的改动收回 pushData（切换行、渲染前用）。 */
        function collectPush() {
          if (!pushData) return
          const rt = $('cc-push-reviewtime')
          if (rt) pushData.reviewTime = rt.value.trim()
          // 四个「一天最多」的框：夜里/疲劳/记忆在这页改，回看归规划页，这里原样带着别冲掉。
          const capNum = (id, fallback) => {
            const el = $(id)
            const n = Number((el || {}).value)
            return Number.isFinite(n) && n >= 0 ? Math.min(24, Math.trunc(n)) : fallback
          }
          const prevCaps = pushData.caps && typeof pushData.caps === 'object' ? pushData.caps : {}
          pushData.caps = {
            night: capNum('cc-push-night-cap', prevCaps.night),
            tired: capNum('cc-push-tired-cap', prevCaps.tired),
            recap: prevCaps.recap,
            memory: capNum('cc-push-memory-cap', prevCaps.memory),
          }
          if ($('cc-push-thought-cap')) pushData.thoughtCap = capNum('cc-push-thought-cap', pushData.thoughtCap)
          const thEl = $('cc-push-thoughts')
          if (thEl) pushData.thoughts = thEl.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 50)
          const nightEl = $('cc-push-night')
          if (nightEl) pushData.nightThoughts = nightEl.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 50)
          const trEl = $('cc-push-tired-ranges')
          const trRest = $('cc-push-tired-rest')
          const trWork = $('cc-push-tired-working')
          if (trEl || trRest || trWork) {
            const lines = (el) => (el ? el.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 40) : [])
            pushData.tired = {
              ranges: (trEl ? trEl.value : '').split(/[,，]/).map((x) => x.trim()).filter(Boolean).slice(0, 6),
              rest: lines(trRest),
              working: lines(trWork),
            }
          }
          const midEl = $('cc-push-mid')
          const doneEl = $('cc-push-done')
          const speedEl = $('cc-push-speed')
          if (midEl || doneEl || speedEl) {
            const pools = {}
            pushEl.querySelectorAll('.cc-push-pools textarea').forEach((ta) => {
              const kind = ta.getAttribute('data-kind')
              const field = ta.getAttribute('data-field')
              const lines = ta.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 40)
              if (!lines.length) return
              if (!pools[kind]) pools[kind] = {}
              pools[kind][field] = lines
            })
            pushData.mind = {
              midEnabled: midEl ? midEl.checked : true,
              doneEnabled: doneEl ? doneEl.checked : true,
              speedEnabled: speedEl ? speedEl.checked : true,
              pools,
            }
          }
          const memEl = $('cc-push-memory')
          if (memEl) pushData.memory = memEl.checked
          const assocOn = $('cc-assoc-enabled')
          const assocCap = $('cc-assoc-cap')
          const assocCool = $('cc-assoc-cool')
          if (assocOn || assocCap || assocCool) {
            const sources = []
            const shapes = []
            pushEl.querySelectorAll('[data-assoc-source]').forEach((el) => { if (el.checked) sources.push(el.getAttribute('data-assoc-source')) })
            pushEl.querySelectorAll('[data-assoc-shape]').forEach((el) => { if (el.checked) shapes.push(el.getAttribute('data-assoc-shape')) })
            pushData.association = {
              enabled: assocOn ? assocOn.checked : true,
              maxPerDay: assocCap ? Number(assocCap.value) : 6,
              cooldownHours: assocCool ? Number(assocCool.value) : 24,
              sources, shapes,
            }
          }
          pushEl.querySelectorAll('.cc-push-row').forEach((row) => {
            const id = row.getAttribute('data-id')
            const it = pushData.items.find((x) => x.id === id)
            if (!it) return
            row.querySelectorAll('[data-f]').forEach((input) => {
              const f = input.getAttribute('data-f')
              if (f === 'enabled') it.enabled = input.checked
              else it[f] = input.value.trim()
            })
          })
        }

        async function savePushFromForm() {
          collectPush()
          const items = pushData.items.filter((it) => it.name || it.schedule || it.message)
          const btn = $('cc-push-save')
          if (btn) { btn.disabled = true; btn.textContent = '存着…' }
          try {
            pushData = await api.savePush({ reviewTime: pushData.reviewTime, items, thoughts: pushData.thoughts, nightThoughts: pushData.nightThoughts, tired: pushData.tired, mind: pushData.mind, memory: pushData.memory, caps: pushData.caps, thoughtCap: pushData.thoughtCap, association: pushData.association })
            renderPush()
            toast('系统推送已保存')
          } catch (error) {
            toast('没存上：' + (error && error.message ? error.message : '未知错误'))
          } finally {
            const b = $('cc-push-save')
            if (b) { b.disabled = false; b.textContent = '保存' }
          }
        }

        /* ---- 作息：晚上几点睡 / 早上几点起；这段时间不推送 ---- */
        async function loadRoutine(force) {
          if (routineData && !force) { renderRoutine(); return }
          routineEl.innerHTML = '<div class="cc-hint">读她的作息…</div>'
          try {
            routineData = await api.getRoutine()
            renderRoutine()
          } catch (error) {
            routineEl.innerHTML = '<div class="cc-hint"><b>接不上作息</b><span class="cc-mono">'
              + esc(error && error.message ? error.message : '读不出来') + '</span>'
              + '<button class="cc-retry" type="button" id="cc-routine-retry">再试一次</button></div>'
            const retry = $('cc-routine-retry')
            if (retry) retry.addEventListener('click', () => loadRoutine(true))
          }
        }

        function renderRoutine() {
          if (!routineData) return
          routineEl.innerHTML = ''
          const head = document.createElement('div')
          head.className = 'cc-push-head'
          head.innerHTML = '<div><b>作息</b><div class="cc-hint">她什么时候睡、什么时候醒。改完按「保存」，她自己说的话和推送时间都会跟着变。</div></div>'
          routineEl.appendChild(head)

          const box = document.createElement('div')
          box.className = 'cc-push-review'
          box.innerHTML = '<label>晚上睡下 <input type="text" id="cc-routine-sleep" value="'
              + esc(routineData.sleepAt || '23:10') + '" placeholder="23:10" maxlength="5"></label>'
            + '<label>早上醒来 <input type="text" id="cc-routine-wake" value="'
              + esc(routineData.wakeAt || '08:00') + '" placeholder="08:00" maxlength="5"></label>'
            + '<div class="cc-hint">睡下到醒来这段时间没有系统推送，闹钟、回顾、自定义推送都往后挪，醒了再喊她。'
            + '只有她自己夜里那几句还会冒（半夜醒、做梦，一夜最多两次，在「推送」页里改），'
            + '刚躺下和快起床那阵子不发。哥哥先找她说话，她还是会回。时间写成 24 小时制的 HH:MM。</div>'
          routineEl.appendChild(box)

          const bar = document.createElement('div')
          bar.className = 'cc-push-bar'
          bar.innerHTML = '<button type="button" class="cc-a pri" id="cc-routine-save">保存</button>'
          routineEl.appendChild(bar)

          $('cc-routine-save').addEventListener('click', saveRoutineFromForm)
        }

        function collectRoutine() {
          const sleep = ($('cc-routine-sleep') || {}).value || ''
          const wake = ($('cc-routine-wake') || {}).value || ''
          routineData.sleepAt = sleep.trim()
          routineData.wakeAt = wake.trim()
        }

        async function saveRoutineFromForm() {
          collectRoutine()
          const btn = $('cc-routine-save')
          if (btn) { btn.disabled = true; btn.textContent = '存着…' }
          try {
            routineData = await api.saveRoutine({ sleepAt: routineData.sleepAt, wakeAt: routineData.wakeAt })
            renderRoutine()
            toast('作息已保存')
          } catch (error) {
            toast('没存上：' + (error && error.message ? error.message : '未知错误'))
          } finally {
            const b = $('cc-routine-save')
            if (b) { b.disabled = false; b.textContent = '保存' }
          }
        }

        /* ---- 规划：哥哥写、她屋里能翻到；每天到点用她自己的念头提醒她 ---- */
        async function loadPlan(force) {
          if (planData && alarmData && !force) { renderPlan(); return }
          planEl.innerHTML = '<div class="cc-hint">读她的规划…</div>'
          try {
            // 两处一起读：哥哥写下的「今天想做的」+ 她自己用 plan_next 定的安排。
            // 任何一处失败就整页显示错误，不静默丢掉一半——免得以为没定。
            const [plan, alarm] = await Promise.all([api.getPlan(), api.getAlarm()])
            planData = plan
            alarmData = alarm
            renderPlan()
          } catch (error) {
            planEl.innerHTML = '<div class="cc-hint"><b>接不上规划</b><span class="cc-mono">'
              + esc(error && error.message ? error.message : '读不出来') + '</span>'
              + '<button class="cc-retry" type="button" id="cc-plan-retry">再试一次</button></div>'
            const retry = $('cc-plan-retry')
            if (retry) retry.addEventListener('click', () => loadPlan(true))
          }
        }

        function renderPlan() {
          if (!planData) return
          planEl.innerHTML = ''
          const head = document.createElement('div')
          head.className = 'cc-push-head'
          head.innerHTML = '<div><b>规划</b><div class="cc-hint">你写的她看得到——保存后会放到她屋里的「今天想做的」。'
            + '到点那句提醒，是她自己冒出来的念头，不会露出后台。</div></div>'
          planEl.appendChild(head)

          // 「到底会不会推」摊开说：空内容 / 关着 / 今天提过了 / 还没到点 / 到点了在等。
          // 之前这里什么都不说，写了没收到只能猜。
          const st = planData.status && typeof planData.status === 'object' ? planData.status : null
          if (st) {
            const bar = document.createElement('div')
            bar.className = 'cc-plan-state s-' + esc(st.state || 'waiting')
            const tip = {
              off: '关着',
              empty: '还没内容',
              quiet: '和静默撞了',
              fired: '今天提过了',
              waiting: '排上了',
              due: '到点了，等下一轮',
            }[st.state] || ''
            let when = ''
            if (st.nextAt) {
              const d = new Date(st.nextAt)
              if (!Number.isNaN(d.getTime())) {
                when = d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
              }
            }
            bar.innerHTML = '<b>' + esc(tip) + '</b><span>' + esc(st.note || '') + '</span>'
              + (when ? '<i>下次 ' + esc(when) + '</i>' : '')
            planEl.appendChild(bar)
          }

          const wrap = document.createElement('div')
          wrap.className = 'cc-plan-wrap'

          const writeSec = document.createElement('div')
          writeSec.className = 'cc-plan-sec'
          writeSec.innerHTML = '<span class="t">今天想做的 <small>写给她，保存后放到她屋里的「今天想做的」</small></span>'
            + '<textarea class="cc-plan-text" id="cc-plan-text" rows="8"'
              + ' placeholder="一行一件，例如：&#10;把书架那格理出来&#10;给妹妹回封信">'
              + esc(planData.text || '') + '</textarea>'
          wrap.appendChild(writeSec)

          // 她自己用 plan_next 定的那一条安排——之前只在推送通道总览里提一句，这里给到可增删改。
          const alarm = alarmData && typeof alarmData === 'object' ? alarmData : { has: false }
          const alSec = document.createElement('div')
          alSec.className = 'cc-plan-sec cc-plan-alarm'
          const live = alarm.has
            ? '<span class="al-note">' + esc(alarm.note || '') + '</span><span class="al-at">'
              + esc(alarm.localAt || '') + '</span>'
            : '<span class="al-none">她还没定安排</span>'
          alSec.innerHTML = '<span class="t">她自己定的安排 <small>她用 plan_next 说的「做到几点、做什么」；你在这也能直接改、删、重定</small></span>'
            + '<div class="cc-alarm-live">' + live + '</div>'
            + '<div class="cc-plan-grid">'
            + '<label class="cc-plan-field"><span>做什么、怎么算干成</span><input type="text" id="cc-al-note" maxlength="200"'
              + ' placeholder="例如：把书架理完，拍给我看" value="' + esc(alarm.note || '') + '"></label>'
            + '<label class="cc-plan-field"><span>做到几点</span><input type="datetime-local" id="cc-al-at"'
              + ' value="' + esc(alarm.localAt || '') + '"></label>'
            + '</div>'
            + '<div class="cc-plan-alarm-btns">'
            + '<button type="button" class="cc-a pri" id="cc-al-set">定这条安排</button>'
            + (alarm.has ? '<button type="button" class="cc-a" id="cc-al-clear">删掉她的安排</button>' : '')
            + '</div>'
            + '<div class="cc-plan-note">这张卡就是她自己用 plan_next 定的那一条，和唤醒共用同一份记录。'
            + '你改了，她那边下次也按新的算；删了就回到默认的明早叫她。时间最多定到几小时后，太远会定不了。</div>'
          wrap.appendChild(alSec)

          const setSec = document.createElement('div')
          setSec.className = 'cc-plan-sec'
          setSec.innerHTML = '<span class="t">怎么提醒她</span>'
            + '<div class="cc-plan-grid">'
            + '<label class="cc-plan-field"><span>每天提醒时间</span><input type="text" id="cc-plan-time" value="'
              + esc(planData.time || '09:30') + '" placeholder="09:30" maxlength="5"></label>'
            + '<label class="cc-plan-field"><span>隔一阵回看</span><select id="cc-plan-recap">'
              + '<option value="0"' + (planData.recapHours === 0 ? ' selected' : '') + '>不回看</option>'
              + '<option value="3"' + (planData.recapHours === 3 ? ' selected' : '') + '>每 3 小时</option>'
              + '<option value="4"' + (planData.recapHours === 4 ? ' selected' : '') + '>每 4 小时</option>'
              + '<option value="6"' + (planData.recapHours === 6 ? ' selected' : '') + '>每 6 小时</option>'
              + '</select></label>'
            + '<label class="cc-plan-field"><span>一天最多回看</span><input type="number" id="cc-plan-recap-cap" min="0" max="24" value="'
              + (Number(planData.recapCap) >= 0 ? Number(planData.recapCap) : 2) + '"> 次</label>'
            + '<label class="cc-plan-field" style="grid-column:1/-1"><span>提醒她的话（写成她自己冒出的念头）</span>'
              + '<input type="text" id="cc-plan-remind" value="' + esc(planData.remind || '')
              + '" maxlength="500" placeholder="例如：今天那几件事，我得动手了"></label>'
            + '</div>'
            + '<label class="cc-plan-on" style="margin-top:12px"><input type="checkbox" id="cc-plan-enabled"'
              + (planData.enabled !== false ? ' checked' : '') + '> 每天提醒</label>'
            + '<div class="cc-plan-note">头一次到点提醒；之后她要是只嘴上说说没动，隔一阵会用她自己的念头回看那件事（次数在上面定，填 0 就不回看）。'
              + '回看的念头只从上面写的内容里来，不替她编。'
              + (planData.quiet ? '夜里 ' + esc(planData.quiet) + ' 不推，醒了再补。' : '夜里不推，醒了再补。') + '</div>'
          wrap.appendChild(setSec)
          planEl.appendChild(wrap)

          const bar = document.createElement('div')
          bar.className = 'cc-push-bar'
          bar.innerHTML = '<button type="button" class="cc-a pri" id="cc-plan-save">保存</button>'
            + '<span class="cc-hint">她屋里那页：' + esc(planData.projected || '今天想做的.md') + '</span>'
          planEl.appendChild(bar)

          $('cc-plan-save').addEventListener('click', savePlanFromForm)
          const alSet = $('cc-al-set')
          if (alSet) alSet.addEventListener('click', () => saveAlarmFromForm('set'))
          const alClear = $('cc-al-clear')
          if (alClear) alClear.addEventListener('click', () => saveAlarmFromForm('clear'))
        }

        /** 改/删她自己定的安排——和哥哥写的内容分开存，各自即时生效。 */
        async function saveAlarmFromForm(action) {
          const payload = action === 'clear'
            ? { action: 'clear' }
            : {
              action: 'set',
              note: (($('cc-al-note') || {}).value || '').trim(),
              at: (($('cc-al-at') || {}).value || '').trim(),
            }
          // datetime-local 是本地墙上时间，转成带时区的 ISO 再交给后端校验，别写死 +08:00。
          if (action === 'set' && payload.at) {
            const d = new Date(payload.at)
            if (Number.isFinite(d.getTime())) payload.at = d.toISOString()
          }
          const btn = $(action === 'clear' ? 'cc-al-clear' : 'cc-al-set')
          if (btn) { btn.disabled = true }
          try {
            alarmData = await api.saveAlarm(payload)
            if (alarmData && alarmData.ok === false) toast(alarmData.error || '没定上')
            else toast(action === 'clear' ? '她的安排已删' : '她的安排已更新')
            renderPlan()
          } catch (error) {
            toast('没存上：' + (error && error.message ? error.message : '未知错误'))
          } finally {
            if (btn) { btn.disabled = false }
          }
        }

        async function savePlanFromForm() {
          const payload = {
            text: ($('cc-plan-text') || {}).value || '',
            time: (($('cc-plan-time') || {}).value || '').trim(),
            remind: (($('cc-plan-remind') || {}).value || '').trim(),
            recapHours: Number(($('cc-plan-recap') || {}).value || 0),
            recapCap: (() => {
              const n = Number(($('cc-plan-recap-cap') || {}).value)
              return Number.isFinite(n) && n >= 0 ? Math.min(24, Math.trunc(n)) : 2
            })(),
            enabled: Boolean(($('cc-plan-enabled') || {}).checked),
          }
          const btn = $('cc-plan-save')
          if (btn) { btn.disabled = true; btn.textContent = '存着…' }
          try {
            planData = await api.savePlan(payload)
            renderPlan()
            toast('规划已保存，她屋里那页也更新了')
          } catch (error) {
            toast('没存上：' + (error && error.message ? error.message : '未知错误'))
          } finally {
            const b = $('cc-plan-save')
            if (b) { b.disabled = false; b.textContent = '保存' }
          }
        }

        /* ---- 工具柜：能改/停用/删除/恢复，删除从她工具表真摘掉；她自己也能启用或记下想要的 ---- */
        async function loadToolkit(force) {
          if (toolkitData && !force) { renderToolkit(); return }
          toolkitEl.innerHTML = '<div class="cc-hint">读她的工具柜…</div>'
          try {
            toolkitData = await api.getToolkit()
            renderToolkit()
          } catch (error) {
            toolkitEl.innerHTML = '<div class="cc-hint"><b>接不上工具柜</b><span class="cc-mono">'
              + esc(error && error.message ? error.message : '读不出来') + '</span>'
              + '<button class="cc-retry" type="button" id="cc-tk-retry">再试一次</button></div>'
            const retry = $('cc-tk-retry')
            if (retry) retry.addEventListener('click', () => loadToolkit(true))
          }
        }

        function renderToolkit() {
          if (!toolkitData) return
          const items = Array.isArray(toolkitData.items) ? toolkitData.items : []
          const live = items.filter((it) => !it.deleted && !it.wish)
          const trash = items.filter((it) => it.deleted)
          toolkitEl.innerHTML = ''
          const head = document.createElement('div')
          head.className = 'cc-push-head'
          head.innerHTML = '<div><b>她的工具柜</b><div class="cc-hint">这是她会用的本事。'
            + '「停用」和「删除」都会真从她的工具表里摘掉——删了能在这里恢复。'
            + '她自己也能用 toolbox 把停用的捡回来、或记下想要的新本事。</div></div>'
          toolkitEl.appendChild(head)

          const sum = document.createElement('div')
          sum.className = 'cc-hint'
          sum.textContent = `正开着 ${toolkitData.liveCount || 0} 项 · 回收站 ${toolkitData.trashCount || 0} 项 · 屋里那页：${toolkitData.projected || '我的工具.md'}`
          toolkitEl.appendChild(sum)

          const list = document.createElement('div')
          list.className = 'cc-tk-list'
          for (const it of live) {
            const row = document.createElement('div')
            row.className = 'cc-tk-card' + (it.enabled === false ? ' off' : '')
            const top = document.createElement('div')
            top.className = 'cc-tk-top'
            top.innerHTML = '<input type="checkbox" class="cc-tk-on" data-id="' + esc(it.id) + '"'
                + (it.enabled !== false ? ' checked' : '') + ' title="开着她才能用">'
              + '<input type="text" class="cc-tk-name cc-tk-label" data-id="' + esc(it.id) + '" value="'
                + esc(it.label || it.id) + '" maxlength="40" aria-label="显示名">'
              + '<span class="cc-tk-id">' + esc(it.id) + '</span>'
              + '<button type="button" class="cc-a cc-tk-del" data-id="' + esc(it.id) + '">删除</button>'
              + (it.origin === 'her'
                ? '<button type="button" class="cc-a cc-tk-approve" data-id="' + esc(it.id) + '">批准</button>' : '')
            row.appendChild(top)
            const desc = document.createElement('textarea')
            desc.className = 'cc-tk-desc cc-tk-label-desc'
            desc.setAttribute('data-id', esc(it.id))
            desc.maxLength = 500
            desc.placeholder = '给她看的说明：这个本事能做什么、什么时候用'
            desc.value = it.desc || ''
            desc.setAttribute('aria-label', it.label || it.id + ' 的说明')
            row.appendChild(desc)
            list.appendChild(row)
          }
          if (!live.length) {
            const empty = document.createElement('div')
            empty.className = 'cc-hint'
            empty.textContent = '（还没有工具条目。）'
            list.appendChild(empty)
          }
          toolkitEl.appendChild(list)

          if (trash.length) {
            const tb = document.createElement('div')
            tb.className = 'cc-tk-trash'
            const lab = document.createElement('span')
            lab.className = 'cc-hint'
            lab.textContent = '回收站：'
            lab.style.margin = '0'
            tb.appendChild(lab)
            for (const it of trash) {
              const b = document.createElement('button')
              b.type = 'button'
              b.className = 'cc-a cc-tk-restore'
              b.setAttribute('data-id', it.id)
              b.textContent = '恢复 ' + (it.label || it.id)
              tb.appendChild(b)
            }
            toolkitEl.appendChild(tb)
          }

          const bar = document.createElement('div')
          bar.className = 'cc-push-bar'
          bar.innerHTML = '<button type="button" class="cc-a pri" id="cc-tk-save">保存</button>'
            + '<input type="text" id="cc-tk-new" placeholder="新本事名字" maxlength="40" style="width:150px">'
            + '<button type="button" class="cc-a" id="cc-tk-add">添加</button>'
          toolkitEl.appendChild(bar)

          toolkitEl.querySelectorAll('.cc-tk-del').forEach((b) => b.addEventListener('click', () => {
            const id = b.getAttribute('data-id')
            const it = toolkitData.items.find((x) => x.id === id)
            if (it) it.deleted = true
            renderToolkit()
          }))
          toolkitEl.querySelectorAll('.cc-tk-restore').forEach((b) => b.addEventListener('click', () => {
            const id = b.getAttribute('data-id')
            const it = toolkitData.items.find((x) => x.id === id)
            if (it) { it.deleted = false; it.enabled = true }
            renderToolkit()
          }))
          toolkitEl.querySelectorAll('.cc-tk-approve').forEach((b) => b.addEventListener('click', () => {
            const id = b.getAttribute('data-id')
            const it = toolkitData.items.find((x) => x.id === id)
            if (it) { it.wish = false; it.enabled = true; it.origin = 'builtin' }
            renderToolkit()
          }))
          $('cc-tk-add').addEventListener('click', () => {
            const inp = $('cc-tk-new')
            const label = (inp && inp.value || '').trim()
            if (!label) { toast('先写个名字'); return }
            toolkitData.items.push({
              id: label, name: label, label, desc: '', enabled: true, deleted: false, origin: 'builtin', wish: false,
            })
            renderToolkit()
          })
          $('cc-tk-save').addEventListener('click', saveToolkitFromForm)
        }

        async function saveToolkitFromForm() {
          // 先收表单里的改动，再整份提交
          toolkitEl.querySelectorAll('.cc-tk-on').forEach((el) => {
            const it = toolkitData.items.find((x) => x.id === el.getAttribute('data-id'))
            if (it) it.enabled = Boolean(el.checked)
          })
          toolkitEl.querySelectorAll('.cc-tk-label').forEach((el) => {
            const it = toolkitData.items.find((x) => x.id === el.getAttribute('data-id'))
            if (it) it.label = (el.value || '').trim() || it.id
          })
          toolkitEl.querySelectorAll('.cc-tk-label-desc').forEach((el) => {
            const it = toolkitData.items.find((x) => x.id === el.getAttribute('data-id'))
            if (it) it.desc = el.value || ''
          })
          const btn = $('cc-tk-save')
          if (btn) { btn.disabled = true; btn.textContent = '存着…' }
          try {
            toolkitData = await api.saveToolkit({ items: toolkitData.items })
            renderToolkit()
            toast('工具柜已保存，她屋里那页也更新了')
          } catch (error) {
            toast('没存上：' + (error && error.message ? error.message : '未知错误'))
          } finally {
            const b = $('cc-tk-save')
            if (b) { b.disabled = false; b.textContent = '保存' }
          }
        }

        async function loadPersona() {
          personaEl.innerHTML = '<div class="cc-hint">读她的性格…</div>'
          try {
            const data = await api.getPersona()
            persona = (data && data.persona) || null
            presets = (data && data.presets) || {}
            traitsMeta = (data && data.traits) || []
            psPending = false
            renderPersona()
          } catch (error) {
            personaEl.innerHTML = '<div class="cc-hint"><b>接不上性格</b><span class="cc-mono">'
              + esc(error && error.message ? error.message : '读不出来') + '</span>'
              + '<button class="cc-retry" type="button" id="cc-ps-retry">再试一次</button></div>'
          }
        }

        function renderPersona() {
          if (!persona) return
          const t = persona.traits || {}
          const gap = gapFor(t.clinginess)
          const pf = persona.proactive || {}
          const lockedGap = pf.manualGap === true
          // 面板这个数就是真相源：不管 manualGap 开没开，都显示它、都生效。
          const shownGap = Number(pf.maxGapHours) || gap
          const presetKeys = Object.keys(presets || {})
          const onKey = persona.preset || 'custom'
          const side = ['<div class="cc-ps-lab">预设</div>']
            .concat('<button class="cc-ps-item' + (onKey === 'custom' ? ' on' : '') + '" type="button" data-preset="custom">'
              + '<b>自定义</b><i>现在这一套</i></button>')
            .concat(presetKeys.map((key) => {
              const item = presets[key] || {}
              return '<button class="cc-ps-item' + (onKey === key ? ' on' : '') + '" type="button" data-preset="'
                + esc(key) + '"><b>' + esc(item.name || key) + '</b><i>' + esc(item.note || '') + '</i></button>'
            }))
            .join('')

          const sliders = (traitsMeta.length ? traitsMeta : []).map((meta) => {
            const value = Number(t[meta.key] || 0)
            return '<label class="cc-trait"><span class="cc-trait-h"><b>' + esc(meta.name) + '</b>'
              + '<span>' + esc(meta.hint || '') + '</span>'
              + '<em id="cc-v-' + esc(meta.key) + '">' + value + '</em></span>'
              + '<input type="range" min="0" max="100" step="1" value="' + value + '" data-k="' + esc(meta.key) + '"></label>'
          }).join('')

          personaEl.innerHTML = '<div class="cc-ps-side">' + side + '</div>'
            + '<div class="cc-ps-main">'
            + '<p class="cc-ps-note">改完自动存 · <b>新会话生效，当前会话不变</b></p>'
            + sliders
            + '<div class="cc-ps-gap" id="cc-gap">粘人 <b>' + Number(t.clinginess || 0) + '</b> —— 最多 '
            + shownGap + ' 小时不找你' + (lockedGap ? '（已锁定）' : '') + '</div>'
            + '<div class="cc-ps-live" id="cc-ps-live">'
            + '<div class="cc-ps-live-h"><b>主动开口</b><span id="cc-ps-live-state">'
            + (pf.enabled ? '已开启 · 到点她会自己找你' : '关着 · 她不会主动找你')
            + '</span></div>'
            + '<div class="cc-ps-live-row">'
            + '<label>最多几小时不找你 <input type="number" id="cc-ps-gap" min="1" max="72" step="1" value="'
            + shownGap + '"></label>'
            + '<label>一天最多几次 <input type="number" id="cc-ps-perday" min="0" max="24" step="1" value="'
            + (Number(pf.maxPerDay || 4) || 4) + '"></label>'
            + '</div>'
            + '<div class="cc-ps-live-row">'
            + '<label>开口窗口 · 最早 <input type="number" id="cc-ps-roll-min" min="1" max="99" step="1" value="'
            + (Number(pf.rollMinPct) || 10) + '">% 上限</label>'
            + '<label>最晚 <input type="number" id="cc-ps-roll-max" min="2" max="100" step="1" value="'
            + (Number(pf.rollMaxPct) || 50) + '">% 上限</label>'
            + '</div>'
            + '<div class="cc-hint" id="cc-ps-gap-note">'
            + '这是「最多多久不理你」，不是「每隔多久找你」：她会在这段时间内随机挑个时刻来找你，不会卡整点，也不会冷落你超过这个数。'
            + '下面的窗口决定挑在哪一段——默认 10%~50%，1 小时上限就是 6~30 分钟；忙的时候照样不打扰。'
            + '</div>'
            + '<label class="cc-ps-live-on"><input type="checkbox" id="cc-ps-gap-manual"'
            + (lockedGap ? ' checked' : '') + '> 锁定这个数（拖粘人时不再跟着变）</label>'
            + '<label class="cc-ps-live-on"><input type="checkbox" id="cc-ps-proactive"'
            + (pf.enabled ? ' checked' : '') + '> 让她到点主动开口</label>'
            + '</div>'
            + '<div class="cc-hint">B站不自动推——刷不刷、刷到什么由她自己定，记下的话只留着日后想起时用。</div>'
            + '<label class="cc-field"><span>口头禅（一行一句）</span>'
            + '<textarea id="cc-ps-phrases" rows="4" spellcheck="false">'
            + esc((persona.catchphrases || []).join('\n')) + '</textarea></label>'
            + '<label class="cc-field"><span>人设（markdown，空着就只用上面的刻度）</span>'
            + '<textarea id="cc-ps-body" rows="10" spellcheck="false">' + esc(persona.body || '') + '</textarea></label>'
            + '<div class="cc-ps-foot">'
            + '<button class="cc-a pri" type="button" id="cc-ps-save">存下来</button>'
            + '<span class="tip" id="cc-ps-tip">' + (psPending ? '<b>预设只填了表单，还没存</b>' : '滑块和文本改完就存') + '</span>'
            + '</div></div>'
        }

        function collectPersona() {
          const t = {}
          for (const input of personaEl.querySelectorAll('input[type=range]')) {
            t[input.getAttribute('data-k')] = Number(input.value)
          }
          const phrases = (personaEl.querySelector('#cc-ps-phrases') || {}).value || ''
          const body = (personaEl.querySelector('#cc-ps-body') || {}).value || ''
          const current = persona || {}
          const liveOn = (personaEl.querySelector('#cc-ps-proactive') || {}).checked === true
          const manualGap = (personaEl.querySelector('#cc-ps-gap-manual') || {}).checked === true
          const gapIn = Number((personaEl.querySelector('#cc-ps-gap') || {}).value)
          const perDayIn = Number((personaEl.querySelector('#cc-ps-perday') || {}).value)
          const rollMinIn = Number((personaEl.querySelector('#cc-ps-roll-min') || {}).value)
          const rollMaxIn = Number((personaEl.querySelector('#cc-ps-roll-max') || {}).value)
          // 安静时段归「作息」页管，这里只保留原值，别把那边设的时间冲掉。
          const quietSpans = (current.proactive && current.proactive.quietHours) || ['23:10-08:00']
          const traitGap = gapFor(t.clinginess != null ? t.clinginess : (current.traits || {}).clinginess)
          // 用户填的数就是上限真相源；没填/填错才回退按粘人算。
          const gapValue = Number.isFinite(gapIn) && gapIn > 0 ? Math.min(72, gapIn) : traitGap
          // 窗口比例：收在 1~100%，最晚至少比最早晚 1%，否则回退默认。
          const rollLo = Number.isFinite(rollMinIn) && rollMinIn >= 1 && rollMinIn <= 99
            ? Math.round(rollMinIn) : 10
          let rollHi = Number.isFinite(rollMaxIn) && rollMaxIn >= 2 && rollMaxIn <= 100
            ? Math.round(rollMaxIn) : 50
          if (rollHi <= rollLo) rollHi = Math.min(100, rollLo + 1)
          return {
            preset: current.preset || 'custom',
            selfRef: current.selfRef,
            callUser: current.callUser,
            traits: Object.assign({}, current.traits, t),
            proactive: {
              enabled: liveOn,
              manualGap,
              maxGapHours: gapValue,
              quietHours: quietSpans,
              maxPerDay: Number.isFinite(perDayIn) && perDayIn >= 0 ? Math.min(24, perDayIn) : 4,
              rollMinPct: rollLo,
              rollMaxPct: rollHi,
              // biliShare 已废弃：B站不再自动推，面板不再有这个开关。
            },
            catchphrases: phrases.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 8),
            body,
          }
        }

        /** 自动存：滑块停下 400ms、文本停 800ms 就发一次，不弹「已保存」。 */
        function savePersonaSoon(delay) {
          clearTimeout(psTimer)
          psTimer = setTimeout(async () => {
            if (!persona || psBusy) return
            psBusy = true
            try {
              const next = collectPersona()
              const saved = await api.savePersona(next)
              persona = (saved && saved.persona) || Object.assign({}, persona, next)
              // 不重绘表单：重绘会把正在拖的滑块/光标弄丢
              const gapEl = personaEl.querySelector('#cc-gap')
              if (gapEl) {
                const p = persona.proactive || {}
                const g = Number(p.maxGapHours) || gapFor(persona.traits.clinginess)
                gapEl.innerHTML = '粘人 <b>' + Number(persona.traits.clinginess || 0) + '</b> —— 最多 '
                  + g + ' 小时不找你' + (p.manualGap === true ? '（已锁定）' : '')
              }
              const tip = personaEl.querySelector('#cc-ps-tip')
              if (tip) tip.textContent = '存好了 · 新会话生效'
              psPending = false
            } catch (error) {
              toast(error && error.message ? error.message : '性格没存上', true)
            } finally {
              psBusy = false
            }
          }, delay == null ? 500 : delay)
        }

        personaEl.addEventListener('input', (event) => {
          const el = event.target
          if (!el) return
          if (el.type === 'range') {
            const key = el.getAttribute('data-k')
            const label = personaEl.querySelector('#cc-v-' + key)
            if (label) label.textContent = el.value
            if (key === 'clinginess') {
              const g = gapFor(el.value)
              const locked = (personaEl.querySelector('#cc-ps-gap-manual') || {}).checked === true
              const gapInput = personaEl.querySelector('#cc-ps-gap')
              if (gapInput && !locked) gapInput.value = g
              const gapEl = personaEl.querySelector('#cc-gap')
              if (gapEl) gapEl.innerHTML = '粘人 <b>' + Number(el.value) + '</b> —— 最多 '
                + ((gapInput || {}).value || g) + ' 小时不找你' + (locked ? '（已锁定）' : '')
            }
            savePersonaSoon(400)
            return
          }
          if (el.id === 'cc-ps-phrases' || el.id === 'cc-ps-body') savePersonaSoon(800)
          if (el.id === 'cc-ps-gap-manual') {
            const clingEl = personaEl.querySelector('input[data-k=clinginess]')
            const g = gapFor(clingEl ? clingEl.value : 0)
            const gapInput = personaEl.querySelector('#cc-ps-gap')
            // 锁定=拖粘人时不跟着变；不锁定=拖粘人时同步。输入框本身始终可编辑。
            if (gapInput && !el.checked) gapInput.value = g
            const gapEl = personaEl.querySelector('#cc-gap')
            if (gapEl) gapEl.innerHTML = '粘人 <b>' + Number(clingEl ? clingEl.value : 0) + '</b> —— 最多 '
              + ((gapInput || {}).value || g) + ' 小时不找你' + (el.checked ? '（已锁定）' : '')
            savePersonaSoon(0)
            return
          }
          if (el.id === 'cc-ps-gap' || el.id === 'cc-ps-perday'
            || el.id === 'cc-ps-roll-min' || el.id === 'cc-ps-roll-max') {
            if (el.id === 'cc-ps-gap') {
              const clingEl = personaEl.querySelector('input[data-k=clinginess]')
              const gapEl = personaEl.querySelector('#cc-gap')
              if (gapEl) gapEl.innerHTML = '粘人 <b>' + Number(clingEl ? clingEl.value : 0) + '</b> —— 最多 '
                + el.value + ' 小时不找你'
            }
            savePersonaSoon(800)
            return
          }
          if (el.id === 'cc-ps-proactive') {
            const st = personaEl.querySelector('#cc-ps-live-state')
            if (st) st.textContent = el.checked ? '已开启 · 到点她会自己找你' : '关着 · 她不会主动找你'
            savePersonaSoon(0)
          }
        })

        personaEl.addEventListener('click', (event) => {
          const el = event.target
          if (el && el.id === 'cc-ps-retry') { loadPersona(); return }
          if (el && el.id === 'cc-ps-save') {
            // 预设套用走这里：只填了表单，用户点一下才落盘
            clearTimeout(psTimer)
            savePersonaSoon(0)
            return
          }
          const hit = el && el.closest ? el.closest('.cc-ps-item') : null
          if (!hit) return
          const key = hit.getAttribute('data-preset')
          if (key === 'custom') {
            // 「自定义」只是把当前存着的那份填回来，等于撤销没存的改动
            if (persona) renderPersona()
            return
          }
          const preset = presets[key]
          if (!preset) return
          // 只填表单，不存：套错一下不至于把她性格改了
          const t = preset.traits || {}
          for (const input of personaEl.querySelectorAll('input[type=range]')) {
            const k = input.getAttribute('data-k')
            if (t[k] != null) {
              input.value = t[k]
              const label = personaEl.querySelector('#cc-v-' + k)
              if (label) label.textContent = t[k]
            }
          }
          const phrases = personaEl.querySelector('#cc-ps-phrases')
          if (phrases) phrases.value = (preset.catchphrases || []).join('\n')
          const body = personaEl.querySelector('#cc-ps-body')
          if (body) body.value = preset.body || ''
          persona = Object.assign({}, persona, { preset: key, traits: Object.assign({}, persona.traits, t) })
          for (const item of personaEl.querySelectorAll('.cc-ps-item')) {
            item.className = 'cc-ps-item' + (item.getAttribute('data-preset') === key ? ' on' : '')
          }
          const gapEl = personaEl.querySelector('#cc-gap')
          const gForPreset = gapFor(t.clinginess)
          if (gapEl) {
            gapEl.innerHTML = '粘人 <b>' + Number(t.clinginess || 0) + '</b> —— 最多 '
              + gForPreset + ' 小时不找你'
          }
          const gapInput = personaEl.querySelector('#cc-ps-gap')
          if (gapInput && !(personaEl.querySelector('#cc-ps-gap-manual') || {}).checked) gapInput.value = gForPreset
          psPending = true
          const tip = personaEl.querySelector('#cc-ps-tip')
          if (tip) tip.innerHTML = '<b>预设只填了表单，点「存下来」才生效</b>'
        })

        /* ---- 数据 */
        async function load(force) {
          state = 'loading'
          renderAll()
          refreshEl.classList.add('spin')
          try {
            const data = await api.loadAll(force)
            items = data.items
            types = data.types && data.types.length ? data.types : types
            if (!items.some((x) => x.name === current)) {
              current = items.length ? items[0].name : ''
            }
            state = 'ready'
            lastError = null
          } catch (error) {
            state = 'error'
            lastError = error || null
            items = []
            current = ''
          } finally {
            refreshEl.classList.remove('spin')
            renderAll()
            if (state === 'ready' && current) ensureBody(current)
          }
        }

        /** 正文按需取：列表里只有摘要。取回来顺手把 meta（refs 之类）也存下。 */
        async function ensureBody(name) {
          const item = items.filter((x) => x.name === name)[0]
          if (!item || item.body != null || item.failed) return item
          try {
            const one = await api.readOne(name)
            if (one && one.ok) {
              item.body = typeof one.body === 'string' ? one.body : ''
              item.meta = one.meta || null
              if (one.item) {
                if (one.item.type) item.type = one.item.type
                if (one.item.date) item.date = api.dayOf(one.item)
                item.hasHead = Boolean(one.item.hasHead)
                item.size = one.item.size || item.size
              }
            } else {
              item.failed = true
            }
          } catch (error) {
            item.failed = true
            if (error && (error.status === 404 || error.status === 403)) item.failed = true
          }
          return item
        }

        /* ---- 交互 */
        function pick(name) {
          if (editing) {
            toast('先把这一段存了或取消')
            return
          }
          current = name
          askDelete = false
          listScroll = listEl.scrollTop
          renderList()
          renderDoc()
          listEl.scrollTop = listScroll
          ensureBody(name).then(() => {
            if (current === name && !editing) renderDoc()
          })
        }

        function startEdit() {
          const item = items.filter((x) => x.name === current)[0]
          if (!item) return
          askDelete = false
          ensureBody(current).then(() => {
            editing = {
              name: item.name,
              body: item.body || '',
              head: {
                type: item.hasHead ? item.type : '',
                date: item.date || today(),
                weight: item.weight || '',
                refs: (item.meta && item.meta.refs) || '',
              },
              isNew: false,
              dirty: false,
            }
            renderDoc()
          })
        }

        async function startNew() {
          if (editing && editing.dirty && !(await askYesNo('还有没保存的字，确定丢掉？'))) return
          askDelete = false
          current = ''
          editing = {
            name: '',
            body: '',
            head: { type: '别的', date: today(), refs: '' },
            isNew: true,
            dirty: false,
          }
          renderList()
          renderDoc()
        }

        function collectHead() {
          const e = editing
          const typeEl2 = mainEl.querySelector('#cc-e-type')
          const dateEl2 = mainEl.querySelector('#cc-e-date')
          const refsEl2 = mainEl.querySelector('#cc-e-refs')
          const weightEl2 = mainEl.querySelector('#cc-e-weight')
          const nameEl2 = mainEl.querySelector('#cc-e-name')
          const ta = mainEl.querySelector('#cc-ed')
          if (ta) e.body = ta.value
          if (nameEl2) e.name = nameEl2.value
          e.head = {
            type: typeEl2 ? typeEl2.value : e.head.type,
            date: dateEl2 ? dateEl2.value : e.head.date,
            weight: weightEl2 ? weightEl2.value : e.head.weight,
            refs: refsEl2 ? refsEl2.value : e.head.refs,
          }
          return e
        }

        async function commit() {
          if (!editing || busy) return
          const e = collectHead()
          if (e.isNew) {
            let name = String(e.name || '').trim().replace(/\\/g, '/')
            if (!name) { toast('得有个名字', true); return }
            if (!/\.md$/i.test(name)) name += '.md'
            e.name = name
          }
          busy = true
          const btn1 = mainEl.querySelector('#cc-save')
          const btn2 = mainEl.querySelector('#cc-save2')
          if (btn1) { btn1.disabled = true; btn1.textContent = '存…' }
          if (btn2) { btn2.disabled = true; btn2.textContent = '存…' }
          try {
            const head = {
              type: e.head.type || '',
              date: e.head.date || '',
              weight: e.head.weight || '',
              refs: e.head.refs || '',
            }
            if (e.isNew) {
              await api.create(e.name, e.body, head)
              toast('建好了：' + e.name)
            } else {
              await api.save(e.name, e.body, head)
              toast('存好了 · 旧版留在 .versions/')
            }
            const name = e.name
            editing = null
            await load(true)
            if (items.some((x) => x.name === name)) {
              current = name
              renderList()
              renderDoc()
              await ensureBody(name)
              renderDoc()
            }
          } catch (error) {
            toast(error && error.message ? error.message : '没存上', true)
            if (btn1) { btn1.disabled = false; btn1.textContent = e.isNew ? '建这一篇' : '保存' }
            if (btn2) { btn2.disabled = false; btn2.textContent = e.isNew ? '建这一篇' : '保存' }
          } finally {
            busy = false
          }
        }

        async function markHead(type) {
          const item = items.filter((x) => x.name === current)[0]
          if (!item || busy) return
          busy = true
          try {
            await api.setHead(item.name, { type: type || '别的', date: item.date || today() })
            item.hasHead = true
            item.type = type || '别的'
            askDelete = false
            toast('补上了：' + (type || '别的'))
            renderAll()
          } catch (error) {
            toast(error && error.message ? error.message : '没补上', true)
          } finally {
            busy = false
          }
        }

        async function doDelete() {
          const item = items.filter((x) => x.name === current)[0]
          if (!item || busy) return
          busy = true
          try {
            const done = await api.remove(item.name)
            askDelete = false
            toast('移进 .trash 了：' + (done.trashed || item.name))
            editing = null
            await load(true)
          } catch (error) {
            toast(error && error.message ? error.message : '没删掉', true)
          } finally {
            busy = false
          }
        }

        /* ---- 日记页（只读）：按天倒序，点开看全文 ---- */

        let diaryItems = null
        let diaryCurrent = ''
        let diaryBody = ''
        let diaryBusy = false

        async function loadDiary(force) {
          if (diaryItems && !force) { renderDiary(); return }
          diaryEl.innerHTML = '<div class="cc-dl"></div><div class="cc-dm">'
            + '<div class="cc-hint">翻她的日记…</div></div>'
          try {
            const data = await api.listDiary()
            diaryItems = (data && data.items) || []
            if (!diaryItems.some((x) => x.name === diaryCurrent)) {
              diaryCurrent = diaryItems.length ? diaryItems[0].name : ''
            }
            diaryBody = ''
            renderDiary()
            if (diaryCurrent) loadDiaryOne(diaryCurrent)
          } catch (error) {
            diaryItems = null
            diaryEl.innerHTML = '<div class="cc-dl"></div><div class="cc-dm">'
              + hint('翻不开日记', (error && error.message) || '', true) + '</div>'
          }
        }

        async function loadDiaryOne(name) {
          if (diaryBusy) return
          diaryBusy = true
          diaryBody = ''
          try {
            const one = await api.readDiary(name)
            if (diaryCurrent !== name) return
            diaryBody = typeof one.body === 'string' ? one.body : ''
            renderDiary()
          } catch (error) {
            if (diaryCurrent === name) {
              diaryBody = ''
              const dm = diaryEl.querySelector('.cc-dm')
              if (dm) dm.innerHTML = hint('这一篇读不出来', (error && error.message) || '')
            }
          } finally {
            diaryBusy = false
          }
        }

        function renderDiary() {
          if (!diaryItems) return
          if (!diaryItems.length) {
            diaryEl.innerHTML = '<div class="cc-dl"></div><div class="cc-dm">'
              + hint('她还没写过日记', '日记是她的，一天一篇；写过就会出现在这儿') + '</div>'
            return
          }
          const list = ['<div class="cc-dl-lab">日记</div>']
            .concat(diaryItems.map((it) => '<button class="cc-dl-it'
              + (it.name === diaryCurrent ? ' on' : '') + '" type="button" data-f="' + esc(it.name) + '">'
              + '<b>' + esc(it.date || '—') + '</b>'
              + '<i>' + esc(it.title || it.excerpt || '（没写字）') + '</i></button>'))
            .join('')
          const one = diaryItems.filter((x) => x.name === diaryCurrent)[0]
          let main = ''
          if (!one) {
            main = hint('挑一篇', '左边按天排，点开就是全文')
          } else if (diaryBody) {
            const bits = [esc(one.date || ''), esc((one.chars || 0) + ' 字')]
            if (one.where === 'diary') bits.push('世界根上那份')
            main = '<div class="cc-dm-h"><h2>' + esc(one.title || one.date) + '</h2></div>'
              + '<div class="cc-dm-m">' + bits.join('<i>/</i>') + '</div><pre></pre>'
          } else {
            main = hint('读…', '')
          }
          diaryEl.innerHTML = '<div class="cc-dl">' + list + '</div><div class="cc-dm">' + main + '</div>'
          const pre = diaryEl.querySelector('.cc-dm pre')
          if (pre) pre.textContent = diaryBody
          diaryEl.querySelector('.cc-dm').scrollTop = 0
        }

        diaryEl.addEventListener('click', (event) => {
          const el = event.target
          if (el && el.id === 'cc-retry') { loadDiary(true); return }
          const hit = el && el.closest ? el.closest('.cc-dl-it') : null
          if (!hit) return
          const name = hit.getAttribute('data-f')
          if (!name || name === diaryCurrent) return
          diaryCurrent = name
          renderDiary()
          loadDiaryOne(name)
        })

        /* ---- 心情页（只读）：11 档画成一行小条 ---- */

        let moodData = null

        async function loadMood(force) {
          if (moodData && !force) { renderMood(); return }
          moodEl.innerHTML = '<div class="cc-hint">看看她现在什么心情…</div>'
          try {
            moodData = await api.getMood()
            renderMood()
          } catch (error) {
            moodData = null
            moodEl.innerHTML = hint('读不到心情', (error && error.message) || '', true)
          }
        }

        function renderMood() {
          if (!moodData) return
          if (moodData.empty) {
            moodEl.innerHTML = '<div class="cc-m-wrap"><div class="cc-hint"><b>还没记过心情</b>'
              + '<span class="cc-mono">她往 mood.md 里写一行「开心 7」，这儿就有一条</span></div></div>'
            return
          }
          const cols = moodData.moods.map((m) => {
            const filled = Number(m.value) > 0
            const height = filled ? Math.max(3, Math.round((Number(m.value) / 10) * 100)) + '%' : '2px'
            return '<div class="cc-m-col' + (filled ? '' : ' zero') + '" title="' + esc(m.name + ' ' + m.value) + '">'
              + '<span class="cc-m-v">' + esc(m.value) + '</span>'
              + '<div class="cc-m-bar' + (filled ? '' : ' zero') + '" style="height:' + height + '"></div>'
              + '<span class="cc-m-n">' + esc(m.name) + '</span></div>'
          }).join('')
          const live = moodData.moods.filter((m) => Number(m.value) > 0).sort((a, b) => b.value - a.value)
          let when = ''
          if (moodData.updatedAt) {
            try {
              when = new Date(moodData.updatedAt).toLocaleString('zh-CN', { hour12: false })
            } catch {
              when = ''
            }
          }
          moodEl.innerHTML = '<div class="cc-m-wrap">'
            + '<div class="cc-m-top"><b>此刻的心情</b><span>她自己写的，一行一档；没写的档就是 0。</span></div>'
            + '<div class="cc-m-bars">' + cols + '</div>'
            + '<div class="cc-m-foot">' + (live.length
              ? '现在有数的：' + live.map((m) => esc(m.name) + ' ' + m.value).join(' · ')
              : (moodData.moods ? moodData.moods.length : 0) + ' 档都是 0')
            + (when ? ' · 上次动过 ' + esc(when) : '')
            + (moodData.source ? ' · ' + esc(moodData.source) : '')
            + '</div>'
            + (moodData.note ? '<p class="cc-m-note"><b>旁边写的小事</b>　' + esc(moodData.note) + '</p>' : '')
            + '<p class="cc-m-foot">这页只读。她改心情还是改 mood.md，刷新面板就看见了。</p>'
            + '</div>'
        }

        moodEl.addEventListener('click', (event) => {
          if (event.target && event.target.id === 'cc-retry') loadMood(true)
        })

        /* ---- 网络页：记忆网络（菌群） ---- */

        let netData = null
        let netBusy = false

        async function loadNet(force) {
          if (netData && !force) { renderNet(); return }
          if (netBusy) return
          netBusy = true
          netEl.innerHTML = '<div class="cc-n-canvas"><div class="cc-hint">理她的记忆…</div></div>'
          try {
            netData = await api.getGraph()
            renderNet()
          } catch (error) {
            netData = null
            netEl.innerHTML = '<div class="cc-n-canvas">'
              + hint('接不上记忆网络', (error && error.message) || '', true) + '</div>'
          } finally {
            netBusy = false
          }
        }

        function renderNet() {
          if (!netData) return
          const nodes = netData.nodes || []
          if (!nodes.length) {
            netEl.innerHTML = '<div class="cc-n-canvas"><div class="cc-hint"><b>本子还空着</b>'
              + '<span class="cc-mono">说过的话和写下的字，会自己贴成一张手账</span></div></div>'
            return
          }
          // 画之前先量一下容器：viewBox 直接用像素尺寸，缩放时字不会被拉扁。
          const probe = doc.createElement('div')
          probe.className = 'cc-n-canvas'
          netEl.innerHTML = ''
          netEl.appendChild(probe)
          const rect = probe.getBoundingClientRect()
          const W = Math.max(320, Math.round(rect.width) || 720)
          const H = Math.max(300, Math.round(rect.height) || 460)

          const out = graph.render(netData, W, H)
          const counts = {}
          for (const node of nodes) counts[node.type] = (counts[node.type] || 0) + 1
          const legend = out.types.map((type) => '<span><i style="background:'
            + (graph.COLORS[type] || graph.COLORS['别的']) + '"></i>' + esc(type)
            + ' <em style="font-style:normal;color:var(--cc-ink3)">' + (counts[type] || 0) + '</em></span>').join('')

          netEl.innerHTML = '<div class="cc-n-top"><div class="cc-n-leg">' + legend + '</div>'
            + '<div class="cc-n-hint">' + nodes.length + ' 张纸条 · ' + (netData.links || []).length + ' 根虚线'
            + (netData.hidden ? ' · 另有 ' + netData.hidden + ' 条未显示' : '') + '</div></div>'
            + '<div class="cc-n-canvas">' + out.svg + '<div class="cc-n-tip"></div></div>'
        }

        function netHover(id) {
          const canvas = netEl.querySelector('.cc-n-canvas')
          if (!canvas) return
          const tip = canvas.querySelector('.cc-n-tip')
          const groups = canvas.querySelectorAll('.cc-g-node')
          const strands = canvas.querySelectorAll('.cc-g-link')
          if (!id) {
            for (const g of groups) g.classList.remove('dim', 'hot')
            for (const l of strands) l.classList.remove('dim')
            if (tip) tip.classList.remove('on')
            return
          }
          const node = (netData.nodes || []).filter((n) => n.id === id)[0]
          if (!node) return
          const near = new Set([id])
          for (const l of strands) {
            const on = l.getAttribute('data-s') === id || l.getAttribute('data-t') === id
            if (on) {
              near.add(l.getAttribute('data-s'))
              near.add(l.getAttribute('data-t'))
            }
            l.classList.toggle('dim', !on)
          }
          for (const g of groups) {
            const key = g.getAttribute('data-id')
            g.classList.toggle('dim', key !== id && !near.has(key))
            g.classList.toggle('hot', key === id)
          }
          if (tip) {
            tip.innerHTML = '<b>' + esc(node.memory ? (node.topic || '记下来的') : node.label) + '</b>'
              + '<span>' + esc(node.type) + ' · ' + esc(node.date) + ' · ' + esc(node.chars) + ' 字</span>'
              + (node.memory
                ? '<em>' + esc(node.excerpt || '') + '</em>'
                : '<span>她翻过 ' + esc(node.seen) + ' 次'
                  + (node.ageDays ? ' · ' + esc(node.ageDays) + ' 天前' : ' · 今天写的') + '</span>')
            tip.classList.add('on')
          }
        }

        netEl.addEventListener('mouseover', (event) => {
          const g = event.target && event.target.closest ? event.target.closest('.cc-g-node') : null
          netHover(g ? g.getAttribute('data-id') : '')
        })
        netEl.addEventListener('mouseleave', () => netHover(''))
        netEl.addEventListener('click', (event) => {
          if (event.target && event.target.id === 'cc-retry') { loadNet(true); return }
          const g = event.target && event.target.closest ? event.target.closest('.cc-g-node') : null
          if (!g) return
          const id = g.getAttribute('data-id')
          if (!id) return
          const picked = (netData.nodes || []).filter((n) => n.id === id)[0]
          // 记忆是从原话里摘的，没有本子那一页；点开就把原话摊出来看。
          if (picked && picked.memory) {
            toast(picked.excerpt || picked.label)
            return
          }
          // 点一张纸条 = 去本子里翻那一篇（手账只负责「看见」，字还是在本子里读）
          setTab('notes')
          const go = async () => {
            if (!items.length) await load(false)
            if (items.some((x) => x.name === id)) pick(id)
            else toast('这一篇不在了')
          }
          go()
        })

        let netResize = null
        window.addEventListener('resize', () => {
          if (tab !== 'net' || !netData) return
          clearTimeout(netResize)
          netResize = setTimeout(() => renderNet(), 180)
        })

        /* ---- 重开页（第三个页签）：清点 / 勾选 / 挪走 / 放回 ---- */

        const SCOPE_PRESETS = {
          notes: ['notes', 'history'],
          memory: ['notes', 'things', 'history', 'archive', 'sessions', 'diary', 'memory', 'life'],
          all: ['notes', 'things', 'history', 'archive', 'sessions', 'diary', 'memory', 'life', 'persona', 'logs', 'settings'],
        }
        const LEVEL_WORD = { 1: '副本', 2: '痕迹', 3: '记忆' }

        let worldCache = null
        let multiCache = null
        let mPreset = 'penpal'
        let wChecked = null
        let wMode = 'archive'
        let wConfirm = null
        let wBusy = false
        let wResult = null

        const fmtSize = (n) => {
          const b = Number(n) || 0
          if (b < 1024) return b + ' B'
          if (b < 1024 * 1024) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB'
          return (b / (1024 * 1024)).toFixed(1) + ' MB'
        }

        const unitOf = (id, n) => (id === 'notes' ? n + ' 篇' : n + ' 个文件')

        function worldRows() {
          return (worldCache && worldCache.scopes) || []
        }

        function checkedIds() {
          const rows = worldRows()
          if (!wChecked) return rows.filter((r) => r.count > 0).map((r) => r.id)
          return rows.filter((r) => wChecked.has(r.id)).map((r) => r.id)
        }

        function worldSummary() {
          const rows = worldRows().filter((r) => checkedIds().indexOf(r.id) >= 0)
          const files = rows.reduce((sum, r) => sum + r.count, 0)
          const bytes = rows.reduce((sum, r) => sum + r.bytes, 0)
          return { rows, files, bytes }
        }

        /* ---------- 多世界：名单 / 预设 / 送信 / 公共区 ---------- */
        function renderMulti() {
          const v = multiCache || {}
          const worlds = v.worlds || []
          const presets = v.presets || []
          const stages = v.stages || []
          const inbox = (v.letters && v.letters.inbox) || []
          const sent = (v.letters && v.letters.sent) || []
          const pub = v.public || []
          const presetName = (id) => id === 'self' ? '现在这个她' : ((presets.find((p) => p.id === id) || {}).name || '另一个她')

          const worldCards = worlds.map((x) => {
            const isSelf = x.id === 'default'
            const opts = stages.map((s) => `<option value="${esc(s)}"${s === x.relation ? ' selected' : ''}>${esc(s)}</option>`).join('')
            return `<div class="cc-m-item${x.active ? ' on' : ''}">
              <div class="cc-m-name">${esc(x.name)}<small>${esc(x.id)}</small></div>
              <div class="cc-m-rel">${isSelf ? '就是现在这个她' : `关系：${esc(x.relation)}　·　${esc(presetName(x.preset))}`}</div>
              ${x.unread ? `<div class="cc-m-unread">✉ ${x.unread} 封没拆的信 · 她下次醒来会看到</div>` : ''}
              <div class="cc-m-btns">
                ${x.active ? '<span class="cc-m-rel">现在在线</span>' : `<button type="button" data-mact="switch" data-id="${esc(x.id)}">切过去</button>`}
                <button type="button" data-mact="view" data-id="${esc(x.id)}">看她房间</button>
                ${isSelf ? '' : `<select class="cc-m-input" data-mrel="${esc(x.id)}" style="width:auto;min-width:84px">${opts}</select>
                <button type="button" data-mact="rel" data-id="${esc(x.id)}">改关系</button>
                <button type="button" data-mact="remove" data-id="${esc(x.id)}">移除</button>`}
              </div>
            </div>`
          }).join('') || '<span class="cc-m-rel">还没有别人。</span>'

          const chips = presets.map((p) => `<button type="button" class="${p.id === mPreset ? 'on' : ''}" data-mact="preset" data-id="${esc(p.id)}" title="${esc(p.tagline || '')}">${esc(p.name)}</button>`).join('')
          const targets = worlds.filter((x) => !x.active).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')
          const inboxHtml = inbox.length ? inbox.map((l) => `<div class="cc-m-letter"><b>${esc(l.from)}</b>　${esc(String(l.at || '').slice(5, 16).replace('T', ' '))}<br>${esc(l.text)}</div>`).join('') : '<span class="cc-m-rel">信箱空着。</span>'
          const sentHtml = sent.length ? sent.map((l) => `<div class="cc-m-letter"><b>给 ${esc(l.to)}</b>　${esc(String(l.at || '').slice(5, 16).replace('T', ' '))}<br>${esc(l.text)}</div>`).join('') : '<span class="cc-m-rel">还没写过。</span>'
          const pubHtml = pub.length ? pub.map((l) => `<div>${esc(l)}</div>`).join('') : '<span class="cc-m-rel">留言板还空着。</span>'

          multiEl.innerHTML = `<div class="cc-m-wrap">
            <div class="cc-m-top"><b>另一个她</b><span>每个她有自己的房间和日子。这一层只放写给彼此的信和留给大家的话；她们不翻对方的日记。</span></div>
            <div class="cc-m-grid">
              <section class="cc-m-card"><h4>现在住着谁</h4><div class="cc-m-list">${worldCards}</div></section>
              <section class="cc-m-card"><h4>加一个人</h4>
                <p>先在几套关系形象里挑一个，再给她起个名字（不填就用预设的名字）。</p>
                <div class="cc-m-presets">${chips}</div>
                <input class="cc-m-input" id="cc-m-name" placeholder="她的名字，可不填" maxlength="40">
                <div class="cc-m-btns" style="margin-top:10px"><button type="button" class="cc-m-go" data-mact="add">加进来</button></div>
              </section>
              <section class="cc-m-card"><h4>信箱</h4>
                <p>没拆的信</p>${inboxHtml}
                <div class="cc-m-btns"><button type="button" data-mact="read">都拆开</button></div>
                <p style="margin-top:14px">最近送出去的</p>${sentHtml}
                <div class="cc-m-row"><select class="cc-m-input" id="cc-m-to">${targets}</select></div>
                <textarea class="cc-m-text" id="cc-m-letter-text" placeholder="写一句，她下次醒来就能看到…"></textarea>
                <div class="cc-m-btns"><button type="button" class="cc-m-go" data-mact="send">送信</button></div>
              </section>
              <section class="cc-m-card"><h4>公共区</h4>
                <p>一楼的留言板，所有人都能看见。最近几句：</p>
                <div class="cc-m-note">${pubHtml}</div>
                <textarea class="cc-m-text" id="cc-m-public-text" placeholder="留一句给大家…" style="margin-top:10px"></textarea>
                <div class="cc-m-btns"><button type="button" class="cc-m-go" data-mact="public">留一句</button></div>
              </section>
            </div>
          </div>`
        }

        multiEl.addEventListener('click', async (e) => {
          const btn = e.target && e.target.closest ? e.target.closest('[data-mact]') : null
          if (!btn) return
          const act = btn.getAttribute('data-mact')
          const id = btn.getAttribute('data-id') || ''
          try {
            if (act === 'preset') { mPreset = id; renderMulti(); return }
            if (act === 'retry') { multiCache = null; await loadMulti(true); return }
            if (act === 'switch') {
              const word = await askWord('切过去之后要重启 DSH 才会生效。\n把「切过去」三个字打进来确认：', '切过去')
              if (word !== '切过去') return
              await api.multiAction('switch', { id, word })
              toast('切过去了。重启 DSH 后她的提示词也跟着换。')
              multiCache = null; await loadMulti(true); return
            }
            if (act === 'view') {
              // 打开她的独立面板页：一个自己的网址，只显示她那份房间，能改她自己的东西。
              if (id === 'default') {
                await api.setViewWorld('')
                toast('回到现在这个她的房间。')
                setTab('notes'); await load(true)
                return
              }
              const base = api.base() || ''
              // api.base() 形如 /dsh-chenchen/room-view（可能带 /w/ 前缀），取到 room-view 根。
              // DSH 里 location.origin 可能是 file:// 或 null，拼绝对地址 iframe 会加载失败
              // （整块发黑）；用相对路径，让浏览器按当前宿主同源解析，跟面板 API 一样。
              const rootMatch = /(.*\/dsh-chenchen\/room-view)/u.exec(base)
              const root = rootMatch ? rootMatch[1] : '/dsh-chenchen/room-view'
              const rel = root + '/p/' + encodeURIComponent(id)
              // DSH 的 Electron 宿主会拦 window.open（点了没反应）。改成面板内嵌覆盖层，
              // z-index 压过遮罩（2147483100），里面 iframe 加载她的独立页。
              const old = document.getElementById('cc-solo-overlay')
              if (old && old.remove) old.remove()
              const ov = document.createElement('div')
              ov.id = 'cc-solo-overlay'
              ov.style.cssText = 'position:fixed;inset:0;z-index:2147483200;background:#0d1016;display:flex;flex-direction:column'
              const bar = document.createElement('div')
              bar.style.cssText = 'height:52px;flex:0 0 52px;display:flex;align-items:center;gap:14px;padding:0 16px;border-bottom:1px solid #26304a;color:#e8eefa;font:14px -apple-system,"Segoe UI","Microsoft YaHei",sans-serif'
              // 返回按钮放最左边、加大，别被窗口右上角的最小化/最大化/× 挤掉。
              const backBtn = document.createElement('button')
              backBtn.type = 'button'; backBtn.textContent = '← 返回'
              backBtn.style.cssText = 'background:#2b3a5e;color:#fff;border:1px solid #4a6096;border-radius:9px;padding:8px 18px;cursor:pointer;font-size:14px;font-weight:600'
              const closeSolo = () => { if (ov.remove) ov.remove(); document.removeEventListener('keydown', onSoloKey) }
              backBtn.addEventListener('click', closeSolo)
              const onSoloKey = (e) => { if (e && e.key === 'Escape') closeSolo() }
              document.addEventListener('keydown', onSoloKey)
              const ttl = document.createElement('b')
              ttl.textContent = '看她的房间 · 可改这里的本子和人设'
              const openLink = document.createElement('a')
              openLink.href = rel; openLink.target = '_blank'; openLink.rel = 'noopener'
              openLink.textContent = '在新窗口打开'
              openLink.style.cssText = 'color:#8fb8ff;font-size:12px;text-decoration:none;margin-left:auto'
              bar.append(backBtn, ttl, openLink)
              const frame = document.createElement('iframe')
              frame.src = rel
              frame.title = '她的房间'
              frame.style.cssText = 'flex:1;width:100%;border:0;background:#0d1016'
              ov.append(bar, frame)
              document.body.appendChild(ov)
              return
            }
            if (act === 'remove') {
              const word = await askWord('只是从名单拿掉，她的目录还在。\n把「移除」两个字打进来确认：', '移除')
              if (word !== '移除') return
              await api.multiAction('remove', { id, word })
              toast('从名单拿掉了，她的目录还在。')
              multiCache = null; await loadMulti(true); return
            }
            if (act === 'rel') {
              const sel = multiEl.querySelector(`[data-mrel="${id}"]`)
              if (!sel) return
              await api.multiAction('relation', { other: id, stage: sel.value })
              toast('关系记下了。')
              multiCache = null; await loadMulti(true); return
            }
            if (act === 'add') {
              const name = ($('cc-m-name') || {}).value || ''
              await api.multiAction('create', { name: name.trim(), preset: mPreset })
              toast('加好了，她已经写了第一封信。')
              multiCache = null; await loadMulti(true); return
            }
            if (act === 'send') {
              const to = ($('cc-m-to') || {}).value || ''
              const text = ($('cc-m-letter-text') || {}).value || ''
              if (!to) return toast('先选一个收信的人。', true)
              const got = await api.multiAction('letter', { to, text })
              toast(got && got.text ? got.text : '信送出去了。')
              multiCache = null; await loadMulti(true); return
            }
            if (act === 'read') {
              const got = await api.multiAction('read', {})
              toast(got && got.text ? got.text.slice(0, 80) : '拆开了。')
              multiCache = null; await loadMulti(true); return
            }
            if (act === 'public') {
              const text = ($('cc-m-public-text') || {}).value || ''
              await api.multiAction('public', { text })
              toast('留在公共区了。')
              multiCache = null; await loadMulti(true); return
            }
          } catch (error) {
            toast((error && error.message) || String(error), true)
          }
        })

        async function loadMulti(force) {
          if (multiCache && !force) { renderMulti(); return }
          multiEl.innerHTML = '<div class="cc-hint">数一数还有谁在…</div>'
          try {
            multiCache = await api.getMulti()
            renderMulti()
          } catch (error) {
            multiCache = null
            multiEl.innerHTML = '<div class="cc-hint"><b>接不上这一层</b><span class="cc-mono">'
              + esc(error && error.message ? error.message : '读不出来') + '</span>'
              + '<button class="cc-retry" type="button" data-mact="retry">再试一次</button></div>'
          }
        }

        async function loadWorld(force) {
          if (worldCache && !force) { renderWorld(); return }
          worldEl.innerHTML = '<div class="cc-hint">数一数这个世界…</div>'
          try {
            worldCache = await api.getWorld()
            if (!wChecked) wChecked = new Set(worldRows().filter((r) => r.count > 0).map((r) => r.id))
            renderWorld()
          } catch (error) {
            worldCache = null
            worldEl.innerHTML = '<div class="cc-hint"><b>接不上这个世界</b><span class="cc-mono">'
              + esc(error && error.message ? error.message : '读不出来') + '</span>'
              + '<button class="cc-retry" type="button" id="cc-w-retry">再试一次</button></div>'
          }
        }

        function renderWorld() {
          if (!worldCache) return
          const rows = worldRows()
          const picked = checkedIds()
          const sum = worldSummary()
          const wordEl = worldEl.querySelector('#cc-w-word')
          const wordOk = wordEl ? wordEl.value === '重开' : false
          const archives = worldCache.archives || []
          const can = picked.length > 0 && wordOk && !wBusy

          const rowsHtml = rows.map((r) => {
            const empty = !r.count
            const on = picked.indexOf(r.id) >= 0 && !empty
            const bits = []
            if (r.count) bits.push(unitOf(r.id, r.count))
            if (r.bytes) bits.push(fmtSize(r.bytes))
            return '<label class="cc-w-it' + (empty ? ' off' : '') + '">'
              + '<input type="checkbox" data-id="' + esc(r.id) + '"' + (on ? ' checked' : '') + (empty ? ' disabled' : '') + '>'
              + '<span class="cc-w-name">' + esc(r.name)
              + '<i class="cc-w-lv lv' + (r.level || 1) + '">' + esc(LEVEL_WORD[r.level] || '痕迹') + '</i></span>'
              + '<span class="cc-w-hint">' + esc(r.hint) + '</span>'
              + '<span class="cc-w-num">' + (empty ? '空着' : esc(bits.join(' · '))) + '</span>'
              + '</label>'
          }).join('')

          const confirmHtml = wConfirm ? '<div class="cc-w-cf">'
            + '<p>' + esc(wConfirm.text) + '</p>'
            + '<p class="cc-w-warn">' + esc(wConfirm.warn) + '</p>'
            + '<div class="cc-w-cf-btns">'
            + '<button class="cc-w-yes" type="button" id="cc-w-yes"' + (wBusy ? ' disabled' : '') + '>'
            + (wConfirm.kind === 'restore' ? '放回去' : (wConfirm.kind === 'delete' ? '真删掉' : (wMode === 'purge' ? '删掉，不留' : '挪进存档'))) + '</button>'
            + '<button class="cc-w-no" type="button" id="cc-w-no">算了</button>'
            + '</div></div>' : ''

          const resultHtml = wResult ? '<div class="cc-w-res' + (wResult.ok ? '' : ' bad') + '">'
            + '<b>' + esc(wResult.title) + '</b>'
            + (wResult.lines || []).map((line) => '<span>' + esc(line) + '</span>').join('')
            + '</div>' : ''

          const archHtml = archives.length ? '<details class="cc-w-arch">'
            + '<summary>往日存档（' + archives.length + '）</summary>'
            + archives.map((a) => '<div class="cc-w-arow">'
              + '<b>' + esc(a.name) + '</b>'
              + '<span>' + esc(fmtSize(a.bytes)) + ' · ' + a.count + ' 个文件 · '
              + esc(String(a.at).slice(0, 16).replace('T', ' ')) + '</span>'
              + (a.restorable
                ? '<button type="button" data-act="restore" data-name="' + esc(a.name) + '"'
                  + (wBusy ? ' disabled' : '') + '>放回</button>'
                : '<i>没有清单，只能手拷</i>')
              + '<button type="button" class="cc-w-del" data-act="delete-archive" data-name="' + esc(a.name) + '"'
              + (wBusy ? ' disabled' : '') + '>删除</button>'
              + '</div>').join('')
            + '</details>' : ''

          worldEl.innerHTML = '<div class="cc-w-wrap">'
            + '<div class="cc-w-top"><b>重开这个世界</b><span>勾什么清什么。默认挪进存档，随时能放回来。</span></div>'
            + '<div class="cc-w-presets">'
            + '<button type="button" data-preset="notes">只清本子</button>'
            + '<button type="button" data-preset="memory">清记忆，留人设</button>'
            + '<button type="button" data-preset="all">全部勾上</button>'
            + '</div>'
            + '<div class="cc-w-list">' + rowsHtml + '</div>'
            + '<div class="cc-w-mode">'
            + '<label class="' + (wMode === 'archive' ? 'on' : '') + '"><input type="radio" name="cc-w-mode" value="archive"' + (wMode === 'archive' ? ' checked' : '') + '>'
            + '<span>挪进存档<i>在 _重开-时间/ 里，能放回来</i></span></label>'
            + '<label class="' + (wMode === 'purge' ? 'on' : '') + '"><input type="radio" name="cc-w-mode" value="purge"' + (wMode === 'purge' ? ' checked' : '') + '>'
            + '<span>直接删<i>不留档，删了就没了</i></span></label>'
            + '</div>'
            + '<div class="cc-w-go">'
            + '<input id="cc-w-word" type="text" autocomplete="off" spellcheck="false" placeholder="打「重开」两个字"'
            + (wordOk ? ' value="重开"' : '') + ' aria-label="确认词">'
            + '<button type="button" id="cc-w-run"' + (can ? '' : ' disabled') + '>'
            + '重开（' + (wMode === 'purge' ? '直接删' : '挪进存档') + '）</button>'
            + '</div>'
            + '<div class="cc-w-sum' + (wordOk ? ' ready' : '') + '">' + (picked.length
              ? '选中 ' + picked.length + ' 样 · ' + sum.files + ' 个文件 · ' + fmtSize(sum.bytes)
                + (wMode === 'purge' ? ' · 这些会真的消失' : ' · 挪到 _重开-时间/')
              : '还没有勾任何东西') + '</div>'
            + confirmHtml
            + resultHtml
            + archHtml
            + '<p class="cc-w-foot">清完要重启 DSH 才生效——它起来会照空目录重建。<b>对话记录每次都真删、不留档</b>：这个世界的 conversations/、recall 档案、这个房间在 ~/.dsh/sessions/ 里的会话，连同往日存档里残留的对话正文，勾没勾都会删；别的工作区的对话一概不动。「她的物件」收房间里的照片、画、代码、B站封面与帧和相册，md 归「本子」；venv 等基础设施不碰。<b>窗台上那棵小树不搬</b>：树和 小树.py 留在原地，只把盆里的土换掉——种下改成重开这天、浇过的水清空、窗台那页重画成一颗籽（勾「本子」或「她的物件」任意一栏都会走到这儿，因为她的字两边都有；清之前的盆和页照常进存档）。「这一世的设定」收推送、念头、规划、B站、主动开口、窗边、名字和作息这些后来加的栏目，里面的登录凭据、令牌、语音缓存和桌宠路径不动。旧家会话的身份证一起作废，重启 DSH 后她会重新建家、重新开口；IM 桥会自动认新会话。往日存档每次重开都会自动真删（含旧日记、照片、心情），不留放回的路。人设不在勾选里的话，她还是同一个她。</p>'
            + '</div>'
        }

        /** 重开与放回都先攒一个 wConfirm，点了「确定」才真做。 */
        async function doReset() {
          const ids = checkedIds()
          if (!ids.length || wBusy) return
          const names = worldRows().filter((r) => ids.indexOf(r.id) >= 0).map((r) => r.name).join('、')
          wBusy = true
          wResult = null
          wConfirm = null
          renderWorld()
          try {
            const out = await api.resetWorld({ scope: ids, mode: wMode, word: '重开' })
            const lines = []
            lines.push(names + '：' + (out.mode === 'purge' ? '删掉了 ' : '挪走了 ') + (out.moved || 0) + ' 项')
            const p = out.purged
            if (p) lines.push('对话记录全删了：本世界 ' + (p.conversations || 0) + ' 处、recall ' + (p.archive || 0)
              + ' 份、房间会话 ' + (p.sessions || 0) + ' 组、旧存档残留 ' + (p.archives || 0) + ' 处（没留档）')
            const oa = out.oldArchives
            if (oa && oa.deleted && oa.deleted.length) {
              lines.push('往日存档全清了：' + oa.deleted.length + ' 份旧存档真删，没有放回的路')
            }
            if (out.archive) lines.push('存档：' + out.archive)
            if (out.tree) {
              lines.push('窗台上的小树留着：树和脚本还在，浇水记录清了，回到一颗籽（种下 ' + out.tree.planted + '）'
                + (out.tree.page === 'fallback' ? ' · 页是手写的（脚本没跑起来：' + (out.tree.why || '') + '）' : ''))
            }
            if (out.mode === 'purge') lines.push('没留档——这些已经删了')
            if ((out.failed || []).length) {
              lines.push('有 ' + out.failed.length + ' 样被占着没动：'
                + out.failed.map((f) => String(f.path).split(/[\\/]/).pop() + '（' + f.why + '）').join('、'))
            }
            lines.push('重启 DSH 后就是新的世界了')
            wResult = { ok: true, title: '重开好了', lines }
            // 面板入口被拖到哪儿也算这一世的痕迹：重开后回到右下角。
            try { localStorage.removeItem('cc-roomview-btn-pos') } catch { /* 隐私模式读不到，忽略 */ }
            wChecked = new Set()
            worldCache = await api.getWorld()
          } catch (error) {
            wResult = { ok: false, title: '没重开成', lines: [String((error && error.message) || error)] }
          } finally {
            wBusy = false
            renderWorld()
            showResult()
          }
        }

        async function doRestore(name) {
          if (wBusy) return
          wBusy = true
          wResult = null
          wConfirm = null
          renderWorld()
          try {
            const out = await api.restoreArchive(name, '放回')
            const lines = ['放回了 ' + (out.restored || 0) + ' 样']
            if (out.aside) lines.push('原来占着位置的先挪到了 ' + out.aside)
            if ((out.failed || []).length) lines.push(out.failed.length + ' 样没放成')
            lines.push('重启 DSH 后才看得见')
            wResult = { ok: true, title: '放回去了', lines }
            worldCache = await api.getWorld()
          } catch (error) {
            wResult = { ok: false, title: '没放回去', lines: [String((error && error.message) || error)] }
          } finally {
            wBusy = false
            renderWorld()
            showResult()
          }
        }

        async function doDeleteArchive(name) {
          if (wBusy) return
          wBusy = true
          wResult = null
          wConfirm = null
          renderWorld()
          try {
            const out = await api.deleteArchive(name, '删掉')
            wResult = { ok: true, title: '删掉了', lines: ['存档 ' + (out.deleted || name) + ' 已经彻底删除，没有放回的路。'] }
            worldCache = await api.getWorld()
          } catch (error) {
            wResult = { ok: false, title: '没删掉', lines: [String((error && error.message) || error)] }
          } finally {
            wBusy = false
            renderWorld()
            showResult()
          }
        }

        /** 结果块在操作区下面；执行完把它滚进视野。 */
        function showResult() {
          const el = worldEl.querySelector('.cc-w-res')
          if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' })
        }

        worldEl.addEventListener('click', (event) => {
          const el = event.target
          if (!el || !el.closest) return
          if (el.closest('#cc-w-retry')) { loadWorld(true); return }
          const preset = el.closest('[data-preset]')
          if (preset) {
            wChecked = new Set(SCOPE_PRESETS[preset.getAttribute('data-preset')] || [])
            // 独立面板只清自己的世界：预设里那些全局项（memory/logs/persona/settings）
            // 不在妹妹的清点行里，别让预设把它们勾上造成「会清姐姐东西」的错觉。
            if (SOLO) {
              const localIds = new Set(worldRows().map((r) => r.id))
              wChecked = new Set([...wChecked].filter((id) => localIds.has(id)))
            }
            wConfirm = null
            renderWorld()
            return
          }
          const restore = el.closest('[data-act="restore"]')
          if (restore) {
            const name = restore.getAttribute('data-name')
            wConfirm = {
              kind: 'restore',
              name,
              text: '要把 ' + name + ' 里的东西放回来吗？现在占着位置的会先挪进 _放回前-时间/，不覆盖。',
              warn: '放回是把存档里的文件搬回去，搬完这份存档就空了。',
            }
            renderWorld()
            return
          }
          if (el.closest('#cc-w-run')) {
            const ids = checkedIds()
            if (!ids.length) { toast('先勾几样', true); return }
            const sum = worldSummary()
            const names = sum.rows.map((r) => r.name).join('、')
            wConfirm = {
              kind: 'reset',
              text: wMode === 'purge'
                ? '要把「' + names + '」直接删掉吗？一共 ' + sum.files + ' 个文件，' + fmtSize(sum.bytes) + '。'
                : '要把「' + names + '」挪进存档吗？一共 ' + sum.files + ' 个文件，' + fmtSize(sum.bytes) + '。',
              warn: wMode === 'purge'
                ? '直接删没有回头路，也不会有存档。'
                : '挪走以后这几样就是空的；存档里能一键放回来。',
            }
            renderWorld()
            return
          }
          const delArchive = el.closest('[data-act="delete-archive"]')
          if (delArchive) {
            const name = delArchive.getAttribute('data-name')
            wConfirm = {
              kind: 'delete',
              name,
              text: '要彻底删掉存档 ' + name + ' 吗？',
              warn: '删了就没有放回的路了——里面的东西不会回到世界里，是直接消失。',
            }
            renderWorld()
            return
          }
          if (el.closest('#cc-w-yes')) {
            if (wConfirm && wConfirm.kind === 'restore') doRestore(wConfirm.name)
            else if (wConfirm && wConfirm.kind === 'delete') doDeleteArchive(wConfirm.name)
            else doReset()
            return
          }
          if (el.closest('#cc-w-no')) {
            wConfirm = null
            renderWorld()
          }
        })

        worldEl.addEventListener('change', (event) => {
          const el = event.target
          if (!el) return
          if (el.type === 'checkbox' && el.getAttribute('data-id')) {
            if (!wChecked) wChecked = new Set()
            const id = el.getAttribute('data-id')
            if (el.checked) wChecked.add(id)
            else wChecked.delete(id)
            wConfirm = null
            renderWorld()
            return
          }
          if (el.type === 'radio' && el.name === 'cc-w-mode') {
            wMode = el.value === 'purge' ? 'purge' : 'archive'
            wConfirm = null
            renderWorld()
          }
        })

        worldEl.addEventListener('input', (event) => {
          const el = event.target
          if (!el || el.id !== 'cc-w-word') return
          // 只动按钮和汇总，不整块重绘——不然每敲一个字就丢焦点。
          const run = worldEl.querySelector('#cc-w-run')
          if (run) run.disabled = !(el.value === '重开' && checkedIds().length > 0) || wBusy
          const sum = worldEl.querySelector('.cc-w-sum')
          if (sum) sum.className = 'cc-w-sum' + (el.value === '重开' ? ' ready' : '')
        })

        listEl.addEventListener('click', (event) => {
          const hit = event.target.closest ? event.target.closest('.cc-it') : null
          if (hit) pick(hit.getAttribute('data-f'))
        })

        qEl.addEventListener('input', () => {
          query = qEl.value
          if (!query.trim()) {
            hits = {}
            searching = false
            renderList()
            return
          }
          renderList()
          clearTimeout(qTimer)
          qTimer = setTimeout(async () => {
            const q = query.trim()
            if (!q) return
            searching = true
            renderList()
            try {
              const found = await api.search(q)
              const map = {}
              for (const item of found) if (item.hit) map[item.name] = true
              if (query.trim() !== q) return
              hits = map
            } catch {
              /* 搜正文失败就只按名字/摘要筛，不弹错 */
            } finally {
              searching = false
              renderList()
            }
          }, 280)
        })

        typeEl.addEventListener('change', () => {
          typeFilter = typeEl.value
          renderList()
          if (!editing) renderDoc()
        })

        /* ---- 相册页（只读）：库里有描述的照片 + 房间里的散图，点开在顶部看大图 ---- */

        let albumData = null
        let albumHero = null
        const when = (x) => (x.savedAt ? String(x.savedAt).slice(0, 10)
          : x.mtime ? new Date(x.mtime).toLocaleDateString('zh-CN') : '')
        const errText = (error) => (error && error.message ? error.message : '')

        async function loadAlbum(force) {
          if (albumData && !force) { renderAlbum(); return }
          albumEl.innerHTML = '<div class="cc-hint">翻她的相册…</div>'
          try {
            albumData = await api.getAlbum()
            albumHero = null
            renderAlbum()
          } catch (error) {
            albumData = null
            albumEl.innerHTML = '<div class="cc-hint">' + hint('翻不开相册', errText(error), true) + '</div>'
          }
        }

        function albumCard(photo, described) {
          const title = described ? (photo.description || photo.name || '一张照片') : (photo.name || '照片')
          const sub = described ? (photo.tags || []).join(' · ') : when(photo)
          return '<button class="cc-a-card" type="button" data-src="' + esc(photo.src) + '"'
            + ' data-title="' + esc(title) + '" data-sub="' + esc(sub) + '" title="' + esc(title) + '">'
            + '<img src="' + esc(photo.src) + '" alt="' + esc(title) + '" loading="lazy">'
            + '<b>' + esc(title) + '</b><span>' + esc(sub) + '</span></button>'
        }

        function renderAlbum() {
          if (!albumData) return
          const photos = albumData.photos || []
          const loose = albumData.loose || []
          // 「家的样子」是屋子本身、不是她拍的照片：从散图里挑出来，固定在最上面，
          // 而且不会被点成别的大图顶掉——它一直在那儿。
          const homeView = loose.find((p) => p.name === '家的样子.png')
          const home = homeView
            ? '<div class="cc-a-home"><b>她的家 · 一进门看见的样子</b>'
              + '<img src="' + esc(homeView.src) + '" alt="家的样子">'
              + '<span>这是她住的屋子，重开也带不走。</span></div>'
            : ''
          const hero = albumHero
            ? '<div class="cc-a-hero"><img src="' + esc(albumHero.src) + '" alt="' + esc(albumHero.title) + '">'
              + '<div class="cc-a-hero-m"><b>' + esc(albumHero.title) + '</b>'
              + (albumHero.sub ? '<span>' + esc(albumHero.sub) + '</span>' : '')
              + '<button class="cc-a-x" id="cc-a-close" type="button">收起</button></div></div>'
            : ''
          albumEl.innerHTML = '<div class="cc-a-wrap">'
            + '<div class="cc-a-top">她的相册<span>' + Number(albumData.count || 0)
              + ' 张 · 只看不动，照片还在原来的地方</span></div>'
            + home
            + hero
            + (photos.length
              ? '<div class="cc-a-sec">存下来的（' + photos.length + '）</div><div class="cc-a-grid">'
                + photos.map((p) => albumCard(p, true)).join('') + '</div>'
              : '<div class="cc-m-note">还没存过带描述的照片。</div>')
            + (loose.length
              ? '<div class="cc-a-sec">房间里的散图（' + loose.length + '）</div><div class="cc-a-grid">'
                + loose.map((p) => albumCard(p, false)).join('') + '</div>'
              : '')
            + '</div>'
        }

        /* ---- QQ 页：真开关。状态读桥 PID，开/关都只拉一次性进程，不自启。 ---- */

        async function loadIm(kind) {
          const el = qqEl
          const label = 'QQ'
          el.innerHTML = '<div class="cc-hint">看' + label + '的状态…</div>'
          let data = null
          try {
            data = await api.getChat(kind)
          } catch (error) {
            el.innerHTML = '<div class="cc-i-top"><b>' + label + '</b></div>'
              + '<div class="cc-i-card"><span class="cc-i-badge">未接入</span>'
              + '<p>状态也读不上来，不过这里不会拿旧日志凑数。</p></div>'
            return
          }
          renderIm(el, kind, label, data)
        }

        function renderIm(el, kind, label, data) {
          const on = !!(data && data.connected)
          const status = data && data.status ? data.status : '未接入'
          const action = on ? 'disconnect' : 'connect'
          const btn = on ? '断开' : '连接'
          const msgs = Array.isArray(data && data.messages) ? data.messages : []
          const list = msgs.length
            ? '<div class="cc-i-msg-list">' + msgs.slice().reverse().map((m) => {
                const when = m && m.at ? new Date(m.at) : null
                const stamp = when && !isNaN(when.getTime())
                  ? when.toLocaleString('zh-CN', { hour12: false }) : ''
                return '<div class="cc-i-msg-row"><p>' + esc((m && m.text) || '')
                  + '</p><time>' + esc(stamp) + '</time></div>'
              }).join('') + '</div>'
            : '<div class="cc-i-msg-empty">还没发过。连上后从这里发出去的话，会记在这里。</div>'
          el.innerHTML = '<div class="cc-i-top"><b>' + label + '</b></div>'
            + '<div class="cc-i-card">'
            + '<span class="cc-i-badge' + (on ? ' on' : '') + '">' + esc(status) + '</span>'
            + '<button class="cc-i-toggle" type="button" data-im-toggle="' + kind + '"'
            + ' data-im-action="' + action + '">' + btn + '</button>'
            + '<p>' + (on
              ? '连着呢——' + label + '那头发来的话，会直接送到她跟前，她回的也走这边回去。'
              : '没连。点「连接」把桥接起来，就能收到' + label + '那头的话了。') + '</p>'
            + '<div class="cc-i-msg"><h4>发出去的话 · 最近 ' + msgs.length + ' 条</h4>' + list + '</div>'
            + '<small>' + esc((data && data.note) || '') + '</small></div>'
        }

        /* QQ 容器挂一次代理：按钮每次重绘都还在。 */
        for (const [kind, el] of [['qq', qqEl]]) {
          el.addEventListener('click', async (event) => {
            const btn = event.target.closest && event.target.closest('[data-im-toggle]')
            if (!btn || btn.disabled) return
            const k = btn.getAttribute('data-im-toggle')
            const action = btn.getAttribute('data-im-action')
            const label = 'QQ'
            btn.disabled = true
            btn.textContent = action === 'connect' ? '连接中…' : '断开中…'
            try {
              const result = await api.setChat(k, action)
              if (!result || !result.ok) {
                el.innerHTML = '<div class="cc-i-top"><b>' + label + '</b></div>'
                  + '<div class="cc-i-card"><span class="cc-i-badge">没成</span>'
                  + '<p>' + esc((result && result.error) || '桥没应声') + '</p>'
                  + '<button class="cc-i-toggle" type="button" data-im-toggle="' + k + '"'
                  + ' data-im-action="' + (action === 'connect' ? 'disconnect' : 'connect') + '">重试</button></div>'
                return
              }
            } catch (error) {
              el.innerHTML = '<div class="cc-i-top"><b>' + label + '</b></div>'
                + '<div class="cc-i-card"><span class="cc-i-badge">没成</span>'
                + '<p>' + esc(errText(error)) + '</p></div>'
              return
            }
            await loadIm(k)
          })
        }

        /* ---- B站页：她记的笔记 + 抽帧封面。只读，不登录、不抓新内容 ---- */

        let biliData = null
        const BILI_SECTIONS = ['时尚', '动画', '舞蹈', '生活', '科技', '美食', '音乐', '影视', '鬼畜', '纪录片', '知识', '运动']
        let biliHero = null
        let biliQr = null          // 扫码中的 { qrcodeKey, qr, url }
        let biliQrTimer = null
        let biliMsg = ''

        async function loadBili(force) {
          if (biliData && !force) { renderBili(); return }
          biliEl.innerHTML = '<div class="cc-hint">翻她记的 B站…</div>'
          try {
            biliData = await api.getBili()
            biliHero = null
            renderBili()
          } catch (error) {
            biliData = null
            biliEl.innerHTML = '<div class="cc-hint">' + hint('翻不开 B站', errText(error), true) + '</div>'
          }
        }

        function renderBili() {
          if (!biliData) return
          const covers = biliData.covers || []
          const note = biliData.note
          const seen = biliData.seen || []
          const auth = biliData.auth || { loggedIn: false, config: {} }
          const cfg = auth.config || {}
          const loggedIn = !!auth.loggedIn
          let authBlock = ''
          if (biliQr && biliQr.qr) {
            // 扫码中优先：不管当前是否已登录，都把二维码摆出来。
            authBlock = '<div class="cc-b-auth-h"><b>B站登录</b><span>扫一扫，登录后自动回来</span>'
              + '<button class="cc-b-auth-btn" type="button" data-bili="qr_cancel">取消</button></div>'
              + '<div class="cc-b-qr"><img src="' + esc(biliQr.qr) + '" alt="B站登录二维码">'
              + '<div class="cc-b-qr-r"><p>用 B站 App 扫这个码，在手机上点确认。<br>确认后这里会自动变成已登录。</p>'
              + '<small>' + esc(biliQr.warn || '二维码 3 分钟内有效。凭据只存本机、不显示给你以外的人。') + '</small></div></div>'
          } else if (loggedIn) {
            // 已登录也保留「重新扫码」——照 soulmate：随时能扫码换号/续期。
            authBlock = '<div class="cc-b-auth-h"><b>B站登录</b>'
              + '<span>已登录' + (auth.uname ? ' · ' + esc(auth.uname) : '')
              + (auth.uidMasked ? ' · ' + esc(auth.uidMasked) : '')
              + (auth.hasCsrf ? '' : ' · 缺 bili_jct，互动前请重新扫码') + '</span>'
              + '<span style="display:flex;gap:8px">'
              + '<button class="cc-b-auth-btn" type="button" data-bili="qr_start">重新扫码</button>'
              + '<button class="cc-b-auth-btn" type="button" data-bili="logout">退出登录</button></span></div>'
          } else {
            authBlock = '<div class="cc-b-auth-h"><b>B站登录</b><span>没登录 · 只能看公开内容</span>'
              + '<button class="cc-b-auth-btn" type="button" data-bili="qr_start">扫码登录</button></div>'
          }
          const msgBlock = biliMsg ? '<div class="cc-b-ctl-note">' + esc(biliMsg) + '</div>' : ''
          // 2026-12-09：B站不自动推、不后台刷。这个间隔现在管的是「她自己去刷」的冷却，
          // 面板上一眼能看出这会儿能不能去、上次刷是什么时候。
          const browse = biliData.browse || {}
          const browseState = browse.canBrowse
            ? '这会儿可以去翻一趟'
            : '刚刷过，再隔 ' + Number(browse.minLeft || 0) + ' 分钟'
          const browseBlock = '<div class="cc-b-auth" style="margin-top:14px">'
            + '<div class="cc-b-auth-h"><b>她自己去刷</b><span>' + esc(browseState) + '</span></div>'
            + '<div class="cc-hint">不自动推，也不后台刷。她想去翻一趟时说一声，刷到什么由她自己挑；记下的话只留着日后想起，不主动开口提。</div>'
            + '</div>'
          const ctlBlock = '<div class="cc-b-auth" style="margin-top:14px">'
            + '<div class="cc-b-auth-h"><b>刷取与互动</b><span>登录后才允许互动</span></div>'
            + '<div class="cc-b-ctl">'
            + '<div class="cc-b-ctl-row"><label>隔多久才再刷</label>'
            + '<input type="number" id="cc-b-min" min="5" max="720" step="5" value="' + Number(cfg.scanEveryMin || 30) + '"> 分钟</div>'
            + '<div class="cc-b-ctl-row"><label>一次刷几条</label>'
            + '<input type="number" id="cc-b-num" min="1" max="30" step="1" value="' + Number(cfg.perScan || 5) + '"> 条</div>'
            + '<div class="cc-b-src">'
            + '<div class="cc-b-src-t">只看这些分区 <span style="color:var(--cc-ink3)">（一个不勾＝全部）</span></div>'
            + '<div class="cc-b-secs">'
            + BILI_SECTIONS.map((s) => '<label class="cc-b-sec"><input type="checkbox" class="cc-b-sec-in" value="'
                + esc(s) + '"' + ((cfg.sections || []).indexOf(s) >= 0 ? ' checked' : '') + '>' + esc(s) + '</label>').join('')
            + '</div>'
            + '<div class="cc-b-src-t">从你这些地方挑给她看 <span style="color:var(--cc-ink3)">（她会知道来源）</span></div>'
            + '<div class="cc-b-ctl-row">'
            + '<label style="min-width:auto"><input type="checkbox" id="cc-b-favs"' + (cfg.useFavs ? ' checked' : '') + '> 我的收藏</label>'
            + '<label style="min-width:auto"><input type="checkbox" id="cc-b-toview"' + (cfg.useToview ? ' checked' : '') + '> 稍后再看</label>'
            + '<label style="min-width:auto"><input type="checkbox" id="cc-b-history"' + (cfg.useHistory ? ' checked' : '') + '> 观看历史</label>'
            + '<label style="min-width:auto"><input type="checkbox" id="cc-b-follows"' + (cfg.useFollows ? ' checked' : '') + '> 关注的UP</label>'
            + '</div>'
            + '<div class="cc-b-ctl-note">挑到的视频仍按公开内容看，她会在清单里看到「你收藏里的」「你看过的」「你关注的UP刚发的」这样的来源——是真事，她能跟你接上话。只读：不会写进你的观看历史，不会点赞、评论或发弹幕，你的账号不会被改动。想收窄她看的类型，勾分区就行。</div>'
            + '</div>'
            + '<div class="cc-b-ctl-row"><label>允许投币</label>'
            + '<input type="checkbox" id="cc-b-coin"' + (cfg.allowCoin ? ' checked' : '') + '>'
            + '<label style="min-width:auto">允许点赞</label>'
            + '<input type="checkbox" id="cc-b-like"' + (cfg.allowLike ? ' checked' : '') + '>'
            + '<label style="min-width:auto">允许评论</label>'
            + '<input type="checkbox" id="cc-b-comment"' + (cfg.allowComment ? ' checked' : '') + '>'
            + '<button class="cc-b-auth-btn cc-b-ctl-save" type="button" data-bili="save">保存</button></div>'
            + '<div class="cc-b-ctl-note">互动默认全关：她不会以你的身份点赞、评论或发弹幕，刷视频也不会写进你的观看历史。下面这些是你自己手动点的，要开得先扫码登录。</div>'
            + '<div class="cc-b-engage">'
            + '<div class="cc-b-ctl-row"><label>手动互动</label>'
            + '<input type="text" id="cc-b-bvid" placeholder="BV号" value="">'
            + '<input type="text" id="cc-b-text" placeholder="评论文字（选填）" value="">'
            + '<button class="cc-b-auth-btn" type="button" data-bili="like">点赞</button>'
            + '<button class="cc-b-auth-btn" type="button" data-bili="coin">投币</button>'
            + '<button class="cc-b-auth-btn" type="button" data-bili="comment">评论</button></div>'
            + '<div class="cc-b-ctl-note">只对填的 BV 号操作，且上面对应开关要开着才会执行。</div>'
            + '</div>'
            + msgBlock
            + '</div></div>'
          const hero = biliHero
            ? '<div class="cc-a-hero"><img src="' + esc(biliHero.src) + '" alt="' + esc(biliHero.title) + '">'
              + '<div class="cc-a-hero-m"><b>' + esc(biliHero.title) + '</b>'
              + '<button class="cc-a-x" id="cc-b-close" type="button">收起</button></div></div>'
            : ''
          const empty = !note && !covers.length && !seen.length
            ? '<div class="cc-m-note">她还没在 B站记过东西。</div>' : ''
          // 她看完记下的 takeaway：够有意思的，她会挑时候自己跟哥哥说。
          const seenBlock = seen.length
            ? '<div class="cc-a-sec">她看完记下的（' + seen.length + '）</div>'
              + '<div class="cc-b-seen">' + seen.map((s) => '<div class="cc-b-seen-item">'
                + '<b>' + esc(s.title || s.bvid || '一条') + '</b>'
                + '<span class="cc-b-seen-worth">想说的劲头 ' + Number(s.worth || 0) + '/20</span>'
                + '<p>' + esc(s.say) + '</p>'
                + (s.bvid ? '<small>https://www.bilibili.com/video/' + esc(s.bvid) + '</small>' : '')
                + '</div>').join('') + '</div>'
            : ''
          biliEl.innerHTML = '<div class="cc-b-wrap">'
            + '<div class="cc-b-top">B站<span>她记下的和抽的帧 · 刷不刷由她自己定</span></div>'
            + browseBlock
            + '<div class="cc-b-auth">' + authBlock + '</div>'
            + ctlBlock
            + seenBlock
            + hero + empty
            // 封面放前面：笔记动辄几千字，先铺封面才能一打开就看见两边。
            + (covers.length
              ? '<div class="cc-a-sec">封面（' + covers.length + '）</div><div class="cc-b-grid">'
                + covers.map((p) => '<button class="cc-b-card" type="button" data-src="' + esc(p.src) + '"'
                  + ' data-title="' + esc(p.name) + '" title="' + esc(p.name) + '">'
                  + '<img src="' + esc(p.src) + '" alt="' + esc(p.name) + '" loading="lazy">'
                  + '<span>' + esc(p.name) + '</span></button>').join('') + '</div>'
              : '')
            + (note ? '<div class="cc-a-sec">她写的</div><div class="cc-b-note"><pre>'
              + esc(note.body) + '</pre></div>' : '')
            + '</div>'
        }

        /* 图片卡片是每次重绘出来的，挂两个代理就够。 */
        albumEl.addEventListener('click', (event) => {
          if (event.target.closest && event.target.closest('#cc-a-close')) {
            albumHero = null
            renderAlbum()
            return
          }
          const card = event.target.closest ? event.target.closest('.cc-a-card') : null
          if (!card) return
          albumHero = {
            src: card.getAttribute('data-src'),
            title: card.getAttribute('data-title') || '一张照片',
            sub: card.getAttribute('data-sub') || '',
          }
          renderAlbum()
        })
        async function biliRefresh() {
          try {
            biliData = await api.getBili()
            renderBili()
          } catch (error) {
            biliMsg = '刷不出来：' + errText(error)
            renderBili()
          }
        }

        function biliStopPoll() {
          if (biliQrTimer) { clearTimeout(biliQrTimer); biliQrTimer = null }
          biliQr = null
        }

        async function biliPollOnce(key) {
          try {
            const r = await api.biliAction({ action: 'qr_poll', qrcodeKey: key }, 20000)
            if (r && r.status === 'confirmed') {
              biliStopPoll()
              biliMsg = '登录好了。'
              await biliRefresh()
              return
            }
            if (r && r.status === 'expired') {
              biliStopPoll()
              biliMsg = '二维码过期了，点「扫码登录」重来。'
              renderBili()
              return
            }
            if (r && r.ok) {
              biliQrTimer = setTimeout(() => biliPollOnce(key), 2000)
              return
            }
            biliMsg = (r && r.error) || '轮询失败'
            renderBili()
          } catch (error) {
            biliMsg = '轮询失败：' + errText(error)
            renderBili()
          }
        }

        biliEl.addEventListener('click', async (event) => {
          if (event.target.closest && event.target.closest('#cc-b-close')) {
            biliHero = null
            renderBili()
            return
          }
          const btn = event.target.closest ? event.target.closest('[data-bili]') : null
          if (btn) {
            const act = btn.getAttribute('data-bili')
            btn.disabled = true
            if (act === 'qr_start') {
              try {
                const r = await api.biliAction({ action: 'qr_start' }, 20000)
                if (r && r.ok) {
                  biliQr = { qrcodeKey: r.qrcodeKey, qr: r.qr, url: r.url }
                  biliMsg = r.warn || ''
                  renderBili()
                  biliQrTimer = setTimeout(() => biliPollOnce(r.qrcodeKey), 2000)
                } else {
                  biliMsg = (r && r.error) || '出码失败'
                  renderBili()
                }
              } catch (error) { biliMsg = '出码失败：' + errText(error); renderBili() }
              return
            }
            if (act === 'qr_cancel') { biliStopPoll(); biliMsg = ''; renderBili(); return }
            if (act === 'logout') {
              try { biliStopPoll(); await api.biliAction({ action: 'logout' }, 10000); biliMsg = '已退出登录。'; await biliRefresh() }
              catch (error) { biliMsg = '退出失败：' + errText(error); renderBili() }
              return
            }
            if (act === 'like' || act === 'coin' || act === 'comment') {
              const bvidIn = biliEl.querySelector('#cc-b-bvid')
              const textIn = biliEl.querySelector('#cc-b-text')
              const bvid = (bvidIn && bvidIn.value || '').trim()
              const text = (textIn && textIn.value || '').trim()
              if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) {
                biliMsg = '先填一个 BV 号（BV + 10 位）。'
              } else {
                try {
                  const r = await api.biliAction({ action: 'engage', bvid, engage: act, text }, 30000)
                  biliMsg = r && r.ok
                    ? '好，' + ({ like: '赞', coin: '币', comment: '评论' }[act]) + '出去了。'
                    : ((r && r.error) || '没成')
                } catch (error) { biliMsg = '没成：' + errText(error) }
              }
              renderBili()
              return
            }
            if (act === 'save') {
              const num = (id, d) => {
                const v = Number(biliEl.querySelector(id) && biliEl.querySelector(id).value)
                return Number.isFinite(v) && v > 0 ? v : d
              }
              const chk = (id) => !!(biliEl.querySelector(id) && biliEl.querySelector(id).checked)
              const sections = Array.from(biliEl.querySelectorAll('.cc-b-sec-in'))
                .filter((el) => el.checked).map((el) => el.value)
              const payload = {
                action: 'config',
                scanEveryMin: num('#cc-b-min', 30),
                perScan: num('#cc-b-num', 5),
                allowCoin: chk('#cc-b-coin'),
                allowLike: chk('#cc-b-like'),
                allowComment: chk('#cc-b-comment'),
                sections,
                useFavs: chk('#cc-b-favs'),
                useToview: chk('#cc-b-toview'),
                useHistory: chk('#cc-b-history'),
                useFollows: chk('#cc-b-follows'),
              }
              try {
                const r = await api.biliAction(payload, 10000)
                biliMsg = r && r.ok ? '设置好了。' : ((r && r.error) || '没存上')
              } catch (error) { biliMsg = '没存上：' + errText(error) }
              // 重新拉一次：用后端真实存下来的值重绘，别拿内存里的旧值，
              // 否则保存成功界面却弹回旧数，看着像「设置不了」。
              await biliRefresh()
              return
            }
          }
          const card = event.target.closest ? event.target.closest('.cc-b-card') : null
          if (!card) return
          biliHero = { src: card.getAttribute('data-src'), title: card.getAttribute('data-title') || '封面' }
          renderBili()
        })

        /* ---- 抽屉：房间全量，实时同步，可改可删 ---- */
        let drawerData = null
        let drawerSel = null          // 选中的文件（相对路径）
        let drawerFile = null         // 选中的那一篇的元信息
        let drawerEdit = false
        let drawerDraft = ''
        let drawerBusy = false
        let drawerDelArm = null       // 删除两段确认：第一次点先亮红
        let drawerQuery = ''
        let drawerFolded = new Set()   // 收起来的目录（顶层文件夹名）；搜索时一律展开
        let drawerResetScroll = false  // 搜索词变了才回顶，点开/编辑都保持原来的位置

        function dwBytes(n) {
          if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB'
          if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'
          return n + ' B'
        }

        function drawerItems() {
          const all = (drawerData && drawerData.items) || []
          const q = drawerQuery.trim().toLowerCase()
          return q ? all.filter((x) => x.f.toLowerCase().includes(q)) : all
        }

        function renderDrawer() {
          if (!drawerData) return
          const items = drawerItems()
          // 整块重建 DOM 会把左侧滚动条打回顶部——先记下位置，渲染完放回去。
          // 只有搜索词变了才回顶（新的结果应该从头看）。
          const sideBefore = drawerEl.querySelector('.cc-dw-side')
          const keepTop = drawerResetScroll ? 0 : (sideBefore ? sideBefore.scrollTop : 0)
          drawerResetScroll = false
          const depth = (f) => f.replace(/\/$/, '').split('/').length - 1
          const list = ['<div class="cc-dw-side">']
          list.push('<div class="cc-dw-search"><input id="cc-dw-q" type="text" placeholder="筛文件名…" value="'
            + esc(drawerQuery) + '"><button class="cc-a" id="cc-dw-refresh" type="button">刷新</button></div>')
          list.push('<div class="cc-dl-lab">房间里共 ' + drawerData.count + ' 项</div>')
          if (!items.length) {
            list.push('<div class="cc-hint">筛不出东西。</div>')
          } else {
            // 按顶层目录分组；目录头一点就收起/展开，不用一路滚到底下那几个抽屉。
            const groups = new Map()
            for (const x of items) {
              const key = x.f.indexOf('/') >= 0 ? x.f.split('/')[0] : ''
              if (!groups.has(key)) groups.set(key, [])
              groups.get(key).push(x)
            }
            const keys = Array.from(groups.keys()).sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
            for (const key of keys) {
              const rows = groups.get(key).filter((x) => x.f !== (key ? key + '/' : ''))
              if (!rows.length) continue
              // 搜索时强制展开，不然搜到的条目藏在收起的组里等于没搜到。
              const folded = !drawerQuery && drawerFolded.has(key)
              list.push('<button class="cc-dw-grp' + (folded ? ' folded' : '') + '" type="button" data-g="'
                + esc(key) + '"><span>' + (folded ? '▸' : '▾') + ' ' + esc(key || '散在屋里')
                + '</span><i>' + rows.length + ' 项</i></button>')
              if (folded) continue
              list.push(rows.map((x) => {
                const name = x.f.replace(/\/$/, '').split('/').pop() + (x.dir ? '/' : '')
                const sub = x.dir ? '目录' : [dwBytes(x.size), x.text ? '文本' : (x.img ? '图片' : '文件')]
                  .concat(x.mtime ? [new Date(x.mtime).toLocaleDateString('zh-CN')] : []).join(' · ')
                return '<button class="cc-dl-it' + (drawerSel === x.f ? ' on' : '') + '" type="button" data-f="'
                  + esc(x.f) + '" style="padding-left:' + (10 + Math.max(0, depth(x.f) - (key ? 1 : 0)) * 13) + 'px" title="'
                  + esc(x.f) + '"><b>' + esc(name) + '</b><i>' + esc(sub) + '</i></button>'
              }).join(''))
            }
          }
          list.push('</div><div class="cc-dw-main" id="cc-dw-main">')
          if (!drawerSel || !drawerFile) {
            list.push('<div class="cc-hint">左边点一个文件。这里能看到她房间里的全部东西——'
              + '她新写的、新拍的，刷新一下就进来。</div>')
          } else {
            const when = drawerFile.mtime ? new Date(drawerFile.mtime).toLocaleString('zh-CN', { hour12: false }) : ''
            list.push('<div class="cc-dw-head"><b>' + esc(drawerFile.f) + '</b><i>'
              + esc([dwBytes(drawerFile.size || 0), when].filter(Boolean).join(' · ')) + '</i>'
              + '<span class="cc-dw-acts">'
              + (drawerFile.text ? '<button class="cc-a" id="cc-dw-edit" type="button">' + (drawerEdit ? '取消' : '改') + '</button>' : '')
              + '<button class="cc-a no" id="cc-dw-del" type="button">'
                + (drawerDelArm === drawerSel ? '再点一次，真删' : '删') + '</button></span></div>')
            if (drawerFile.img) {
              list.push('<div class="cc-dw-imgwrap"><img src="' + esc(drawerFile.src) + '" alt="'
                + esc(drawerFile.f) + '" loading="lazy"></div>')
            } else if (drawerFile.binary) {
              list.push('<div class="cc-m-note">' + (drawerFile.big
                ? '文本文件太大了（' + dwBytes(drawerFile.size) + '），面板里不打开，可以删。'
                : '二进制文件，面板里不预览。') + '</div>')
            } else if (drawerEdit) {
              list.push('<textarea class="cc-dw-edit" id="cc-dw-edit-box" spellcheck="false">'
                + esc(drawerDraft) + '</textarea>'
                + '<div class="cc-dw-foot"><button class="cc-a yes" id="cc-dw-save" type="button">保存（覆盖前自动留旧版）</button>'
                + '<button class="cc-a" id="cc-dw-cancel" type="button">取消</button>'
                + '<span class="cc-id-tip">存了马上生效——本子页、她的 room_read 读到的都是这一份。</span></div>')
            } else {
              list.push('<pre class="cc-dw-view">' + esc(String(drawerFile.text == null ? '' : drawerFile.text)) + '</pre>')
            }
          }
          list.push('</div>')
          drawerEl.innerHTML = list.join('')
          const sideAfter = drawerEl.querySelector('.cc-dw-side')
          if (sideAfter) sideAfter.scrollTop = keepTop
        }

        async function openDrawerFile(f) {
          drawerSel = f
          drawerEdit = false
          drawerDelArm = null
          drawerFile = { f, dir: f.endsWith('/') }
          renderDrawer()
          if (drawerFile.dir) return
          try {
            const d = await api.readDrawer(f)
            if (drawerSel !== f) return
            drawerFile = d
            renderDrawer()
          } catch (error) {
            if (drawerSel !== f) return
            drawerFile = null
            drawerSel = null
            renderDrawer()
            toast('翻不开这一篇：' + errText(error))
          }
        }

        function renderDrawerSafely() {
          renderDrawer()
          const box = $('cc-dw-edit-box')
          if (box) box.value = drawerDraft
        }

        async function loadDrawer(force) {
          if (drawerData && !force) { renderDrawer(); return }
          drawerEl.innerHTML = '<div class="cc-hint">拉开抽屉…</div>'
          try {
            drawerData = await api.getDrawer()
            renderDrawer()
          } catch (error) {
            drawerData = null
            drawerEl.innerHTML = '<div class="cc-hint">' + hint('拉开抽屉失败', errText(error), true) + '</div>'
          }
        }

        drawerEl.addEventListener('click', async (event) => {
          const btn = event.target.closest ? event.target.closest('button') : null
          if (!btn) return
          if (btn.classList.contains('cc-dw-grp')) {
            const key = btn.getAttribute('data-g') || ''
            if (drawerFolded.has(key)) drawerFolded.delete(key)
            else drawerFolded.add(key)
            renderDrawer()
            return
          }
          if (btn.classList.contains('cc-dl-it')) {
            const f = btn.getAttribute('data-f')
            if (drawerEdit) { toast('先把这一篇存了或取消'); return }
            openDrawerFile(f)
            return
          }
          if (btn.id === 'cc-dw-refresh') {
            drawerDelArm = null
            await loadDrawer(true)
            if (drawerSel) await openDrawerFile(drawerSel)
            return
          }
          if (btn.id === 'cc-dw-edit') {
            if (drawerEdit) { drawerEdit = false; renderDrawerSafely(); return }
            drawerDraft = String(drawerFile.text == null ? '' : drawerFile.text)
            drawerEdit = true
            renderDrawerSafely()
            const box = $('cc-dw-edit-box')
            if (box) box.focus()
            return
          }
          if (btn.id === 'cc-dw-cancel') {
            drawerEdit = false
            renderDrawerSafely()
            return
          }
          if (btn.id === 'cc-dw-save') {
            if (drawerBusy) return
            const box = $('cc-dw-edit-box')
            const text = box ? box.value : drawerDraft
            drawerBusy = true
            try {
              const r = await api.saveDrawer(drawerSel, text)
              if (r && r.ok) {
                toast(r.same ? '没改动，原样就是它' : '存好了，旧版留在 .versions——本子页那边同步的就是这份')
                drawerEdit = false
                await loadDrawer(true)
                await openDrawerFile(drawerSel)
              } else {
                toast('没存成：' + ((r && r.error) || '不知道为什么'))
              }
            } catch (error) {
              toast('没存成：' + errText(error))
            }
            drawerBusy = false
            return
          }
          if (btn.id === 'cc-dw-del') {
            if (drawerDelArm !== drawerSel) {
              drawerDelArm = drawerSel
              renderDrawerSafely()
              return
            }
            if (drawerBusy) return
            drawerBusy = true
            try {
              const r = await api.deleteDrawer(drawerSel)
              if (r && r.ok) {
                toast('删了，副本在 .trash 里，后悔还能捞')
                drawerDelArm = null
                drawerSel = null
                drawerFile = null
                await loadDrawer(true)
                renderDrawer()
              } else {
                toast('没删成：' + ((r && r.error) || '不知道为什么'))
              }
            } catch (error) {
              toast('没删成：' + errText(error))
            }
            drawerBusy = false
          }
        })

        drawerEl.addEventListener('input', (event) => {
          if (event.target && event.target.id === 'cc-dw-q') {
            drawerQuery = event.target.value || ''
            drawerResetScroll = true
            const box = event.target
            renderDrawer()
            const next = $('cc-dw-q')
            if (next) { next.focus(); next.setSelectionRange(box.value.length, box.value.length) }
          }
        })

        /* ---- 人设页：底稿可改（只写她这间）；名字/推送/面板那份是姐姐共用的，不显示 ---- */
        function idInline(text) {
          return esc(text)
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/`([^`]+)`/g, '<code>$1</code>')
        }

        function idLines(text) {
          const out = []
          let list = []
          const flush = () => {
            if (list.length) out.push('<ul>' + list.map((x) => '<li>' + idInline(x) + '</li>').join('') + '</ul>')
            list = []
          }
          for (const raw of String(text || '').split(/\r?\n/)) {
            const line = raw.trim()
            if (!line) { flush(); continue }
            const bullet = /^[-*]\s+(.+)$/.exec(line)
            if (bullet) { list.push(bullet[1]); continue }
            flush()
            out.push('<p>' + idInline(line) + '</p>')
          }
          flush()
          return out.join('')
        }

        function idEditBox(which) {
          const hintText = which === 'base'
            ? 'Ctrl+S 也存 · 以这份为准，另一份写同样文本 · 旧版留在 .versions/ · 底稿改动要重启 DSH 才生效'
            : 'Ctrl+S 也存 · 以这份为准，底稿写同样文本 · 旧版留底 · 下个会话带上'
          return '<div class="cc-id-sec">'
            + '<textarea class="cc-id-edit" id="cc-id-text" spellcheck="false">'
            + esc(identityDraft) + '</textarea>'
            + '<div class="cc-id-acts">'
            + '<button class="cc-a pri" type="button" id="cc-id-save"' + (identityBusy ? ' disabled' : '') + '>存下来</button>'
            + '<button class="cc-a" type="button" id="cc-id-cancel"' + (identityBusy ? ' disabled' : '') + '>取消</button>'
            + '<span class="cc-id-tip">' + esc(identityTip || hintText) + '</span>'
            + '</div></div>'
        }

        function idHead(which, title, tag, meta) {
          return '<div class="cc-id-src cc-id-head"><b>' + esc(title) + '</b><i>' + esc(tag) + '</i> · '
            + esc(meta)
            // 独立页：底稿是她自己的，可以改；面板那份这半根本不渲染。
            + ((identityEdit || (SOLO && which !== 'base')) ? '' : '<button class="cc-a" type="button" id="cc-id-edit-' + which + '">改</button>')
            + '</div>'
        }

        function renderIdentity() {
          if (!identityData) return
          const base = identityData.base || {}
          const panel = identityData.panel || {}
          const when = (ms) => (ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : '')
          const parts = ['<div class="cc-id-wrap">']
          parts.push('<div class="cc-a-top">她是谁</div>')
          // 名字：真相源。空=无名。改名一键同步人设两份 / 我是谁.md / 运行时投影。
          const nm = nameData || {}
          // 独立面板里名字是全局那份（当前在线的她），不显示输入与同步，避免误改到姐姐身上。
          parts.push('<div class="cc-id-name">'
            + '<div class="cc-id-name-txt"><b>' + (nm.hasName ? '她叫「' + esc(nm.name) + '」' : '她还没有名字')
            + '</b><span>' + esc(nm.hint || '') + '</span></div>'
            + ((identityEdit || SOLO) ? '' : '<input id="cc-name-input" type="text" maxlength="24" spellcheck="false"'
              + ' placeholder="起个名字，留空就是无名" value="' + esc(nameDraft) + '">'
              + '<button class="cc-a pri" type="button" id="cc-id-name-save"' + (nameBusy ? ' disabled' : '') + '>'
              + (nameBusy ? '存着…' : '一键同步') + '</button>')
            + '</div>')
          const inSync = base.exists && panel.exists && (base.raw || '') === (panel.text || '')
          parts.push('<div class="cc-id-note">' + (SOLO
            ? '这里是她自己的人设底稿（persona.md），dsh-world 每次起会话真正读给她的那份。可以改，只写她这一间，不会动姐姐的；改完重开会话生效。名字和推送是姐姐那份共用的，这里不给改。'
            : '这里是两份「人设」，都不是从聊天里猜的：'
              + '上面那份是世界根上的 persona.md，dsh-world 每次起会话真正读给她的底稿；'
              + '下面那份是「性格」页里写的短文本，由这个插件注入、下次会话生效。'
              + (inSync
                ? '<br><b>两份现在一致。</b>'
                : '<br><b>两份现在不一样。</b>点任意一份的「改」，存完就以那份为准同步另一份。')
              + '改哪份都以那份为准，另一份写同样的文本；两份旧版都会留底。') + '</div>')
          // 人设推送开关是全局设置（当前在线那个她），独立面板里不显示、也不给切。
          if (!SOLO) {
            const pushed = identityData.promptPush !== false
            parts.push('<div class="cc-id-push' + (pushed ? '' : ' off') + '">'
              + '<div class="cc-id-push-txt"><b>' + (pushed ? '正在推给她' : '已经取消推送')
              + '</b><span>' + (pushed
                ? '每次新会话都把人设写进她的提示词。她已经记住了，可以关掉。'
                : '不再往提示词里塞人设，她靠自己记住的维持。想恢复随时点右边。')
              + '</span></div>'
              + (identityEdit ? '' : '<button class="cc-a" type="button" id="cc-id-push-toggle">'
                + (pushed ? '取消推送' : '恢复推送') + '</button>')
              + '</div>')
          }
          if (identityData.empty) {
            parts.push('<div class="cc-id-empty">' + (SOLO
              ? '她还没有人设底稿。'
              : '两份人设都还没找到。<br>persona.md 和 chenchen.persona.json 都不在。<br>'
                + '<button class="cc-a pri" type="button" id="cc-id-new-base">写底稿</button> '
                + '<button class="cc-a" type="button" id="cc-id-new-panel">写面板人设</button>') + '</div>')
          }
          if (base.exists || identityEdit === 'base') {
            parts.push(idHead('base', '底稿 · persona.md', '她的底子',
              base.exists ? base.chars + ' 字' + (when(base.mtime) ? ' · ' + when(base.mtime) : '') : '还没有'))
            if (identityEdit === 'base') parts.push(idEditBox('base'))
            else for (const s of (base.sections || [])) {
              parts.push('<div class="cc-id-sec"><h3>' + esc(s.title) + '</h3>' + idLines(s.body) + '</div>')
            }
          }
          // 「面板·性格页的人设」存的是全局 chenchen.persona.json（当前在线那个她），
          // 独立面板里不显示这半，只留她自己的 persona.md 底稿。
          if (!SOLO && (panel.exists || identityEdit === 'panel')) {
            parts.push(idHead('panel', '面板 · 性格页的人设', '这个插件注入',
              panel.exists
                ? panel.chars + ' 字' + (panel.preset ? ' · 预设 ' + panel.preset : '')
                  + (when(panel.mtime) ? ' · ' + when(panel.mtime) : '')
                : '还没有'))
            if (identityEdit === 'panel') parts.push(idEditBox('panel'))
            else parts.push('<div class="cc-id-sec">'
              + (panel.text ? idLines(panel.text) : '<p>（空的）</p>') + '</div>')
          }
          parts.push('</div>')
          identityEl.innerHTML = parts.join('')
        }

        function startIdentityEdit(which) {
          if (identityBusy || !identityData) return
          const cur = which === 'base' ? (identityData.base.raw || '') : (identityData.panel.text || '')
          identityEdit = which
          identityDraft = cur
          identityTip = ''
          renderIdentity()
          const ta = identityEl.querySelector('#cc-id-text')
          if (ta) {
            ta.focus({ preventScroll: true })
            try { ta.setSelectionRange(ta.value.length, ta.value.length) } catch { /* 不管光标 */ }
          }
        }

        function cancelIdentityEdit() {
          if (identityBusy) return
          identityEdit = null
          identityDraft = ''
          identityTip = ''
          renderIdentity()
        }

        async function commitIdentityEdit() {
          if (identityBusy || !identityEdit) return
          const which = identityEdit
          const ta = identityEl.querySelector('#cc-id-text')
          if (ta) identityDraft = ta.value
          identityBusy = true
          identityTip = '存着…'
          renderIdentity()
          try {
            identityData = await api.saveIdentity(which, identityDraft)
            identityEdit = null
            identityDraft = ''
            identityTip = ''
            renderIdentity()
            toast(which === 'base'
              ? (SOLO ? '她的底稿存好了 · 只写她这间，重开会话生效' : '底稿存好了 · 重启 DSH 生效')
              : '面板人设存好了 · 下个会话生效')
          } catch (error) {
            identityTip = errText(error)
            renderIdentity()
            toast('人设没存上', true)
          } finally {
            identityBusy = false
          }
        }

        identityEl.addEventListener('click', (event) => {
          const el = event.target.closest ? event.target.closest('button') : null
          if (!el || !/^cc-id-/u.test(el.id || '')) return
          event.stopPropagation()
          if (el.id === 'cc-id-edit-base' || el.id === 'cc-id-new-base') startIdentityEdit('base')
          else if (el.id === 'cc-id-edit-panel' || el.id === 'cc-id-new-panel') startIdentityEdit('panel')
          else if (el.id === 'cc-id-save') commitIdentityEdit()
          else if (el.id === 'cc-id-cancel') cancelIdentityEdit()
          else if (el.id === 'cc-id-push-toggle') toggleIdentityPush()
          else if (el.id === 'cc-id-name-save') commitName()
        })

        identityEl.addEventListener('input', (event) => {
          if (event.target && event.target.id === 'cc-name-input') nameDraft = event.target.value
        })

        async function commitName() {
          if (nameBusy) return
          const input = identityEl.querySelector('#cc-name-input')
          if (input) nameDraft = input.value
          nameBusy = true
          renderIdentity()
          try {
            const result = await api.saveName(nameDraft)
            if (!result.ok) throw new Error(result.error || '没存上')
            nameData = result
            nameDraft = result.name || ''
            // 名字改了，人设两份和我是谁.md 都跟着变了，重读一遍。
            identityData = null
            await loadIdentity(true)
            toast(result.hasName ? '改好了 · 她能读到的地方都同步了' : '已经改成无名 · 都同步了')
          } catch (error) {
            toast(errText(error), true)
          } finally {
            nameBusy = false
            renderIdentity()
          }
        }

        async function toggleIdentityPush() {
          if (identityBusy || !identityData) return
          // 当前在推 → 关掉；已经关着 → 恢复。
          const want = identityData.promptPush === false
          identityBusy = true
          renderIdentity()
          try {
            identityData = await api.saveIdentityPush(want)
            renderIdentity()
            toast(want ? '人设推送恢复了 · 下个会话起生效' : '不再推人设了 · 她靠记忆维持', false)
          } catch (error) {
            renderIdentity()
            toast(errText(error), true)
          } finally {
            identityBusy = false
          }
        }

        identityEl.addEventListener('keydown', (event) => {
          const el = event.target
          if (!el || el.id !== 'cc-id-text') return
          const key = String(event.key || '').toLowerCase()
          if ((event.ctrlKey || event.metaKey) && key === 's') {
            event.preventDefault()
            event.stopPropagation()
            commitIdentityEdit()
          } else if (key === 'escape') {
            event.preventDefault()
            event.stopPropagation()
            cancelIdentityEdit()
          }
        })

        async function loadIdentity(force) {
          if (identityData && !force) { renderIdentity(); return }
          identityEl.innerHTML = '<div class="cc-hint">翻她的人设…</div>'
          try {
            const [idData, nmData] = await Promise.all([api.getIdentity(), api.getName()])
            identityData = idData
            nameData = nmData
            nameDraft = nmData.name || ''
            identityEdit = null
            identityDraft = ''
            identityTip = ''
            renderIdentity()
          } catch (error) {
            identityData = null
            identityEdit = null
            identityEl.innerHTML = '<div class="cc-hint">' + hint('翻不开人设', errText(error), true) + '</div>'
          }
        }

        /* ---- 请求页：她交上来的愿望。批准只改状态不落盘，东西由主人兑现。 ---- */

        const REQ_TARGET_LABEL = { wish: '愿望' }

        function requestCard(r, pending) {
          const when = (ms) => (ms ? new Date(ms).toLocaleString('zh-CN', { hour12: false }) : esc(String(r.at || '')))
          const parts = ['<div class="cc-r-card' + (pending ? '' : ' done') + '">']
          parts.push('<div class="cc-r-head"><b>' + esc(REQ_TARGET_LABEL[r.target] || r.target || '未知')
            + (r.name ? ' · ' + esc(r.name) : '') + '</b><i class="cc-r-st ' + (pending ? 'wait' : esc(r.status === '批准' ? 'ok' : 'no'))
            + '">' + esc(r.status || '') + '</i></div>')
          if (r.reason) parts.push('<div class="cc-r-why">她的理由：' + esc(r.reason) + '</div>')
          parts.push('<pre class="cc-r-text">' + esc(String(r.text == null ? '' : r.text)) + '</pre>')
          parts.push('<div class="cc-r-meta">' + when(r.at)
            + (r.decidedAt ? ' · 处理于 ' + new Date(r.decidedAt).toLocaleString('zh-CN', { hour12: false }) : '')
            + (r.error ? ' · <span class="cc-r-err">' + esc(r.error) + '</span>' : '') + '</div>')
          if (pending) {
            parts.push('<div class="cc-r-btns">'
              + '<button class="cc-a yes" type="button" id="cc-req-yes-' + esc(r.id) + '">批准</button>'
              + '<button class="cc-a no" type="button" id="cc-req-no-' + esc(r.id) + '">拒绝</button>'
              + '</div>')
          }
          parts.push('</div>')
          return parts.join('')
        }

        function renderRequests() {
          if (!requestsData) return
          const items = (requestsData.items || [])
          const pendingList = items.filter((r) => r.status === '待审')
          const doneList = items.filter((r) => r.status !== '待审')
          const parts = ['<div class="cc-a-top">她的愿望</div>']
          parts.push('<div class="cc-id-note">她能交的只有愿望：想要的东西、想做的事、想加的东西。'
            + '批准 = 你答应了，东西由你去兑现，这里不落任何盘；拒绝就当没说过。'
            + '改本子、改设定这类申请已经收掉了，她交不了，也看不到。</div>')
          if (!items.length) {
            parts.push('<div class="cc-id-empty">她还没许过愿。<br>她那边用 request_edit 工具提交，交了就出现在这里。</div>')
          } else {
            if (pendingList.length) {
              parts.push('<div class="cc-r-sec">待她等你处理的 · ' + pendingList.length + ' 份</div>')
              for (const r of pendingList) parts.push(requestCard(r, true))
            } else {
              parts.push('<div class="cc-hint">没有压着的申请。</div>')
            }
            if (doneList.length) {
              parts.push('<div class="cc-r-sec">处理过的 · ' + doneList.length + ' 份</div>')
              for (const r of doneList) parts.push(requestCard(r, false))
            }
          }
          requestsEl.innerHTML = parts.join('')
          const tabBtn = $('cc-tab-requests')
          if (tabBtn) tabBtn.textContent = pendingList.length ? '请求·' + pendingList.length : '请求'
        }

        async function loadRequests(force) {
          if (requestsData && !force) { renderRequests(); return }
          requestsEl.innerHTML = '<div class="cc-hint">翻她的申请…</div>'
          try {
            requestsData = await api.getRequests()
            renderRequests()
          } catch (error) {
            requestsData = null
            requestsEl.innerHTML = '<div class="cc-hint">' + hint('翻不开申请', errText(error), true) + '</div>'
          }
        }

        requestsEl.addEventListener('click', async (event) => {
          const el = event.target.closest ? event.target.closest('button') : null
          if (!el || !el.id.startsWith('cc-req-')) return
          const yes = el.id.startsWith('cc-req-yes-')
          const id = el.id.slice((yes ? 'cc-req-yes-' : 'cc-req-no-').length)
          el.disabled = true
          try {
            const result = await api.decideRequest(id, yes ? 'approve' : 'reject')
            if (result && result.ok) {
              toast(yes
                ? '批了，答应了就记得去兑现' + (result.error ? '（有提醒：' + result.error + '）' : '')
                : '拒了，就当没说过')
            } else {
              toast('没处理成：' + ((result && result.error) || '不知道为什么'))
            }
          } catch (error) {
            toast('没处理成：' + errText(error))
          }
          await loadRequests(true)
        })

        refreshEl.addEventListener('click', () => {
          if (editing || identityEdit) { toast('先把这一段存了或取消'); return }
          load(true)
          if (tab === 'identity') loadIdentity(true)
        })
        newEl.addEventListener('click', () => startNew())
        $('cc-tab-notes').addEventListener('click', () => setTab('notes'))
        $('cc-tab-diary').addEventListener('click', () => setTab('diary'))
        $('cc-tab-mood').addEventListener('click', () => setTab('mood'))
        $('cc-tab-net').addEventListener('click', () => setTab('net'))
        $('cc-tab-album').addEventListener('click', () => setTab('album'))
        $('cc-tab-qq').addEventListener('click', () => setTab('qq'))
        $('cc-tab-bili').addEventListener('click', () => setTab('bili'))
        $('cc-tab-drawer').addEventListener('click', () => setTab('drawer'))
        $('cc-tab-identity').addEventListener('click', () => setTab('identity'))
        $('cc-tab-persona').addEventListener('click', () => setTab('persona'))
        $('cc-tab-requests').addEventListener('click', () => setTab('requests'))
        $('cc-tab-push').addEventListener('click', () => setTab('push'))
        $('cc-tab-routine').addEventListener('click', () => setTab('routine'))
        $('cc-tab-plan').addEventListener('click', () => setTab('plan'))
        $('cc-tab-toolkit').addEventListener('click', () => setTab('toolkit'))
        $('cc-tab-multi').addEventListener('click', () => setTab('multi'))
        $('cc-tab-world').addEventListener('click', () => setTab('world'))
        if (treeBtn) treeBtn.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          setTreeOpen(!treeOpen)
        })
        if (bookBtn) bookBtn.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          setBookOpen(!bookOpen)
        })
        $('cc-close').addEventListener('click', () => close())

        /* 正文区的按钮是每次重绘出来的，统一在 mainEl 上代理。 */
        mainEl.addEventListener('click', (event) => {
          const el = event.target.closest ? event.target.closest('button') : null
          if (!el) return
          const id = el.id
          if (id === 'cc-edit') startEdit()
          else if (id === 'cc-mark') {
            const item = items.filter((x) => x.name === current)[0]
            if (item) markHead(effectiveType(item))
          }
          else if (id === 'cc-del') { askDelete = true; renderDoc() }
          else if (id === 'cc-del-no') { askDelete = false; renderDoc() }
          else if (id === 'cc-del-yes') doDelete()
          else if (id === 'cc-save' || id === 'cc-save2') commit()
          else if (id === 'cc-cancel') {
            editing = null
            askDelete = false
            renderAll()
          }
        })

        mask.addEventListener('click', (event) => {
          const target = event.target
          if (target && target.id === 'cc-retry') { load(true); return }
          if (target === mask) close()
        })

        function onKey(event) {
          if (mask.hidden) return
          if (event.key === 'Escape') {
            event.preventDefault()
            close()
          }
        }
        doc.addEventListener('keydown', onKey)

        /* ---- 开合 */
        let bodyOverflow = ''

        function open() {
          if (!mask.hidden) return
          mask.hidden = false
          bodyOverflow = doc.body.style.overflow
          doc.body.style.overflow = 'hidden'
          panel.focus({ preventScroll: true })
          setTab(tab)
          if (tab !== 'notes') return
          if (editing) {
            // 上次关面板时留着草稿：直接回到编辑态，不重新拉列表（免得把输入冲掉）。
            renderDoc()
            return
          }
          load(false)
        }

        function close() {
          if (mask.hidden) return
          mask.hidden = true
          // 关上面板就别再数屋子了：每 20 秒读一遍房间，没人看着是白费
          if (treeTimer) { clearTimeout(treeTimer); treeTimer = 0 }
          doc.body.style.overflow = bodyOverflow || ''
          btn.focus({ preventScroll: true })
        }

        btn.addEventListener('click', () => {
          if (suppressClick) return   // 刚才是拖动，不是点击
          if (mask.hidden) open()
          else close()
        })

        doc.body.appendChild(btn)
        doc.body.appendChild(mask)

        // 独立面板：没有悬浮入口，进来就把面板展开；标题换成「XX 的世界」。
        if (SOLO) {
          btn.style.display = 'none'
          const title = mask.querySelector('.cc-title b')
          if (title && SOLO.name) title.textContent = SOLO.name + '的世界'
          // 身份牌写进 apply 的上下文之外，靠页面自己的脚本带上 x-dsh-panel 头。
          open()
        }

        return () => {
          doc.removeEventListener('keydown', onKey)
          window.removeEventListener('resize', onResize)
          doc.body.style.overflow = bodyOverflow || ''
          btn.remove()
          mask.remove()
          style.remove()
        }
      }

      function apply(ctx) {
        const start = () => {
          try {
            const dispose = mount()
            if (typeof ctx.effect === 'function') ctx.effect(() => dispose)
          } catch (error) {
            console.warn('[dsh-chenchen] 本子面板没挂上：', error && error.message)
          }
        }
        // 宿主正常在 body 就绪后加载；冒烟页/预渲染可能更早，等一拍再挂。
        if (typeof document === 'undefined') return
        if (document.body) start()
        else if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', start, { once: true })
        } else {
          start()
        }
      }

      const inject = []
      module.exports = { inject, apply }
    })

    return __makeRequire('')('./entry.mjs')
  },
})
