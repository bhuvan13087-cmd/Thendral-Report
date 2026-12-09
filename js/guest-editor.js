/**
 * Guest Recipient PDF Editor
 * Isolated login-free workflow:
 * - Parses embedded immutable snapshot (V1/V2/V3) from an exported Thendral PDF bundle
 * - Never accesses or writes to Firestore, Admin ReportDB, PhotoDB, or Admin Auth state
 * - Persists recipient's own independent saved copies in dedicated browser IndexedDB store
 * - Generates clean final A4 PDFs using ReportTemplate + PDFExporter
 */

const GuestReportDB = {
  dbName: 'ThendralRecipientReportsDB',
  storeName: 'recipient_reports',
  db: null,

  async openDB() {
    if (this.db) return this.db;
    if (typeof indexedDB === 'undefined') {
      throw new Error('IndexedDB is unavailable in this environment.');
    }
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, 1);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          const store = db.createObjectStore(this.storeName, { keyPath: 'id' });
          store.createIndex('documentNumber', 'documentNumber', { unique: false });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      request.onsuccess = (e) => {
        this.db = e.target.result;
        resolve(this.db);
      };
      request.onerror = (e) => reject(e.target.error);
    });
  },

  async saveCopy(record) {
    const db = await this.openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([this.storeName], 'readwrite');
      const store = tx.objectStore(this.storeName);
      store.put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = (e) => reject(e.target.error);
      tx.onabort = (e) => reject((e && e.target && e.target.error) || new Error('Guest copy save aborted'));
    });
  },

  async getAllCopies() {
    if (typeof indexedDB === 'undefined') return [];
    try {
      const db = await this.openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([this.storeName], 'readonly');
        const store = tx.objectStore(this.storeName);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = Array.isArray(req.result) ? req.result : [];
          list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
          resolve(list);
        };
        req.onerror = (e) => reject(e.target.error);
      });
    } catch (err) {
      return [];
    }
  },

  async getCopyById(id) {
    if (!id || typeof indexedDB === 'undefined') return null;
    try {
      const db = await this.openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([this.storeName], 'readonly');
        const store = tx.objectStore(this.storeName);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = (e) => reject(e.target.error);
      });
    } catch (err) {
      return null;
    }
  },

  async deleteCopy(id) {
    if (!id || typeof indexedDB === 'undefined') return false;
    try {
      const db = await this.openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([this.storeName], 'readwrite');
        const store = tx.objectStore(this.storeName);
        store.delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = (e) => reject(e.target.error);
        tx.onabort = (e) => reject((e && e.target && e.target.error) || new Error('Guest copy delete aborted'));
      });
    } catch (err) {
      return false;
    }
  }
};

