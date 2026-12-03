/**
 * Guest Recipient Text-Only PDF Editor
 * Strictly isolated stateless workflow:
 * - Parses embedded immutable snapshot from an exported Thendral PDF bundle
 * - Never accesses or writes to Firestore, PhotoDB, ReportDB, or internal Admin/Auth state
 * - Allows editing TEXT CONTENT ONLY while locking photos, templateId, layout, metadata, and report identity
 * - Generates an independent recipient-copy A4 PDF using ReportTemplate + PDFExporter
 */

const GuestEditor = {
  originalSnapshot: null,
  workingCopy: null,
  isOpen: false,

  // Whitelisted editable text paths (nested under reportData)
  EDITABLE_TEXT_FIELDS: [
    { group: '1. General Information (Text Only)', key: 'generalInfo.customerName', label: 'Customer / Operator', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.siteName', label: 'Site Name', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.country', label: 'Country', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.interventionType', label: 'Intervention Type', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.serviceEngineer', label: 'Service Engineer', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.workExecutionStatus', label: 'Work Execution Status', type: 'text' },
    { group: '1. General Information (Text Only)', key: 'generalInfo.workScopeCategory', label: 'Work Scope Category', type: 'text' },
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
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.vibrations', label: 'Vibration Signature', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.noise', label: 'Acoustic / Meshing Sound', type: 'text' },
    { group: '2. Turbine & Lubrication (Text Only)', key: 'lubrication.remarksAlignment', label: 'Magnetic Plug & Filter Remarks', type: 'textarea' },

    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'bearingRemarks', label: 'Inspector Remarks on Bearings', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'gearRemarks', label: 'Inspector Remarks on Gear Meshing', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.summaryText', label: 'Executive Summary', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.gearboxRecommendation', label: 'Gearbox Recommendation', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.furtherJobs', label: 'Further Jobs Required', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.lubricantRecommendation', label: 'Lubricant Recommendation', type: 'textarea' },
    { group: '5. Executive Summary & General Remarks (Text Only)', key: 'summary.generalRemarks', label: 'General Remarks', type: 'textarea' }
  ],

  open() {
    this.isOpen = true;
    const screenEl = document.getElementById('guest-editor-screen');
    if (screenEl) {
      screenEl.style.display = 'flex';
      screenEl.scrollTop = 0;
    }
    this.render();
  },

  close() {
    this.isOpen = false;
    this.originalSnapshot = null;
    this.workingCopy = null;
    const screenEl = document.getElementById('guest-editor-screen');
    if (screenEl) screenEl.style.display = 'none';
    const previewCont = document.getElementById('guest-report-preview-container');
    if (previewCont) previewCont.innerHTML = '';
    if (typeof window !== 'undefined' && (window.location.search.includes('mode=guest-edit') || window.location.pathname === '/guest-edit')) {
      try {
        window.history.replaceState(null, '', '/');
      } catch (e) {}
    }
  },

  resetCopyToOriginal() {
    if (!this.originalSnapshot) return;
    this.workingCopy = JSON.parse(JSON.stringify(this.originalSnapshot.reportData));
    this.render();
    this._showStatus('Reset text copy back to the original PDF snapshot.', 'info');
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
      this.render();
      this._showStatus(this._escHtml(err.message || 'Failed to read PDF file.'), 'error');
      return null;
    }
  },

  // Stateless import: creates a brand-new independent in-memory working copy from the immutable PDF snapshot
  loadFromArrayBuffer(arrayBuffer, filename = 'report.pdf') {
    if (typeof PDFExporter === 'undefined' || typeof PDFExporter.extractReportSnapshotFromPDF !== 'function') {
      throw new Error('PDF bundle reader is unavailable.');
    }
    const snapshot = PDFExporter.extractReportSnapshotFromPDF(arrayBuffer);
    this.originalSnapshot = snapshot;
    this.workingCopy = JSON.parse(JSON.stringify(snapshot.reportData));
    this.render();
    this._showStatus(`Imported independent text-only copy from "${this._escHtml(filename)}" (${snapshot.photos.length} original photos locked).`, 'success');
    return snapshot;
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
    const isAllowed = this.EDITABLE_TEXT_FIELDS.some(f => f.key === path);
    if (!isAllowed) return; // Strict whitelist enforcement
    this._setPath(this.workingCopy, path, this._sanitizeText(value));
  },

  updateArrayRowTextField(arrayName, index, field, value) {
    if (!this.workingCopy) return;
    const ALLOWED_ROW_FIELDS = {
      bearingAssessment: ['location', 'observation'],
      gearAssessment: ['location', 'observation'],
      boreAssessment: ['location', 'observation'],
      shaftAssessment: ['location', 'observation'],
      customInspections: ['conditionOf', 'location', 'damage', 'remark']
    };
    const allowedFields = ALLOWED_ROW_FIELDS[arrayName];
    if (!allowedFields || !allowedFields.includes(field)) return;
    const arr = this.workingCopy[arrayName];
    if (!Array.isArray(arr) || !arr[index]) return;
    arr[index][field] = this._sanitizeText(value);
  },

  // Rebuilds clean export payload strictly from immutable originalSnapshot + whitelisted recipient text edits ONLY
  buildExportData() {
    if (!this.originalSnapshot || !this.workingCopy) return null;
    const exportData = JSON.parse(JSON.stringify(this.originalSnapshot.reportData));

    // Apply only whitelisted top-level/nested text fields (keep raw strings until full deep HTML escape below)
    this.EDITABLE_TEXT_FIELDS.forEach(f => {
      const editedVal = this._getPath(this.workingCopy, f.key);
      this._setPath(exportData, f.key, this._sanitizeText(editedVal));
    });

    // Apply only whitelisted text fields inside existing assessment rows (no row add/remove/decision/severity change)
    const ROW_TEXT_FIELDS = {
      bearingAssessment: ['location', 'observation'],
      gearAssessment: ['location', 'observation'],
      boreAssessment: ['location', 'observation'],
      shaftAssessment: ['location', 'observation'],
      customInspections: ['conditionOf', 'location', 'damage', 'remark']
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

    // Strictly lock original photos & metadata & template & mark clearly as Recipient Edited Copy
    exportData.photos = JSON.parse(JSON.stringify(this.originalSnapshot.photos || []));
    const safeHtmlData = this._escapeDeepForHtmlTemplate(exportData);
    safeHtmlData._isRecipientCopy = true;
    safeHtmlData._recipientCopyAt = new Date().toISOString();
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

  async downloadEditedPDF() {
    if (!this.originalSnapshot || !this.workingCopy) return;
    const previewContainer = document.getElementById('guest-report-preview-container');
    if (!previewContainer) return;

    this.renderPreview();
    const meta = this.originalSnapshot.reportData?.meta || {};
    const docNo = meta.reportDocNo || 'TWT-Report';
    const outFilename = `${docNo}_RecipientCopy.pdf`;

    const btn = document.getElementById('btn-guest-download-pdf');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = 'Generating Edited PDF...';
    }
    try {
      await PDFExporter.downloadPDF('guest-report-preview-container', outFilename, { skipEmbedSnapshot: true });
      this._showStatus(`Generated independent edited PDF "${this._escHtml(outFilename)}". Original report and photos remained unchanged.`, 'success');
    } catch (err) {
      this._showStatus(`PDF generation error: ${this._escHtml(err.message || 'Unable to generate PDF')}`, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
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
          <p>Select the Wind Turbine Service Report PDF you received via WhatsApp to create your own independent text-only editable copy.</p>
          <p class="guest-security-note">🔒 Original report data, photos, and PDF layout remain locked. Your edits stay completely private to this session and never modify the sender's report.</p>
          <label class="btn btn-primary guest-upload-btn">
            <span>Select Received PDF File</span>
            <input type="file" id="guest-pdf-file-input" accept="application/pdf,.pdf" style="display:none;" onchange="if(this.files && this.files[0]) GuestEditor.handleFileSelect(this.files[0])">
          </label>
        </div>
      `;
      return;
    }

    const snap = this.originalSnapshot;
    const origMeta = snap.reportData?.meta || {};
    const tplObj = (typeof ReportTemplate !== 'undefined' && Array.isArray(ReportTemplate.TEMPLATES))
      ? ReportTemplate.TEMPLATES.find(t => t.id === snap.templateId)
      : null;

    const groups = [...new Set(this.EDITABLE_TEXT_FIELDS.map(f => f.group))];

    const renderRowTable = (title, arrName, cols) => {
      const rows = this.workingCopy[arrName];
      if (!Array.isArray(rows) || rows.length === 0) return '';
      return `
        <div class="form-card" style="margin-bottom:16px;">
          <div class="form-card-header">
            <span class="form-card-title">${title} (Text Fields Only)</span>
          </div>
          <div class="form-card-body" style="padding:0;">
            <div class="table-responsive">
              <table class="technical-inspection-table">
                <thead>
                  <tr>
                    ${cols.map(c => `<th>${c.label}</th>`).join('')}
                    <th>Locked Rating / Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows.map((row, idx) => `
                    <tr>
                      ${cols.map(c => `
                        <td>
                          <input type="text" class="form-control" value="${this._escHtml(row[c.field] || '')}" oninput="GuestEditor.updateArrayRowTextField('${arrName}', ${idx}, '${c.field}', this.value)">
                        </td>
                      `).join('')}
                      <td>
                        <span class="guest-locked-pill">🔒 ${this._escHtml(row.assessment || row.decision || 'Acceptable')}${row.severity ? ' • ' + this._escHtml(row.severity) : ''}</span>
                      </td>
                    </tr>
                  `).join('')}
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
          <button type="button" class="btn btn-outline btn-sm" onclick="GuestEditor.resetCopyToOriginal()">↺ Reset Text</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="GuestEditor.renderPreview()">👁️ Refresh Preview</button>
          <button type="button" id="btn-guest-download-pdf" class="btn btn-primary btn-sm" onclick="GuestEditor.downloadEditedPDF()">⬇ Download Edited PDF</button>
        </div>
      </div>

      ${groups.map(grp => `
        <div class="form-card" style="margin-bottom:16px;">
          <div class="form-card-header">
            <span class="form-card-title">${grp}</span>
          </div>
          <div class="form-card-body">
            <div class="form-grid-2">
              ${this.EDITABLE_TEXT_FIELDS.filter(f => f.group === grp).map(f => {
                const val = this._escHtml(this._getPath(this.workingCopy, f.key));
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
      ])}

      ${renderRowTable('4. Condition of Gears Observations', 'gearAssessment', [
        { field: 'location', label: 'Gear Mesh Stage' },
        { field: 'observation', label: 'Damage / Findings' }
      ])}

      ${renderRowTable('4b. Housing Bores Observations', 'boreAssessment', [
        { field: 'location', label: 'Bore Location' },
        { field: 'observation', label: 'Findings' }
      ])}

      ${renderRowTable('4c. Shafts & Keyways Observations', 'shaftAssessment', [
        { field: 'location', label: 'Shaft Location' },
        { field: 'observation', label: 'Findings' }
      ])}

      ${renderRowTable('4d. Custom Subsystem Observations', 'customInspections', [
        { field: 'conditionOf', label: 'Condition Of' },
        { field: 'location', label: 'Location' },
        { field: 'damage', label: 'Damage' },
        { field: 'remark', label: 'Remark' }
      ])}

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
          <span class="form-card-title">Edited Recipient Copy — Live A4 Preview</span>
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
  window.addEventListener('DOMContentLoaded', () => {
    try {
      const params = new URLSearchParams(window.location.search || '');
      if (params.get('mode') === 'guest-edit' || params.get('guest') === '1' || window.location.pathname === '/guest-edit') {
        GuestEditor.open();
      }
    } catch (e) {}
  });
}
if (typeof module !== 'undefined') {
  module.exports = { GuestEditor };
}
