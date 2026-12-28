(() => {
  "use strict";

  const TICK = 0.05;
  const NEED_COLOR = '#d64259';
  const OWNED_COLOR = '#66ffd9';
  const DIVIDER_COLOR = '#d8d0c088';

  // Item tokens from abilities.vdata (m_vecComponentItems). The game translates "#<token>" to the name a row shows.
  const RECIPES_RAW = {
    'upgrade_aerial_supremacy': ['upgrade_superior_stamina'], // Aerial Supremacy: Stamina Mastery
    'upgrade_apex_combat': ['upgrade_ricochet'], // Apex Combat: Ricochet
    'upgrade_arcane_surge': ['upgrade_improved_stamina'], // Arcane Surge: Extra Stamina
    'upgrade_arctic_blast': ['upgrade_cold_front'], // Arctic Blast: Cold Front
    'upgrade_aprounds': ['upgrade_high_velocity_mag'], // Armor Piercer: High-Velocity Rounds
    'upgrade_bulletshredimbue': ['upgrade_magic_reach'], // Ballistic Enchantment: Mystic Expansion
    'upgrade_boundless_spirit': ['upgrade_soaring_spirit'], // Boundless Spirit: Improved Spirit
    'upgrade_burst_fire': ['upgrade_rapid_rounds'], // Burst Fire: Rapid Rounds
    'upgrade_capacitor': ['upgrade_chain_lightning'], // Capacitor: Tesla Bullets
    'upgrade_colossus': ['upgrade_health'], // Colossus: Extra Health
    'upgrade_banshee_slugs': ['upgrade_headshot_booster2'], // Crippling Headshot: Weakening Headshot
    'upgrade_crushing_fists': ['upgrade_melee_charge'], // Crushing Fists: Melee Charge
    'upgrade_non_player_bonus_sacrifice': ['upgrade_non_player_bonus'], // Cultist Sacrifice: Monster Rounds
    'upgrade_greater_withering_whip': ['upgrade_withering_whip'], // Disarming Hex: Rusted Barrel
    'upgrade_divine_barrier': ['upgrade_guardian_ward'], // Divine Barrier: Guardian Ward
    'upgrade_cardio_calibrator': ['upgrade_sprint_booster'], // Enduring Speed: Sprint Boots
    'upgrade_escalating_exposure': ['upgrade_magic_vulnerability'], // Escalating Exposure: Mystic Vulnerability
    'upgrade_reinforcing_casings': ['upgrade_clip_size'], // Escalating Resilience: Extended Magazine
    'upgrade_express_shot': ['upgrade_high_velocity_mag'], // Express Shot: High-Velocity Rounds
    'upgrade_focus_lens': ['upgrade_spirit_sap'], // Focus Lens: Spirit Sap
    'upgrade_chonky': ['upgrade_health'], // Fortitude: Extra Health
    'upgrade_fury_trance': ['upgrade_vampire'], // Fury Trance: Bullet Lifesteal
    'upgrade_tech_range': ['upgrade_magic_reach'], // Greater Expansion: Mystic Expansion
    'upgrade_guardian_ward': ['upgrade_grit'], // Guardian Ward: Grit
    'upgrade_headhunter': ['upgrade_headshot_booster'], // Headhunter: Headshot Booster
    'upgrade_health_nova': ['upgrade_health_stimpak'], // Healing Nova: Healing Rite
    'upgrade_healbuff': ['upgrade_healing_booster'], // Healing Tempo: Healing Booster
    'upgrade_soaring_spirit': ['upgrade_improved_spirit'], // Improved Spirit: Extra Spirit
    'upgrade_auto_cleanse': ['upgrade_vex_barrier'], // Indomitable: Reactive Barrier
    'upgrade_infuser': ['upgrade_health_stealing_magic'], // Infuser: Spirit Lifesteal
    'upgrade_juggernaut': ['upgrade_cardio_calibrator'], // Juggernaut: Enduring Speed
    'upgrade_kinetic_sash': ['upgrade_improved_stamina'], // Kinetic Dash: Extra Stamina
    'upgrade_damage_recycler': ['upgrade_vampire', 'upgrade_health_stealing_magic'], // Leech: Bullet Lifesteal, Spirit Lifesteal
    'upgrade_boxing_glove': ['upgrade_lifestrike_gauntlets'], // Lifestrike: Melee Lifesteal
    'upgrade_ultimate_burst': ['upgrade_magic_slow'], // Lightning Scroll: Mystic Slow
    'upgrade_ethereal_bullets': ['upgrade_quick_silver'], // Mercurial Magnum: Quicksilver Reload
    'upgrade_pristine_emblem': ['upgrade_high_velocity_mag'], // Opening Rounds: High-Velocity Rounds
    'upgrade_close_quarter_combat': ['upgrade_close_range'], // Point Blank: Close Quarters
    'upgrade_resonant_healing': ['upgrade_mystic_regeneration'], // Radiant Regeneration: Mystic Regeneration
    'upgrade_rapid_recharge': ['upgrade_extra_charge'], // Rapid Recharge: Extra Charge
    'upgrade_vex_barrier': ['upgrade_grit'], // Reactive Barrier: Grit
    'upgrade_rescue_beam': ['upgrade_health_stimpak'], // Rescue Beam: Healing Rite
    'upgrade_cloaking_device_active': ['upgrade_sprint_booster'], // Shadow Weave: Sprint Boots
    'upgrade_sharpshooter': ['upgrade_long_range', 'upgrade_high_velocity_mag'], // Sharpshooter: Long Range, High-Velocity Rounds
    'upgrade_spellbreaker': ['upgrade_debuff_reducer'], // Spellbreaker: Debuff Reducer
    'upgrade_spellslinger_headshots': ['upgrade_tech_defense_shredders'], // Spirit Rend: Spirit Shredder
    'upgrade_spirit_bubble': ['upgrade_grit'], // Spirit Shielding: Grit
    'upgrade_spirit_snatch': ['upgrade_acolytes_glove'], // Spirit Snatch: Spirit Strike
    'upgrade_tech_overflow': ['upgrade_health_stealing_magic'], // Spiritual Overflow: Spirit Lifesteal
    'upgrade_superior_stamina': ['upgrade_improved_stamina'], // Stamina Mastery: Extra Stamina
    'upgrade_cooldown_reduction': ['upgrade_magic_tempo'], // Superior Cooldown: Compress Cooldown
    'upgrade_imbued_duration_extender': ['upgrade_arcane_extension'], // Superior Duration: Duration Extender
    'upgrade_magic_storm': ['upgrade_improved_spirit'], // Surge of Power: Extra Spirit
    'upgrade_blitz_bullets': ['upgrade_rapid_rounds'], // Swift Striker: Rapid Rounds
    'upgrade_magic_shock': ['upgrade_magic_burst'], // Tankbuster: Mystic Burst
    'upgrade_timeless_emblem': ['upgrade_transcendent_cooldown'], // Timeless Emblem: Transcendent Cooldown
    'upgrade_titan_round': ['upgrade_clip_size'], // Titanic Magazine: Extended Magazine
    'upgrade_transcendent_cooldown': ['upgrade_cooldown_reduction'], // Transcendent Cooldown: Superior Cooldown
    'upgrade_trophy_collector': ['upgrade_sprint_booster'], // Trophy Collector: Sprint Boots
    'upgrade_unstoppable': ['upgrade_debuff_reducer'], // Unstoppable: Debuff Reducer
    'upgrade_surging_power': ['upgrade_vampire'], // Vampiric Burst: Bullet Lifesteal
    'upgrade_aoe_root': ['upgrade_containment'], // Vortex Web: Slowing Hex
    'upgrade_weapon_shielding': ['upgrade_grit'], // Weapon Shielding: Grit
    'upgrade_weighted_shots': ['upgrade_slowing_bullets'], // Weighted Shots: Slowing Bullets
  };

  /** @type {Object<string, Array<string>>} */
  const RECIPES = Object.create(null);

  /** @param {string} name */
  function canon(name) {
    if (!name) return '';
    // Keep every letter: names are Cyrillic, Chinese or Thai too. German ones carry soft hyphens.
    return name.toString().toLowerCase().replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
  }

  /** @param {string} txt */
  function parseCost(txt) {
    if (!txt) return 0;
    const m = txt.toString().match(/\d+/g);
    return m ? parseInt(m.join(''), 10) || 0 : 0;
  }

  /** @param {number} n */
  function formatSouls(n) {
    return String(Math.max(0, n | 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /**
   * @param {Panel|null|undefined} panel
   * @param {string} prop
   * @param {string} value
   */
  function setStyle(panel, prop, value) {
    if (!panel?.IsValid?.()) return;
    const key = '_rpStyle_' + prop;
    if (panel[key] === value) return;
    panel.style[prop] = value;
    panel[key] = value;
  }

  /**
   * @param {Panel|null} label
   * @param {string} color
   */
  function styleMoneyLabel(label, color) {
    if (!label) return;
    // The layout hides both labels, so a row we never price (marked for sell) shows no " / 0".
    setStyle(label, 'visibility', 'visible');
    setStyle(label, 'color', color);
    setStyle(label, 'washColor', color);
    setStyle(label, 'fontSize', '16px');
    setStyle(label, 'fontWeight', 'bold');
    setStyle(label, 'verticalAlign', 'center');
  }

  function initRecipes() {
    for (const k in RECIPES_RAW) {
      if (!RECIPES_RAW.hasOwnProperty(k)) continue;
      RECIPES[canon($.Localize('#' + k))] = RECIPES_RAW[k].map((token) => canon($.Localize('#' + token)));
    }
  }

  function getGold() {
    if (!_goldLabel?.IsValid?.()) {
      const root = findRoot($.GetContextPanel());
      const gold = getValidChild(root, null, 'CurrentGoldAmount');
      _goldLabel = getValidChild(gold, null, 'hudCurGoldLabel');
    }
    const text = _goldLabel ? _goldLabel.text : '';
    if (text !== _goldText) {
      _goldText = text;
      _gold = parseCost(text);
    }
    return _gold;
  }

  /**
   * @param {Panel|null} panel
   * @param {Panel|null} cached
   * @param {string} id
   * @return {Panel|null}
   */
  function getValidChild(panel, cached, id) {
    if (cached?.IsValid?.()) return cached;
    if (!panel?.IsValid?.()) return null;
    const child = panel.FindChildTraverse(id);
    return child?.IsValid?.() ? child : null;
  }

  // Private refs use dot access exclusively so Closure renames reads and writes together.
  /**
   * @param {Panel} panel
   * @return {ItemRefs}
   */
  function getItemRefs(panel) {
    /** @type {ItemRefs} */
    const refs = panel._rpItemRefs || (panel._rpItemRefs = {
      cost: null, name: null, deficit: null, divider: null, goldIcon: null, chatLabel: null, item: null, changed: false,
    });
    const cost = getValidChild(panel, refs.cost, 'ModCost');
    const name = getValidChild(panel, refs.name, 'ModName');
    refs.changed = refs.cost !== cost || refs.name !== name;
    refs.cost = cost;
    refs.name = name;
    return refs;
  }

  /**
   * @param {Panel} panel
   * @return {ItemRefs}
   */
  function getItemVisualRefs(panel) {
    const refs = getItemRefs(panel);
    const deficit = getValidChild(panel, refs.deficit, 'RecentPurchaseDeficitLabel');
    const divider = getValidChild(panel, refs.divider, 'RecentPurchaseCostDivider');
    const goldIcon = getValidChild(panel, refs.goldIcon, 'goldIcon');
    refs.changed = refs.changed || refs.deficit !== deficit || refs.divider !== divider || refs.goldIcon !== goldIcon;
    refs.deficit = deficit;
    refs.divider = divider;
    refs.goldIcon = goldIcon;
    return refs;
  }

  // Keep discovery live for inserts/reorders, but reuse records and traversal storage.
  /** @type {Array<Panel|null>} */
  const _stack = [];
  /** @type {Array<QueueItem>} */
  const _items = [];
  /** @type {Array<QueueItem>} */
  const _sellItems = [];

  /**
   * @param {Panel|null} root
   * @param {Array<QueueItem>} items
   * @param {boolean} withVisuals
   * @return {boolean} whether anything about the list changed
   */
  function getItems(root, items, withVisuals) {
    let count = 0;
    let changed = false;
    _stack.length = 0;
    if (root?.IsValid?.()) _stack.push(root);
    while (_stack.length) {
      const panel = _stack.pop();
      if (!panel?.IsValid?.()) continue;
      if (panel.BHasClass && panel.BHasClass('QuickbuyItem')) {
        const refs = withVisuals ? getItemVisualRefs(panel) : getItemRefs(panel);
        const item = refs.item || (refs.item = /** @type {QueueItem} */ ({ panel: panel }));
        const name = refs.name ? refs.name.text : '';
        const costText = refs.cost ? refs.cost.text : '';
        if (items[count] !== item || refs.changed) changed = true;
        if (item.name !== name) {
          item.name = name;
          item.key = canon(name);
          changed = true;
        }
        if (item.costText !== costText) {
          item.costText = costText;
          item.base = parseCost(costText);
          changed = true;
        }
        item.refs = refs;
        items[count++] = item;
        continue;
      }
      const childCount = panel.GetChildCount();
      for (let i = childCount - 1; i >= 0; i--) _stack.push(panel.GetChild(i));
    }
    if (items.length !== count) changed = true;
    items.length = count;
    return changed;
  }

  /** @param {Array<QueueItem>} items */
  function getSellCredit(items) {
    let credit = 0;
    for (let i = 0; i < items.length; i++) credit += Math.floor(items[i].base / 2);
    return credit;
  }

  /**
   * @param {Array<QueueItem>} items
   * @param {number} souls
   * @param {number} sellCredit
   * @return {number} the queue's total after recipes and planned sells
   */
  function compute(items, souls, sellCredit) {
    /** @type {Object<string, Array<{idx: number, cost: number, used: boolean}>>} */
    const pool = Object.create(null);
    let total = 0;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      it.eff = it.base;
      if (!it.key) continue;
      (pool[it.key] || (pool[it.key] = [])).push({ idx: i, cost: it.base, used: false });
    }

    for (let i = 0; i < items.length; i++) {
      const comps = RECIPES[items[i].key];
      if (!comps) continue;
      for (let c = 0; c < comps.length; c++) {
        const list = pool[comps[c]];
        if (!list) continue;
        for (let j = 0; j < list.length; j++) {
          const ref = list[j];
          if (ref.used || ref.idx >= i) continue;
          // In Indonesian, Spirit Rend and its component share one name: never take off more than the item costs.
          if (ref.cost > items[i].eff) continue;
          items[i].eff -= ref.cost;
          ref.used = true;
          break;
        }
      }
    }

    let run = souls;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.eff < 0) it.eff = 0;
      total += it.eff;
      if (run >= it.eff) {
        it.rem = 0;
        run -= it.eff;
      } else {
        it.rem = it.eff - run;
        run = 0;
      }
    }

    return Math.max(0, total - sellCredit);
  }

  /** @param {Array<QueueItem>} items */
  function applyLabels(items) {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.panel?.IsValid?.()) continue;
      const need = it.rem;
      const hasNeed = need > 0;

      const refs = it.refs;
      const lbl = refs.deficit;
      const needText = formatSouls(need);
      if (lbl) {
        const labelText = hasNeed ? '-' + needText : '0';
        if (lbl._rpText !== labelText) {
          lbl.text = labelText;
          lbl._rpText = labelText;
        }
        styleMoneyLabel(lbl, hasNeed ? NEED_COLOR : OWNED_COLOR);
      }

      const divider = refs.divider;
      styleMoneyLabel(divider, DIVIDER_COLOR);

      const modCost = refs.cost;
      const goldIcon = refs.goldIcon;
      const color = hasNeed ? NEED_COLOR : OWNED_COLOR;
      if (modCost) {
        setStyle(modCost, 'color', color);
        setStyle(goldIcon, 'washColor', color);
      }

      if (lbl) {
        lbl._lastChatMsg = hasNeed ? 'Need ' + needText + ' more for ' + (it.name || 'item') : null;
        if (hasNeed && refs.chatLabel !== lbl) {
          // With 'onactivate' the label must accept the keyboard focus. Any click on its row then takes the focus from the
          // shop, and Esc no longer closes it; an open chat box loses its text. 'onmouseactivate' works without focus.
          lbl.SetPanelEvent('onmouseactivate', () => {
            if (lbl.IsValid() && lbl._lastChatMsg) sendQuickbuyChatMessage(lbl._lastChatMsg);
          });
          lbl.SetAcceptsFocus(false);
          refs.chatLabel = lbl;
        }
      }
    }
  }

  // Chat helpers (adapted from buff_timer_virgin)
  let _lastChatTime = 0;
  const _chat = {
    panel: /** @type {Panel|null} */ (null),
    input: /** @type {Panel|null} */ (null),
    targetLabel: /** @type {Panel|null} */ (null),
  };
  const CHAT_RETRY_DELAYS = [0, 0.008, 0.012, 0.016, 0.032];

  /**
   * @param {Panel|null} p
   * @return {Panel|null}
   */
  function findRoot(p) {
    while (p?.GetParent?.()) p = p.GetParent();
    return p;
  }

  const TeamChatIntent = {
    /** @param {string} message */
    sanitize: function (message) {
      return String(message || "").replace(/["\r\n;]/g, " ").replace(/\s+/g, " ").trim();
    },
    /**
     * @param {number} nowMs
     * @param {number} lastSendMs
     * @param {number} cooldownMs
     */
    canSend: function (nowMs, lastSendMs, cooldownMs) {
      return Number(nowMs) - Number(lastSendMs || 0) >= Number(cooldownMs || 0);
    },
    /** @param {Panel|null} label */
    isTeamTarget: function (label) {
      if (!label?.IsValid?.()) return false;
      const text = String(label.text || "").trim();
      if (!text || text === "#citadel_chat_placeholder") return false;
      // The box's "to everyone" label is translated: ask the game for it. "(ALL)" covers an English label otherwise.
      return text.indexOf("(ALL)") === -1 && text !== String($.Localize("#citadel_chat_placeholder")).trim();
    },
    /**
     * @param {Panel} input
     * @param {string} message
     */
    submit: function (input, message) {
      // Text already in the box is the player's unsent draft; sending ours would replace it and then erase it.
      if (String(input.text || "")) return false;
      if (submitWithoutFocus(input, message)) return true;
      submitWithMinimalFocus(input, message);
      return true;
    },
    /**
     * @param {string} message
     * @param {number} attempt
     * @param {number} readyStreak
     */
    retry: function (message, attempt, readyStreak) {
      const input = getChatInputPanel();
      const label = getChatTargetLabel();
      if (!TeamChatIntent.isTeamTarget(label) || !input?.IsValid?.()) {
        if (attempt >= CHAT_RETRY_DELAYS.length - 1) return;
        $.Schedule(CHAT_RETRY_DELAYS[attempt + 1], () => TeamChatIntent.retry(message, attempt + 1, 0));
        return;
      }
      if (readyStreak < 1 && attempt < CHAT_RETRY_DELAYS.length - 1) {
        $.Schedule(CHAT_RETRY_DELAYS[attempt + 1], () => TeamChatIntent.retry(message, attempt + 1, readyStreak + 1));
        return;
      }
      TeamChatIntent.submit(input, message);
    },
    /**
     * @param {string} message
     * @param {number} wallNowMs
     */
    send: function (message, wallNowMs) {
      if (!TeamChatIntent.canSend(wallNowMs, _lastChatTime, 1000)) return false;
      const safe = TeamChatIntent.sanitize(message);
      if (!safe) return false;
      _lastChatTime = wallNowMs;
      try { $.DispatchEvent("CitadelConCommand", "say_chat_team"); } catch {}
      $.Schedule(CHAT_RETRY_DELAYS[0], () => TeamChatIntent.retry(safe, 0, 0));
      return true;
    }
  };

  /** @param {string} message */
  function sendQuickbuyChatMessage(message) {
    TeamChatIntent.send(message, Date.now());
  }

  /**
   * @param {Panel} chatInput
   * @param {string} message
   */
  function submitWithoutFocus(chatInput, message) {
    try {
      chatInput.text = message;
      $.DispatchEvent("CitadelChatInputSubmitted", chatInput);
      chatInput.text = "";
      return true;
    } catch { return false; }
  }

  /**
   * @param {Panel} chatInput
   * @param {string} message
   */
  function submitWithMinimalFocus(chatInput, message) {
    try { $.DispatchEvent("SetInputFocus", chatInput); } catch {}
    try {
      chatInput.text = message;
      $.DispatchEvent("CitadelChatInputSubmitted", chatInput);
      chatInput.text = "";
    } finally {
      closeChatUi(chatInput);
    }
  }

  /** @param {Panel} chatInput */
  function closeChatUi(chatInput) {
    const chat = getChatPanel();
    try { $.DispatchEvent("CitadelChatInputBlur", chatInput); } catch {}
    try { $.DispatchEvent("DropInputFocus", chatInput); } catch {}
    if (chat?.IsValid?.()) {
      try { $.DispatchEvent("CitadelChatInputBlur", chat); } catch {}
      try { $.DispatchEvent("DropInputFocus", chat); } catch {}
    }
    $.Schedule(0, () => {
      try { $.DispatchEvent("CitadelChatInputBlur", chatInput); } catch {}
    });
  }

  /** @return {Panel|null} */
  function getChatPanel() {
    if (_chat.panel?.IsValid?.()) return _chat.panel;
    _chat.panel = getValidChild(findRoot($.GetContextPanel()), null, "Chat");
    return _chat.panel;
  }

  /**
   * @param {Panel|null} cached
   * @param {string} id
   */
  function getChatChild(cached, id) {
    if (cached?.IsValid?.()) return cached;
    const controls = getValidChild(getChatPanel(), null, "ChatControls");
    return getValidChild(controls, null, id);
  }

  function getChatInputPanel() {
    _chat.input = getChatChild(_chat.input, "ChatInput");
    return _chat.input;
  }

  function getChatTargetLabel() {
    _chat.targetLabel = getChatChild(_chat.targetLabel, "ChatTargetLabel");
    return _chat.targetLabel;
  }

  // Cache frequently accessed panels
  /** @type {Panel|null} */
  let _totalLbl = null;
  /** @type {Panel|null} */
  let _goldLabel = null;
  /** @type {Panel|null} */
  let _queuePanel = null;
  /** @type {Panel|null} */
  let _sellPanel = null;
  /** @type {string|null} */
  let _goldText = null;
  let _gold = 0;
  let _souls = -1;
  let _sellCredit = 0;
  let _totalText = '0';

  function tick() {
    const ctx = $.GetContextPanel();
    if (ctx?.IsValid?.()) {
      _totalLbl = getValidChild(ctx, _totalLbl, 'RecentPurchaseTotalCostLabel');
      _queuePanel = getValidChild(ctx, _queuePanel, 'QuickbuyQueue');
      _sellPanel = getValidChild(ctx, _sellPanel, 'QuickbuySellQueue');
      if (_totalLbl) {
        let changed = getItems(_queuePanel, _items, true);
        if (getItems(_sellPanel, _sellItems, false)) {
          _sellCredit = getSellCredit(_sellItems);
          changed = true;
        }
        const souls = getGold();
        if (changed || souls !== _souls) {
          _souls = souls;
          _totalText = String(compute(_items, souls, _sellCredit));
          applyLabels(_items);
        }
        if (_totalLbl._rpText !== _totalText) {
          _totalLbl.text = _totalText;
          _totalLbl._rpText = _totalText;
        }
      }
    }

    $.Schedule(TICK, tick);
  }

  initRecipes();
  $.Schedule(0.0, tick);
})();
