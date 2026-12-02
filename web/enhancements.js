(() => {
  const DEMO_SCENARIOS = {
    high: {
      prompt: '"Look at my code editor, click Deploy, and run build silently"',
      target: 'Deploy to olcai.web.app',
      cmd: 'silent exec: npm run build',
      out: '✔ auto-clicked target · ✔ completed silently'
    },
    standard: {
      prompt: '"Inspect the failing test output and patch the auth handler"',
      target: 'Apply Patch & Save',
      cmd: 'silent exec: npm test -- --runInBand',
      out: '✔ 14/14 tests passing · ✔ workspace synced'
    },
    fast: {
      prompt: '"Open my local project folder and start the preview server"',
      target: 'Launch Local Preview',
      cmd: 'silent exec: npm run start:server',
      out: '✔ bridge ready on 127.0.0.1:47820 · ✔ 42ms'
    }
  };

  function initDemoStage() {
    const buttons = Array.from(document.querySelectorAll('[data-demo-tier]'));
    const promptEl = document.getElementById('demoPromptText');
    const targetEl = document.getElementById('demoTargetBtn');
    const cmdEl = document.getElementById('demoTermCmd');
    const outEl = document.getElementById('demoTermOut');
    if (!buttons.length || !promptEl || !targetEl || !cmdEl || !outEl) return;

    const order = ['high', 'standard', 'fast'];
    let idx = 0;
    let userInteracted = false;

    function applyTier(tier) {
      const s = DEMO_SCENARIOS[tier] || DEMO_SCENARIOS.high;
      buttons.forEach((b) => b.classList.toggle('active', b.dataset.demoTier === tier));
      promptEl.textContent = s.prompt;
      targetEl.textContent = s.target;
      cmdEl.textContent = s.cmd;
      outEl.textContent = s.out;
    }

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        userInteracted = true;
        applyTier(btn.dataset.demoTier);
      });
    });

    setInterval(() => {
      if (userInteracted) return;
      idx = (idx + 1) % order.length;
      applyTier(order[idx]);
    }, 5200);
  }

  function initMobileDrawer() {
    const sidebar = document.getElementById('wsSidebar');
    const backdrop = document.getElementById('wsSidebarBackdrop');
    const menuBtn = document.getElementById('wsMenuBtn');
    const closeBtn = document.getElementById('wsDrawerCloseBtn');
    if (!sidebar || !backdrop || !menuBtn) return;

    const closeDrawer = () => {
      sidebar.classList.remove('open');
      backdrop.classList.remove('visible');
    };

    const toggleDrawer = () => {
      const willOpen = !sidebar.classList.contains('open');
      sidebar.classList.toggle('open', willOpen);
      backdrop.classList.toggle('visible', willOpen);
    };

    menuBtn.addEventListener('click', toggleDrawer);
    closeBtn?.addEventListener('click', closeDrawer);
    backdrop.addEventListener('click', closeDrawer);

    sidebar.addEventListener('click', (e) => {
      if (e.target.closest('.gpt-recent-btn, .gpt-mode-btn, #newChatBtn, #jumpDownloadsBtn, #sidebarProfileBtn')) {
        closeDrawer();
      }
    });
  }

  function initQuotaSync() {
    const countEl = document.getElementById('wsQuotaCount');
    const fillEl = document.getElementById('wsQuotaFill');
    const labelEl = document.getElementById('wsQuotaLabel');
    if (!countEl || !fillEl || !labelEl) return;

    const TIER_CAPS = { free: 25, pro: 400, max: 2500, infinity: Infinity };

    function syncQuota() {
      const usageTextEl = document.getElementById('usageMsgText');
      const usageBarEl = document.getElementById('usageMsgBar');
      const planPillEl = document.getElementById('acctPlanPill');

      if (usageTextEl && usageTextEl.textContent.trim()) {
        countEl.textContent = usageTextEl.textContent.trim();
        if (usageBarEl) fillEl.style.width = usageBarEl.style.width || '0%';
        if (planPillEl) labelEl.textContent = `${planPillEl.textContent.trim()} Quota`;
        return;
      }

      try {
        const user = JSON.parse(localStorage.getItem('olc_user') || 'null');
        const tier = user?.unlimited || user?.tier === 'infinity' || user?.role === 'admin'
          ? 'infinity'
          : (user?.tier || 'free');
        const cap = TIER_CAPS[tier] ?? 25;
        labelEl.textContent = `${tier.toUpperCase()} Quota`;
        countEl.textContent = cap === Infinity ? 'Unlimited' : `0 / ${cap}`;
        fillEl.style.width = cap === Infinity ? '100%' : '0%';
      } catch (_) {}
    }

    syncQuota();
    const obsTarget = document.getElementById('usageMsgText');
    if (obsTarget && 'MutationObserver' in window) {
      new MutationObserver(syncQuota).observe(obsTarget, { childList: true, characterData: true, subtree: true });
    }
    setInterval(syncQuota, 2500);
  }

  function initFooterNav() {
    document.querySelectorAll('.footer-link[data-tab-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tabJump;
        document.querySelector(`.nav-btn[data-tab="${tab}"]`)?.click();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  function boot() {
    initDemoStage();
    initMobileDrawer();
    initQuotaSync();
    initFooterNav();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
