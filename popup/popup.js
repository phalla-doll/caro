(function () {
  'use strict';

  const DEFAULT_SETTINGS = {
    downloadMode: 'subfolder',
    includeMetadata: true,
    includeSinglePhotos: true,
    includeSingleVideos: true,
    hideAds: true,
    baseFolder: 'X_Carousels',
    minSlides: 2,
    syncMode: 'local',
    apiUrl: '',
    apiKey: ''
  };

  const form = document.getElementById('settingsForm');
  const savedCountEl = document.getElementById('savedCount');
  const downloadModeEl = document.getElementById('downloadMode');
  const baseFolderEl = document.getElementById('baseFolder');
  const minSlidesEl = document.getElementById('minSlides');
  const includeSinglePhotosRowEl = document.getElementById('includeSinglePhotosRow');
  const includeSinglePhotosEl = document.getElementById('includeSinglePhotos');
  const includeSingleVideosRowEl = document.getElementById('includeSingleVideosRow');
  const includeSingleVideosEl = document.getElementById('includeSingleVideos');
  const includeMetadataEl = document.getElementById('includeMetadata');
  const hideAdsEl = document.getElementById('hideAds');
  const instagramReelsEnabledEl = document.getElementById('instagramReelsEnabled');
  const instagramPhotosEnabledEl = document.getElementById('instagramPhotosEnabled');
  const instagramStatusEl = document.getElementById('instagramStatus');
  const scopeBadgeEl = document.getElementById('scopeBadge');
  const scopeLabelEl = document.getElementById('scopeLabel');
  const syncModeEl = document.getElementById('syncMode');
  const cloudFieldsEl = document.getElementById('cloudFields');
  const subfolderTipEl = document.getElementById('subfolderTip');
  const pathPreviewEl = document.getElementById('pathPreview');
  const apiUrlEl = document.getElementById('apiUrl');
  const apiKeyEl = document.getElementById('apiKey');
  const toggleKeyBtn = document.getElementById('toggleKeyBtn');
  const clearHistoryBtn = document.getElementById('clearHistoryBtn');
  const statusMsgEl = document.getElementById('statusMsg');

  let statusTimer = null;
  let clearConfirmTimer = null;
  let clearArmed = false;

  function setStatus(text, isError = false, autoClearMs = 2400) {
    if (statusTimer) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    statusMsgEl.textContent = text;
    statusMsgEl.className = isError ? 'status error' : 'status';
    if (text && !isError && autoClearMs > 0) {
      statusTimer = setTimeout(() => {
        statusMsgEl.textContent = '';
      }, autoClearMs);
    }
  }

  function setSegmentedValue(group, value) {
    const input = document.getElementById(group);
    if (input) input.value = String(value);

    const buttons = document.querySelectorAll(`.seg-btn[data-group="${group}"]`);
    for (const btn of buttons) {
      const active = btn.dataset.value === String(value);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function sanitizePreviewSegment(value) {
    const cleaned = String(value || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\.+$/g, '');
    return cleaned || 'X_Carousels';
  }

  function updateDerivedUi() {
    const mode = downloadModeEl.value;
    const sync = syncModeEl.value;
    const allMedia = Number(minSlidesEl.value) === 1;
    const folder = sanitizePreviewSegment(baseFolderEl.value);

    includeSinglePhotosEl.disabled = allMedia;
    includeSinglePhotosRowEl.classList.toggle('disabled', allMedia);
    includeSingleVideosEl.disabled = allMedia;
    includeSingleVideosRowEl.classList.toggle('disabled', allMedia);

    cloudFieldsEl.classList.toggle('hidden', sync === 'local');
    subfolderTipEl.classList.toggle('hidden', mode !== 'subfolder' || sync === 'cloud');

    if (sync === 'cloud') {
      pathPreviewEl.textContent = 'POST /api/carousels (no local files)';
    } else if (mode === 'zip') {
      pathPreviewEl.textContent = `Downloads/${folder}/{handle}/{postId}.zip`;
    } else {
      pathPreviewEl.textContent = `Downloads/${folder}/{handle}/{postId}/01.jpg`;
    }
  }

  function collectSettings() {
    return {
      downloadMode: downloadModeEl.value === 'zip' ? 'zip' : 'subfolder',
      baseFolder: baseFolderEl.value.trim() || 'X_Carousels',
      minSlides: Number(minSlidesEl.value) === 1 ? 1 : 2,
      includeSinglePhotos: includeSinglePhotosEl.checked,
      includeSingleVideos: includeSingleVideosEl.checked,
      includeMetadata: includeMetadataEl.checked,
      hideAds: hideAdsEl.checked,
      syncMode: syncModeEl.value,
      apiUrl: apiUrlEl.value.trim(),
      apiKey: apiKeyEl.value.trim()
    };
  }

  async function saveLocalImmediately() {
    const current = collectSettings();
    // Preserve previous cloud URL/key until user explicitly submits if cloud isn't active yet.
    await chrome.storage.local.set({ settings: current });
    setStatus('Saved');
  }

  async function loadState() {
    const data = await chrome.storage.local.get({
      settings: DEFAULT_SETTINGS,
      savedPostIds: [],
      instagramReelsEnabled: true,
      instagramPhotosEnabled: true
    });
    const s = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };

    setSegmentedValue('downloadMode', s.downloadMode);
    setSegmentedValue('minSlides', Number(s.minSlides) === 1 ? 1 : 2);
    setSegmentedValue('syncMode', s.syncMode);

    baseFolderEl.value = s.baseFolder;
    includeSinglePhotosEl.checked = s.includeSinglePhotos !== false;
    includeSingleVideosEl.checked = s.includeSingleVideos !== false;
    includeMetadataEl.checked = Boolean(s.includeMetadata);
    hideAdsEl.checked = s.hideAds !== false;
    apiUrlEl.value = s.apiUrl || '';
    apiKeyEl.value = s.apiKey || '';
    savedCountEl.textContent = String(Array.isArray(data.savedPostIds) ? data.savedPostIds.length : 0);
    for (const control of [instagramPhotosEnabledEl, instagramReelsEnabledEl]) {
      control.checked = data[control.id] !== false;
      control.disabled = false;
    }
    updateInstagramScope();

    updateDerivedUi();
  }

  function updateInstagramScope() {
    const enabled = instagramPhotosEnabledEl.checked || instagramReelsEnabledEl.checked;
    scopeLabelEl.textContent = enabled ? 'X + Instagram + TikTok' : 'X + TikTok';
    scopeBadgeEl.title = enabled ? 'Active on x.com, Instagram, and TikTok' : 'Active on x.com and TikTok';
  }

  async function saveInstagramSetting(control, label) {
    const enable = control.checked;
    control.disabled = true;
    instagramStatusEl.classList.remove('error');
    instagramStatusEl.textContent = '';

    try {
      await chrome.storage.local.set({ [control.id]: enable });
      instagramStatusEl.textContent = `${label} downloads ${enable ? 'enabled' : 'disabled'}.`;
    } catch (error) {
      control.checked = !enable;
      instagramStatusEl.classList.add('error');
      instagramStatusEl.textContent = error?.message || `Could not update ${label.toLowerCase()} downloads.`;
    } finally {
      control.disabled = false;
      updateInstagramScope();
    }
  }

  async function ensureApiOriginPermission(rawUrl) {
    const trimmed = rawUrl.trim();
    if (!trimmed) return true;
    const parsed = new URL(trimmed);
    const originPattern = `${parsed.origin}/*`;
    const has = await chrome.permissions.contains({ origins: [originPattern] });
    if (has) return true;
    return chrome.permissions.request({ origins: [originPattern] });
  }

  // Segmented control click handlers
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { group, value } = btn.dataset;
      setSegmentedValue(group, value);
      updateDerivedUi();
      if (group === 'downloadMode' || group === 'minSlides' || (group === 'syncMode' && value === 'local')) {
        saveLocalImmediately();
      }
    });
  });

  baseFolderEl.addEventListener('input', updateDerivedUi);
  baseFolderEl.addEventListener('change', saveLocalImmediately);
  includeSinglePhotosEl.addEventListener('change', saveLocalImmediately);
  includeSingleVideosEl.addEventListener('change', saveLocalImmediately);
  includeMetadataEl.addEventListener('change', saveLocalImmediately);
  hideAdsEl.addEventListener('change', saveLocalImmediately);
  instagramReelsEnabledEl.addEventListener('change', () => saveInstagramSetting(instagramReelsEnabledEl, 'Reel'));
  instagramPhotosEnabledEl.addEventListener('change', () => saveInstagramSetting(instagramPhotosEnabledEl, 'Photo'));

  toggleKeyBtn.addEventListener('click', () => {
    apiKeyEl.type = apiKeyEl.type === 'password' ? 'text' : 'password';
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setStatus('');

    const nextSettings = collectSettings();

    if ((nextSettings.syncMode === 'cloud' || nextSettings.syncMode === 'both') && !nextSettings.apiUrl) {
      setStatus('Please enter a Cloud API URL.', true);
      apiUrlEl.focus();
      return;
    }

    if (nextSettings.apiUrl) {
      try {
        const granted = await ensureApiOriginPermission(nextSettings.apiUrl);
        if (!granted) {
          setStatus('Host permission denied for API URL.', true);
          return;
        }
      } catch {
        setStatus('Invalid API URL format.', true);
        apiUrlEl.focus();
        return;
      }
    }

    await chrome.storage.local.set({ settings: nextSettings });
    setStatus('Settings saved.');
  });

  function disarmClearHistory() {
    clearArmed = false;
    if (clearConfirmTimer) {
      clearTimeout(clearConfirmTimer);
      clearConfirmTimer = null;
    }
    clearHistoryBtn.textContent = 'Clear History';
    clearHistoryBtn.classList.remove('confirming');
  }

  clearHistoryBtn.addEventListener('click', async () => {
    if (!clearArmed) {
      clearArmed = true;
      clearHistoryBtn.textContent = 'Confirm Clear?';
      clearHistoryBtn.classList.add('confirming');
      clearConfirmTimer = setTimeout(disarmClearHistory, 3000);
      return;
    }

    disarmClearHistory();
    await chrome.storage.local.set({ savedPostIds: [] });
    savedCountEl.textContent = '0';
    setStatus('Saved history cleared.');
  });

  loadState();
})();
