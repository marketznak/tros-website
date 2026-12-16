(() => {
  'use strict';
  const one = selector => document.querySelector(selector);
  const all = selector => Array.from(document.querySelectorAll(selector));
  const root = document.documentElement;
  document.addEventListener('keydown', () => root.classList.add('keyboard'), true);
  document.addEventListener('pointerdown', () => root.classList.remove('keyboard'), true);
  document.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && root.classList.contains('keyboard')) root.classList.remove('keyboard');
  }, {passive: true});

  // The head may already be localized. The body still contains the original English.
  const translated = all('[data-ru]').map(el => {
    const attr = el.hasAttribute('aria-label') ? 'aria-label' : el.tagName === 'META' ? 'content' : null;
    const english = el.dataset.original ?? (attr ? el.getAttribute(attr) : el.textContent);
    return {el, attr, english};
  });
  const languages = all('[data-language]');
  function setLanguage(lang) {
    root.lang = lang;
    for (const {el, attr, english} of translated) {
      const value = lang === 'ru' ? el.dataset.ru : english;
      if (attr) el.setAttribute(attr, value);
      else el.textContent = value;
    }
    for (const el of languages) el.setAttribute('aria-pressed', String(el.dataset.language === lang));
  }
  if (root.lang === 'ru') setLanguage('ru');
  languages.forEach(el => el.addEventListener('click', () => {
    const lang = el.dataset.language;
    if (lang !== root.lang) setLanguage(lang);
    try { localStorage.setItem('tros-language',lang); } catch { /* Keep the choice for this page. */ }
  }));

  const menu = one('.menu'), nav = one('#navigation');
  function toggleMenu(open) {
    menu.setAttribute('aria-expanded',String(open));
    nav.classList.toggle('open',open);
    if (open && root.classList.contains('keyboard')) nav.querySelector('a').focus();
  }
  menu.addEventListener('click', () => toggleMenu(!nav.classList.contains('open')));
  nav.addEventListener('click', () => toggleMenu(false));
  document.addEventListener('keydown',e => {
    if (e.key === 'Escape' && nav.classList.contains('open')) {
      toggleMenu(false);
      menu.focus();
    }
  });
  function closeOutside(e) {
    if (nav.classList.contains('open') && !menu.contains(e.target) && !nav.contains(e.target)) toggleMenu(false);
  }
  document.addEventListener('pointerdown',closeOutside);
  document.addEventListener('focusin',closeOutside);
  matchMedia('(max-width: 959px)').addEventListener('change', () => toggleMenu(false));

  const choices = all('[data-choice]');
  const shackle = one('.shackle');
  const signal = one('.signal');
  const lines = all('[data-flow]'), results = all('[data-result]');
  let manual = false, manualRoute = false, picked = 'xray';
  function choose(name) {
    if (picked === name) return;
    picked = name;
    choices.forEach(el => el.setAttribute('aria-pressed', String(el.dataset.choice === name)));
    lines.forEach(el => el.classList.toggle('selected',el.dataset.flow === name));
    results.forEach(el => el.classList.toggle('selected',el.dataset.result === name));
    one('#chosen').textContent = one('[data-choice][aria-pressed=true]').textContent +
      ' → ' + one('[data-result].selected').textContent;
  }
  [...choices,...all('[data-core]')].forEach(el => el.addEventListener('click',() => {
    manual = true;
    choose(el.dataset.choice || el.dataset.core);
  }));
  all('button.hop').forEach(el => el.addEventListener('click',() => {
    el.setAttribute('aria-pressed',String(el.getAttribute('aria-pressed') !== 'true'));
    signal.style.transform = '';
    manualRoute = true;
  }));

  // The hold is a local demonstration. Cancelling never changes the state,
  // and the click following a completed hold must not re-enable it.
  const hold = one('#hold');
  const guard = one('.guard');
  const status = all('.guard-state span');
  const actions = all('#hold > span:not(.hold-fill)');
  let handle = 0, owner = null, active = true;
  function cancel() {
    clearTimeout(handle);
    hold.classList.remove('holding');
    owner = null;
  }
  function changeGuard(enabled) {
    cancel();
    active = enabled;
    shackle.style.removeProperty('transform');
    guard.classList.toggle('is-off',!active);
    hold.setAttribute('aria-pressed',String(active));
    status[0].hidden = actions[0].hidden = !active;
    status[1].hidden = actions[1].hidden = active;
  }
  function begin(id) {
    if (owner !== null) return;
    if (!active) {
      owner = id;
      return;
    }
    owner = id;
    hold.classList.add('holding');
    handle = setTimeout(() => changeGuard(false),1500);
  }
  function finish(id) {
    if (id !== owner) return;
    if (active) cancel();
    else changeGuard(true);
  }
  hold.addEventListener('pointerdown',e => {
    if (e.button !== 0 || !e.isPrimary || owner !== null) return;
    hold.setPointerCapture(e.pointerId);
    begin(e.pointerId);
  });
  hold.addEventListener('pointermove',e => {
    if (owner !== e.pointerId) return;
    const box = hold.getBoundingClientRect();
    if (e.clientX < box.left-8 || e.clientX > box.right+8 ||
        e.clientY < box.top-8 || e.clientY > box.bottom+8) cancel();
  });
  hold.addEventListener('pointerup',e => finish(e.pointerId));
  for (const event of ['pointercancel','lostpointercapture']) {
    hold.addEventListener(event,e => { if (owner === e.pointerId) cancel(); });
  }
  hold.addEventListener('keydown', e => {
    if (e.key === 'Escape') cancel();
    if (!['Enter',' '].includes(e.key)) return;
    e.preventDefault();
    if (!e.repeat) begin(e.key);
  });
  hold.addEventListener('keyup', e => finish(e.key));
  hold.addEventListener('blur',cancel);
  window.addEventListener('blur',cancel);
  document.addEventListener('visibilitychange',cancel);

  // A chapter occupies a normal scroll interval. Only its diagram sticks.
  // Reading positions come first. The write phase never measures layout.
  const tour = one('.tour');
  const chapters = all('.chapter'), stories = all('.story'), panels = all('.screen');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const linked = matchMedia('(min-width: 960px) and (min-height: 640px) and (prefers-reduced-motion: no-preference)');
  const clamp = x => Math.min(1,Math.max(0,x));
  let scene = -1, pending = 0, visible = true;
  function showFlow(progress) {
    if (manual) return;
    const step = Math.min(3, Math.floor(progress*4));
    choose(choices[step].dataset.choice);
  }
  function drawRoute(progress) {
    if (manualRoute) return;
    signal.style.transform = 'translateY('+(-100+100*clamp(progress))+'%)';
  }
  function closeLock(progress) {
    if (!active || progress>=1) shackle.style.removeProperty('transform');
    else shackle.style.transform = 'translateY('+(-8+8*progress)+'px) rotate('+(-8+8*progress)+'deg)';
  }
  function update() {
    pending = 0;
    if (reduce.matches) return;
    const middle = innerHeight/2;
    const keyboard = root.classList.contains('keyboard');
    if (!linked.matches) {
      if (keyboard) return;
      const progress = panels.map(el => {
        const {top,height} = el.getBoundingClientRect();
        return clamp((middle-top)/height);
      });
      showFlow(progress[0]);
      drawRoute(progress[1]*1.8);
      closeLock(progress[2]*3);
      return;
    }
    const boxes = stories.map(el => el.getBoundingClientRect());
    const n = boxes[2].top <= middle ? 2 : boxes[1].top <= middle ? 1 : 0;
    const progress = clamp((middle - boxes[n].top)/boxes[n].height);
    if (scene !== n) {
      scene = n;
      chapters.forEach((el,i) => {
        el.classList.toggle('current',i===scene);
        el.classList.toggle('past',i<scene);
      });
      cancel();
    }
    if (keyboard) {
      signal.style.transform = '';
      shackle.style.transform = '';
      return;
    }
    if (scene===0) showFlow(progress);
    if (scene===1) drawRoute(progress/0.65);
    if (scene===2) closeLock(progress*4);
  }
  function schedule() {
    if (!reduce.matches && visible && !pending) pending = requestAnimationFrame(update);
  }
  function layout() {
    tour.classList.toggle('linked',linked.matches);
    signal.style.transform = '';
    shackle.style.transform = '';
    update();
  }
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    }, {rootMargin:'50% 0px'});
    observer.observe(tour);
  }
  panels.forEach((panel,i) => panel.addEventListener('focusin',() => {
    if (linked.matches && i!==scene) {
      stories[i].scrollIntoView({block:'center',behavior:'instant'});
      update();
    }
  }));
  window.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule);
  reduce.addEventListener('change',layout);
  linked.addEventListener('change',layout);
  layout();

  // The documentation links double as direct, shareable deep links.
  function openSection() {
    const details = document.getElementById(location.hash.slice(1));
    if (details instanceof HTMLDetailsElement) details.open = true;
  }
  all('.docs a[href^="#"]').forEach(link => link.addEventListener('click',() => {
    document.getElementById(link.hash.slice(1)).open = true;
  }));
  addEventListener('hashchange',openSection);
  openSection();
})();
