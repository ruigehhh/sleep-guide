/* ===== 入眠引导 · 引导引擎与语音播报 ===== */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  /* ---------- 环境提示：微信内打开、浏览器不支持语音 ---------- */
  function showNotice(msg) {
    var el = $('env-notice');
    if (!el) return;
    if (el.textContent !== msg) el.textContent = msg;
    el.hidden = false;
  }

  function envNotice() {
    var ua = navigator.userAgent || '';
    if (/MicroMessenger/i.test(ua)) {
      showNotice('当前在微信里打开：引导语音已内置，一般可直接出声。如果听不到，请先把媒体音量调大；仍无声请点右上角「…」选择「在浏览器打开」。');
      return;
    }
  }

  /* ---------- 语音（Web Speech API，中文） ---------- */
  var voices = [];          // 系统全部语音
  var zhVoices = [];        // 中文语音，按“女声优先、自然优先”排序
  var voice = null;
  var fallbackVoice = null; // 四个音色都不可用时，仅供朗读的系统中文语音（不上列表）
  var speakToken = 0;
  var muted = false;
  var savedVoiceName = null;
  try { savedVoiceName = localStorage.getItem('sleep-helper-voice'); } catch (e) { savedVoiceName = null; }

  // 只保留这四个音色：Xiaoxiao、Xiaoyi（女声·推荐）与 Yunxia、Yunyang
  var ALLOWED_VOICES = ['Xiaoxiao', 'Xiaoyi', 'Yunxia', 'Yunyang'];

  function allowedRank(v) {
    for (var k = 0; k < ALLOWED_VOICES.length; k++) {
      if (v.name.indexOf(ALLOWED_VOICES[k]) !== -1) return k;
    }
    return 99;
  }

  function isAllowed(v) { return allowedRank(v) !== 99; }

  // 拟人女声优先顺序：神经女声在前，老式本地女声兜底，男声排最后
  var FEMALE_PRIORITY = ['Xiaoxiao', 'Xiaoyi', 'Xiaochen', 'Xiaomo', 'Xiaohan', 'Tingting', 'Yaoyao', 'Meijia', 'Huihui', 'Hanhan', 'Google 普通话'];
  var MALE_HINT = ['Yunxi', 'Yunyang', 'Yunfeng', 'Yunjian', 'Kangkang', 'Lili', 'male', '男'];

  function voiceRank(v) {
    var n = v.name;
    for (var i = 0; i < MALE_HINT.length; i++) {
      if (n.toLowerCase().indexOf(MALE_HINT[i].toLowerCase()) !== -1) return 500 + i;
    }
    for (var j = 0; j < FEMALE_PRIORITY.length; j++) {
      if (n.indexOf(FEMALE_PRIORITY[j]) !== -1) return j;
    }
    if (/(female|女声|女)/i.test(n)) return 120;
    return 400;
  }

  function refreshVoices() {
    if (!('speechSynthesis' in window)) return;
    voices = window.speechSynthesis.getVoices() || [];
    // 只保留白名单里的四个音色；其余系统语音既不显示，也不会被自动选用
    var allZh = voices.filter(function (v) { return /^zh/i.test(v.lang); });
    zhVoices = allZh.filter(isAllowed);
    zhVoices.sort(function (a, b) { return allowedRank(a) - allowedRank(b); });
    // 兜底：Chrome / Firefox 或未联网时拿不到这四个 Edge 在线语音，仍用系统中文语音出声。
    // 它只负责朗读，不进音色列表，列表里永远只有那四个。
    fallbackVoice = zhVoices.length ? null : (allZh.sort(function (a, b) { return voiceRank(a) - voiceRank(b); })[0] || null);

    // 当前音色若不在白名单内，直接丢弃
    if (voice && !isAllowed(voice)) voice = null;

    // 只在白名单里恢复上次选择
    if (!voice && savedVoiceName) {
      var hit = voices.find(function (v) { return v.name === savedVoiceName && isAllowed(v); });
      if (hit) voice = hit;
    }
    if (!voice && zhVoices.length) voice = zhVoices[0];

    renderVoiceList();
    updateVoiceButton();
    var hint = $('voice-hint');
    if (hint) hint.hidden = !!(voice || zhVoices.length);
  }

  function initVoice() {
    if (!('speechSynthesis' in window)) {
      $('voice-hint').hidden = false;
      return;
    }
    refreshVoices();
    // 部分浏览器语音列表异步加载
    window.speechSynthesis.onvoiceschanged = refreshVoices;
    // Chrome 长时间播报会自己进入 paused 卡住，定期唤醒一次
    setInterval(function () {
      var s = window.speechSynthesis;
      if (!s || muted) return;
      if (s.paused) { try { s.resume(); } catch (e) {} }
    }, 8000);
  }

  /* ---------- 预录音频：手机端即使没有 TTS 也能出声 ---------- */
  var AUDIO_MAP = window.__AUDIO_MAP || {};
  var currentAudio = null;
  var audioHintShown = false;

  function audioSrcFor(text) {
    var k = String(text == null ? '' : text).trim();
    if (AUDIO_MAP[k]) return AUDIO_MAP[k];
    var n = naturalText(k);
    if (AUDIO_MAP[n]) return AUDIO_MAP[n];
    return null;
  }

  function stopAudio() {
    if (!currentAudio) return;
    try { currentAudio.pause(); currentAudio.currentTime = 0; } catch (e) {}
    currentAudio = null;
  }

  function showAudioHint() {
    if (audioHintShown) return;
    audioHintShown = true;
    showNotice('声音没能播放：请确认手机没开静音、媒体音量已调大，并先点击一下屏幕再开始练习。');
  }

  function speak(text, opts) {
    if (muted) return;
    speakToken += 1;
    var my = speakToken;
    // 1. 有预录音频就用音频，不依赖浏览器语音
    var src = audioSrcFor(text);
    if (src) {
      stopAudio();
      var a = new Audio(src);
      a.preload = 'auto';
      a.volume = 1;
      currentAudio = a;
      a.onerror = function () {
        if (my === speakToken) speakWithTTS(text, opts, my);
      };
      var p = null;
      try { p = a.play(); } catch (e) { p = null; }
      if (p && typeof p.then === 'function') {
        p.then(function () {
          document.documentElement.setAttribute('data-audio', 'ok');
        }).catch(function () {
          if (my !== speakToken || muted) return;
          document.documentElement.setAttribute('data-audio', 'blocked');
          // 浏览器拦了自动播放：先提示点击屏幕，再退回系统语音（若有）
          showAudioHint();
          speakWithTTS(text, opts, my);
        });
      }
      return;
    }
    // 2. 没收录的临时文本，才走系统语音
    speakWithTTS(text, opts, my);
  }

  function speakWithTTS(text, opts, my) {
    if (!('speechSynthesis' in window)) return;
    var synth = window.speechSynthesis;
    var v = voice || fallbackVoice;   // 列表只给四个，出声可以退回系统中文语音
    var u = new SpeechSynthesisUtterance(naturalText(text));
    u.lang = v ? v.lang : 'zh-CN';
    if (v) u.voice = v;
    // 助眠语速保持舒缓但连贯；音调自然微扬，避免逐字拖音的机械感
    // opts.rate / opts.pitch 可用于局部更柔和的声音（如阅读计时）
    u.rate = (opts && opts.rate) || 0.82;
    u.pitch = (opts && opts.pitch) || 1.05;
    u.volume = 1;
    u.onerror = function (e) {
      var code = (e && e.error) || '';
      if (code === 'not-allowed' || code === 'synthesis-unavailable' || code === 'synthesis-failed' || code === 'audio-hardware' || code === 'invalid-state') {
        showAudioHint();
      }
    };

    // Chrome / Edge 的常见静音坑：正在播报时 cancel() 之后立刻 speak() 会被吞掉。
    // 所以：空闲时同步 speak（保持用户点击手势，避免 not-allowed）；
    // 正在播报时才 cancel + 隔一帧再 speak。token 用于作废过期请求。
    var token = my === undefined ? speakToken : my;
    var fire = function () {
      if (token !== speakToken || muted) return;
      try { synth.resume(); } catch (e) {}
      try { synth.speak(u); } catch (e) {}
    };
    if (synth.speaking || synth.pending) {
      try { synth.cancel(); } catch (e) {}
      setTimeout(fire, 60);
    } else {
      fire();
    }
  }

  // 播报文案轻量净化：合并过碎的顿句，让语音更连贯自然，不改变原意
  function naturalText(text) {
    return String(text || '')
      .replace(/，([，、]+)/g, '，')
      .replace(/(。)([，、])/g, '$1')
      .replace(/。+/g, '。')
      .trim();
  }

  function stopSpeech() {
    speakToken += 1;          // 作废已排队但还没真正发声的那一句
    stopAudio();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  /* ---------- 音色选择面板 ---------- */
  function renderVoiceList() {
    var list = $('voice-list');
    if (!list) return;
    list.innerHTML = '';
    if (!zhVoices.length) {
      var li = document.createElement('li');
      li.className = 'voice-empty';
      li.textContent = fallbackVoice
        ? '当前浏览器没有 Xiaoxiao / Xiaoyi / Yunxia / Yunyang 这四个 Edge 在线语音，已改用系统中文语音朗读（音色不可选）。想用这四个音色，请用 Microsoft Edge 打开本页并保持联网。'
        : '未检测到 Xiaoxiao / Xiaoyi / Yunxia / Yunyang，系统里也没有可用的中文语音。四个音色需用 Microsoft Edge 打开并联网；或先安装中文语音包后刷新。';
      list.appendChild(li);
      return;
    }
    zhVoices.forEach(function (v) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'voice-item' + (voice && voice.name === v.name ? ' active' : '');
      var nameSpan = document.createElement('span');
      nameSpan.className = 'voice-name';
      nameSpan.textContent = v.name;
      btn.appendChild(nameSpan);
      var tag = document.createElement('span');
      tag.className = 'voice-tag';
      tag.textContent = allowedRank(v) <= 1 ? '女声 · 推荐' : '可选';
      btn.appendChild(tag);
      btn.addEventListener('click', function () {
        voice = v;
        savedVoiceName = v.name;
        try { localStorage.setItem('sleep-helper-voice', v.name); } catch (e) { /* 忽略 */ }
        renderVoiceList();
        updateVoiceButton();
        previewVoice();
      });
      list.appendChild(btn);
    });
  }

  function previewVoice() {
    speak('你好，今晚我们一起放松入睡。跟着我，慢慢地吸气，缓缓地呼气。');
  }

  function updateVoiceButton() {
    var nameEl = $('voice-current-name');
    if (nameEl) nameEl.textContent = (voice ? voice.name : '音色') + ' ▾';
  }

  function toggleVoicePanel(show) {
    var panel = $('voice-panel');
    if (!panel) return;
    if (show === undefined) show = panel.hidden;
    panel.hidden = !show;
    if (show) {
      renderVoiceList();
      updateVoiceButton();
    }
  }

  /* ---------- 背景白噪音：Web Audio 合成的篝火燃烧声 ---------- */
  var noise = {
    ctx: null,
    master: null,
    buffer: null,
    enabled: true,
    playing: false,
    loopSrcs: [],
    crackleTimer: null
  };
  try { noise.enabled = localStorage.getItem('sleep-helper-noise') !== 'off'; } catch (e) { noise.enabled = true; }

  function makeNoiseBuffer(ctx, seconds) {
    var len = Math.floor(ctx.sampleRate * seconds);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  function noiseBuild() {
    if (noise.ctx) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    var ctx = new AC();
    var master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    noise.ctx = ctx;
    noise.master = master;
    noise.buffer = makeNoiseBuffer(ctx, 4);
  }

  /* 持续火焰底噪：低频“呼呼” + 高频细碎 */
  function noiseStartLoops() {
    var ctx = noise.ctx;
    var buf = noise.buffer;

    var srcA = ctx.createBufferSource();
    srcA.buffer = buf;
    srcA.loop = true;
    var lpA = ctx.createBiquadFilter();
    lpA.type = 'lowpass';
    lpA.frequency.value = 650;
    lpA.Q.value = 0.6;
    var gA = ctx.createGain();
    gA.gain.value = 0.5;
    srcA.connect(lpA);
    lpA.connect(gA);
    gA.connect(noise.master);
    srcA.start();

    var srcB = ctx.createBufferSource();
    srcB.buffer = buf;
    srcB.loop = true;
    srcB.playbackRate.value = 0.6;
    var bpB = ctx.createBiquadFilter();
    bpB.type = 'bandpass';
    bpB.frequency.value = 2200;
    bpB.Q.value = 0.5;
    var gB = ctx.createGain();
    gB.gain.value = 0.22;
    srcB.connect(bpB);
    bpB.connect(gB);
    gB.connect(noise.master);
    srcB.start();

    noise.loopSrcs = [srcA, srcB];
  }

  /* 随机噼啪爆裂声 */
  function noiseCrackle() {
    if (!noise.ctx || !noise.master) return;
    var ctx = noise.ctx;
    var src = ctx.createBufferSource();
    src.buffer = noise.buffer;
    src.playbackRate.value = 0.5 + Math.random() * 1.2;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 800 + Math.random() * 3800;
    bp.Q.value = 1.6;
    var g = ctx.createGain();
    var now = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.35 + Math.random() * 0.3, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06 + Math.random() * 0.14);
    src.connect(bp);
    bp.connect(g);
    g.connect(noise.master);
    src.start(now, Math.random() * 3, 0.3);
    src.stop(now + 0.3);
  }

  function noiseStart() {
    noiseBuild();
    if (!noise.ctx || noise.playing) return;
    if (noise.ctx.state === 'suspended') noise.ctx.resume();
    noise.playing = true;
    noiseStartLoops();
    var now = noise.ctx.currentTime;
    var g = noise.master.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0.3, now + 3);
    noise.crackleTimer = window.setInterval(function () {
      if (!noise.playing) return;
      if (Math.random() < 0.7) noiseCrackle();
      if (Math.random() < 0.25) window.setTimeout(noiseCrackle, 60 + Math.random() * 180);
    }, 220);
  }

  function noiseStop() {
    if (!noise.ctx) return;
    noise.playing = false;
    if (noise.crackleTimer) { window.clearInterval(noise.crackleTimer); noise.crackleTimer = null; }
    var now = noise.ctx.currentTime;
    var g = noise.master.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + 1.2);
    window.setTimeout(function () {
      noise.loopSrcs.forEach(function (s) { try { s.stop(); } catch (e) { /* 忽略 */ } });
      noise.loopSrcs = [];
    }, 1300);
  }

  function updateNoiseButton() {
    var btn = $('btn-noise');
    if (!btn) return;
    btn.setAttribute('aria-pressed', String(noise.enabled));
    btn.title = noise.enabled ? '白噪音已开启，点击关闭' : '白噪音已关闭，点击开启';
    btn.classList.toggle('active', noise.enabled);
  }

  /* ============================================================
     日间运动打卡：每日随机任务 + 语音引导计时 + 日历打卡
     ============================================================ */
  /* 每日固定任务池：量永久不变，每天只随机"抽到哪一项" */
  var MOTION_POOL = [
    { name: '快走', typeLabel: '有氧运动', duration: 15, unit: 'min', speech: '抬头挺胸，肩膀放松，手臂自然摆动。步幅稳定，保持微喘但能说话的速度。' },
    { name: '慢跑', typeLabel: '有氧运动', duration: 15, unit: 'min', speech: '脚跟先着地，步伐轻快，双臂自然摆动。保持能说话、不憋气的强度。' },
    { name: '爬楼梯', typeLabel: '有氧运动', duration: 15, unit: 'min', speech: '一步一级，腰背自然挺直，膝盖与脚尖方向一致，呼吸平稳。下楼建议乘电梯，保护膝盖。' },
    { name: '晒太阳', typeLabel: '日光照射', duration: 15, unit: 'min', speech: '到阳台、窗边或小区里晒十五分钟太阳，露出脸和手臂。避开正午最烈的时段，晒到微微发热就好，不要晒到发红。' },
    { name: '深蹲', typeLabel: '抗阻运动', duration: 15, unit: 'rep', speech: '双脚与肩同宽，腰背挺直。慢慢下蹲，像要坐在椅子上，膝盖不内扣，再缓缓站起。' }
  ];

  var motion = {
    today: '',
    plan: null,
    done: false
  };

  function loadMotion() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem('sleep-helper-motion-v1') || 'null'); } catch (e) { raw = null; }
    if (raw && typeof raw === 'object') {
      motion.today = raw.today || '';
      motion.plan = raw.plan || null;
      motion.done = !!raw.done;
    }
  }

  function saveMotion() {
    try {
      localStorage.setItem('sleep-helper-motion-v1', JSON.stringify({
        today: motion.today, plan: motion.plan, done: motion.done
      }));
    } catch (e) { /* 忽略 */ }
  }

  function keyOf(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function todayKey() {
    return keyOf(new Date());
  }

  function motionDateText() {
    var d = new Date();
    var week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 · 周' + week;
  }

  // 目标量永久固定：有氧 / 晒太阳 15 分钟，深蹲 15 个
  function buildMotionPlan() {
    var item = MOTION_POOL[Math.floor(Math.random() * MOTION_POOL.length)];
    return {
      typeLabel: item.typeLabel,
      name: item.name,
      speech: item.speech,
      duration: item.duration,
      unit: item.unit
    };
  }

  // 缓存里的计划必须和固定任务池对得上（名字、时长、单位），否则重抽
  function motionPlanValid(plan) {
    if (!plan || !plan.name) return false;
    if (plan.unit !== 'min' && plan.unit !== 'rep') return false;
    for (var i = 0; i < MOTION_POOL.length; i++) {
      var it = MOTION_POOL[i];
      if (it.name === plan.name && it.duration === plan.duration && it.unit === plan.unit) return true;
    }
    return false;
  }

  function ensureTodayPlan() {
    var key = todayKey();
    if (motion.today !== key || !motionPlanValid(motion.plan)) {
      motion.today = key;
      motion.plan = buildMotionPlan();
      motion.done = false;
      saveMotion();
    }
  }

  function renderMotionHome() {
    if (!motion.plan) return;
    $('motion-date').textContent = motionDateText();
    $('motion-type').textContent = motion.plan.typeLabel;
    $('motion-name').textContent = motion.plan.name;
    $('motion-duration').textContent = motion.plan.duration + (motion.plan.unit === 'rep' ? ' 个' : ' 分钟');
    var status = $('motion-status');
    if (motion.done) {
      status.textContent = '今日已打卡 ✓';
      status.classList.add('done');
      $('btn-motion-start').textContent = '再练一次';
    } else {
      status.textContent = '今日未打卡';
      status.classList.remove('done');
      $('btn-motion-start').textContent = '开始今日运动';
    }
  }

  /* ---------- 运动执行引擎（语音引导 + 计时） ---------- */
  var ms = {
    plan: null,
    total: 0,
    remain: 0,
    elapsed: 0,
    paused: false,
    finished: false,
    timer: null,
    phase: 'warmup'
  };
  var MS_WARMUP = 120;   // 前 2 分钟热身
  var MS_COOLDOWN = 60;  // 最后 1 分钟放松

  function msPhaseOf(elapsed) {
    if (elapsed < MS_WARMUP) return 'warmup';
    if (ms.total - elapsed <= MS_COOLDOWN && ms.total > MS_WARMUP + MS_COOLDOWN + 30) return 'cooldown';
    return 'main';
  }

  function msGuideText() {
    if (ms.phase === 'warmup') return '热身：原地活动手腕脚踝，转转肩膀，放松身体，让呼吸热起来。';
    if (ms.phase === 'cooldown') return '放松：放慢速度，深呼吸，让心率慢慢降下来，感受身体的舒展。';
    return '主运动 · ' + ms.plan.name + '（目标 ' + ms.plan.duration + (ms.plan.unit === 'rep' ? ' 个' : ' 分钟') + '）：' + ms.plan.speech;
  }

  function msSpeakPhase() {
    if (ms.phase === 'warmup') {
      speak('先做两分钟热身：原地活动手腕脚踝，转转肩膀，放松身体。');
    } else if (ms.phase === 'main') {
      if (ms.plan.unit === 'rep') {
        speak('今日目标：深蹲' + ms.plan.duration + '个。要领是，' + ms.plan.speech + '做完后，点完成运动。');
      } else {
        speak('现在开始今日运动：' + ms.plan.name + '，共' + ms.plan.duration + '分钟。要领是，' + ms.plan.speech);
      }
    } else if (ms.phase === 'cooldown') {
      speak('进入放松阶段：放慢速度，深呼吸，让心率慢慢降下来。');
    }
  }

  function msRender() {
    if (ms.plan && ms.plan.unit === 'rep') {
      $('ms-count').textContent = ms.plan.duration + ' 个';
      $('ms-phase').textContent = ms.paused ? '已暂停 · 休息一下' : '深蹲中';
      $('ms-guide-text').textContent = msGuideText();
      var used = pad(Math.floor(ms.elapsed / 60)) + ':' + pad(ms.elapsed % 60);
      $('ms-sub').textContent = '目标 ' + ms.plan.duration + ' 个 · 已用 ' + used + ' · 做完点"完成运动"';
      return;
    }
    var total = ms.total;
    var elapsed = total - ms.remain;
    var mm = pad(Math.floor(elapsed / 60));
    var ss = pad(elapsed % 60);
    $('ms-count').textContent = mm + ':' + ss;
    var phaseLabel = { warmup: '热身', main: '运动中', cooldown: '放松' }[ms.phase] || '运动中';
    $('ms-phase').textContent = phaseLabel;
    $('ms-guide-text').textContent = msGuideText();
    $('ms-sub').textContent = '剩余 ' + pad(Math.floor(ms.remain / 60)) + ':' + pad(ms.remain % 60);
  }

  function msTick() {
    if (ms.paused) return;
    if (ms.plan && ms.plan.unit === 'rep') {
      // 深蹲按个数：只走已用时间跑表，不自动结束，暂停/继续真实可用
      ms.elapsed += 1;
      msRender();
      return;
    }
    ms.remain -= 1;
    var elapsed = ms.total - ms.remain;
    var phase = msPhaseOf(elapsed);
    if (phase !== ms.phase) {
      ms.phase = phase;
      msSpeakPhase();
    }
    if (ms.remain > 0) {
      // 不定时报剩余时间：整分钟 + 最后十秒
      if (ms.remain > 10 && ms.remain % 60 === 0) speak('还有' + (ms.remain / 60) + '分钟');
      if (ms.remain === 10) speak('最后十秒');
      msRender();
      return;
    }
    msFinish(true);
  }

  function msStartTimer() {
    if (ms.timer) window.clearInterval(ms.timer);
    ms.timer = window.setInterval(msTick, 1000);
  }

  function msStopTimer() {
    if (ms.timer) { window.clearInterval(ms.timer); ms.timer = null; }
  }

  function msStart() {
    msStopTimer();
    stopSpeech();
    ms.plan = motion.plan;
    ms.paused = false;
    ms.finished = false;
    $('ms-name').textContent = motion.plan.name;
    $('ms-pause').classList.remove('paused');
    $('ms-pause-label').textContent = '暂停';
    var muteBtnEl = $('btn-motion-mute');
    if (muteBtnEl) muteBtnEl.setAttribute('aria-pressed', String(muted));
    document.querySelectorAll('#view-motion-session .voice-on, #view-motion-session .voice-off').forEach(function (el) { el.hidden = muted ? (el.classList.contains('voice-on')) : (el.classList.contains('voice-off')); });
    showView('motion-session');
    if (motion.plan.unit === 'rep') {
      // 深蹲按个数：走已用时间跑表，暂停/继续随时可用，做完手动点"完成运动"
      ms.elapsed = 0;
      ms.total = 0;
      ms.remain = 0;
      ms.phase = 'main';
      msRender();
      msStartTimer();
      msSpeakPhase();
    } else {
      ms.total = motion.plan.duration * 60;
      ms.remain = ms.total;
      ms.phase = 'warmup';
      msRender();
      msStartTimer();
      msSpeakPhase();
    }
  }

  function msPause() {
    if (ms.paused) {
      ms.paused = false;
      msStartTimer();
      $('ms-pause').classList.remove('paused');
      $('ms-pause-label').textContent = '暂停';
      msRender();
      if (ms.phase) msSpeakPhase();
    } else {
      ms.paused = true;
      msStopTimer();
      stopSpeech();
      $('ms-pause').classList.add('paused');
      $('ms-pause-label').textContent = '继续';
      msRender();
    }
  }

  function msFinish(auto) {
    // 不加"只执行一次"的锁：任何时候点都能进完成页
    ms.finished = true;
    ms.paused = false;
    msStopTimer();
    stopSpeech();
    $('ms-pause').classList.remove('paused');
    $('ms-pause-label').textContent = '暂停';
    if (auto) speak('运动完成，做得很好！记得去提交今天的打卡。');
    var plan = ms.plan || motion.plan;
    $('md-summary').textContent = plan.name + ' · ' + plan.duration + (plan.unit === 'rep' ? ' 个' : ' 分钟');
    $('md-check').checked = false;
    $('md-note').classList.remove('error');
    $('md-note').textContent = '提交后只记下今天已完成，不保存累计天数';
    showView('motion-done');
  }

  function motionSubmit() {
    if (!motion.plan) return;
    var check = $('md-check');
    if (!check.checked) {
      var note = $('md-note');
      note.classList.add('error');
      note.textContent = '请先勾选"我已认真完成今日运动"，再提交打卡';
      return;
    }
    motion.done = true;
    motion.today = todayKey();
    saveMotion();
    renderMotionHome();
    speak('今天已经打卡完成，辛苦了。');
    showView('motion-home');
  }

  /* ---------- 疗法步骤脚本（内容依据用户提供的放松疗法原文） ---------- */

  var MUSCLES = [
    '双手和前臂',
    '上臂和肩膀',
    '颈部',
    '面部',
    '胸部和腹部',
    '大腿',
    '小腿',
    '双脚'
  ];

  var MED_PARTS = [
    '额头',
    '眉心与双眼',
    '下颌',
    '颈部',
    '双肩',
    '双臂与双手',
    '胸部和腹部',
    '后背',
    '臀部',
    '大腿',
    '小腿',
    '双脚'
  ];

  /* 腹式呼吸：吸气 4 秒、呼气 6 秒，循环至所选时长 */
  function buildBreath(minutes) {
    var steps = [];
    var totalMs = minutes * 60 * 1000;
    var guide = {
      phase: 'guide',
      label: '准备',
      text: '腹式呼吸：躺下后，吸气 4 秒、呼气 6 秒，循环 5 到 10 分钟。重点是呼气拉长，让心率慢下来。',
      speak: '腹式呼吸。躺下后，吸气四秒，呼气六秒，循环五到十分钟。重点是呼气拉长，让心率慢下来。',
      dur: 12
    };
    var done = {
      phase: 'done',
      label: '收尾',
      text: '练习完成，带着放松的感觉，慢慢入睡。',
      speak: '练习完成。带着放松的感觉，慢慢入睡。',
      dur: 6
    };
    steps.push(guide);
    var fixed = guide.dur + done.dur;
    var cycles = Math.max(1, Math.floor((minutes * 60 - fixed) / 10));
    for (var i = 0; i < cycles; i++) {
      steps.push({ phase: 'inhale', label: '吸气', text: '鼻子慢慢吸气 4 秒，让腹部鼓起来。', speak: '慢慢吸气', dur: 4 });
      steps.push({ phase: 'exhale', label: '呼气', text: '嘴巴缓缓呼气 6 秒，呼气比吸气长，让心率慢下来。', speak: '缓缓呼气', dur: 6 });
    }
    steps.push(done);
    return steps;
  }

  /* 渐进式肌肉放松：从手到头到脚，每个肌群收紧 5 秒、放松 15 秒 */
  function buildRelax(rounds) {
    var steps = [];
    steps.push({
      phase: 'guide',
      label: '准备',
      text: '渐进式肌肉放松：从手到头到脚，每个肌群收紧 5 秒、放松 15 秒，能明显降低身体的紧绷感。',
      speak: '渐进式肌肉放松。从手到头到脚，每个肌群收紧五秒、放松十五秒，能明显降低身体的紧绷感。',
      dur: 12
    });
    var r = Math.max(1, rounds);
    for (var n = 0; n < r; n++) {
      for (var i = 0; i < MUSCLES.length; i++) {
        var m = MUSCLES[i];
        steps.push({
          phase: 'tense',
          label: '收紧',
          text: '现在收紧' + m + '，感受这种紧绷，保持 5 秒。',
          speak: '轻轻收紧' + m,
          dur: 5
        });
        steps.push({
          phase: 'relax',
          label: '放松',
          text: '放松' + m + '，感受它慢慢松开、沉向床面，停留 15 秒。',
          speak: '放松' + m + '，慢慢松开',
          dur: 15
        });
      }
    }
    steps.push({
      phase: 'done',
      label: '收尾',
      text: '很好，全身都放松下来了。带着这份放松，慢慢入睡。',
      speak: '很好，全身都放松下来了。带着这份放松，慢慢入睡。',
      dur: 8
    });
    return steps;
  }

  /* 正念冥想 · 身体扫描：开场 → 呼吸觉察 → 身体扫描 → 意象引导 → 呼吸填充 → 收尾 */
  function buildMeditate(minutes) {
    var steps = [];
    steps.push({
      phase: 'guide',
      label: '准备',
      text: '正念冥想：睡前 10 到 20 分钟，跟着语音做专注呼吸或身体扫描。如果思绪乱飞，就想象一个平静的画面。请以舒服的姿势躺好，轻轻闭上眼睛。',
      speak: '正念冥想。睡前十到二十分钟，跟着语音做专注呼吸，或身体扫描，有中等强度的证据显示，它能改善睡眠质量。如果思绪乱飞，就想象一个平静的画面。现在，请以舒服的姿势躺好，轻轻闭上眼睛。',
      dur: 30
    });
    // 呼吸觉察：6 个呼吸
    for (var i = 0; i < 6; i++) {
      steps.push({ phase: 'inhale', label: '吸气', text: '跟着我的节奏，鼻子慢慢吸气。', speak: '慢慢吸气', dur: 4 });
      steps.push({ phase: 'exhale', label: '呼气', text: '缓缓呼气，把注意力留在呼吸上。', speak: '缓缓呼气', dur: 6 });
    }
    // 身体扫描
    for (var j = 0; j < MED_PARTS.length; j++) {
      var part = MED_PARTS[j];
      steps.push({
        phase: 'scan',
        label: '扫描',
        text: '把注意力带到' + part + '，感受它的温度、重量，和它接触床面的感觉。',
        speak: '把注意力带到' + part + '，感受它的温度、重量，以及它接触床面的感觉。',
        dur: 25
      });
    }
    // 意象引导
    steps.push({
      phase: 'imagery',
      label: '想象',
      text: '如果思绪乱飞，就想象一个平静的画面：月光下的湖面，或是微风拂过的森林，让画面慢慢展开。',
      speak: '如果思绪乱飞，就想象一个平静的画面。月光下的湖面，或是微风拂过的森林，让画面慢慢展开。',
      dur: 40
    });
    var done = {
      phase: 'done',
      label: '收尾',
      text: '练习完成，带着这份平静，慢慢入睡。',
      speak: '练习完成。带着这份平静，慢慢入睡。',
      dur: 25
    };
    var fixed = 30 + 60 + 25 * MED_PARTS.length + 40 + done.dur;
    var fillSecs = minutes * 60 - fixed;
    if (fillSecs > 0) {
      var cycles = Math.floor(fillSecs / 10);
      for (var k = 0; k < cycles; k++) {
        steps.push({ phase: 'inhale', label: '吸气', text: '继续专注呼吸，吸气。', speak: '慢慢吸气', dur: 4 });
        steps.push({ phase: 'exhale', label: '呼气', text: '呼气，让身体一点一点沉下来。', speak: '缓缓呼气', dur: 6 });
      }
    }
    steps.push(done);
    return steps;
  }

  var THERAPIES = {
    breath: { name: '腹式呼吸', build: buildBreath },
    relax: { name: '渐进式肌肉放松', build: buildRelax },
    meditate: { name: '正念冥想 · 身体扫描', build: buildMeditate }
  };

  var selected = { breath: 5, relax: 1, meditate: 10 };

  /* ---------- 练习会话引擎 ---------- */
  var session = {
    steps: [],
    idx: 0,
    remain: 0,
    totalMs: 0,
    doneMs: 0,
    paused: false,
    timer: null,
    therapyName: ''
  };

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  var VIEWS = ['portal', 'home', 'session', 'done', 'motion-home', 'motion-session', 'motion-done', 'tips', 'reading'];

  function showView(name) {
    for (var i = 0; i < VIEWS.length; i++) {
      $('view-' + VIEWS[i]).hidden = (VIEWS[i] !== name);
    }
  }

  function updateProgress() {
    var remainingTotal = 0;
    for (var i = session.idx; i < session.steps.length; i++) {
      remainingTotal += session.steps[i].dur * 1000;
    }
    remainingTotal = remainingTotal - (session.steps[session.idx].dur * 1000 - session.remain);
    var pct = Math.max(0, Math.min(100, (1 - remainingTotal / session.totalMs) * 100));
    $('progress-bar').style.width = pct.toFixed(1) + '%';
    var sec = Math.max(0, Math.round(remainingTotal / 1000));
    $('session-sub').textContent = '剩余 ' + pad(Math.floor(sec / 60)) + ':' + pad(sec % 60);
  }

  function phaseScale(phase, p) {
    // p: 当前步骤进度 0→1
    if (phase === 'inhale') return 1 + 0.16 * p;
    if (phase === 'exhale') return 1.16 - 0.16 * p;
    if (phase === 'relax') return 1 + 0.08 * p;
    if (phase === 'tense') return 1;
    // 引导、扫描、想象、收尾：缓慢微呼吸
    return 1 + 0.05 * Math.sin(p * Math.PI * 2);
  }

  function renderStep() {
    var s = session.steps[session.idx];
    var ring = document.querySelector('.breath-ring');
    ring.classList.remove('phase-inhale', 'phase-exhale', 'phase-tense', 'phase-relax', 'phase-rest');
    $('stage-label').textContent = s.label;
    $('stage-count').textContent = String(Math.max(1, Math.ceil(session.remain / 1000)));
    $('stage-text').textContent = s.text;
    var p = 1 - session.remain / (s.dur * 1000);
    ring.style.transform = 'translate(-50%, -50%) scale(' + phaseScale(s.phase, Math.max(0, Math.min(1, p))).toFixed(4) + ')';
    updateProgress();
  }

  function enterStep() {
    var s = session.steps[session.idx];
    session.remain = s.dur * 1000;
    renderStep();
    if (s.speak) speak(s.speak);
  }

  function tick() {
    session.remain -= 100;
    if (session.remain <= 0) {
      session.idx += 1;
      if (session.idx >= session.steps.length) {
        stopTimer();
        stopSpeech();
        finishSession();
        return;
      }
      enterStep();
      return;
    }
    renderStep();
  }

  function startTimer() {
    stopTimer();
    session.timer = window.setInterval(tick, 100);
  }

  function stopTimer() {
    if (session.timer) {
      window.clearInterval(session.timer);
      session.timer = null;
    }
  }

  function startSession(therapyId, opt) {
    var t = THERAPIES[therapyId];
    session.therapyName = t.name;
    session.steps = t.build(opt);
    session.idx = 0;
    session.paused = false;
    session.totalMs = 0;
    session.steps.forEach(function (s) { session.totalMs += s.dur * 1000; });
    $('session-therapy-name').textContent = t.name;
    $('btn-pause').classList.remove('paused');
    $('pause-label').textContent = '暂停';
    showView('session');
    enterStep();
    startTimer();
    if (noise.enabled) noiseStart();
    updateNoiseButton();
  }

  function pauseSession() {
    if (session.paused) return;
    session.paused = true;
    stopTimer();
    stopSpeech();
    noiseStop();
    $('btn-pause').classList.add('paused');
    $('pause-label').textContent = '继续';
  }

  function resumeSession() {
    if (!session.paused) return;
    session.paused = false;
    startTimer();
    $('btn-pause').classList.remove('paused');
    $('pause-label').textContent = '暂停';
    var s = session.steps[session.idx];
    if (s && s.speak) speak(s.speak);
    if (noise.enabled) noiseStart();
  }

  function finishSession() {
    var name = session.therapyName;
    var descs = {
      '腹式呼吸': '一呼一吸之间，身体已经松了下来。带着这份放松，慢慢入睡吧。晚安。',
      '渐进式肌肉放松': '紧绷的肌肉已经松开，身体沉进床里。带着这份放松，慢慢入睡吧。晚安。',
      '正念冥想 · 身体扫描': '身体和思绪都安静下来了。带着这份平静，慢慢入睡吧。晚安。'
    };
    $('done-desc').textContent = descs[name] || '带着这份放松，慢慢入睡吧。晚安。';
    stopSpeech();
    noiseStop();
    showView('done');
  }

  function endSession() {
    stopTimer();
    stopSpeech();
    noiseStop();
    session.paused = false;
    showView('home');
  }

  /* ---------- 首页交互 ---------- */
  var cards = document.querySelectorAll('.therapy-card');

  function applyChipState(card) {
    var id = card.getAttribute('data-therapy');
    var chips = card.querySelectorAll('.opt-chip');
    for (var i = 0; i < chips.length; i++) {
      var chip = chips[i];
      var val = chip.getAttribute('data-min') || chip.getAttribute('data-round');
      chip.classList.toggle('active', Number(val) === selected[id]);
    }
  }

  cards.forEach(function (card) {
    var id = card.getAttribute('data-therapy');
    applyChipState(card);

    card.querySelectorAll('.opt-chip').forEach(function (chip) {
      chip.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var min = chip.getAttribute('data-min');
        var round = chip.getAttribute('data-round');
        selected[id] = Number(min !== null ? min : round);
        applyChipState(card);
      });
    });

    card.addEventListener('click', function () {
      var opt = selected[id];
      startSession(id, opt);
    });
  });

  /* ---------- 会话视图交互 ---------- */
  $('btn-pause').addEventListener('click', function () {
    if (session.paused) resumeSession();
    else pauseSession();
  });

  $('btn-end').addEventListener('click', endSession);
  $('btn-close').addEventListener('click', endSession);
  $('btn-home').addEventListener('click', function () { showView('portal'); });

  $('btn-mute').addEventListener('click', function () {
    muted = !muted;
    if (muted) stopSpeech();
    $('btn-mute').setAttribute('aria-pressed', String(muted));
    $('btn-mute').setAttribute('aria-label', muted ? '打开语音播报' : '关闭语音播报');
    $('btn-mute').title = muted ? '语音已关闭，点击打开' : '语音已开启，点击关闭';
    document.querySelector('.voice-on').hidden = muted;
    document.querySelector('.voice-off').hidden = !muted;
  });

  $('btn-voice').addEventListener('click', function () {
    toggleVoicePanel();
  });

  $('voice-panel-close').addEventListener('click', function () {
    toggleVoicePanel(false);
  });

  $('btn-noise').addEventListener('click', function () {
    noise.enabled = !noise.enabled;
    try { localStorage.setItem('sleep-helper-noise', noise.enabled ? 'on' : 'off'); } catch (e) { /* 忽略 */ }
    if (noise.enabled) {
      // 若正在练习（且未暂停）则立即起播
      if (session.timer && !session.paused) noiseStart();
    } else {
      noiseStop();
    }
    updateNoiseButton();
  });

  /* ---------- 睡前阅读计时（时长 5/10/15/20/25 分钟自选，柔和语音播报） ---------- */
  var rd = {
    total: 25 * 60,
    remain: 25 * 60,
    running: false,
    paused: false,
    finished: false,
    timer: null
  };
  var RD_MIN_WORDS = { 5: '五', 10: '十', 15: '十五', 20: '二十', 25: '二十五' };
  var RD_RING_C = 2 * Math.PI * 112;

  function rdRender() {
    $('rd-count').textContent = pad(Math.floor(rd.remain / 60)) + ':' + pad(rd.remain % 60);
    var elapsed = rd.total - rd.remain;
    $('rd-ring').style.strokeDashoffset = (RD_RING_C * elapsed / rd.total).toFixed(1);
    var phase = $('rd-phase');
    var guide = $('rd-guide-text');
    if (rd.finished) {
      phase.textContent = '阅读完成';
      guide.textContent = '合上书，带着这份安静，准备入睡。';
    } else if (rd.paused) {
      phase.textContent = '已暂停';
      guide.textContent = '暂停中，休息一下，随时继续。';
    } else if (rd.running) {
      phase.textContent = '阅读中';
      guide.textContent = '慢慢翻页，享受文字，别着急读完。';
    } else {
      phase.textContent = '准备开始';
      guide.textContent = '安静的坐下来，翻开纸质书，享受这一刻。';
    }
    rdSyncControls();
  }

  // 按钮随状态显隐：未开始只留"开始阅读"，进行中才是"暂停/继续 + 结束"，结束后只留"再读一次"
  function rdSyncControls() {
    var started = rd.running;
    $('rd-start').hidden = started;
    $('rd-start').textContent = rd.finished ? '再读一次' : '开始阅读';
    $('rd-pause').hidden = !started;
    $('rd-finish').hidden = !started;
  }

  // 阅读计时使用更柔和的声音：语速再慢一点、音调整体放低，像在耳边轻声说话，去掉机械感
  function rdSpeak(text) { speak(text, { rate: 0.7, pitch: 1.0 }); }

  function rdTick() {
    if (!rd.running || rd.paused) return;
    rd.remain -= 1;
    // 每满 5 分钟播报一次剩余时间
    var elapsed = rd.total - rd.remain;
    if (rd.remain > 0 && elapsed > 0 && elapsed % 300 === 0) {
      var leftMin = Math.round(rd.remain / 60);
      if (leftMin <= 5) rdSpeak('还有五分钟。慢慢收尾，准备入睡。');
      else rdSpeak('还有' + (RD_MIN_WORDS[leftMin] || leftMin) + '分钟。不用着急读完，享受眼前这一页就好。');
    }
    if (rd.remain === 10) rdSpeak('最后十秒。');
    if (rd.remain <= 0) {
      rdFinish(true);
      return;
    }
    rdRender();
  }

  function rdStartTimer() {
    if (rd.timer) window.clearInterval(rd.timer);
    rd.timer = window.setInterval(rdTick, 1000);
  }

  function rdStopTimer() {
    if (rd.timer) { window.clearInterval(rd.timer); rd.timer = null; }
  }

  function rdStart() {
    rd.remain = rd.total;
    rd.running = true;
    rd.paused = false;
    rd.finished = false;
    $('rd-start').hidden = true;
    $('rd-pause').disabled = false;
    $('rd-finish').disabled = false;
    $('rd-pause-label').textContent = '暂停';
    rdRender();
    rdStartTimer();
    var min = Math.round(rd.total / 60);
    rdSpeak('现在开始，' + (RD_MIN_WORDS[min] || min) + '分钟的睡前阅读。放下手机，翻开书，跟着文字，慢慢放松下来。');
  }

  function rdPause() {
    if (!rd.running || rd.paused || rd.finished) return;
    rd.paused = true;
    rdStopTimer();
    stopSpeech();
    $('rd-pause-label').textContent = '继续';
    rdRender();
  }

  function rdResume() {
    if (!rd.paused || rd.finished) return;
    rd.paused = false;
    rdStartTimer();
    $('rd-pause-label').textContent = '暂停';
    rdRender();
  }

  function rdFinish(auto) {
    if (rd.finished) return;
    rd.finished = true;
    rd.running = false;
    rdStopTimer();
    if (auto) rdSpeak('阅读时间到，合上书，准备入睡。');
    else rdSpeak('好的，阅读结束，准备入睡。');
    $('rd-start').hidden = false;
    $('rd-start').textContent = '再读一次';
    $('rd-pause').disabled = true;
    $('rd-finish').disabled = true;
    rdRender();
  }

  /* ---------- 门户与日间运动交互 ---------- */
  $('go-night').addEventListener('click', function () { showView('home'); });
  $('go-motion').addEventListener('click', function () {
    ensureTodayPlan();
    renderMotionHome();
    showView('motion-home');
  });
  $('go-tips').addEventListener('click', function () { showView('tips'); });
  $('go-reading').addEventListener('click', function () {
    rdRender();
    showView('reading');
  });
  $('btn-back-portal').addEventListener('click', function () { showView('portal'); });
  $('motion-back-home').addEventListener('click', function () { showView('portal'); });
  $('tips-back').addEventListener('click', function () { showView('portal'); });
  $('reading-back').addEventListener('click', function () { showView('portal'); });

  $('rd-start').addEventListener('click', rdStart);
  $('rd-pause').addEventListener('click', function () {
    if (rd.paused) rdResume();
    else rdPause();
  });
  $('rd-finish').addEventListener('click', function () { rdFinish(false); });

  // 阅读时长选择（5/10/15/20/25 分钟）；阅读进行中不允许切换
  document.querySelectorAll('#rd-durations .rd-dur').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (rd.running) return;
      document.querySelectorAll('#rd-durations .rd-dur').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      rd.total = parseInt(btn.dataset.min, 10) * 60;
      rd.remain = rd.total;
      rd.finished = false;
      $('rd-start').hidden = false;
      $('rd-start').textContent = '开始阅读';
      $('rd-pause').disabled = true;
      $('rd-finish').disabled = true;
      $('rd-pause-label').textContent = '暂停';
      rdRender();
    });
  });

  $('btn-motion-start').addEventListener('click', function () {
    ensureTodayPlan();
    // 已打卡也可以再练一次，不再强制跳日历（避免"点不进去"）
    msStart();
  });

  $('motion-session-back').addEventListener('click', function () {
    ms.finished = false;
    ms.paused = false;
    msStopTimer();
    stopSpeech();
    $('ms-pause').classList.remove('paused');
    $('ms-pause-label').textContent = '暂停';
    showView('motion-home');
  });

  // 运动完成页左上角退出：误点进来也能退回运动首页，不强制打卡
  $('md-back').addEventListener('click', function () {
    stopSpeech();
    ms.finished = false;
    ms.paused = false;
    $('ms-pause').classList.remove('paused');
    $('ms-pause-label').textContent = '暂停';
    showView('motion-home');
  });

  $('ms-pause').addEventListener('click', function () {
    msPause();
  });

  $('ms-finish').addEventListener('click', function () { msFinish(false); });

  $('btn-motion-submit').addEventListener('click', motionSubmit);

  /* ---------- 初始化 ---------- */
  // 移动端第一次触摸时解锁音频（iOS / Android 需要用户手势才允许出声）
  var audioUnlocked = false;
  function unlockAudio() {
    if (audioUnlocked) return;
    audioUnlocked = true;
    try {
      if (noise.ctx && noise.ctx.state === 'suspended') noise.ctx.resume();
    } catch (e) { /* 忽略 */ }
    // 首次触摸时静音预热一段预录音频，让后续语音段落能连续自动播放（手机端必需）
    try {
      var any = null;
      for (var k in AUDIO_MAP) { any = AUDIO_MAP[k]; break; }
      if (any) {
        var warm = new Audio(any);
        warm.volume = 0;
        var wp = warm.play();
        if (wp && typeof wp.catch === 'function') wp.catch(function () {});
      }
    } catch (e2) { /* 忽略 */ }
  }
  document.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
  document.addEventListener('touchstart', unlockAudio, { once: true, passive: true });

  envNotice();
  initVoice();
  updateNoiseButton();
  loadMotion();
  ensureTodayPlan();
  renderMotionHome();
  showView('portal');

  // 语音清单导出：供离线合成音频使用（运行时不依赖）
  window.__collectSpeaks = function () {
    var out = [];
    var push = function (s) { var t = String(s || '').trim(); if (t && out.indexOf(t) === -1) out.push(t); };
    [5, 10].forEach(function (m) { buildBreath(m).forEach(function (st) { push(st.speak); }); });
    [1, 2].forEach(function (r) { buildRelax(r).forEach(function (st) { push(st.speak); }); });
    [10, 15, 20].forEach(function (m) { buildMeditate(m).forEach(function (st) { push(st.speak); }); });
    push('你好，今晚我们一起放松入睡。跟着我，慢慢地吸气，缓缓地呼气。');
    push('先做两分钟热身：原地活动手腕脚踝，转转肩膀，放松身体。');
    push('进入放松阶段：放慢速度，深呼吸，让心率慢慢降下来。');
    push('最后十秒');
    push('运动完成，做得很好！记得去提交今天的打卡。');
    push('今天已经打卡完成，辛苦了。');
    for (var i = 1; i <= 15; i++) push('还有' + i + '分钟');
    MOTION_POOL.forEach(function (it) {
      if (it.unit === 'rep') push('今日目标：深蹲' + it.duration + '个。要领是，' + it.speech + '做完后，点完成运动。');
      else push('现在开始今日运动：' + it.name + '，共' + it.duration + '分钟。要领是，' + it.speech);
    });
    [5, 10, 15, 20, 25].forEach(function (m) { push('现在开始，' + RD_MIN_WORDS[m] + '分钟的睡前阅读。放下手机，翻开书，跟着文字，慢慢放松下来。'); });
    [10, 15, 20].forEach(function (m) { push('还有' + RD_MIN_WORDS[m] + '分钟。不用着急读完，享受眼前这一页就好。'); });
    push('还有五分钟。慢慢收尾，准备入睡。');
    push('最后十秒。');
    push('阅读时间到，合上书，准备入睡。');
    push('好的，阅读结束，准备入睡。');
    return out;
  };

  // 调试导出：把清单挂到 DOM，便于外部读取（不影响运行）
  var so = document.getElementById('speaks-out');
  if (so) {
    var allTexts = window.__collectSpeaks();
    var missing = allTexts.filter(function (t) { return !audioSrcFor(t); });
    so.value = JSON.stringify({ count: allTexts.length, missing: missing });
  }
})();
