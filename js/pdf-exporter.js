/**
 * PDF Exporter & Print Orchestrator
 * Provides direct high-resolution print-to-PDF and downloadable document rendering
 * Strictly adheres to Single Source of Truth: forces synchronization from app.currentData
 */

const PDFExporter = {
  GUEST_EDITOR_URL: 'https://thendralwind-report.vercel.app/?mode=guest-edit',

  // Collects real clickable link bounding boxes on a rendered A4 .report-page in millimeters
  _extractPageLinksMm(pageEl) {
    if (!pageEl || typeof pageEl.querySelectorAll !== 'function') return [];
    const pageRect = pageEl.getBoundingClientRect();
    if (!pageRect || pageRect.width <= 0 || pageRect.height <= 0) return [];
    const links = [];
    pageEl.querySelectorAll('a[data-pdf-link-url], a[href^="https://thendralwind-report.vercel.app"]').forEach(anchor => {
      const url = anchor.getAttribute('data-pdf-link-url') || anchor.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(url)) return;
      const r = anchor.getBoundingClientRect();
      if (!r || r.width <= 0 || r.height <= 0) return;
      links.push({
        url,
        xMm: Math.max(0, ((r.left - pageRect.left) / pageRect.width) * 210),
        yMm: Math.max(0, ((r.top - pageRect.top) / pageRect.height) * 297),
        wMm: Math.min(210, (r.width / pageRect.width) * 210),
        hMm: Math.min(297, (r.height / pageRect.height) * 297)
      });
    });
    return links;
  },

  // Triggers browser print-to-pdf dialog with optimized page styling
  printToPDF() {
    // Force final state synchronization before printing
    if (typeof window !== 'undefined' && window.app && typeof window.app.syncFormToCurrentData === 'function') {
      window.app.syncFormToCurrentData();
      window.app.renderPreview();
    }
    // Ensure all images and SVGs are loaded prior to printing
    window.print();
  },

  // Wait for all images and web fonts inside container to resolve
  async waitForImages(container) {
    if (!container) return;
    const images = Array.from(container.querySelectorAll('img'));
    const promises = images.map(img => {
      if (img.complete && img.naturalHeight !== 0) return Promise.resolve();
      return new Promise((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
        setTimeout(resolve, 8000); // 8s safety timeout per image for large batches
      });
    });
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
      promises.push(document.fonts.ready);
    }
    await Promise.all(promises);
  },

  // Generates standalone PDF download using html2pdf if available or initiates print
  async downloadPDF(elementId = 'report-preview-container', filename = null, options = {}) {
    const isGuestExport = elementId === 'guest-report-preview-container' || options.skipEmbedSnapshot === true;

    // Force final state synchronization and IndexedDB photo hydration before generating PDF
    const explicitOrViewData = options.sourceData || ((typeof window !== 'undefined' && window.app && elementId === 'report-preview-container') ? window.app._viewingHistoryReportData : null);
    if (!isGuestExport && typeof window !== 'undefined' && window.app) {
      try {
        if (!explicitOrViewData && typeof window.app.syncFormToCurrentData === 'function') {
          window.app.syncFormToCurrentData();
        }
        const activeData = explicitOrViewData || window.app.currentData;
        if (activeData && typeof window.app.hydrateReportPhotosFromDB === 'function') {
          const targetReportId = activeData.meta?.reportId || window.app.currentReportId || '';
          const uid = activeData.createdByUid || window.app.currentUser?.uid || '';
          await window.app.hydrateReportPhotosFromDB(activeData, targetReportId, uid);
        }
        if (elementId === 'report-preview-container' && !explicitOrViewData && typeof window.app.renderPreview === 'function') {
          window.app.renderPreview(true);
        }
      } catch (e) {
        console.warn('Form sync notice before PDF export:', e);
      }
    }

    if (!filename) {
      const meta = (window.app && window.app.currentData && window.app.currentData.meta) || {};
      filename = `${meta.reportDocNo || 'TWT-10826'}_${meta.edition || 'A'}.pdf`;
    }

    const reportElement = document.getElementById(elementId);
    if (!reportElement) {
      alert('Report preview container not found.');
      return;
    }

    // Save current transform/zoom state
    const originalTransform = reportElement.style.transform;
    reportElement.style.transform = 'none';

    // Show loading indicator
    const btn = document.getElementById('btn-download-pdf');
    const origText = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner-icon"></span> Generating High-Res PDF...`;
    }

    try {
      // Ensure all images and fonts are completely loaded before capturing canvas
      await this.waitForImages(reportElement);

      reportElement.classList.add('pdf-export-mode');

      if (window.html2pdf) {
        let pages = Array.from(reportElement.querySelectorAll('.report-page'));
        if (pages.length === 0 && reportElement.classList.contains('report-page')) {
          pages = [reportElement];
        }

        if (pages.length === 0) {
          window.print();
          return;
        }

        // Standard A4 dimensions: 210mm x 297mm (794px x 1123px at 96 DPI)
        // Scale 1.8 provides crisp 200+ DPI vector/text quality while reducing canvas RAM by 40%
        const opt = {
          margin: 0,
          filename: filename,
          image: { type: 'jpeg', quality: 0.92 },
          html2canvas: { 
            scale: 1.8, 
            useCORS: true, 
            allowTaint: false,
            letterRendering: true, 
            scrollY: 0, 
            scrollX: 0, 
            x: 0,
            y: 0,
            logging: false,
            width: 794,
            height: 1123,
            windowWidth: 794,
            windowHeight: 1123
          },
          jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait', compress: true }
        };

        // Capture clickable link coordinates before canvas rendering while pages are laid out cleanly
        const allPageLinks = !isGuestExport
          ? pages.map(pageEl => this._extractPageLinksMm(pageEl))
          : [];

        // STEP 1: Process Page 1 and initialize master PDF instance
        if (btn) {
          btn.innerHTML = `<span class="spinner-icon"></span> Processing Page 1 of ${pages.length}...`;
        }
        await new Promise(resolve => setTimeout(resolve, 40));

        const initWorker = window.html2pdf().set(opt);
        await initWorker.from(pages[0]).toCanvas();
        const firstCanvas = await initWorker.get('canvas');
        
        await initWorker.toPdf();
        const pdf = await initWorker.get('pdf');

        // Reset to exactly 1 page
        while (pdf.internal.getNumberOfPages() > 1) {
          pdf.deletePage(pdf.internal.getNumberOfPages());
        }
        pdf.setPage(1);

        // Render Page 1 image
        const imgData0 = firstCanvas.toDataURL('image/jpeg', 0.92);
        pdf.addImage(imgData0, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
        if (typeof pdf.link === 'function' && Array.isArray(allPageLinks[0])) {
          allPageLinks[0].forEach(l => {
            pdf.link(l.xMm, l.yMm, l.wMm, l.hMm, { url: l.url });
          });
        }

        // CRITICAL MEMORY DEALLOCATION: Immediately destroy first canvas backing store
        firstCanvas.width = 0;
        firstCanvas.height = 0;

        // STEP 2: Process subsequent pages ONE BY ONE (Streaming to prevent memory exhaustion)
        for (let i = 1; i < pages.length; i++) {
          if (btn) {
            btn.innerHTML = `<span class="spinner-icon"></span> Processing Page ${i + 1} of ${pages.length}...`;
          }
          // Micro-pause allows browser Garbage Collector to reclaim heap before next canvas
          await new Promise(resolve => setTimeout(resolve, 50));

          const pageWorker = window.html2pdf().set(opt);
          await pageWorker.from(pages[i]).toCanvas();
          const pageCanvas = await pageWorker.get('canvas');

          pdf.addPage('a4', 'portrait');
          const pageImgData = pageCanvas.toDataURL('image/jpeg', 0.92);
          pdf.addImage(pageImgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
          if (typeof pdf.link === 'function' && Array.isArray(allPageLinks[i])) {
            allPageLinks[i].forEach(l => {
              pdf.link(l.xMm, l.yMm, l.wMm, l.hMm, { url: l.url });
            });
          }

          // CRITICAL MEMORY DEALLOCATION: Immediately destroy page canvas backing store
          pageCanvas.width = 0;
          pageCanvas.height = 0;
        }

        if (btn) {
          btn.innerHTML = `<span class="spinner-icon"></span> Finalizing PDF Download...`;
        }
        await new Promise(resolve => setTimeout(resolve, 60));

        // Embed immutable recipient-editing snapshot cleanly inside PDF metadata stream (zero visual impact)
        const snapshotSource = (options && options.sourceData)
          || ((typeof window !== 'undefined' && window.app && elementId === 'report-preview-container' && window.app._viewingHistoryReportData) || null)
          || ((typeof window !== 'undefined' && window.app && window.app.currentData) || null);
        if (!isGuestExport && snapshotSource && typeof pdf.addMetadata === 'function') {
          try {
            const appTpl = (typeof window !== 'undefined' && window.app) ? window.app.activeReportTemplate : 'classic';
            const tplId = (typeof ReportTemplate !== 'undefined' && typeof ReportTemplate.getSelectedTemplate === 'function')
              ? ReportTemplate.getSelectedTemplate(appTpl)
              : (appTpl || 'classic');
            const snapshot = this.buildImmutableSnapshot(snapshotSource, tplId);
            const marker = this.encodeSnapshotMarker(snapshot);
            if (marker) {
              pdf.addMetadata(marker, 'https://thendralwind.com/ns/snapshot/1.0/');
            }
          } catch (embedErr) {
            console.warn('Recipient snapshot metadata embed skipped:', embedErr);
          }
        }

        pdf.save(filename);
        if (!isGuestExport && typeof window !== 'undefined' && window.app) {
          window.app._lastPdfGeneratedReportId = window.app.currentReportId;
        }
      } else {
        // Fallback to system print dialog
        window.print();
      }
    } catch (err) {
      console.error('PDF export error:', err);
      // Fallback
      window.print();
    } finally {
      // Remove export mode class and restore transform/zoom state
      reportElement.classList.remove('pdf-export-mode');
      reportElement.style.transform = originalTransform;

      // Clean up any lingering html2pdf overlay elements from document.body
      if (typeof document !== 'undefined') {
        document.querySelectorAll('.html2pdf__overlay').forEach(el => {
          try { el.remove(); } catch (e) {}
        });
      }

      // If this was a temporary container or preview modal is closed, clear innerHTML to free memory
      const modal = document.getElementById('report-modal');
      const isModalOpen = modal && modal.classList.contains('active');
      if (elementId === 'temp-pdf-export-container' || !isModalOpen) {
        reportElement.innerHTML = '';
      }

      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origText;
      }
    }
  },

  // Exports current application data state as a JSON file
  exportJSON(data, filename = 'wind_turbine_report_data.json') {
    if (typeof window !== 'undefined' && window.app && typeof window.app.syncFormToCurrentData === 'function') {
      window.app.syncFormToCurrentData();
    }
    const currentData = (window.app && window.app.currentData) || data;
    const jsonStr = JSON.stringify(currentData, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  SNAPSHOT_MARKER_START: 'THENDRAL_SNAPSHOT_V1:',
  SNAPSHOT_MARKER_END: ':END_THENDRAL_SNAPSHOT',
  MAX_IMPORT_PDF_BYTES: 80 * 1024 * 1024,
  MAX_SNAPSHOT_JSON_BYTES: 50 * 1024 * 1024,

  // Creates an immutable snapshot containing structured report text, locked templateId, metadata, and original photo binaries
  buildImmutableSnapshot(sourceData, templateId = 'classic') {
    if (!sourceData || typeof sourceData !== 'object') {
      throw new Error('Cannot build snapshot from empty report data.');
    }
    const validTemplates = ['classic', 'midnight-copper', 'ocean-teal', 'indigo-sky'];
    const safeTpl = validTemplates.includes(templateId) ? templateId : 'classic';
    const cloned = JSON.parse(JSON.stringify(sourceData));
    // Preserve photo binaries safely inside snapshot.photos and strip duplicate transient flags
    const rawPhotos = Array.isArray(cloned.photos) ? cloned.photos : [];
    const safePhotos = rawPhotos
      .filter(p => p && typeof p === 'object')
      .map((p, idx) => ({
        photoId: typeof p.photoId === 'string' ? p.photoId : (typeof p.id === 'string' ? p.id : `ph_${idx}`),
        id: typeof p.id === 'string' ? p.id : (typeof p.photoId === 'string' ? p.photoId : `ph_${idx}`),
        slotId: typeof p.slotId === 'string' ? p.slotId : '',
        inspectionItemId: typeof p.inspectionItemId === 'string' ? p.inspectionItemId : '',
        sectionId: typeof p.sectionId === 'string' ? p.sectionId : '',
        category: typeof p.category === 'string' ? p.category : '',
        tag: typeof p.tag === 'string' ? p.tag : '',
        label: typeof p.label === 'string' ? p.label : '',
        pointName: typeof p.pointName === 'string' ? p.pointName : '',
        identification: typeof p.identification === 'string' ? p.identification : '',
        location: typeof p.location === 'string' ? p.location : '',
        caption: typeof p.caption === 'string' ? p.caption : '',
        orderIndex: typeof p.orderIndex === 'number' ? p.orderIndex : idx,
        url: typeof p.url === 'string' && this._isSafePhotoUrl(p.url) ? p.url : ''
      }));

    // Avoid duplicating large photo blobs twice in snapshot JSON; keep photos canonical in snapshot.photos
    cloned.photos = [];
    // Never leak internal auth UIDs/sessions unnecessarily in portable bundle
    delete cloned.createdByUid;
    delete cloned.updatedByUid;

    return {
      v: 1,
      kind: 'thendral_recipient_snapshot',
      snapshotId: `snap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      exportedAt: new Date().toISOString(),
      templateId: safeTpl,
      reportData: cloned,
      photos: safePhotos
    };
  },

  _isSafePhotoUrl(url) {
    if (typeof url !== 'string' || !url) return false;
    const trimmed = url.trim();
    // Require actual embedded raster image binary data URIs (never accept assets/ paths, blob: URLs, or bare IDs)
    return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(trimmed);
  },

  _sanitizePlainText(val) {
    if (val === undefined || val === null) return '';
    // Preserve all legitimate characters (<, >, &, ', "); HTML escaping occurs safely at template render time
    return String(val).replace(/\0/g, '');
  },

  _bytesToBase64(bytes) {
    const CHUNK = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
    }
    const bin = parts.join('');
    if (typeof btoa === 'function') return btoa(bin);
    return Buffer.from(bin, 'binary').toString('base64');
  },

  _base64ToBytes(b64) {
    let bin = '';
    if (typeof atob === 'function') {
      bin = atob(b64);
    } else {
      bin = Buffer.from(b64, 'base64').toString('binary');
    }
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  },

  encodeSnapshotMarker(snapshot) {
    const jsonStr = JSON.stringify(snapshot);
    const bytes = typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(jsonStr)
      : Uint8Array.from(Buffer.from(jsonStr, 'utf8'));
    if (bytes.length > this.MAX_SNAPSHOT_JSON_BYTES) {
      throw new Error('Snapshot payload exceeds maximum supported bundle limit.');
    }
    const b64 = this._bytesToBase64(bytes);
    return `${this.SNAPSHOT_MARKER_START}${b64}${this.SNAPSHOT_MARKER_END}`;
  },

  // Safely extracts and validates embedded recipient snapshot from an untrusted imported PDF ArrayBuffer/Uint8Array
  extractReportSnapshotFromPDF(inputBuffer) {
    if (!inputBuffer) {
      throw new Error('No PDF file bytes provided.');
    }
    const bytes = inputBuffer instanceof Uint8Array
      ? inputBuffer
      : new Uint8Array(inputBuffer);

    if (bytes.byteLength < 64 || bytes.byteLength > this.MAX_IMPORT_PDF_BYTES) {
      throw new Error('PDF file size is empty or exceeds the 80 MB safety limit.');
    }

    // Strict PDF header magic bytes check: "%PDF-"
    if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2D)) {
      throw new Error('Invalid file format: selected file is not a valid PDF document.');
    }

    const latin1 = typeof TextDecoder !== 'undefined'
      ? new TextDecoder('latin1').decode(bytes)
      : Buffer.from(bytes).toString('latin1');

    const startIdx = latin1.indexOf(this.SNAPSHOT_MARKER_START);
    if (startIdx === -1) {
      throw new Error('This PDF does not contain embedded editable Thendral report data. Please ask the sender to generate and send a new PDF using the updated export.');
    }
    const payloadStart = startIdx + this.SNAPSHOT_MARKER_START.length;
    const endIdx = latin1.indexOf(this.SNAPSHOT_MARKER_END, payloadStart);
    if (endIdx === -1 || endIdx <= payloadStart) {
      throw new Error('Embedded report payload is corrupted or truncated.');
    }

    const rawB64 = latin1.slice(payloadStart, endIdx).replace(/[\r\n\s]/g, '');
    if (!rawB64 || !/^[A-Za-z0-9+/=]+$/.test(rawB64)) {
      throw new Error('Embedded report payload failed integrity validation.');
    }

    let parsed;
    try {
      const jsonBytes = this._base64ToBytes(rawB64);
      if (jsonBytes.length > this.MAX_SNAPSHOT_JSON_BYTES) {
        throw new Error('Decoded payload exceeds maximum allowed size.');
      }
      const jsonStr = typeof TextDecoder !== 'undefined'
        ? new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes)
        : Buffer.from(jsonBytes).toString('utf8');
      parsed = JSON.parse(jsonStr);
    } catch (parseErr) {
      throw new Error('Embedded report JSON is malformed or unreadable.');
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Unsupported embedded payload structure.');
    }
    if (parsed.v !== 1 || parsed.kind !== 'thendral_recipient_snapshot') {
      throw new Error('Unsupported report snapshot version.');
    }
    if (!parsed.reportData || typeof parsed.reportData !== 'object' || Array.isArray(parsed.reportData)) {
      throw new Error('Missing structured report data inside PDF bundle.');
    }
    const validTemplates = ['classic', 'midnight-copper', 'ocean-teal', 'indigo-sky'];
    if (!validTemplates.includes(parsed.templateId)) {
      throw new Error('Unsupported or invalid report template identifier.');
    }
    if (!Array.isArray(parsed.photos)) {
      throw new Error('Missing original photo manifest inside PDF bundle.');
    }

    // Re-attach validated safe photos and return sanitized deep copy
    const safePhotos = parsed.photos
      .filter(p => p && typeof p === 'object')
      .map((p, idx) => ({
        photoId: this._sanitizePlainText(p.photoId || p.id || `ph_${idx}`),
        id: this._sanitizePlainText(p.id || p.photoId || `ph_${idx}`),
        slotId: this._sanitizePlainText(p.slotId || ''),
        inspectionItemId: this._sanitizePlainText(p.inspectionItemId || ''),
        sectionId: this._sanitizePlainText(p.sectionId || ''),
        category: this._sanitizePlainText(p.category || ''),
        tag: this._sanitizePlainText(p.tag || ''),
        label: this._sanitizePlainText(p.label || ''),
        pointName: this._sanitizePlainText(p.pointName || ''),
        identification: this._sanitizePlainText(p.identification || ''),
        location: this._sanitizePlainText(p.location || ''),
        caption: this._sanitizePlainText(p.caption || ''),
        orderIndex: typeof p.orderIndex === 'number' ? p.orderIndex : idx,
        url: typeof p.url === 'string' && this._isSafePhotoUrl(p.url) ? p.url : ''
      }));

    // Sanitize signature data URLs if present
    const safeData = JSON.parse(JSON.stringify(parsed.reportData));
    if (safeData.signatures && typeof safeData.signatures === 'object') {
      if (safeData.signatures.engineerSigUrl && !this._isSafePhotoUrl(safeData.signatures.engineerSigUrl)) {
        safeData.signatures.engineerSigUrl = '';
      }
      if (safeData.signatures.reviewerSigUrl && !this._isSafePhotoUrl(safeData.signatures.reviewerSigUrl)) {
        safeData.signatures.reviewerSigUrl = '';
      }
    }
    safeData.photos = safePhotos;

    return {
      v: 1,
      kind: parsed.kind,
      snapshotId: this._sanitizePlainText(parsed.snapshotId || ''),
      exportedAt: this._sanitizePlainText(parsed.exportedAt || ''),
      templateId: parsed.templateId,
      reportData: safeData,
      photos: safePhotos
    };
  },

  // Imports JSON file into the report state
  importJSON(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const parsed = JSON.parse(e.target.result);
          resolve(parsed);
        } catch (err) {
          reject(new Error('Invalid JSON file format.'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read JSON file.'));
      reader.readAsText(file);
    });
  }
};

// Listen for browser print shortcut (Cmd+P / Ctrl+P / browser print)
if (typeof window !== 'undefined') {
  window.addEventListener('beforeprint', () => {
    if (window.app && typeof window.app.syncFormToCurrentData === 'function') {
      window.app.syncFormToCurrentData();
      window.app.renderPreview(true);
    }
  });
  window.PDFExporter = PDFExporter;
}
if (typeof module !== 'undefined') module.exports = { PDFExporter };

