const MAX_TAGS = 10;

const tagInput = document.getElementById('tagInput');
const countTip = document.getElementById('countTip');
const fillBtn = document.getElementById('fillBtn');
const clearBtn = document.getElementById('clearBtn');
const statusEl = document.getElementById('status');
const skipDup = document.getElementById('skipDup');
const keepHistory = document.getElementById('keepHistory');

// 读取上次保存的标签内容
chrome.storage.local.get(['tags', 'skipDup', 'keepHistory'], (data) => {
  if (typeof data.tags === 'string') tagInput.value = data.tags;
  if (typeof data.skipDup === 'boolean') skipDup.checked = data.skipDup;
  if (typeof data.keepHistory === 'boolean') keepHistory.checked = data.keepHistory;
  updateCount();
  toggleClearBtn();
});

function parseTags(raw, dedup) {
  const parts = raw
    .split(/[\s,，、;；\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    if (dedup) {
      if (seen.has(p)) continue;
      seen.add(p);
    }
    out.push(p);
  }
  return out;
}

function updateCount() {
  const tags = parseTags(tagInput.value, skipDup.checked);
  countTip.textContent = `已识别 ${tags.length} 个标签`;
}

function toggleClearBtn() {
  clearBtn.classList.toggle('visible', tagInput.value.trim().length > 0);
}

tagInput.addEventListener('input', () => {
  updateCount();
  toggleClearBtn();
});
function saveOptions() {
  chrome.storage.local.set({ skipDup: skipDup.checked, keepHistory: keepHistory.checked });
}

skipDup.addEventListener('change', () => { updateCount(); saveOptions(); });
keepHistory.addEventListener('change', saveOptions);

clearBtn.addEventListener('click', () => {
  chrome.storage.local.remove(['tags']);
  tagInput.value = '';
  tagInput.dispatchEvent(new Event('input'));
  tagInput.focus();
});

function setStatus(text, type) {
  statusEl.textContent = text;
  statusEl.className = 'status' + (type ? ' ' + type : '');
}

fillBtn.addEventListener('click', async () => {
  let tags = parseTags(tagInput.value, skipDup.checked);

  if (tags.length === 0) {
    setStatus('请先填入标签。', 'err');
    return;
  }

  // 保存开关设置；标签内容按“记住上次内容”决定是否保存
  saveOptions();
  if (keepHistory.checked) {
    chrome.storage.local.set({ tags: tagInput.value });
  } else {
    chrome.storage.local.remove(['tags']);
  }

  let truncated = false;
  if (tags.length > MAX_TAGS) {
    tags = tags.slice(0, MAX_TAGS);
    truncated = true;
  }

  fillBtn.disabled = true;
  setStatus('正在填写…', 'warn');

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !/^https:\/\/member\.bilibili\.com\//.test(tab.url || '')) {
      setStatus('请先打开 B站创作中心投稿页面再填写。', 'err');
      fillBtn.disabled = false;
      return;
    }

    // 确保 content script 已注入（兼容未静态注入的情况）
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });

    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'BILI_FILL_TAGS', tags });

    if (!resp) {
      setStatus('未收到页面响应，请刷新投稿页后重试。', 'err');
    } else if (resp.added > 0) {
      const msg = `成功填入 ${resp.added} 个标签` +
        (resp.existing ? `，跳过已有 ${resp.existing} 个` : '') +
        (resp.failed && resp.failed.length ? `，失败 ${resp.failed.length} 个` : '') +
        (resp.limitSkipped ? `；已达 10 个上限，剩余 ${resp.limitSkipped} 个未填` : '') +
        (truncated ? `；超出上限，仅填前 ${MAX_TAGS} 个` : '');
      setStatus(msg, resp.failed && resp.failed.length ? 'warn' : 'ok');
      if (resp.failed && resp.failed.length) console.warn('失败标签：', resp.failed);
    } else if (resp.limitReached) {
      setStatus('标签已达 10 个上限，无需重复填写。', 'warn');
    } else {
      setStatus(resp.message || '填写失败，请检查页面状态。', 'err');
    }
  } catch (e) {
    console.error(e);
    setStatus('填写出错：' + (e && e.message ? e.message : e), 'err');
  } finally {
    fillBtn.disabled = false;
  }
});
