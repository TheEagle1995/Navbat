// Regression check for the native storage path (the app once froze on its loading screen:
// a Capacitor plugin Proxy was returned from an async function and awaited as a thenable).
// Fakes Capacitor's Android bridge, both answering and silent. Run against a demo build:
//   npx vite build --mode demo && npx vite preview --port 4183 &  node e2e/native-bridge.e2e.cjs
const { chromium } = require('playwright');
// Fake Capacitor Android bridge. mode 'answer' implements Preferences in memory; 'silent' never answers.
const bridge = (mode) => `
  window.__prefs = JSON.parse(sessionStorage.getItem('__prefs') || '{}');
  window.__calls = [];
  window.androidBridge = { postMessage() {} };
  window.Capacitor = {
    PluginHeaders: [{ name: 'Preferences', methods: ['get','set','remove','keys','clear','configure','migrate','removeOld'].map(n => ({ name: n, rtype: 'promise' })) }],
    // What the real native-bridge.js provides: plugin calls go to native and come back as promises.
    nativePromise(pluginId, method, options) {
      window.__calls.push(pluginId + '.' + method);
      if ('${mode}' === 'silent') return new Promise(() => {});
      let data = {};
      if (pluginId === 'Preferences') {
        if (method === 'get') data = { value: window.__prefs[options.key] ?? null };
        if (method === 'set') window.__prefs[options.key] = options.value;
        if (method === 'remove') delete window.__prefs[options.key];
        sessionStorage.setItem('__prefs', JSON.stringify(window.__prefs));
      }
      if (method === 'then') return new Promise(() => {}); // a real bridge never answers an unknown method
      return new Promise((r) => setTimeout(() => r(data), 5));
    },
  };`;
(async()=>{
  const b=await chromium.launch();
  for (const mode of ['answer','silent']) {
    const ctx=await b.newContext({viewport:{width:360,height:760}}); await ctx.addInitScript(bridge(mode));
    const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
    const t0=Date.now(); await p.goto('http://localhost:4183/');
    await p.waitForSelector("text=Ro'yxatdan o'tish", {timeout:10000});
    console.log(mode, 'welcome after', Date.now()-t0, 'ms; platform:', await p.evaluate(()=>window.Capacitor?.getPlatform?.()));
    await p.click('text=Hisobim bor, kirish'); await p.fill('input[type=tel]','+998 90 333 44 55'); await p.click('text=Kod olish'); await p.fill('.code-in','123456'); await p.waitForSelector('#tabs');
    if (mode==='answer') console.log(mode, 'saved in Preferences:', await p.evaluate(()=>Object.keys(window.__prefs)));
    const t1=Date.now(); await p.reload(); await p.waitForSelector('#tabs', {timeout:10000}); console.log(mode, 'still signed in after restart,', Date.now()-t1, 'ms');
    console.log(mode, 'native calls:', [...new Set(await p.evaluate(()=>window.__calls))].join(', '), 'errors:', errs.length?errs:'none');
    await ctx.close();
  }
  await b.close();
})().catch(e=>{console.error('FAIL',e.message);process.exit(1)});