const GuestEditor = {
  originalSnapshot: null,
  workingCopy: null,
  activeSavedRecordId: null,
  savedReports: [],
  _isSavingAndGenerating: false,
  isOpen: false,

  // Whitelisted editable fields (nested under reportData)
  EDITABLE_TEXT_FIELDS: [
    { group: '1. General Information (Text Only)', key: 'generalInfo.customerName', label: 'Customer / Operator', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.siteName', label: 'Site Name', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.country', label: 'Country', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.interventionType', label: 'Intervention Type', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.serviceEngineer', label: 'Service Engineer', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.workExecutionStatus', label: 'Work Execution Status', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.workScopeCategory', label: 'Work Scope Category', type: 'text' },
    {
      group: '1. General Information (Text Only)',
      key: 'generalInfo.complaintSeverity',
      label: 'Customer Urgency / Severity Level',
      type: 'select',
      options: [
        { value: '', label: 'Select severity' },
        { value: 'Low', label: 'Low (Routine Preventive Check)' },
        { value: 'Moderate', label: 'Moderate (Operational Anomaly Noted)' },
        { value: 'High', label: 'High (High Alarm / Derated Operation)' },
        { value: 'Critical', label: 'Critical (Turbine Stopped / Immediate Action Required)' }
      ]
    },
    { group: '1. General Information (Text Only)', key: 'generalInfo.customerComplaintDesc', label: 'Customer Complaint & Diagnostics', type: 'textarea' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.workPerformed', label: 'Work Performed & Service Actions', type: 'textarea' },

    { group: '2. Turbine & Lubrication (Text Only)', key: 'turbine.turbineNumber', label: 'Turbine Number', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'turbine.padNumber', label: 'WTG Pad Number', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'turbine.turbineType', label: 'Turbine Model / Type', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'turbine.turbineLocationType', label: 'Location Type', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'turbine.gen1Manufacturer', label: 'Generator Manufacturer', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.gearboxOilType', label: 'Gearbox Oil Brand & Grade', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.oilLevelAtInspection', label: 'Oil Level at Sight Glass', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.oilCondition', label: 'Oil Visual Appearance', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.oilCoolerFunction', label: 'Oil Cooler & Pump Function', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.otherDetectionOil', label: 'Other Detection Oil', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.breather', label: 'Breather', type: 'text' },
    {
      group: '2. Turbine & Lubrication (Text Only)',
      key: 'lubrication.vibrations',
      label: 'Vibration Signature',
      type: 'select',
      allowLegacyCustom: true,
      options: [
        { value: '', label: 'Select vibration level' },
        { value: 'Normal', label: 'Normal' },
        { value: 'Caution', label: 'Caution' },
        { value: 'High', label: 'High' },
        { value: 'Very High', label: 'Very High' },
        { value: 'Unknown', label: 'Unknown' }
      ]
    },
    {
      group: '2. Turbine & Lubrication (Text Only)',
      key: 'lubrication.noise',
      label: 'Acoustic / Meshing Sound',
      type: 'select',
      allowLegacyCustom: true,
      options: [
        { value: '', label: 'Select sound level' },
        { value: 'Normal', label: 'Normal' },
        { value: 'Caution', label: 'Caution' },
        { value: 'High Pitched', label: 'High Pitched' },
        { value: 'Rough / Loud', label: 'Rough / Loud' },
        { value: 'Unknown', label: 'Unknown' }
      ]
    },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.remarksAlignment', label: 'Magnetic Plug & Filter Remarks', type: 'textarea' },

    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'bearingRemarks', label: 'Inspector Remarks on Bearings', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'gearRemarks', label: 'Inspector Remarks on Gear Meshing', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.summaryText', label: 'Executive Summary', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.gearboxRecommendation', label: 'Gearbox Recommendation', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.furtherJobs', label: 'Further Jobs Required', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.lubricantRecommendation', label: 'Lubricant Recommendation', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.generalRemarks', label: 'General Remarks', type: 'textarea' }
  ],

  // Existing inspection Decision & Severity selector options matching app tables
  DECISION_SELECT_OPTIONS: [
    { value: '', label: 'Select Decision' },
    { value: 'Acceptable', label: '✓ Acceptable' },
    { value: 'Caution', label: '⚠️ Caution' },
    { value: 'Defect', label: '❌ Defect' },
    { value: 'Reuse', label: 'Reuse (Rework by hand)' },
    { value: 'Regrind', label: 'Regrind (Teeth regrinding)' },
    { value: 'Rework', label: 'Rework (Surface rework)' },
    { value: 'Replace by Upgrade', label: 'Replace by Upgrade' },
    { value: 'Rework to Upgrade', label: 'Rework to Upgrade' },
    { value: 'Replace by Oversize', label: 'Replace by Oversize' },
    { value: 'Oversize', label: 'Oversize (Oversize bore)' },
    { value: 'Flip', label: 'Flip (Flank reversal)' },
    { value: 'Scrap', label: 'Scrap (Replace by new part)' },
    { value: 'Scrap(Rework Gear)', label: 'Scrap(Rework Gear)' },
    { value: 'std replacement part', label: 'std replacement part' },
    { value: 'Not Acceptable', label: '✕ Not Acceptable' },
    { value: 'Monitor', label: '👁️ Monitor' },
    { value: 'Replace', label: '🔄 Replace' },
    { value: 'Further Inspection Required', label: '🔍 Further Inspection' }
  ],

  AUX_DECISION_OPTIONS: [
    { value: '', label: 'Select Decision' },
    { value: 'Acceptable', label: '✓ Acceptable' },
    { value: 'Caution', label: '⚠️ Caution' },
    { value: 'Not Acceptable', label: '✕ Not Acceptable' }
  ],

  SEVERITY_SELECT_OPTIONS: [
    { value: '', label: 'Select Severity' },
    { value: 'High', label: '🔴 High' },
    { value: 'Medium', label: '🟡 Medium' },
    { value: 'Low', label: '🟢 Low' }
  ],

  CUSTOM_SEVERITY_OPTIONS: [
    { value: '', label: 'Select Severity' },
    { value: 'Normal', label: 'Normal' },
    { value: 'Low', label: 'Low' },
    { value: 'Moderate', label: 'Moderate' },
    { value: 'High', label: 'High' },
    { value: 'Critical', label: 'Critical' }
  ],

  isGuestRouteUrl() {
    if (typeof window === 'undefined') return false;
    try {
      const params = new URLSearchParams(window.location.search || '');
      return params.get('mode') === 'guest-edit'
        || params.get('guest') === '1'
        || window.location.pathname === '/guest-edit';
    } catch (e) {
      return false;
    }
  },

  open() {
    this.isOpen = true;
    if (typeof document !== 'undefined') {
      document.documentElement.classList.add('guest-edit-mode');
      const screenEl = document.getElementById('guest-editor-screen');
      if (screenEl) {
        screenEl.style.display = 'flex';
        screenEl.scrollTop = 0;
      }
    }
    this.render();
    this.refreshSavedReportsList();
  },

  close() {
    this.isOpen = false;
    this.originalSnapshot = null;
    this.workingCopy = null;
    this.activeSavedRecordId = null;
    this.closeSaveConfirmModal();
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('guest-edit-mode');
      const screenEl = document.getElementById('guest-editor-screen');
      if (screenEl) screenEl.style.display = 'none';
      const previewCont = document.getElementById('guest-report-preview-container');
      if (previewCont) previewCont.innerHTML = '';
    }
    if (typeof window !== 'undefined' && this.isGuestRouteUrl()) {
      try {
        window.history.replaceState(null, '', '/');
      } catch (e) {}
    }
    if (typeof window !== 'undefined' && window.app) {
      const appInst = window.app;
      if (!appInst._firebaseIntegrationSetup && typeof appInst.init === 'function') {
        appInst.init();
      }
      if (!appInst.isAuthenticated && !window.firebaseService?.currentUser) {
        const landingScreen = document.getElementById('login-landing-screen');
        const workspaceLayout = document.getElementById('workspace-layout');
        if (landingScreen) landingScreen.style.display = 'flex';
        if (workspaceLayout) workspaceLayout.style.display = 'none';
      }
    }
  },

  async refreshSavedReportsList() {
    this.savedReports = await GuestReportDB.getAllCopies();
    this._renderSavedReportsDom();
  },

  _renderSavedReportsDom() {
    if (typeof document === 'undefined') return;
    const container = document.getElementById('guest-saved-reports-container');
    if (container) {
      container.innerHTML = this._buildSavedReportsHtml();
    }
  },

  resetCopyToOriginal() {
    if (!this.originalSnapshot) return;
    this.workingCopy = JSON.parse(JSON.stringify(this.originalSnapshot.reportData));
    this.render();
    this._showStatus('Reset fields back to the original PDF snapshot.', 'info');
  },

  async handleFileSelect(file) {
    if (!file) return;
    this._showStatus('', '');

    if (typeof file.name === 'string' && !file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      this._showStatus('Rejected: Please select a valid .pdf report file.', 'error');
      return;
    }

    try {
      const arrayBuffer = await file.arrayBuffer();
      return this.loadFromArrayBuffer(arrayBuffer, file.name);
    } catch (err) {
      this.originalSnapshot = null;
      this.workingCopy = null;
      this.activeSavedRecordId = null;
      this.render();
      this._showStatus(this._escHtml(err.message || 'Failed to read PDF file.'), 'error');
      return null;
    }
  },

  // Fresh independent import from PDF snapshot (never overwrites existing saved recipient copies)
  loadFromArrayBuffer(arrayBuffer, filename = 'report.pdf') {
    if (typeof PDFExporter === 'undefined' || typeof PDFExporter.extractReportSnapshotFromPDF !== 'function') {
      throw new Error('PDF bundle reader is unavailable.');
    }
    const snapshot = PDFExporter.extractReportSnapshotFromPDF(arrayBuffer);
    this.originalSnapshot = snapshot;
    this.workingCopy = JSON.parse(JSON.stringify(snapshot.reportData));
    this.activeSavedRecordId = null;
    this.render();
    this._showStatus(`Imported report "${this._escHtml(filename)}" (${snapshot.photos.length} original photos preserved).`, 'success');
    return snapshot;
  },

  async openSavedReport(recordId) {
    if (!recordId) return null;
    const rec = await GuestReportDB.getCopyById(recordId);
    if (!rec || !rec.originalSnapshot || !rec.workingCopy) {
      this._showStatus('Saved report copy could not be found in local browser storage.', 'error');
      return null;
    }
    this.originalSnapshot = JSON.parse(JSON.stringify(rec.originalSnapshot));
    this.workingCopy = JSON.parse(JSON.stringify(rec.workingCopy));
    this.activeSavedRecordId = rec.id;
    this.render();
    this._showStatus(`Opened saved copy "${this._escHtml(rec.documentNumber || 'Report')}" (${this._escHtml(rec.customerName || 'Saved Copy')}).`, 'info');
    return rec;
  },

  async deleteSavedReport(recordId) {
    if (!recordId) return false;
    const ok = await GuestReportDB.deleteCopy(recordId);
    if (ok && this.activeSavedRecordId === recordId) {
      this.activeSavedRecordId = null;
    }
    await this.refreshSavedReportsList();
    if (ok) {
      this._showStatus('Removed saved report copy from local browser storage.', 'info');
    }
    return ok;
  },

  async saveCurrentCopyToDB() {
    if (!this.originalSnapshot || !this.workingCopy) {
      throw new Error('No active report session to save.');
    }
    const meta = this.originalSnapshot.reportData?.meta || {};
    const gen = this.workingCopy.generalInfo || {};
    const turb = this.workingCopy.turbine || {};
    const now = new Date().toISOString();

    const existing = this.activeSavedRecordId
      ? await GuestReportDB.getCopyById(this.activeSavedRecordId)
      : null;

    const docNo = meta.reportDocNo || 'TWT-Report';
    const recordId = existing?.id
      || `grec_${docNo.replace(/[^A-Za-z0-9_-]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const record = {
      id: recordId,
      sourceSnapshotId: this.originalSnapshot.snapshotId || '',
      documentNumber: docNo,
      edition: meta.edition || 'A',
      reportName: meta.reportName || this.workingCopy.reportName || '',
      customerName: gen.customerName || '',
      siteName: gen.siteName || '',
      turbineNumber: turb.turbineNumber || '',
      templateId: this.originalSnapshot.templateId || 'classic',
      photoCount: (this.originalSnapshot.photos || []).length,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      originalSnapshot: JSON.parse(JSON.stringify(this.originalSnapshot)),
      workingCopy: JSON.parse(JSON.stringify(this.workingCopy))
    };

    await GuestReportDB.saveCopy(record);
    this.activeSavedRecordId = record.id;
    await this.refreshSavedReportsList();
    return record;
  },

  requestSaveAndGenerateReport() {
    if (!this.originalSnapshot || !this.workingCopy) return;
    const modal = document.getElementById('guest-save-confirm-modal');
    if (modal) {
      modal.classList.add('active');
    }
  },

  closeSaveConfirmModal() {
    const modal = document.getElementById('guest-save-confirm-modal');
    if (modal) {
      modal.classList.remove('active');
    }
  },

  async confirmSaveAndGenerateReport() {
    if (this._isSavingAndGenerating) return;
    if (!this.originalSnapshot || !this.workingCopy) {
      this.closeSaveConfirmModal();
      return;
    }

    this._isSavingAndGenerating = true;
    const confirmBtn = document.getElementById('btn-guest-save-confirm');
    const cancelBtn = document.getElementById('btn-guest-save-cancel');
    const origConfirmHtml = confirmBtn ? confirmBtn.innerHTML : '';
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.innerHTML = 'Saving & Generating PDF...';
    }
    if (cancelBtn) cancelBtn.disabled = true;

    try {
      const saved = await this.saveCurrentCopyToDB();
      this.closeSaveConfirmModal();
      await this.downloadFinalPDF({ savedRecord: saved });
    } catch (err) {
      this.closeSaveConfirmModal();
      this._showStatus(`Save failed: ${this._escHtml(err?.message || 'Unable to save report copy locally.')}`, 'error');
    } finally {
      this._isSavingAndGenerating = false;
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = origConfirmHtml;
      }
      if (cancelBtn) cancelBtn.disabled = false;
    }
  },

  _getPath(obj, path) {
    if (!obj || !path) return '';
    return path.split('.').reduce((acc, k) => (acc && acc[k] !== undefined && acc[k] !== null ? acc[k] : ''), obj);
  },

  _setPath(obj, path, val) {
    if (!obj || !path) return;
    const keys = path.split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      if (!cur[keys[i]] || typeof cur[keys[i]] !== 'object') cur[keys[i]] = {};
      cur = cur[keys[i]];
    }
    cur[keys[keys.length - 1]] = val;
  },

  _sanitizeText(val) {
    if (typeof PDFExporter !== 'undefined' && typeof PDFExporter._sanitizePlainText === 'function') {
      return PDFExporter._sanitizePlainText(val);
    }
    return val === undefined || val === null ? '' : String(val).replace(/\0/g, '');
  },

  _escHtml(val) {
    return String(val === undefined || val === null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  // Escapes all string values before interpolating into HTML ReportTemplate while preserving binary data URLs untouched
  _escapeDeepForHtmlTemplate(node, parentKey = '') {
    if (typeof node === 'string') {
      if (parentKey === 'url' || parentKey === 'engineerSigUrl' || parentKey === 'reviewerSigUrl') {
        return node;
      }
      return this._escHtml(this._sanitizeText(node));
    }
    if (Array.isArray(node)) {
      return node.map(item => this._escapeDeepForHtmlTemplate(item, parentKey));
    }
    if (node && typeof node === 'object') {
      const out = {};
      Object.keys(node).forEach(k => {
        out[k] = this._escapeDeepForHtmlTemplate(node[k], k);
      });
      return out;
    }
    return node;
  },

  updateTextField(path, value) {
    if (!this.workingCopy) return;
    const fieldDef = this.EDITABLE_TEXT_FIELDS.find(f => f.key === path);
    if (!fieldDef) return; // Strict whitelist enforcement
    const cleanVal = this._sanitizeText(value);
    if (fieldDef.type === 'select' && !fieldDef.allowLegacyCustom && Array.isArray(fieldDef.options)) {
      const allowedVals = fieldDef.options.map(o => o.value);
      const origVal = this.originalSnapshot ? this._getPath(this.originalSnapshot.reportData, path) : '';
      if (!allowedVals.includes(cleanVal) && cleanVal !== origVal) return;
    }
    this._setPath(this.workingCopy, path, cleanVal);
  },

  _getRowSelectConfig(arrName, field) {
    if (field === 'assessment') {
      if (arrName === 'bearingAssessment' || arrName === 'gearAssessment') {
        return this.DECISION_SELECT_OPTIONS;
      }
      if (arrName === 'boreAssessment' || arrName === 'shaftAssessment') {
        return this.AUX_DECISION_OPTIONS;
      }
    }
    if (field === 'decision' && arrName === 'customInspections') {
      return this.DECISION_SELECT_OPTIONS;
    }
    if (field === 'severity') {
      if (arrName === 'bearingAssessment' || arrName === 'gearAssessment') {
        return this.SEVERITY_SELECT_OPTIONS;
      }
      if (arrName === 'customInspections') {
        return this.CUSTOM_SEVERITY_OPTIONS;
      }
    }
    return null;
  },

  _refreshPreviewIfVisible() {
    if (typeof document === 'undefined') return;
    const wrap = document.getElementById('guest-preview-wrap');
    if (wrap && wrap.style.display === 'block') {
      this.renderPreview();
    }
  },

  updateArrayRowTextField(arrayName, index, field, value, selectEl = null) {
    if (!this.workingCopy) return;
    const ALLOWED_ROW_FIELDS = {
      bearingAssessment: ['location', 'observation', 'assessment', 'severity'],
      gearAssessment: ['location', 'observation', 'assessment', 'severity'],
      boreAssessment: ['location', 'observation', 'assessment'],
      shaftAssessment: ['location', 'observation', 'assessment'],
      customInspections: ['conditionOf', 'location', 'severity', 'damage', 'decision', 'remark']
    };
    const allowedFields = ALLOWED_ROW_FIELDS[arrayName];
    if (!allowedFields || !allowedFields.includes(field)) return;
    const arr = this.workingCopy[arrayName];
    if (!Array.isArray(arr) || !arr[index]) return;

    const cleanVal = this._sanitizeText(value);
    const selectOptions = this._getRowSelectConfig(arrayName, field);
    if (selectOptions) {
      const allowedVals = selectOptions.map(o => o.value);
      const origArr = this.originalSnapshot?.reportData?.[arrayName];
      const origRowVal = (Array.isArray(origArr) && origArr[index]) ? origArr[index][field] : '';
      // Also preserve legacy lowercase/alternate original values (e.g. 'Not acceptable' or 'Accept')
      if (!allowedVals.includes(cleanVal) && cleanVal !== origRowVal) return;
      arr[index][field] = cleanVal;
      if (selectEl && selectEl.classList) {
        if (field === 'severity') {
          selectEl.className = `form-control severity-select ${cleanVal ? 'sev-' + cleanVal.toLowerCase() : ''}`;
        } else {
          selectEl.className = `form-control decision-select ${cleanVal ? 'dec-' + cleanVal.toLowerCase().replace(/[\s()]+/g, '-') : ''}`;
        }
      }
      this._refreshPreviewIfVisible();
      return;
    }

    arr[index][field] = cleanVal;
  },

  // Rebuilds clean export payload strictly from immutable originalSnapshot + whitelisted recipient edits ONLY
  buildExportData() {
    if (!this.originalSnapshot || !this.workingCopy) return null;
    const exportData = JSON.parse(JSON.stringify(this.originalSnapshot.reportData));

    // Apply only whitelisted top-level/nested fields (keep raw strings until full deep HTML escape below)
    this.EDITABLE_TEXT_FIELDS.forEach(f => {
      const editedVal = this._getPath(this.workingCopy, f.key);
      this._setPath(exportData, f.key, this._sanitizeText(editedVal));
    });

    // Apply only whitelisted fields inside existing assessment rows (no row add/remove or photo/metadata changes)
    const ROW_TEXT_FIELDS = {
      bearingAssessment: ['location', 'observation', 'assessment', 'severity'],
      gearAssessment: ['location', 'observation', 'assessment', 'severity'],
      boreAssessment: ['location', 'observation', 'assessment'],
      shaftAssessment: ['location', 'observation', 'assessment'],
      customInspections: ['conditionOf', 'location', 'severity', 'damage', 'decision', 'remark']
    };
    Object.keys(ROW_TEXT_FIELDS).forEach(arrKey => {
      const origArr = exportData[arrKey];
      const workArr = this.workingCopy[arrKey];
      if (!Array.isArray(origArr) || !Array.isArray(workArr)) return;
      const fields = ROW_TEXT_FIELDS[arrKey];
      origArr.forEach((origItem, idx) => {
        if (!origItem || !workArr[idx]) return;
        fields.forEach(fk => {
          if (workArr[idx][fk] !== undefined) {
            origItem[fk] = this._sanitizeText(workArr[idx][fk]);
          }
        });
      });
    });

    // Strictly lock original photos & metadata & template (no visible edited/modified labels)
    exportData.photos = JSON.parse(JSON.stringify(this.originalSnapshot.photos || []));
    const safeHtmlData = this._escapeDeepForHtmlTemplate(exportData);
    safeHtmlData._isRecipientCopy = true;
    return safeHtmlData;
  },

  renderPreview() {
    const previewContainer = document.getElementById('guest-report-preview-container');
    if (!previewContainer || !this.originalSnapshot || typeof ReportTemplate === 'undefined') return;
    const exportData = this.buildExportData();
    if (!exportData) return;
    previewContainer.innerHTML = ReportTemplate.renderFullReport(exportData, this.originalSnapshot.templateId);
    const wrap = document.getElementById('guest-preview-wrap');
    if (wrap) wrap.style.display = 'block';
  },

  async downloadFinalPDF(options = {}) {
    if (!this.originalSnapshot || !this.workingCopy) return;
    const previewContainer = document.getElementById('guest-report-preview-container');
    if (!previewContainer) return;

    this.renderPreview();
    const meta = this.originalSnapshot.reportData?.meta || {};
    const docNo = meta.reportDocNo || 'TWT-Report';
    const edition = meta.edition || 'A';
    const outFilename = `${docNo}_${edition}.pdf`;

    const btn = document.getElementById('btn-guest-save-generate-report');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = 'Generating Final PDF...';
    }
    try {
      await PDFExporter.downloadPDF('guest-report-preview-container', outFilename, { skipEmbedSnapshot: true });
      const savedNote = options && options.savedRecord ? 'Saved report copy and generated final PDF' : 'Generated final PDF';
      this._showStatus(`${savedNote} "${this._escHtml(outFilename)}". Original Admin report remains unchanged.`, 'success');
    } catch (err) {
      this._showStatus(`PDF generation error: ${this._escHtml(err.message || 'Unable to generate PDF')}`, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  },

  // Backward-compatible alias
  async downloadEditedPDF() {
    return this.downloadFinalPDF();
  },

  _buildSavedReportsHtml() {
    const list = Array.isArray(this.savedReports) ? this.savedReports : [];
    if (list.length === 0) return '';
    return `
      <div class="guest-saved-reports-card">
        <div class="form-card-header" style="display:flex;justify-content:space-between;align-items:center;">
          <span class="form-card-title">Saved Reports (${list.length})</span>
          <span style="font-size:0.75rem;color:#64748b;">Stored locally in this browser</span>
        </div>
        <div class="guest-saved-list">
          ${list.map(rec => {
            const isCurrent = this.activeSavedRecordId && this.activeSavedRecordId === rec.id;
            const dateStr = rec.updatedAt ? new Date(rec.updatedAt).toLocaleString() : '';
            return `
              <div class="guest-saved-row ${isCurrent ? 'is-active' : ''}" data-guest-record-id="${this._escHtml(rec.id)}">
                <div>
                  <div class="guest-saved-meta-main">${this._escHtml(rec.documentNumber || 'Report')} • ${this._escHtml(rec.customerName || 'Untitled Customer')}</div>
                  <div class="guest-saved-meta-sub">${rec.turbineNumber ? `Turbine: ${this._escHtml(rec.turbineNumber)} • ` : ''}${rec.photoCount || 0} photos${dateStr ? ` • Saved ${this._escHtml(dateStr)}` : ''}</div>
                </div>
                <div class="guest-saved-actions">
                  <button type="button" class="btn btn-primary btn-sm" onclick="GuestEditor.openSavedReport('${this._escHtml(rec.id)}')">Open Report</button>
                  <button type="button" class="btn btn-outline btn-sm" onclick="GuestEditor.deleteSavedReport('${this._escHtml(rec.id)}')">Delete</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  },

  _showStatus(msg, kind = '') {
    const el = document.getElementById('guest-status-banner');
    if (!el) return;
    if (!msg) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    el.className = `guest-status-banner ${kind ? 'is-' + kind : ''}`;
    el.innerHTML = msg;
    el.style.display = 'flex';
  },

  render() {
    const body = document.getElementById('guest-editor-workspace-body');
    if (!body) return;

    if (!this.originalSnapshot || !this.workingCopy) {
      body.innerHTML = `
        <div class="guest-upload-card">
          <div class="guest-upload-icon">📄</div>
          <h2>Import Received Report PDF</h2>
          <p>Select the Wind Turbine Service Report PDF you received via WhatsApp to create your own independent editable copy.</p>
          <p class="guest-security-note">🔒 Original report photos, signatures, and PDF layout remain preserved. Your saved copy is stored locally and never affects the sender's report.</p>
          <label class="btn btn-primary guest-upload-btn">
            <span>Select Received PDF File</span>
            <input type="file" id="guest-pdf-file-input" accept="application/pdf,.pdf" style="display:none;" onchange="if(this.files && this.files[0]) GuestEditor.handleFileSelect(this.files[0])">
          </label>
        </div>
        <div id="guest-saved-reports-container">${this._buildSavedReportsHtml()}</div>
      `;
      return;
    }

    const snap = this.originalSnapshot;
    const origMeta = snap.reportData?.meta || {};
    const tplObj = (typeof ReportTemplate !== 'undefined' && Array.isArray(ReportTemplate.TEMPLATES))
      ? ReportTemplate.TEMPLATES.find(t => t.id === snap.templateId)
      : null;

    const groups = [...new Set(this.EDITABLE_TEXT_FIELDS.map(f => f.group))];

    const renderSelectHtml = (options, currentVal, onChangeAttr, selectClass) => {
      const safeVal = currentVal === undefined || currentVal === null ? '' : String(currentVal);
      const hasExact = options.some(o => o.value === safeVal);
      // Match case-insensitive legacy e.g. 'Not acceptable' cleanly when rendering
      const ciMatch = !hasExact && safeVal
        ? options.find(o => o.value && o.value.toLowerCase() === safeVal.toLowerCase())
        : null;
      const selectedVal = ciMatch ? ciMatch.value : safeVal;
      const extraLegacyOpt = (!hasExact && !ciMatch && safeVal)
        ? `<option value="${this._escHtml(safeVal)}" selected>${this._escHtml(safeVal)}</option>`
        : '';

      return `
        <select class="${selectClass}" onchange="${onChangeAttr}">
          ${extraLegacyOpt}
          ${options.map(o => `<option value="${this._escHtml(o.value)}" ${selectedVal === o.value ? 'selected' : ''}>${this._escHtml(o.label)}</option>`).join('')}
        </select>
      `;
    };

    const renderRowTable = (title, arrName, cols, selectSpec = {}) => {
      const rows = this.workingCopy[arrName];
      if (!Array.isArray(rows) || rows.length === 0) return '';
      const decisionField = selectSpec.decisionField || null;
      const decisionOptions = selectSpec.decisionOptions || null;
      const severityField = selectSpec.severityField || null;
      const severityOptions = selectSpec.severityOptions || null;

      return `
        <div class="form-card" style="margin-bottom:16px;">
          <div class="form-card-header">
            <span class="form-card-title">${title}</span>
          </div>
          <div class="form-card-body" style="padding:0;">
            <div class="table-responsive">
              <table class="technical-inspection-table">
                <thead>
                  <tr>
                    ${cols.map(c => `<th>${c.label}</th>`).join('')}
                    ${decisionField ? '<th>Decision / Status</th>' : ''}
                    ${severityField ? '<th>Severity</th>' : ''}
                  </tr>
                </thead>
                <tbody>
                  ${rows.map((row, idx) => {
                    const decVal = decisionField
                      ? (row[decisionField] !== undefined ? row[decisionField] : (decisionField === 'assessment' && row.decision !== undefined ? row.decision : ''))
                      : '';
                    const decClass = decVal ? `dec-${String(decVal).toLowerCase().replace(/[\s()]+/g, '-')}` : '';
                    const sevVal = severityField ? (row[severityField] || '') : '';
                    const sevClass = sevVal ? `sev-${String(sevVal).toLowerCase()}` : '';
                    return `
                      <tr>
                        ${cols.map(c => `
                          <td>
                            <input type="text" class="form-control" value="${this._escHtml(row[c.field] || '')}" oninput="GuestEditor.updateArrayRowTextField('${arrName}', ${idx}, '${c.field}', this.value)">
                          </td>
                        `).join('')}
                        ${decisionField ? `
                          <td>
                            ${renderSelectHtml(
                              decisionOptions,
                              decVal,
                              `GuestEditor.updateArrayRowTextField('${arrName}', ${idx}, '${decisionField}', this.value, this)`,
                              `form-control decision-select ${decClass}`
                            )}
                          </td>
                        ` : ''}
                        ${severityField ? `
                          <td>
                            ${renderSelectHtml(
                              severityOptions,
                              sevVal,
                              `GuestEditor.updateArrayRowTextField('${arrName}', ${idx}, '${severityField}', this.value, this)`,
                              `form-control severity-select ${sevClass}`
                            )}
                          </td>
                        ` : ''}
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
    };

    const lockedPhotosHtml = (snap.photos || []).length > 0
      ? snap.photos.map((p, i) => `
          <div class="guest-locked-photo-card" title="Locked original photo (read-only)">
            ${p.url ? `<img src="${p.url}" alt="${this._escHtml(p.label || 'Photo ' + (i + 1))}">` : '<div class="guest-photo-placeholder">No preview</div>'}
            <div class="guest-locked-photo-meta">
              <div class="guest-locked-photo-title">🔒 ${this._escHtml(p.label || p.pointName || 'Photo ' + (i + 1))}</div>
              <div class="guest-locked-photo-cap">${this._escHtml(p.caption || '')}</div>
            </div>
          </div>
        `).join('')
      : '<p style="color:#64748b;margin:0;">No attached photos in this snapshot.</p>';

    body.innerHTML = `
      <div class="guest-locked-summary-card">
        <div class="guest-locked-summary-grid">
          <div><span class="guest-meta-lbl">Locked Doc No</span><strong>${this._escHtml(origMeta.reportDocNo || '—')}</strong></div>
          <div><span class="guest-meta-lbl">Locked Edition / Status</span><strong>${this._escHtml(origMeta.edition || 'A')} • ${this._escHtml(origMeta.status || 'Draft')}</strong></div>
          <div><span class="guest-meta-lbl">Locked Template</span><strong>🔒 ${this._escHtml(tplObj ? tplObj.name : snap.templateId)}</strong></div>
          <div><span class="guest-meta-lbl">Locked Original Photos</span><strong>🔒 ${(snap.photos || []).length} Preserved</strong></div>
        </div>
        <div class="guest-action-row">
          <label class="btn btn-outline btn-sm" style="cursor:pointer;">
            <span>Import Another PDF</span>
            <input type="file" accept="application/pdf,.pdf" style="display:none;" onchange="if(this.files && this.files[0]) GuestEditor.handleFileSelect(this.files[0])">
          </label>
          <button type="button" class="btn btn-outline btn-sm" onclick="GuestEditor.resetCopyToOriginal()">↺ Reset Fields</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="GuestEditor.renderPreview()">👁️ Preview Report</button>
          <button type="button" id="btn-guest-save-generate-report" class="btn btn-primary btn-sm" onclick="GuestEditor.requestSaveAndGenerateReport()">💾 Generate Report / Save Report</button>
        </div>
      </div>

      <div id="guest-saved-reports-container">${this._buildSavedReportsHtml()}</div>

      ${groups.map(grp => `
        <div class="form-card" style="margin-bottom:16px;">
          <div class="form-card-header">
            <span class="form-card-title">${grp}</span>
          </div>
          <div class="form-card-body">
            <div class="form-grid-2">
              ${this.EDITABLE_TEXT_FIELDS.filter(f => f.group === grp).map(f => {
                const rawVal = this._getPath(this.workingCopy, f.key);
                const val = this._escHtml(rawVal);
                if (f.type === 'select' && Array.isArray(f.options)) {
                  const rawStr = rawVal === undefined || rawVal === null ? '' : String(rawVal);
                  const hasExact = f.options.some(o => o.value === rawStr);
                  return `
                    <div class="form-group">
                      <label class="form-label">${f.label}</label>
                      <select class="form-control font-semibold" onchange="GuestEditor.updateTextField('${f.key}', this.value); GuestEditor._refreshPreviewIfVisible();">
                        ${!hasExact && rawStr ? `<option value="${val}" selected>${val}</option>` : ''}
                        ${f.options.map(o => `<option value="${this._escHtml(o.value)}" ${rawStr === o.value ? 'selected' : ''}>${this._escHtml(o.label)}</option>`).join('')}
                      </select>
                    </div>
                  `;
                }
                if (f.type === 'textarea') {
                  return `
                    <div class="form-group full-col">
                      <label class="form-label">${f.label}</label>
                      <textarea class="form-control" rows="2" oninput="GuestEditor.updateTextField('${f.key}', this.value)">${val}</textarea>
                    </div>
                  `;
                }
                return `
                  <div class="form-group">
                    <label class="form-label">${f.label}</label>
                    <input type="text" class="form-control" value="${val}" oninput="GuestEditor.updateTextField('${f.key}', this.value)">
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `).join('')}

      ${renderRowTable('3. Condition of Bearings Observations', 'bearingAssessment', [
        { field: 'location', label: 'Bearing Location' },
        { field: 'observation', label: 'Damage / Findings' }
      ], {
        decisionField: 'assessment',
        decisionOptions: this.DECISION_SELECT_OPTIONS,
        severityField: 'severity',
        severityOptions: this.SEVERITY_SELECT_OPTIONS
      })}

      ${renderRowTable('4. Condition of Gears Observations', 'gearAssessment', [
        { field: 'location', label: 'Gear Mesh Stage' },
        { field: 'observation', label: 'Damage / Findings' }
      ], {
        decisionField: 'assessment',
        decisionOptions: this.DECISION_SELECT_OPTIONS,
        severityField: 'severity',
        severityOptions: this.SEVERITY_SELECT_OPTIONS
      })}

      ${renderRowTable('4b. Housing Bores Observations', 'boreAssessment', [
        { field: 'location', label: 'Bore Location' },
        { field: 'observation', label: 'Findings' }
      ], {
        decisionField: 'assessment',
        decisionOptions: this.AUX_DECISION_OPTIONS
      })}

      ${renderRowTable('4c. Shafts & Keyways Observations', 'shaftAssessment', [
        { field: 'location', label: 'Shaft Location' },
        { field: 'observation', label: 'Findings' }
      ], {
        decisionField: 'assessment',
        decisionOptions: this.AUX_DECISION_OPTIONS
      })}

      ${renderRowTable('4d. Custom Subsystem Observations', 'customInspections', [
        { field: 'conditionOf', label: 'Condition Of' },
        { field: 'location', label: 'Location' },
        { field: 'damage', label: 'Damage' },
        { field: 'remark', label: 'Remark' }
      ], {
        decisionField: 'decision',
        decisionOptions: this.DECISION_SELECT_OPTIONS,
        severityField: 'severity',
        severityOptions: this.CUSTOM_SEVERITY_OPTIONS
      })}

      <div class="form-card" style="margin-bottom:16px;">
        <div class="form-card-header">
          <span class="form-card-title">🔒 Locked Original Photos (${(snap.photos || []).length} — Read-Only &amp; Preserved)</span>
        </div>
        <div class="form-card-body">
          <div class="guest-locked-photos-grid">${lockedPhotosHtml}</div>
        </div>
      </div>

      <div id="guest-preview-wrap" class="form-card" style="display:none; margin-bottom:24px;">
        <div class="form-card-header">
          <span class="form-card-title">Final Report — Live A4 Preview</span>
        </div>
        <div class="form-card-body" style="background:#cbd5e1; padding:20px; overflow-x:auto;">
          <div id="guest-report-preview-container" class="report-preview-canvas"></div>
        </div>
      </div>
    `;
  }
};

if (typeof window !== 'undefined') {
  window.GuestEditor = GuestEditor;
  const _bootGuestRoute = () => {
    try {
      if (GuestEditor.isGuestRouteUrl()) {
        GuestEditor.open();
      }
    } catch (e) {}
  };
  if (typeof document !== 'undefined' && document.readyState !== 'loading') {
    _bootGuestRoute();
  } else {
    window.addEventListener('DOMContentLoaded', _bootGuestRoute);
  }
}
if (typeof module !== 'undefined') {
  module.exports = { GuestEditor };
}
