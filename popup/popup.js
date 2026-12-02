(function () {
  'use strict';

  const DEFAULT_SETTINGS = {
    downloadMode: 'subfolder',
    includeMetadata: true,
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
  const includeMetadataEl = document.getElementById('includeMetadata');
  const syncModeEl = document.getElementById('syncMode');
  const cloudFieldsEl = document.getElementById('cloudFields');
  const apiUrlEl = document.getElementById('apiUrl');
  const apiKeyEl = document.getElementById('apiKey');
  const clearHistoryBtn = document.getElementById('clearHistoryBtn');
  const statusMsgEl = document.getElementById('statusMsg');

  function setStatus(text, isError = false) {
    statusMsgEl.textContent = text;
    statusMsgEl.className = isError ? 'status error' : 'status';
  }

  function toggleCloudFields() {
    const show = syncModeEl.value === 'cloud' || syncModeEl.value === 'both';
    cloudFieldsEl.classList.toggle('hidden', !show);
  }

  async function loadState() {
    const data = await chrome.storage.local.get({
      settings: DEFAULT_SETTINGS,
      savedPostIds: []
    });
    const s = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };

    downloadModeEl.value = s.downloadMode;
    baseFolderEl.value = s.baseFolder;
    minSlidesEl.value = String(s.minSlides);
    includeMetadataEl.checked = Boolean(s.includeMetadata);
    syncModeEl.value = s.syncMode;
    apiUrlEl.value = s.apiUrl || '';
    apiKeyEl.value = s.apiKey || '';
    savedCountEl.textContent = String(Array.isArray(data.savedPostIds) ? data.savedPostIds.length : 0);

    toggleCloudFields();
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

  syncModeEl.addEventListener('change', toggleCloudFields);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setStatus('');

    const syncMode = syncModeEl.value;
    const apiUrl = apiUrlEl.value.trim();

    if ((syncMode === 'cloud' || syncMode === 'both') && !apiUrl) {
      setStatus('Please enter a Cloud API URL.', true);
      return;
    }

    if (apiUrl) {
      try {
        const granted = await ensureApiOriginPermission(apiUrl);
        if (!granted) {
          setStatus('Host permission denied for API URL.', true);
          return;
        }
      } catch {
        setStatus('Invalid API URL format.', true);
        return;
      }
    }

    const nextSettings = {
      downloadMode: downloadModeEl.value,
      baseFolder: baseFolderEl.value.trim() || 'X_Carousels',
      minSlides: Number(minSlidesEl.value) === 1 ? 1 : 2,
      includeMetadata: includeMetadataEl.checked,
      syncMode,
      apiUrl,
      apiKey: apiKeyEl.value.trim()
    };

    await chrome.storage.local.set({ settings: nextSettings });
    setStatus('Settings saved.');
  });

  clearHistoryBtn.addEventListener('click', async () => {
    const confirmed = window.confirm('Clear Caro saved post checkmark history?');
    if (!confirmed) return;
    await chrome.storage.local.set({ savedPostIds: [] });
    savedCountEl.textContent = '0';
    setStatus('Saved history cleared.');
  });

  loadState();
})();
