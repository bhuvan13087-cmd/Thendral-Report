/**
 * PDF Exporter & Print Orchestrator
 * Provides direct high-resolution print-to-PDF and downloadable document rendering
 * Strictly adheres to Single Source of Truth: forces synchronization from app.currentData
 */

const PDFExporter = {
  // Triggers browser print-to-pdf dialog with optimized page styling
  async printToPDF() {
    if (typeof window !== 'undefined' && window.app) {
      try {
        if (typeof window.app.syncFormToCurrentData === 'function') {
          window.app.syncFormToCurrentData();
        }
        if (typeof window.app.hydrateReportPhotosFromDB === 'function') {
          const uid = window.app.currentData?.createdByUid || window.app.currentUser?.uid || '';
          await window.app.hydrateReportPhotosFromDB(window.app.currentData, window.app.currentReportId, uid);
        }
        if (typeof window.app.renderPreview === 'function') {
          window.app.renderPreview(true);
        }
      } catch (e) {
        console.warn('Form sync notice before printing:', e);
      }
      const previewEl = typeof document !== 'undefined' ? document.getElementById('report-preview-container') : null;
      if (previewEl) {
        await this.waitForImages(previewEl);
      }
    }
    window.print();
  },

  // Wait for all images, decoded bitmaps, and web fonts inside container to resolve
  async waitForImages(container, timeoutMs = 12000) {
    if (!container) return { total: 0, loaded: 0, failed: 0 };
    const images = Array.from(container.querySelectorAll('img'));
    let loaded = 0;
    let failed = 0;

    const waitSingleImage = async (img) => {
      if (!img || !img.getAttribute('src')) {
        failed++;
        return;
      }
      if (!img.complete) {
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            img.removeEventListener('load', finish);
            img.removeEventListener('error', finish);
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(finish, timeoutMs);
          img.addEventListener('load', finish, { once: true });
          img.addEventListener('error', finish, { once: true });
        });
      }
      if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
        if (typeof img.decode === 'function') {
          try {
            await Promise.race([
              img.decode(),
              new Promise((resolve) => setTimeout(resolve, 4000))
            ]);
          } catch (decodeErr) {}
        }
        loaded++;
      } else {
        failed++;
      }
    };

    const BATCH_SIZE = 10;
    for (let i = 0; i < images.length; i += BATCH_SIZE) {
      await Promise.all(images.slice(i, i + BATCH_SIZE).map(waitSingleImage));
    }

    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
      try {
        await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 3000))]);
      } catch (e) {}
    }

    return { total: images.length, loaded, failed };
  },

  // Generates standalone PDF download using html2pdf if available or initiates print
  async downloadPDF(elementId = 'report-preview-container', filename = null) {
    let missingLocalPhotos = 0;
    // Force final state synchronization and IndexedDB photo hydration before generating PDF
    if (typeof window !== 'undefined' && window.app) {
      try {
        if (typeof window.app.syncFormToCurrentData === 'function') {
          window.app.syncFormToCurrentData();
        }
        if (elementId === 'report-preview-container' && typeof window.app.hydrateReportPhotosFromDB === 'function') {
          const uid = window.app.currentData?.createdByUid || window.app.currentUser?.uid || '';
          const hyd = await window.app.hydrateReportPhotosFromDB(window.app.currentData, window.app.currentReportId, uid);
          missingLocalPhotos = hyd?.missing || 0;
        }
        if (elementId === 'report-preview-container' && typeof window.app.renderPreview === 'function') {
          window.app.renderPreview(true);
        }
      } catch (e) {
        console.warn('Form sync notice before PDF export:', e);
      }
    }

    if (missingLocalPhotos > 0 && typeof window !== 'undefined' && window.app && typeof window.app.showToast === 'function') {
      window.app.showToast(`⚠️ ${missingLocalPhotos} photo(s) are missing local image data from the original browser/device.`);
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

    // Save current transform/zoom & modal scroll state
    const originalTransform = reportElement.style.transform;
    reportElement.style.transform = 'none';
    const modalBody = reportElement.closest('.pdf-modal-body');
    const originalModalScrollTop = modalBody ? modalBody.scrollTop : 0;
    if (modalBody) modalBody.scrollTop = 0;

    // Show loading indicator
    const btn = document.getElementById('btn-download-pdf');
    const origText = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner-icon"></span> Generating High-Res PDF...`;
    }

    try {
      // Ensure all images and fonts are completely loaded & decoded before capturing canvas
      const preflightImages = await this.waitForImages(reportElement);
      if (preflightImages.failed > 0) {
        console.warn(`[PDF_IMAGE_WARN] ${preflightImages.failed} of ${preflightImages.total} rendered image(s) failed to load cleanly.`);
      }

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
        // Scale 1.8 provides crisp 200+ DPI vector/text quality while isolating each page's DOM clone
        const buildPageOpt = (targetPage) => ({
          margin: 0,
          filename: filename,
          image: { type: 'jpeg', quality: 0.92 },
          html2canvas: {
            scale: 1.8,
            useCORS: true,
            allowTaint: false,
            letterRendering: true,
            imageTimeout: 20000,
            scrollY: 0,
            scrollX: 0,
            x: 0,
            y: 0,
            logging: false,
            width: 794,
            height: 1123,
            windowWidth: 794,
            windowHeight: 1123,
            ignoreElements: (el) => {
              if (!el || el === document.documentElement || el === document.body) return false;
              if (el.classList && (el.classList.contains('preview-photo-controls') || el.classList.contains('preview-photo-btn') || el.classList.contains('app-modal-header'))) return true;
              const overlay = typeof document !== 'undefined' ? document.querySelector('.html2pdf__overlay') : null;
              if (overlay) {
                if (el.id === 'workspace-layout' || el.id === 'login-landing-screen' || el.id === 'report-modal' || el.id === 'temp-pdf-export-container' || el.id === 'app-toast') return true;
                if (el.classList && el.classList.contains('app-modal')) return true;
              }
              return false;
            }
          },
          jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait', compress: true }
        });

        // STEP 1: Process Page 1 and initialize master PDF instance
        if (btn) {
          btn.innerHTML = `<span class="spinner-icon"></span> Processing Page 1 of ${pages.length}...`;
        }
        await this.waitForImages(pages[0]);
        await new Promise(resolve => setTimeout(resolve, 40));

        const initWorker = window.html2pdf().set(buildPageOpt(pages[0]));
        await initWorker.from(pages[0]).toCanvas();
        const firstCanvas = await initWorker.get('canvas');
        if (!firstCanvas || firstCanvas.width === 0 || firstCanvas.height === 0) {
          throw new Error('Failed to render first PDF page canvas.');
        }

        await initWorker.toPdf();
        const pdf = await initWorker.get('pdf');

        // Reset to exactly 1 page (toPdf() already rendered Page 1 from firstCanvas)
        while (pdf.internal.getNumberOfPages() > 1) {
          pdf.deletePage(pdf.internal.getNumberOfPages());
        }
        pdf.setPage(1);

        // CRITICAL MEMORY DEALLOCATION: Immediately destroy first canvas backing store
        firstCanvas.width = 0;
        firstCanvas.height = 0;

        // STEP 2: Process subsequent pages ONE BY ONE (Streaming + isolated DOM clone per page)
        for (let i = 1; i < pages.length; i++) {
          if (btn) {
            btn.innerHTML = `<span class="spinner-icon"></span> Processing Page ${i + 1} of ${pages.length}...`;
          }
          // Ensure this page's images are decoded right before capture & yield for GC
          const pageImgCheck = await this.waitForImages(pages[i]);
          if (pageImgCheck.failed > 0) {
            throw new Error(`Failed to decode image(s) on PDF Page ${i + 1}.`);
          }
          await new Promise(resolve => setTimeout(resolve, 50));

          const pageWorker = window.html2pdf().set(buildPageOpt(pages[i]));
          await pageWorker.from(pages[i]).toCanvas();
          const pageCanvas = await pageWorker.get('canvas');
          if (!pageCanvas || pageCanvas.width === 0 || pageCanvas.height === 0) {
            throw new Error(`Failed to render PDF canvas on Page ${i + 1}.`);
          }

          pdf.addPage('a4', 'portrait');
          const pageImgData = pageCanvas.toDataURL('image/jpeg', 0.92);
          pdf.addImage(pageImgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');

          // CRITICAL MEMORY DEALLOCATION: Immediately destroy page canvas backing store
          pageCanvas.width = 0;
          pageCanvas.height = 0;
        }

        if (btn) {
          btn.innerHTML = `<span class="spinner-icon"></span> Finalizing PDF Download...`;
        }
        await new Promise(resolve => setTimeout(resolve, 60));

        pdf.save(filename);
        if (typeof window !== 'undefined' && window.app) {
          window.app._lastPdfGeneratedReportId = window.app.currentReportId;
        }
      } else {
        // Fallback to system print dialog
        window.print();
      }
    } catch (err) {
      console.error('PDF export error:', err);
      if (typeof window !== 'undefined' && window.app && typeof window.app.showToast === 'function') {
        window.app.showToast(`⚠️ PDF export issue (${err.message || 'canvas error'}) — opening browser print fallback.`);
      }
      // Fallback
      window.print();
    } finally {
      // Remove export mode class and restore transform/zoom & scroll state
      reportElement.classList.remove('pdf-export-mode');
      reportElement.style.transform = originalTransform;
      if (modalBody) modalBody.scrollTop = originalModalScrollTop;

      // Clean up any lingering html2pdf overlay/container elements from document.body
      if (typeof document !== 'undefined') {
        document.querySelectorAll('.html2pdf__overlay, .html2pdf__container').forEach(el => {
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

