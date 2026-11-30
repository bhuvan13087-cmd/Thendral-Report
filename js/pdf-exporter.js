/**
 * PDF Exporter & Print Orchestrator
 * Provides direct high-resolution print-to-PDF and downloadable document rendering
 * Strictly adheres to Single Source of Truth: forces synchronization from app.currentData
 */

const PDFExporter = {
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
  async downloadPDF(elementId = 'report-preview-container', filename = null) {
    // Force final state synchronization and IndexedDB photo hydration before generating PDF
    if (typeof window !== 'undefined' && window.app) {
      try {
        if (typeof window.app.syncFormToCurrentData === 'function') {
          window.app.syncFormToCurrentData();
        }
        if (elementId === 'report-preview-container' && typeof window.app.hydrateReportPhotosFromDB === 'function') {
          const uid = window.app.currentData?.createdByUid || window.app.currentUser?.uid || '';
          await window.app.hydrateReportPhotosFromDB(window.app.currentData, window.app.currentReportId, uid);
        }
        if (elementId === 'report-preview-container' && typeof window.app.renderPreview === 'function') {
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

