/**
 * B站标签快填 - 内容脚本
 * 在创作中心投稿页定位标签输入框，逐个模拟输入并回车创建蓝色标签胶囊。
 * 校验不依赖具体 class：通过标签框容器 + 胶囊文本 + 关闭按钮做通用识别。
 */
(() => {
  const MAX_TAGS = 10;
  const STEP_DELAY = 450; // 每个标签之间的等待毫秒数，等胶囊渲染完成
  const INPUT_TIMEOUT = 5000; // 等待输入框出现的最长时间

  // 避免重复注册消息监听
  if (window.__biliTagQuickfillInjected) {
    return;
  }
  window.__biliTagQuickfillInjected = true;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** 定位标签输入框：优先按 placeholder 匹配，再按“标签”标题附近兜底 */
  function findTagInput() {
    const byPlaceholder = document.querySelector(
      'input[placeholder*="回车"], input[placeholder*="Enter"], input[placeholder*="创建标签"]'
    );
    if (byPlaceholder) return byPlaceholder;

    const labels = Array.from(document.querySelectorAll('label, div, span')).filter((el) => {
      const t = (el.textContent || '').trim();
      return t === '标签';
    });
    for (const lab of labels) {
      const container = lab.closest('div, section, form');
      if (container) {
        const input = container.querySelector('input[type="text"], input:not([type])');
        if (input) return input;
      }
    }
    return null;
  }

  async function waitForInput() {
    const start = Date.now();
    while (Date.now() - start < INPUT_TIMEOUT) {
      const el = findTagInput();
      if (el) return el;
      await sleep(200);
    }
    return null;
  }

  /** 从输入框向上找到“标签框”容器（包含“还可以添加 / 创建标签”提示文字的最内层祖先） */
  function getTagBox(input) {
    let el = input;
    for (let i = 0; i < 8 && el; i++) {
      const txt = el.innerText || '';
      if (/还可以添加|按回车|创建标签/.test(txt)) return el;
      el = el.parentElement;
    }
    return input.parentElement || document.body;
  }

  /** 读取页面官方剩余可填名额：优先解析“还可以添加 N 个标签”，解析不到再按 10 - 已识别胶囊数兜底 */
  function readRemaining(box, existing) {
    const text = box.innerText || '';
    const m = text.match(/还可以?添加\s*(\d+)\s*个/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n)) return Math.min(MAX_TAGS, Math.max(0, n));
    }
    return Math.max(0, MAX_TAGS - existing.size);
  }

  /** 去掉文本末尾的关闭符号与空白 */
  function cleanText(s) {
    return (s || '').replace(/[×✕✖xX\s]+$/g, '').trim();
  }

  /**
   * 通用读取标签框内已生成的胶囊文本集合。
   * 优先识别“带关闭按钮/×”的短文本节点；识别不到再退回按行拆分文本。
   */
  function readChipTexts(box) {
    const texts = new Set();
    const nodes = box.querySelectorAll('span, div, a, button, li, em');
    nodes.forEach((n) => {
      const own = cleanText(n.textContent);
      if (!own || own.length > 24 || own.length < 1) return;
      const hasClose =
        n.querySelector('svg, i, [class*="close"], [class*="del"], [class*="remove"]') != null ||
        /[×✕✖]/.test(n.textContent || '');
      if (hasClose) texts.add(own);
    });

    if (texts.size === 0) {
      (box.innerText || '')
        .split(/\n/)
        .map((s) => cleanText(s))
        .filter((s) => s && s.length <= 24 && !/还可以添加|按回车|创建标签|推荐标签/.test(s))
        .forEach((s) => texts.add(s));
    }
    return texts;
  }

  /** 用原生 setter 写值并派发 input 事件，让 Vue/React 受控组件感知 */
  function setNativeValue(input, value) {
    const proto = Object.getPrototypeOf(input);
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function dispatchKey(input, key, keyCode) {
    const opts = {
      key,
      code: 'Enter',
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
    };
    input.dispatchEvent(new KeyboardEvent('keydown', opts));
    input.dispatchEvent(new KeyboardEvent('keypress', opts));
    input.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  async function fillTags(tags) {
    const input = await waitForInput();
    if (!input) {
      return { ok: false, message: '未找到标签输入框，请确认已进入投稿填写页面。' };
    }

    const box = getTagBox(input);
    const existing = readChipTexts(box);
    let remaining = readRemaining(box, existing);
    const added = [];
    const failed = [];
    const limitSkipped = [];
    let skippedExisting = 0;

    const toFill = tags.slice(0, MAX_TAGS);

    // 页面标签已满 10 个：直接判定满额，不再逐个尝试，不计为失败
    if (remaining <= 0) {
      return {
        ok: true,
        added: 0,
        existing: existing.size,
        failed: [],
        limitReached: true,
        limitSkipped: toFill.length,
      };
    }

    for (const tag of toFill) {
      if (existing.has(tag)) {
        skippedExisting++;
        continue;
      }

      // 剩余名额用完：后续候选因上限未填，不计为失败
      if (remaining <= 0) {
        limitSkipped.push(tag);
        continue;
      }

      input.focus();
      setNativeValue(input, tag);
      await sleep(120);
      dispatchKey(input, 'Enter', 13);

      // 轮询等待胶囊生成：胶囊文本出现即视为成功
      let created = false;
      for (let i = 0; i < 6; i++) {
        await sleep(STEP_DELAY / 3);
        const now = readChipTexts(box);
        if (now.has(tag)) {
          created = true;
          break;
        }
        // 输入框已被清空但胶囊还没读到，再等一轮
        if (input.value.trim() === '') continue;
      }

      if (created) {
        added.push(tag);
        existing.add(tag);
        remaining--;
      } else {
        failed.push(tag);
        // 失败后清空输入框，避免残留文字影响下一个
        setNativeValue(input, '');
      }
    }

    // 调试用：把标签框和候选胶囊的 class 打到控制台，便于后续改版适配
    console.debug('[B站标签快填] 标签框 class=', box.className);
    console.debug('[B站标签快填] 当前胶囊=', Array.from(readChipTexts(box)));

    return {
      ok: failed.length === 0,
      added: added.length,
      existing: skippedExisting,
      failed,
      limitSkipped: limitSkipped.length,
      limitReached: remaining <= 0 && added.length === 0,
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'BILI_FILL_TAGS') {
      fillTags(msg.tags || [])
        .then(sendResponse)
        .catch((e) => {
          console.error(e);
          sendResponse({ ok: false, message: String((e && e.message) || e) });
        });
      return true; // 异步响应
    }
  });
})();
