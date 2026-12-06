/**
 * Thendral Wind Turbine Service Report Suite - Enterprise Workspace Controller
 * Features:
 * - Guided Service Report Workspace
 * - Local-First Multi-Report IndexedDB Storage (ThendralReportsDB)
 * - Revision Snapshot Versioning (Edition A -> Edition B)
 * - Global Service Date Synchronization
 * - Zero Empty Photo Cards & High Capacity IndexedDB Photo Persistence
 * - Standalone Self-Contained Execution
 */

// ==========================================
// INDEXEDDB MULTI-REPORT DATABASE ENGINE (Permanent Cloud + Local Cache)
// ==========================================
class ThendralReportStore {
  constructor(dbName = 'ThendralWindDB', storeName = 'reports') {
    this.dbName = dbName;
    this.storeName = storeName;
    this.db = null;
  }

  async openDB() {
    if (this.db) return this.db;
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, 3);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          const store = db.createObjectStore(this.storeName, { keyPath: 'id' });
          store.createIndex('reportId', 'reportId', { unique: false });
          store.createIndex('documentNumber', 'documentNumber', { unique: false });
          store.createIndex('status', 'status', { unique: false });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
          store.createIndex('expiresAt', 'expiresAt', { unique: false });
        }
      };
      request.onsuccess = (e) => {
        this.db = e.target.result;
        resolve(this.db);
      };
      request.onerror = (e) => reject(e.target.error);
    });
  }

  static sanitizeReportData(data) {
    if (!data) return data;
    const d = data.reportData || data.data || data;
    if (d && d.meta) {
      const addr = d.meta.companyAddress;
      if (!addr || addr === '—' || (typeof addr === 'string' && (addr.includes('Kittampalayam') || addr.includes('Coimbatore') || addr.includes('High Tech Engineering') || addr.includes('641659') || addr.includes('Annur')))) {
        d.meta.companyAddress = 'Thendral Wind Tech LLP Dindigul';
      }
    }
    return data;
  }

  async saveReport(reportRecord) {
    try {
      ThendralReportStore.sanitizeReportData(reportRecord);
      const db = await this.openDB();
      const now = new Date().toISOString();
      const rawData = reportRecord.reportData || reportRecord.data || reportRecord;
      const meta = (rawData && rawData.meta) || {};
      const turb = (rawData && rawData.turbine) || {};
      const gen = (rawData && rawData.generalInfo) || {};

      const id = reportRecord.id || reportRecord.reportId || meta.reportId || `rep_${Date.now()}`;
      const status = reportRecord.status || meta.status || 'In Progress';
      const releasedAt = reportRecord.releasedAt || (status === 'Released' ? (meta.releasedAt || now) : null);
      const reportName = typeof (reportRecord.reportName || meta.reportName || rawData.reportName) === 'string'
        ? (reportRecord.reportName || meta.reportName || rawData.reportName).trim()
        : '';

      const normalized = {
        id: id,
        reportId: id,
        documentNumber: reportRecord.documentNumber || meta.reportDocNo || reportRecord.docNo || 'TWT-10826',
        reportName: reportName,
        reportIdNumber: reportRecord.reportIdNumber || meta.reportId || id,
        edition: reportRecord.edition || meta.edition || 'A',
        reportDate: reportRecord.reportDate || meta.reportDate || '',
        turbineNumber: reportRecord.turbineNumber || turb.turbineNumber || reportRecord.turbineId || '',
        turbineType: reportRecord.turbineType || turb.turbineType || '',
        gearboxSerialNumber: reportRecord.gearboxSerialNumber || meta.customerSerialNo || '',
        customerName: reportRecord.customerName || gen.customerName || reportRecord.customer || '',
        siteName: reportRecord.siteName || gen.siteName || '',
        status: status,
        createdByUid: reportRecord.createdByUid || rawData.createdByUid || '',
        createdByName: reportRecord.createdByName || rawData.createdByName || '',
        createdAt: reportRecord.createdAt || now,
        updatedAt: now,
        releasedAt: releasedAt,
        expiresAt: null,
        reportData: JSON.parse(JSON.stringify(rawData))
      };

      return new Promise((resolve, reject) => {
        const tx = db.transaction([this.storeName], 'readwrite');
        const store = tx.objectStore(this.storeName);
        store.put(normalized);
        tx.oncomplete = () => resolve(normalized.id);
        tx.onerror = (e) => reject(e.target.error);
        tx.onabort = (e) => reject((e && e.target && e.target.error) || new Error('ReportDB save aborted'));
      });
    } catch (err) {
      console.warn('Report DB save error:', err);
      throw err;
    }
  }

  async getAllReports() {
    try {
      const db = await this.openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([this.storeName], 'readonly');
        const store = tx.objectStore(this.storeName);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = req.result || [];
          list.forEach(item => ThendralReportStore.sanitizeReportData(item));
          list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
          resolve(list);
        };
        req.onerror = (e) => reject(e.target.error);
      });
    } catch (err) {
      return [];
    }
  }

  async getReportById(id) {
    try {
      const db = await this.openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([this.storeName], 'readonly');
        const store = tx.objectStore(this.storeName);
        const req = store.get(id);
        req.onsuccess = () => {
          const result = req.result || null;
          if (result) ThendralReportStore.sanitizeReportData(result);
          resolve(result);
        };
        req.onerror = (e) => reject(e.target.error);
      });
    } catch (err) {
      return null;
    }
  }

  async deleteReport(id) {
    try {
      const db = await this.openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([this.storeName], 'readwrite');
        const store = tx.objectStore(this.storeName);
        store.delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = (e) => reject(e.target.error);
        tx.onabort = (e) => reject((e && e.target && e.target.error) || new Error('ReportDB delete aborted'));
      });
    } catch (err) {
      console.warn('Report DB delete error:', err);
    }
  }

  async cleanupExpiredReports() {
    // 30-day automatic deletion permanently disabled: reports remain stored indefinitely unless explicitly deleted.
    return 0;
  }
}

const ReportDB = new ThendralReportStore();
window.ReportDB = ReportDB;
window.ThendralDB = ReportDB;

// ==========================================
// MAIN DASHBOARD APPLICATION CONTROLLER
// ==========================================
class DashboardApp {
  constructor() {
    window.app = this;
    this.currentData = null;
    this.currentReportId = null;
    this.currentSection = 'step-report-asset';
    this.historyFilter = 'all';
    this.historySort = 'latest';
    this.pendingOpenReportId = null;

    this.sections = [
      'step-report-asset',
      'step-technical-inspection',
      'step-finalize-report',
      'step-history',
      'step-users',
      'step-settings'
    ];
    this.activeReportTemplate = this.getSavedReportTemplate();
    this.pendingReportTemplate = this.activeReportTemplate;

    this.usersSearchQuery = '';
    this.usersRoleFilter = 'all';
    this.usersStatusFilter = 'all';
    this.allCloudUsers = [];

    this.modalCurrentPage = 1;
    this.modalTotalPages = 17;
    this.zoomLevel = 1.0;
    this.saveTimeout = null;
    this.modalPhotoBase64 = null;
    this._editGeneration = 0;
    this._navSeq = 0;
    this._photoPreviewSeq = 0;
    this._isAttachingModalPhoto = false;
    this._isBatchUploading = false;

    // Live PDF Preview Inline Editing state
    this.isEditPreviewMode = false;
    this.previewSaveTimeout = null;
    this.activePreviewReplacePhotoId = null;

    // Dirty state, History Edit missing-binary fallback flag, View mode, and confirmation guards
    this._hasUnsavedEditorChanges = false;
    this._isHistoryEditSession = false;
    this._viewingHistoryReportData = null;
    this._isDeletingReport = false;
    this._isDeletingUser = false;
    this.pendingDeleteUser = null;

    this.init();
  }

  isGuestEditorRouteActive() {
    try {
      const params = new URLSearchParams(window.location.search || '');
      return params.get('mode') === 'guest-edit'
        || params.get('guest') === '1'
        || window.location.pathname === '/guest-edit'
        || document.documentElement.classList.contains('guest-edit-mode')
        || (typeof window.GuestEditor !== 'undefined' && window.GuestEditor.isOpen);
    } catch (e) {
      return false;
    }
  }

  async init() {
    try {
      if (typeof history !== 'undefined' && 'scrollRestoration' in history) {
        history.scrollRestoration = 'manual';
      }
      // Allow public access strictly to the standalone Guest Editor route without triggering auth redirects or workspace init
      if (this.isGuestEditorRouteActive()) {
        const landingScreen = document.getElementById('login-landing-screen');
        const workspaceLayout = document.getElementById('workspace-layout');
        if (landingScreen) landingScreen.style.display = 'none';
        if (workspaceLayout) workspaceLayout.style.display = 'none';
        if (typeof window.GuestEditor !== 'undefined' && typeof window.GuestEditor.open === 'function') {
          window.GuestEditor.open();
        }
        return;
      }
      if (typeof firebaseService === 'undefined') {
        await this.loadInitialData();
        this.renderWorkspace();
        this.renderPreview();
      }
      this.attachGlobalListeners();
      window.addEventListener('beforeunload', () => {
        if (!this._signingOut && this.currentData && this.currentReportId) {
          try {
            this.syncFormToCurrentData();
            this.currentData.localUpdatedAt = new Date().toISOString();
            this.saveDraftToLocalStorage(this.currentData, this.currentUser?.uid);
          } catch (e) {}
        }
      });
      this.restoreSidebarState();
      this.restoreReportTemplateSetting();
      this.updateSectionIndicators();
      this.setupFirebaseIntegration();
      this.updateReportsCountBadge();
    } catch (err) {
      console.error('Error during DashboardApp init:', err);
    }
  }

  // ==========================================
  // FIREBASE CLOUD & AUTHENTICATION INTEGRATION
  // ==========================================
  setupFirebaseIntegration() {
    if (this._firebaseIntegrationSetup) return;
    if (typeof firebaseService !== 'undefined') {
      this._firebaseIntegrationSetup = true;
      firebaseService.onAuthStateChanged((user, profile) => {
        this.onAuthStateChanged(user, profile);
      });
    }
  }

  async onAuthStateChanged(user, profile) {
    // Keep public Guest Editor isolated: never redirect to login or overwrite ?mode=guest-edit URL
    if (this.isGuestEditorRouteActive()) {
      const workspaceLayout = document.getElementById('workspace-layout');
      if (workspaceLayout) workspaceLayout.style.display = 'none';
      return;
    }

    const landingScreen = document.getElementById('login-landing-screen');
    const workspaceLayout = document.getElementById('workspace-layout');
    const btnAuth = document.getElementById('btn-header-auth');
    const errBox = document.getElementById('login-error-box');
    const submitBtn = document.getElementById('btn-login-submit');

    if (user) {
      const isNewUserSession = this._loadedDraftUid !== user.uid;
      if (this._activeAuthUid && this._activeAuthUid !== user.uid) {
        clearTimeout(this.saveTimeout);
        this.currentData = null;
        this.currentReportId = null;
        this._loadedDraftUid = null;
        this._activeDraftLoadPromise = null;
      }
      this._signingOut = false;
      this._activeAuthUid = user.uid;
      this.isAuthenticated = true;
      this.currentUser = user;

      const role = (profile?.role || window.firebaseService?.userProfile?.role || 'engineer').toLowerCase();
      const status = (profile?.status || window.firebaseService?.userProfile?.status || 'active').toLowerCase();

      this.userProfile = profile || {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Engineer'),
        role: role,
        status: status,
        organization: 'Thendral Wind Tech LLP Dindigul'
      };

      try {
        document.documentElement.classList.add('session-active');
        localStorage.setItem('thendral_has_session', 'true');
      } catch (e) {}

      const validRoles = ['admin', 'engineer', 'reviewer'];

      // Check for deactivated/inactive status
      if (status === 'inactive') {
        console.warn(`[AUTH_ERROR] User account ${user.email} is marked inactive.`);
        this.isAuthenticated = false;
        try {
          document.documentElement.classList.remove('session-active', 'is-admin');
          localStorage.removeItem('thendral_has_session');
        } catch (e) {}
        if (landingScreen) landingScreen.style.display = 'flex';
        if (workspaceLayout) workspaceLayout.style.display = 'none';
        this._showLandingLoginError(`Account Deactivated: Your account (${user.email}) has been disabled by an administrator.`);
        this._resetLandingSubmitBtn();
        if (window.firebaseService) {
          window.firebaseService.signOut();
        }
        return;
      }

      if (!validRoles.includes(role)) {
        // Deny access if user role is unauthorized
        console.warn(`[AUTH_ERROR] User role ${role} not in authorized roles list.`);
        this.isAuthenticated = false;
        try {
          document.documentElement.classList.remove('session-active', 'is-admin');
          localStorage.removeItem('thendral_has_session');
        } catch (e) {}
        if (landingScreen) landingScreen.style.display = 'flex';
        if (workspaceLayout) workspaceLayout.style.display = 'none';
        this._showLandingLoginError(`Access Denied: Your account (${user.email}) does not have an authorized role (admin, engineer, reviewer). Please contact your administrator.`);
        this._resetLandingSubmitBtn();
        if (window.firebaseService) {
          window.firebaseService.signOut();
        }
        return;
      }

      // Apply Role UI privilege classes
      if (role === 'engineer') {
        document.documentElement.classList.remove('is-admin', 'is-reviewer');
        document.documentElement.classList.add('is-engineer');
        try { localStorage.setItem('thendral_cached_role', 'engineer'); } catch(e) {}
      } else if (role === 'reviewer') {
        document.documentElement.classList.remove('is-admin', 'is-engineer');
        document.documentElement.classList.add('is-reviewer');
        try { localStorage.setItem('thendral_cached_role', 'reviewer'); } catch(e) {}
      } else {
        document.documentElement.classList.remove('is-engineer', 'is-reviewer');
        document.documentElement.classList.add('is-admin');
        try { localStorage.setItem('thendral_cached_role', 'admin'); } catch(e) {}
      }

      const displayName = this.userProfile?.displayName || user.displayName || (user.email ? user.email.split('@')[0] : 'Admin');
      const roleLabel = role === 'admin' ? 'Admin' : role === 'reviewer' ? 'Reviewer' : 'Engineer';

      console.log(`[AUTH_09_WORKSPACE_REDIRECT] Unlocking protected workspace for ${displayName} [${roleLabel}]`);

      // Transition from Login Landing Screen to Full Workspace
      if (landingScreen) landingScreen.style.display = 'none';
      if (workspaceLayout) workspaceLayout.style.display = 'flex';
      try { document.body.style.overflow = ''; } catch (e) {}

      // Clear any landing hash from URL bar
      if (window.location.hash && window.location.hash.startsWith('#landing')) {
        try {
          history.replaceState(null, '', window.location.pathname);
        } catch (e) {}
      }

      this._resetLandingSubmitBtn();

      const fullRoleLabel = role === 'admin' ? 'Administrator' : role === 'reviewer' ? 'Reviewer' : 'Engineer';
      const avatarChar = (displayName || 'U').trim().charAt(0).toUpperCase();

      const sideAvatar = document.getElementById('sidebar-user-avatar');
      const sideName = document.getElementById('sidebar-user-name');
      const sideRole = document.getElementById('sidebar-user-role');
      if (sideAvatar) sideAvatar.textContent = avatarChar;
      if (sideName) sideName.textContent = displayName;
      if (sideRole) sideRole.textContent = fullRoleLabel;

      if (btnAuth) {
        btnAuth.className = 'btn btn-outline btn-header-auth-user';
        btnAuth.innerHTML = `
          <span class="user-hdr-av">${avatarChar}</span>
          <span>${displayName}</span>
          <span class="auth-user-badge-role">${roleLabel}</span>
        `;
      }

      // Load user-scoped persistent active draft once per authenticated user session
      if (this._loadedDraftUid !== user.uid) {
        if (!this._activeDraftLoadPromise) {
          this._activeDraftLoadPromise = this.loadUserScopedActiveDraft(user.uid)
            .then(() => {
              this._loadedDraftUid = user.uid;
            })
            .finally(() => {
              this._activeDraftLoadPromise = null;
            });
        }
        await this._activeDraftLoadPromise;

        this.updateCloudSyncBadge('synced');
        this.restoreReportTemplateSetting();

        // Restore active workspace section across refresh
        const savedSection = sessionStorage.getItem('thendral_active_section');
        const targetSection = (savedSection && savedSection !== 'step-dashboard' && (savedSection !== 'step-users' || role === 'admin')) 
          ? savedSection 
          : 'step-report-asset';
        this.switchSection(targetSection);

        console.log('[AUTH_10_LOGIN_COMPLETE] Workspace successfully initialized on section:', targetSection);
      } else {
        // Background Firestore profile update arrived (e.g. role resolved to admin) — refresh role-gated views
        if (this.currentSection === 'step-users' && role === 'admin') {
          this.renderUsersSection();
        } else if (this.currentSection === 'step-history') {
          this.renderHistorySection();
        }
        this.updateReportsCountBadge();
      }
    } else {
      clearTimeout(this.saveTimeout);
      this._activeAuthUid = null;
      this._loadedDraftUid = null;
      this._activeDraftLoadPromise = null;
      this.isAuthenticated = false;
      this.currentUser = null;
      this.userProfile = null;
      this.currentData = null;
      this.currentReportId = null;

      try {
        document.documentElement.classList.remove('session-active', 'is-admin', 'is-engineer', 'is-reviewer');
        document.body.classList.remove('session-active', 'is-admin', 'is-engineer', 'is-reviewer');
        localStorage.removeItem('thendral_has_session');
        localStorage.removeItem('thendral_cached_role');
        localStorage.removeItem('thendral_active_report_id');
        localStorage.removeItem('thendral_report_draft');
        sessionStorage.removeItem('thendral_active_section');
        history.replaceState(null, '', window.location.pathname);
        window.scrollTo(0, 0);
      } catch (e) {}

      // Transition to Login Landing Screen and guard Workspace
      if (landingScreen) {
        landingScreen.style.display = 'flex';
        landingScreen.scrollTop = 0;
      }
      if (workspaceLayout) workspaceLayout.style.display = 'none';

      // Clear password field and reset submit button
      const passInput = document.getElementById('login-password-input');
      if (passInput) passInput.value = '';
      this._resetLandingSubmitBtn();

      if (btnAuth) {
        btnAuth.className = 'btn btn-outline font-semibold';
        btnAuth.innerHTML = `<span>🔒</span> <span>Sign In</span>`;
      }
      this.updateCloudSyncBadge('offline');
    }

    this.updateReportsCountBadge();
    if (this.currentSection === 'step-history') {
      this.renderHistorySection();
    }
  }

  // ==========================================
  // CANONICAL LOGIN MODAL CONTROLLER
  // ==========================================
  openLoginModal() {
    const modal = document.getElementById('login-modal');
    if (!modal) return;
    const errBox = document.getElementById('modal-login-error-box');
    const passInput = document.getElementById('modal-login-password');
    if (errBox) errBox.style.display = 'none';
    if (passInput) passInput.value = '';

    modal.classList.add('active');
    try {
      document.body.style.overflow = 'hidden';
    } catch (e) {}

    setTimeout(() => {
      const emailInput = document.getElementById('modal-login-email');
      if (emailInput && !emailInput.value) {
        emailInput.focus();
      } else if (passInput) {
        passInput.focus();
      }
    }, 120);
  }

  closeLoginModal() {
    const modal = document.getElementById('login-modal');
    if (modal) modal.classList.remove('active');
    try {
      document.body.style.overflow = '';
    } catch (e) {}
  }

  async handleModalLoginSubmit(e) {
    if (e) e.preventDefault();
    const emailInput = document.getElementById('modal-login-email');
    const passInput = document.getElementById('modal-login-password');
    const errBox = document.getElementById('modal-login-error-box');
    const submitBtn = document.getElementById('modal-btn-login-submit');

    const email = emailInput ? emailInput.value.trim() : '';
    const password = passInput ? passInput.value : '';

    if (!email || !password) {
      if (errBox) {
        errBox.innerText = 'Please enter your email and password.';
        errBox.style.display = 'flex';
      }
      return;
    }

    if (errBox) errBox.style.display = 'none';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `<span class="login-spinner"></span> <span>Authenticating with Firebase...</span>`;
    }

    console.log(`[AUTH_01_MODAL_LOGIN_SUBMIT] Initiating modal login for: ${email}`);

    try {
      if (!window.firebaseService) {
        throw new Error('Firebase Service is not available in this browser session.');
      }

      // 10-second timeout guarantee
      const timeoutPromise = new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Authentication request timed out after 10 seconds. Please check your internet connection.')), 10000)
      );

      const authResult = await Promise.race([
        window.firebaseService.signIn(email, password),
        timeoutPromise
      ]);

      console.log(`[AUTH_03_FIREBASE_AUTH_SUCCESS] Firebase sign-in resolved for UID: ${authResult.user?.uid}`);
      this.closeLoginModal();
      this.showToast('✓ Signed in successfully. Welcome to Thendral Workspace.');

      // Directly unlock workspace immediately
      this.onAuthStateChanged(authResult.user, authResult.profile);
    } catch (err) {
      console.error('[AUTH_ERROR] Firebase Modal Login failed:', err.code, err.message, err);
      if (errBox) {
        let msg = 'Authentication failed. Please check your credentials.';
        if (err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
          msg = 'Invalid email or password. Please verify the credentials registered in Firebase Console.';
        } else if (err.code === 'auth/invalid-email') {
          msg = 'Please enter a valid email address.';
        } else if (err.code === 'auth/user-disabled') {
          msg = 'This engineer account has been disabled. Please contact your supervisor.';
        } else if (err.code === 'auth/too-many-requests') {
          msg = 'Too many unsuccessful login attempts. Please wait a moment and try again.';
        } else if (err.message) {
          msg = err.message;
        }
        errBox.innerText = msg;
        errBox.style.display = 'flex';
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `<span>Sign In to Workspace</span> <span class="btn-arrow">→</span>`;
      }
    }
  }

  // ==========================================
  // LOGIN LANDING PAGE CONTROLLER
  // ==========================================
  togglePasswordVisibility(inputId = 'login-password-input', btnId = 'btn-toggle-login-pass') {
    const input = document.getElementById(inputId);
    const btn = document.getElementById(btnId);
    if (!input) return;
    if (input.type === 'password') {
      input.type = 'text';
      if (btn) {
        btn.innerHTML = `
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
            <line x1="1" y1="1" x2="23" y2="23"></line>
          </svg>
        `;
        btn.title = "Hide password";
      }
    } else {
      input.type = 'password';
      if (btn) {
        btn.innerHTML = `
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
            <circle cx="12" cy="12" r="3"></circle>
          </svg>
        `;
        btn.title = "Show password";
      }
    }
  }

  clearLandingLoginError() {
    const errBox = document.getElementById('login-error-box');
    const emailWrap = document.getElementById('login-email-wrap');
    const passWrap = document.getElementById('login-password-wrap');
    if (errBox) errBox.style.display = 'none';
    if (emailWrap) emailWrap.classList.remove('err');
    if (passWrap) passWrap.classList.remove('err');
  }

  _resetLandingSubmitBtn() {
    const submitBtn = document.getElementById('btn-login-submit');
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<span>Sign in</span> <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;
    }
  }

  _showLandingLoginError(msg) {
    const errBox = document.getElementById('login-error-box');
    const errText = document.getElementById('login-error-text');
    const emailWrap = document.getElementById('login-email-wrap');
    const passWrap = document.getElementById('login-password-wrap');
    if (errText) {
      errText.textContent = msg;
    } else if (errBox) {
      errBox.innerText = msg;
    }
    if (errBox) errBox.style.display = 'flex';
    if (emailWrap) emailWrap.classList.add('err');
    if (passWrap) passWrap.classList.add('err');
  }

  async handleLandingLoginSubmit(e) {
    if (e) e.preventDefault();
    const emailInput = document.getElementById('login-email-input');
    const passInput = document.getElementById('login-password-input');
    const submitBtn = document.getElementById('btn-login-submit');

    const email = emailInput ? emailInput.value.trim() : '';
    const password = passInput ? passInput.value : '';

    if (!email || !password) {
      this._showLandingLoginError('Please enter your User ID and password.');
      return;
    }

    this.clearLandingLoginError();
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `<span class="login-spinner"></span> <span>Authenticating...</span>`;
    }

    console.log(`[AUTH_01_LOGIN_SUBMIT] Initiating login for: ${email}`);

    try {
      if (!window.firebaseService) {
        throw new Error('Firebase Service is not available in this browser session.');
      }

      // 10-second timeout guarantee
      const timeoutPromise = new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Authentication request timed out after 10 seconds. Please check your internet connection.')), 10000)
      );

      const authResult = await Promise.race([
        window.firebaseService.signIn(email, password),
        timeoutPromise
      ]);

      console.log(`[AUTH_03_FIREBASE_AUTH_SUCCESS] Firebase sign-in resolved for UID: ${authResult.user?.uid}`);
      this.showToast('✓ Signed in successfully. Welcome to Thendral Workspace.');

      // Directly unlock workspace immediately
      this.onAuthStateChanged(authResult.user, authResult.profile);
    } catch (err) {
      console.error('[AUTH_ERROR] Firebase Login failed:', err.code, err.message, err);
      let msg = 'The User ID or password is incorrect. Check your details and try again.';
      if (err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
        msg = 'The User ID or password is incorrect. Check your details and try again.';
      } else if (err.code === 'auth/invalid-email') {
        msg = 'Please enter a valid User ID email address.';
      } else if (err.code === 'auth/user-disabled') {
        msg = 'This account has been disabled. Please contact your supervisor.';
      } else if (err.code === 'auth/too-many-requests') {
        msg = 'Too many unsuccessful login attempts. Please wait a moment and try again.';
      } else if (err.code === 'auth/network-request-failed') {
        msg = 'Network connection failure. Please check your internet connection.';
      } else if (err.code === 'auth/operation-not-allowed') {
        msg = 'Email/Password authentication provider is disabled in Firebase Console.';
      } else if (err.message) {
        msg = `Authentication error (${err.code || 'unknown'}): ${err.message}`;
      }
      this._showLandingLoginError(msg);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `<span>Sign in</span> <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;
      }
    }
  }

  updateCloudSyncBadge(status = 'synced') {
    const pill = document.getElementById('header-cloud-pill');
    const icon = document.getElementById('header-cloud-icon');
    const text = document.getElementById('header-cloud-text');
    if (!pill || !text) return;

    if (status === 'synced' && window.firebaseService?.currentUser) {
      pill.className = 'cloud-sync-pill';
      if (icon) icon.innerText = '☁️';
      text.innerText = 'Cloud Synced';
      pill.title = 'Reports are actively synchronized with Cloud Firestore';
    } else if (status === 'syncing') {
      pill.className = 'cloud-sync-pill syncing';
      if (icon) icon.innerText = '🔄';
      text.innerText = 'Syncing...';
    } else {
      pill.className = 'cloud-sync-pill offline';
      if (icon) icon.innerText = '📱';
      text.innerText = 'Local Storage';
      pill.title = 'Operating in offline local cache mode (IndexedDB)';
    }
  }

  // ==========================================
  // USER-SCOPED PERSISTENT DRAFT CONTROLLER
  // ==========================================
  async loadUserScopedActiveDraft(uid) {
    if (!uid) return;

    console.log(`[DRAFT_01_USER_QUERY] Querying persistent active draft for UID: ${uid}`);
    let loadedData = null;
    let loadedId = null;
    let cloudDraft = null;

    // 1. Query Cloud Firestore for user's latest in-progress draft
    if (window.firebaseService && window.firebaseService.isOnline && typeof window.firebaseService.getUserLatestDraftFromCloud === 'function') {
      try {
        cloudDraft = await window.firebaseService.getUserLatestDraftFromCloud(uid);
        if (cloudDraft && (cloudDraft.reportData || cloudDraft.data)) {
          loadedId = cloudDraft.id || cloudDraft.reportId;
          loadedData = cloudDraft.reportData || cloudDraft.data;
          console.log(`[DRAFT_02_FIRESTORE_RESTORE] Restored draft ${loadedId} from Firestore for UID: ${uid}`);

          // Re-hydrate any stripped photo URLs from local ReportDB if available (strictly matching reportId & UID)
          try {
            const localRecord = await ReportDB.getReportById(loadedId);
            const localData = (localRecord && localRecord.createdByUid === uid) ? (localRecord.reportData || localRecord.data) : null;
            if (localData && Array.isArray(localData.photos) && Array.isArray(loadedData.photos)) {
              const localUrlMap = new Map();
              localData.photos.forEach(p => {
                if (p && p.url && p.url.trim().length > 0) {
                  if (p.id) localUrlMap.set(p.id, p.url);
                  if (p.photoId) localUrlMap.set(p.photoId, p.url);
                }
              });
              loadedData.photos.forEach(p => {
                if (!p.url || p.url.trim().length === 0) {
                  const restored = localUrlMap.get(p.photoId) || localUrlMap.get(p.id);
                  if (restored) p.url = restored;
                }
              });
            }
          } catch (localRehydrateErr) {}
        }
      } catch (cloudErr) {
        console.warn('[DRAFT_FIRESTORE_QUERY_WARN] Firestore draft query fallback:', cloudErr);
      }
    }

    // 2. Fallback to strictly user-scoped localStorage / IndexedDB draft cache
    let localCandidateId = null;
    let localCandidateData = null;
    let localCandidateTs = 0;
    const userCachedId = localStorage.getItem(`thendral_active_report_id_${uid}`);
    if (userCachedId) {
      try {
        const record = await ReportDB.getReportById(userCachedId);
        if (record && (record.reportData || record.data) && record.createdByUid === uid) {
          localCandidateId = record.id;
          localCandidateData = record.reportData || record.data;
          localCandidateTs = Date.parse(localCandidateData.localUpdatedAt || record.updatedAt || 0) || 0;
        }
      } catch (e) {}
    }
    const userDraftJson = localStorage.getItem(`thendral_report_draft_${uid}`);
    if (userDraftJson) {
      try {
        const parsed = JSON.parse(userDraftJson);
        if (parsed && parsed.createdByUid === uid) {
          const parsedTs = Date.parse(parsed.localUpdatedAt || parsed.updatedAt || 0) || 0;
          if (!localCandidateData || parsedTs >= localCandidateTs) {
            localCandidateData = parsed;
            localCandidateId = parsed.meta?.reportId || localCandidateId || userCachedId || `rep_${Date.now()}`;
            localCandidateTs = parsedTs;
          }
        }
      } catch (e) {}
    }

    const cloudTs = cloudDraft ? (Date.parse(cloudDraft.updatedAt || cloudDraft.reportData?.updatedAt || 0) || 0) : 0;
    let preferLocalUnsaved = false;
    if (cloudDraft && localCandidateData && localCandidateTs > cloudTs) {
      loadedId = localCandidateId;
      loadedData = localCandidateData;
      preferLocalUnsaved = true;
      console.log(`[DRAFT_LOCAL_NEWER_PRESERVED] Preserved newer local draft ${loadedId} (${localCandidateTs} > ${cloudTs}) for UID: ${uid}`);
    } else if (!loadedData && localCandidateData) {
      loadedId = localCandidateId;
      loadedData = localCandidateData;
      console.log(`[DRAFT_03_LOCAL_CACHE_RESTORE] Restored draft from user-scoped local cache: ${loadedId}`);
    }

    // 3. If no draft exists for this user, generate a pristine clean blank report with global atomic number
    const isRestoredFromCloud = !!(cloudDraft && (cloudDraft.reportData || cloudDraft.data) && !preferLocalUnsaved);
    const isRestoredFromLocalSaved = !isRestoredFromCloud && !!loadedData;
    if (!loadedData) {
      console.log(`[DRAFT_05_CLEAN_INIT] Initializing fresh clean blank report for UID: ${uid}`);
      loadedData = JSON.parse(JSON.stringify(SAMPLE_REPORTS.clean_blank_report));

      let newDocNo = null;
      try {
        if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline) {
          newDocNo = await window.firebaseService.getNextGlobalReportNumber();
        }
      } catch (e) {}
      if (!newDocNo) {
        const allReps = await ReportDB.getAllReports();
        newDocNo = ReportIdManager.generateDocumentNumber(new Date(), allReps);
      }
      const newReportId = ReportIdManager.generateInternalReportId();

      if (!loadedData.meta) loadedData.meta = {};
      loadedData.meta.reportDocNo = newDocNo;
      loadedData.meta.reportId = newReportId;
      loadedData.meta.edition = 'A';
      loadedData.meta.status = 'Draft';
      loadedData.meta.reportDate = this.getTodayDateFormatted();
      loadedData.createdByUid = uid;
      loadedId = newReportId;
    }

    // 4. Attach creator metadata and user name & ensure immutable Report Document Number
    if (!loadedData.meta) loadedData.meta = {};
    const docNo = (loadedData.meta.reportDocNo && loadedData.meta.reportDocNo.trim() !== '' && loadedData.meta.reportDocNo !== '—')
      ? loadedData.meta.reportDocNo
      : (loadedData.documentNumber || cloudDraft?.documentNumber || cloudDraft?.metadata?.reportDocNo || 'TWT-10826');
    loadedData.meta.reportDocNo = docNo;
    loadedData.documentNumber = docNo;

    const displayName = this.userProfile?.displayName || this.currentUser?.displayName || (this.currentUser?.email ? this.currentUser.email.split('@')[0] : 'Engineer');
    if (!loadedData.meta.preparedBy || loadedData.meta.preparedBy === '—') {
      loadedData.meta.preparedBy = displayName;
    }
    if (!loadedData.generalInfo) loadedData.generalInfo = {};
    if (!loadedData.generalInfo.serviceEngineer || loadedData.generalInfo.serviceEngineer === '—') {
      loadedData.generalInfo.serviceEngineer = displayName;
    }
    if (!loadedData.generalInfo.inspectorName || loadedData.generalInfo.inspectorName === '—') {
      loadedData.generalInfo.inspectorName = displayName;
    }
    if (!loadedData.generalInfo.inspector || loadedData.generalInfo.inspector === '—') {
      loadedData.generalInfo.inspector = displayName;
    }

    loadedData.createdByUid = uid;
    this.currentReportId = loadedId;
    this.currentData = loadedData;

    // 5. Merge locally stored photo blobs from IndexedDB (strictly scoped by UID + reportId/photoId)
    await this.hydrateReportPhotosFromDB(this.currentData, this.currentReportId, uid);
    await this._persistReportPhotosToLocalDB(this.currentData, this.currentReportId, uid);

    // 6. Cache user-scoped lightweight keys and save initial local record so refresh preserves exact doc number
    this.saveDraftToLocalStorage(this.currentData, uid);
    try {
      await ReportDB.saveReport({
        id: this.currentReportId,
        reportId: this.currentReportId,
        documentNumber: docNo,
        status: loadedData.meta.status || 'Draft',
        createdByUid: uid,
        reportData: this.currentData
      });
    } catch (e) {}

    ThendralReportStore.sanitizeReportData(this.currentData);
    PhotoManager.populateSamplePhotos(this.currentData);
    this._isHistoryEditSession = false;
    this._hasUnsavedEditorChanges = false;
    this._editGeneration++;
    clearTimeout(this.saveTimeout);
    this.setSaveStatus(isRestoredFromCloud ? 'saved' : (preferLocalUnsaved ? 'unsaved' : 'not_saved'));

    // 7. Render UI
    this.renderWorkspace();
    this.renderPreview();
    this.updateSectionIndicators();
  }

  async loadInitialData() {
    let restoredLocal = false;
    // 1. Try to restore active report from local IndexedDB (ReportDB)
    const activeId = localStorage.getItem('thendral_active_report_id');
    if (activeId && !this.currentData) {
      try {
        const dbRecord = await ReportDB.getReportById(activeId);
        if (dbRecord && (dbRecord.reportData || dbRecord.data)) {
          this.currentData = dbRecord.reportData || dbRecord.data;
          this.currentReportId = dbRecord.id || dbRecord.reportId || activeId;
          restoredLocal = true;
        }
      } catch (e) {
        console.warn('ReportDB active report restore notice in loadInitialData:', e);
      }
    }

    // 2. Fallback to localStorage draft
    if (!this.currentData) {
      const saved = localStorage.getItem('thendral_report_draft');
      if (saved) {
        try {
          this.currentData = JSON.parse(saved);
          restoredLocal = true;
        } catch (e) {}
      }
    }

    // 3. Fallback to most recent report in ReportDB
    if (!this.currentData) {
      try {
        const allReps = await ReportDB.getAllReports();
        if (allReps && allReps.length > 0 && (allReps[0].reportData || allReps[0].data)) {
          this.currentData = allReps[0].reportData || allReps[0].data;
          this.currentReportId = allReps[0].id || allReps[0].reportId;
          restoredLocal = true;
        }
      } catch (e) {}
    }

    // 4. Fallback to clean blank report
    if (!this.currentData) {
      this.currentData = JSON.parse(JSON.stringify(SAMPLE_REPORTS.clean_blank_report));
    }

    if (!this.currentData.signatures) {
      this.currentData.signatures = { engineerSigUrl: '', reviewerSigUrl: '' };
    }

    if (!this.currentData.meta) this.currentData.meta = {};
    if (!this.currentData.meta.reportDocNo) {
      const allReps = await ReportDB.getAllReports();
      this.currentData.meta.reportDocNo = ReportIdManager.generateDocumentNumber(new Date(), allReps);
    }
    if (!this.currentData.meta.reportId) {
      this.currentData.meta.reportId = ReportIdManager.generateInternalReportId();
    }

    if (!this.currentReportId) {
      this.currentReportId = this.currentData.meta.reportId || `rep_${this.currentData.meta.reportDocNo}_${this.currentData.meta.edition || 'A'}`;
    }

    ThendralReportStore.sanitizeReportData(this.currentData);
    PhotoManager.populateSamplePhotos(this.currentData);

    const activeUid = this.currentUser?.uid || this.currentData?.createdByUid || '';
    const activeReportId = this.currentReportId || this.currentData?.meta?.reportId || '';
    // 5. Hydrate photos from PhotoDB strictly scoped to user UID & reportId
    await this.hydrateReportPhotosFromDB(this.currentData, activeReportId, activeUid);
    // 6. Ensure non-empty photos are saved in PhotoDB with UID & reportId attribution
    await this._persistReportPhotosToLocalDB(this.currentData, activeReportId, activeUid);
    this._isHistoryEditSession = false;
    this._hasUnsavedEditorChanges = false;
    this._editGeneration++;
    clearTimeout(this.saveTimeout);
    this.setSaveStatus('not_saved');
  }

  async hydrateReportPhotosFromDB(data, reportId = null, uid = null) {
    if (!data || !Array.isArray(data.photos) || data.photos.length === 0) return { hydrated: 0, missing: 0 };
    const targetReportId = reportId || data.meta?.reportId || '';
    const targetUid = uid ?? (this.currentUser?.uid || data.createdByUid || '');
    const needsHydration = data.photos.some(p => p && (!p.url || p.url.trim().length === 0));

    if (needsHydration) {
      try {
        const localPhotos = await PhotoDB.getAllPhotos();
        if (Array.isArray(localPhotos) && localPhotos.length > 0) {
          const byIdMap = new Map();
          const byReportSlotMap = new Map();
          localPhotos.forEach(p => {
            const hasUrl = p && typeof p.url === 'string' && p.url.trim().length > 0;
            // Strict cross-user isolation: authenticated sessions never read other users' or untagged local blobs
            const ownerMatches = targetUid ? (p.createdByUid === targetUid) : (!p.createdByUid);
            if (hasUrl && ownerMatches) {
              if (p.id) byIdMap.set(p.id, p);
              if (p.photoId) byIdMap.set(p.photoId, p);
              if (targetReportId && p.reportId === targetReportId) {
                if (p.slotId) byReportSlotMap.set(p.slotId, p);
                if (p.inspectionItemId) byReportSlotMap.set(p.inspectionItemId, p);
              }
            }
          });
          data.photos.forEach(p => {
            if (p && (!p.url || p.url.trim().length === 0)) {
              const cached = byIdMap.get(p.photoId) || byIdMap.get(p.id) || byReportSlotMap.get(p.slotId) || byReportSlotMap.get(p.inspectionItemId);
              if (cached && cached.url) {
                p.url = cached.url;
                p.storageMode = 'local-temp';
                if (cached.caption && (!p.caption || p.caption.trim() === '')) {
                  p.caption = cached.caption;
                }
              }
            }
          });
        }
      } catch (e) {
        console.warn('Local PhotoDB hydration notice:', e);
      }
    }

    const hydrated = data.photos.filter(p => p && p.url && p.url.trim().length > 0).length;
    const missing = data.photos.filter(p => p && (!p.url || p.url.trim().length === 0)).length;
    return { hydrated, missing };
  }

  async _savePhotoToLocalDB(photoObj, reportId = null, uid = null) {
    if (!photoObj || !photoObj.url || typeof photoObj.url !== 'string' || photoObj.url.trim().length === 0) {
      return true;
    }
    const pId = photoObj.photoId || photoObj.id || photoObj.slotId || photoObj.inspectionItemId;
    if (!pId) return false;
    const resolvedReportId = reportId || photoObj.reportId || this.currentReportId || this.currentData?.meta?.reportId || 'TWS-REP';
    const resolvedUid = uid ?? (photoObj.createdByUid || this.currentUser?.uid || this.currentData?.createdByUid || '');
    const record = {
      ...photoObj,
      id: pId,
      photoId: pId,
      reportId: resolvedReportId,
      createdByUid: resolvedUid,
      storageMode: 'local-temp'
    };
    delete record.cloudUrl;
    delete record.storagePath;
    delete record.uploadStatus;
    delete record.uploadProgress;
    delete record.uploadError;

    try {
      await PhotoDB.savePhoto(record);
      return true;
    } catch (err) {
      console.error('[LOCAL_PHOTO_STORAGE_ERROR]', err);
      this.showToast(`⚠️ ${err.message || 'Browser temporary image storage failed (check available device storage).'}`);
      return false;
    }
  }

  async _persistReportPhotosToLocalDB(data, reportId = null, uid = null) {
    if (!data || !Array.isArray(data.photos)) return true;
    let allSaved = true;
    for (const p of data.photos) {
      const ok = await this._savePhotoToLocalDB(p, reportId, uid);
      if (!ok) allSaved = false;
    }
    return allSaved;
  }

  async cleanupTempPhotosForReport(reportId = this.currentReportId, options = {}) {
    if (!reportId) return 0;
    if (options.onlyIfPdfGenerated && this._lastPdfGeneratedReportId !== reportId) {
      this.showToast('ℹ️ Generate and download the PDF before clearing temporary report photos.');
      return 0;
    }
    const uid = this.currentUser?.uid || this.currentData?.createdByUid || '';
    const removedCount = await PhotoDB.deletePhotosByReport(reportId, uid);
    if (removedCount > 0 && reportId === this.currentReportId && this.currentData && Array.isArray(this.currentData.photos)) {
      this.currentData.photos.forEach(p => { if (p) p.url = ''; });
      this.renderPhotoGrid();
      this.renderBearingsTable();
      this.renderGearsTable();
      this.renderAuxiliaryTables();
      this.renderSectionPhotos();
      this.updateSectionIndicators();
    }
    return removedCount;
  }

  saveDraftToLocalStorage(data, uid = null) {
    if (!data) return;
    try {
      // Store lightweight draft omitting base64 payloads to preserve localStorage quota and memory
      const draft = { ...data };
      if (Array.isArray(data.photos)) {
        draft.photos = data.photos.map(p => {
          if (p && p.url && typeof p.url === 'string' && p.url.startsWith('data:image')) {
            return { ...p, url: '' };
          }
          return p;
        });
      }
      const json = JSON.stringify(draft);
      if (uid) {
        // Strictly scope drafts to the authenticated user's UID (never share global keys across users)
        localStorage.setItem(`thendral_active_report_id_${uid}`, this.currentReportId);
        localStorage.setItem(`thendral_report_draft_${uid}`, json);
      } else {
        localStorage.setItem('thendral_active_report_id', this.currentReportId);
        localStorage.setItem('thendral_report_draft', json);
      }
    } catch (quotaErr) {
      console.warn('localStorage draft cache quota warning:', quotaErr);
    }
  }

  async syncActiveReportToDB(status = null, options = {}) {
    if (!this.currentData) return { localSaved: false, cloudSynced: false };

    // Serialize overlapping save calls so rapid autosaves / manual saves never race
    if (this._activeSyncPromise) {
      this._pendingSyncRequested = true;
      if (status !== null) this._pendingSyncStatus = status;
      if (options.waitForPhotos === true) this._pendingSyncWaitForPhotos = true;
      return this._activeSyncPromise;
    }

    const runSync = async (syncStatus, syncOptions = {}) => {
      const meta = this.currentData.meta || {};
      const turb = this.currentData.turbine || {};
      const gen = this.currentData.generalInfo || {};
      const sessionUid = this.currentUser?.uid || this.currentData.createdByUid || '';
      const ownerUid = this.currentData.createdByUid || sessionUid;
      const ownerName = this.currentData.createdByName || this.userProfile?.displayName || this.currentUser?.displayName || this.currentUser?.email || '';
      if (ownerUid) this.currentData.createdByUid = ownerUid;
      if (ownerName) this.currentData.createdByName = ownerName;
      const uid = ownerUid;

      // A. Re-hydrate any empty URLs from PhotoDB if necessary (strictly scoped by UID & reportId)
      await this.hydrateReportPhotosFromDB(this.currentData, this.currentReportId, uid);

      // B. Persist attached photos to PhotoDB only when dirty
      if (this._photosDirty && Array.isArray(this.currentData.photos) && this.currentData.photos.length > 0) {
        const savedOk = await this._persistReportPhotosToLocalDB(this.currentData, this.currentReportId, uid);
        if (savedOk) this._photosDirty = false;
      }

      const record = {
        id: this.currentReportId,
        reportId: this.currentReportId,
        documentNumber: meta.reportDocNo || 'TWT-10826',
        reportName: (meta.reportName || this.currentData.reportName || '').trim(),
        reportIdNumber: meta.reportId || this.currentReportId,
        edition: meta.edition || 'A',
        turbineNumber: turb.turbineNumber || '',
        turbineType: turb.turbineType || '',
        gearboxSerialNumber: meta.customerSerialNo || turb.padNumber || '',
        customerName: gen.customerName || '',
        siteName: gen.siteName || '',
        reportDate: meta.reportDate || '',
        status: syncStatus || meta.status || 'Draft',
        createdByUid: ownerUid,
        createdByName: ownerName,
        updatedByUid: sessionUid,
        updatedAt: new Date().toISOString(),
        reportData: this.currentData
      };

      // 1. Always preserve data locally in IndexedDB and user-scoped localStorage
      await ReportDB.saveReport(record);
      this.saveDraftToLocalStorage(this.currentData, sessionUid);

      // 2. Cloud Firestore Sync (canonical source of truth for report text when authenticated)
      if (window.firebaseService && window.firebaseService.currentUser) {
        if (!window.firebaseService.isOnline) {
          this.updateCloudSyncBadge('offline');
          this.updateReportsCountBadge();
          return { localSaved: true, cloudSynced: false, error: 'Offline — no network connection' };
        }
        try {
          this.updateCloudSyncBadge('syncing');
          await window.firebaseService.saveReportToCloud(record);
          await ReportDB.saveReport(record);
          this.saveDraftToLocalStorage(this.currentData, sessionUid);
          this.updateCloudSyncBadge('synced');
          this.updateReportsCountBadge();
          return { localSaved: true, cloudSynced: true };
        } catch (err) {
          console.error('[CLOUD_SAVE_ERROR] Firestore save failed (data preserved locally):', err);
          this.updateCloudSyncBadge('offline');
          this.updateReportsCountBadge();
          return { localSaved: true, cloudSynced: false, error: err.message || 'Firestore write failed' };
        }
      }

      this.updateReportsCountBadge();
      return { localSaved: true, cloudSynced: false, localOnly: true };
    };

    this._activeSyncPromise = (async () => {
      let result = await runSync(status, options);
      while (this._pendingSyncRequested) {
        const nextStatus = this._pendingSyncStatus ?? status;
        const nextWait = this._pendingSyncWaitForPhotos ? { waitForPhotos: true } : options;
        this._pendingSyncRequested = false;
        this._pendingSyncStatus = null;
        this._pendingSyncWaitForPhotos = false;
        result = await runSync(nextStatus, nextWait);
      }
      return result;
    })();

    try {
      return await this._activeSyncPromise;
    } finally {
      this._activeSyncPromise = null;
      this._pendingSyncRequested = false;
      this._pendingSyncStatus = null;
      this._pendingSyncWaitForPhotos = false;
    }
  }

  saveCurrentReport(showConfirm = false) {
    if (showConfirm) {
      this.promptSaveConfirmation();
    } else {
      this.executeConfirmedSave();
    }
  }

  promptSaveConfirmation() {
    this.syncFormToCurrentData();
    const meta = (this.currentData && this.currentData.meta) || {};
    const turb = (this.currentData && this.currentData.turbine) || {};

    const docNo = meta.reportDocNo || 'TWT-10826';
    const turbineNo = turb.turbineNumber || '—';
    const status = meta.status || 'Draft';

    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.innerText = val;
    };

    setTxt('save-modal-doc-no', docNo);
    setTxt('save-modal-turbine', turbineNo);
    setTxt('save-modal-status', status);

    const modal = document.getElementById('save-confirm-modal');
    if (modal) modal.classList.add('active');
  }

  closeSaveModal() {
    const modal = document.getElementById('save-confirm-modal');
    if (modal) modal.classList.remove('active');
  }

  async executeConfirmedSave() {
    this.closeSaveModal();
    clearTimeout(this.saveTimeout);
    this._editGeneration = (this._editGeneration || 0) + 1;
    const saveGen = this._editGeneration;
    this.setSaveStatus('saving');
    this.syncFormToCurrentData();

    const saveBtns = [document.getElementById('btn-header-save'), document.getElementById('btn-save-modal-confirm')].filter(Boolean);
    saveBtns.forEach(b => { b.disabled = true; });

    try {
      const result = await this.syncActiveReportToDB();
      const isAuthUser = !!(window.firebaseService && window.firebaseService.currentUser);

      if (isAuthUser && (!result || !result.cloudSynced)) {
        this.setSaveStatus('error');
        this.showToast(`⚠️ Save failed: ${(result && result.error) || 'Cloud Firestore write failed'}. Data preserved locally — click Save to retry.`);
        return;
      }

      this._hasUnsavedEditorChanges = false;
      this.setSaveStatus(saveGen === this._editGeneration ? 'saved' : 'unsaved');
      this.renderPreview();
      if (this.currentSection === 'step-history') {
        this.renderHistorySection();
      }
      if (result && result.cloudSynced) {
        this.showToast('✓ Draft Saved to Cloud Firestore & Local Storage.');
      } else {
        this.showToast('✓ Draft Saved to Local Storage.');
      }
    } catch (err) {
      console.error('[REPORT_SAVE_ERROR]', err);
      this.setSaveStatus('error');
      this.showToast(`⚠️ Save failed: ${err.message || 'Please retry'}. Unsaved changes preserved locally.`);
    } finally {
      saveBtns.forEach(b => { b.disabled = false; });
    }
  }

  async updateReportsCountBadge() {
    if (this._signingOut) return;
    let count = 0;
    const uid = this.currentUser?.uid || window.firebaseService?.currentUser?.uid;
    const isAdmin = window.firebaseService?.isAdminUser?.() || (this.userProfile?.role || '').toLowerCase() === 'admin';
    if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline && this.isAuthenticated) {
      try {
        const cloudReports = await window.firebaseService.getAllReportsFromCloud();
        count = cloudReports.length;
      } catch (e) {
        const local = await ReportDB.getAllReports();
        count = local.filter(r => isAdmin || !uid || r.createdByUid === uid || r.status === 'Released').length;
      }
    } else {
      const local = await ReportDB.getAllReports();
      count = local.filter(r => isAdmin || !uid || r.createdByUid === uid || r.status === 'Released').length;
    }

    const countEl = document.getElementById('header-reports-count');
    if (countEl) {
      countEl.innerText = count || 0;
    }
    const badgeHistory = document.getElementById('badge-step-history');
    if (badgeHistory) {
      badgeHistory.innerText = `${count || 0} Saved`;
    }
  }

  // ==========================================
  // SECTION SWITCHING & NAVIGATION STEPPER
  // ==========================================
  restoreSidebarState() {
    const layout = document.getElementById('workspace-layout');
    const toggleBtn = document.getElementById('sidebar-toggle-btn');
    if (!layout) return;
    let collapsed = false;
    try {
      collapsed = localStorage.getItem('thendral_sidebar_collapsed') === 'true';
    } catch (e) {}
    if (window.innerWidth > 768) {
      layout.classList.toggle('sidebar-collapsed', collapsed);
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    } else {
      layout.classList.remove('sidebar-collapsed');
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
    }
  }

  toggleSidebar() {
    const layout = document.getElementById('workspace-layout');
    const sidebar = document.getElementById('app-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('sidebar-toggle-btn');

    if (window.innerWidth > 768) {
      if (sidebar) sidebar.classList.remove('mobile-open');
      if (backdrop) backdrop.classList.remove('active');
      if (layout) {
        const isCollapsed = layout.classList.toggle('sidebar-collapsed');
        if (toggleBtn) toggleBtn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
        try {
          localStorage.setItem('thendral_sidebar_collapsed', isCollapsed ? 'true' : 'false');
        } catch (e) {}
      }
      return;
    }

    if (sidebar) {
      const isOpen = sidebar.classList.toggle('mobile-open');
      if (backdrop) backdrop.classList.toggle('active', isOpen);
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
  }

  closeSidebar() {
    const sidebar = document.getElementById('app-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const toggleBtn = document.getElementById('sidebar-toggle-btn');
    if (sidebar) sidebar.classList.remove('mobile-open');
    if (backdrop) backdrop.classList.remove('active');
    if (window.innerWidth <= 768 && toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', 'false');
    }
  }

  switchSection(sectionId) {
    // Unauthenticated Navigation Guard
    if (!this.isAuthenticated && !window.firebaseService?.currentUser) {
      if (this.isGuestEditorRouteActive()) return;
      const landingScreen = document.getElementById('login-landing-screen');
      const workspaceLayout = document.getElementById('workspace-layout');
      if (landingScreen) landingScreen.style.display = 'flex';
      if (workspaceLayout) workspaceLayout.style.display = 'none';
      return;
    }

    const SECTION_MAP = {
      'step-report-asset': { target: 'step-report-asset', anchor: null },
      'step-report-details': { target: 'step-report-asset', anchor: null },
      'step-job-turbine': { target: 'step-report-asset', anchor: 'card-customer-site' },
      'step-technical-inspection': { target: 'step-technical-inspection', anchor: null },
      'step-lubrication': { target: 'step-technical-inspection', anchor: null },
      'step-bearings': { target: 'step-technical-inspection', anchor: 'card-bearings' },
      'step-gears': { target: 'step-technical-inspection', anchor: 'card-gears' },
      'step-inspections': { target: 'step-technical-inspection', anchor: 'card-inspections' },
      'step-finalize-report': { target: 'step-finalize-report', anchor: null },
      'step-photos': { target: 'step-finalize-report', anchor: null },
      'step-findings-signoff': { target: 'step-finalize-report', anchor: 'card-findings-signoff' },
      'step-review-release': { target: 'step-finalize-report', anchor: 'card-review-release' },
      'step-appendix': { target: 'step-finalize-report', anchor: 'card-appendix' },
      'step-history': { target: 'step-history', anchor: null },
      'step-users': { target: 'step-users', anchor: null },
      'step-settings': { target: 'step-settings', anchor: null }
    };

    const resolved = SECTION_MAP[sectionId] || { target: sectionId, anchor: null };

    // Admin Access Security Guard for User Management
    if (resolved.target === 'step-users') {
      const userRole = (this.userProfile?.role || window.firebaseService?.userProfile?.role || 'engineer').toLowerCase();
      if (userRole !== 'admin') {
        this.showToast('⚠️ Access Denied: Administrator privileges required.');
        if (this.currentSection === 'step-users') {
          this.switchSection('step-report-asset');
        }
        return;
      }
    }

    const targetSectionId = this.sections.includes(resolved.target) ? resolved.target : this.sections[0];
    this.currentSection = targetSectionId;
    this._navSeq = (this._navSeq || 0) + 1;
    const navSeq = this._navSeq;
    try {
      sessionStorage.setItem('thendral_active_section', targetSectionId);
    } catch (e) {
      // sessionStorage catch
    }

    // Close mobile drawer if open
    this.closeSidebar();

    // Prevent browser focus restoration from dragging scroll down into old section bounds
    try {
      if (document.activeElement && typeof document.activeElement.blur === 'function' && document.activeElement !== document.body) {
        document.activeElement.blur();
      }
    } catch (e) {}

    // Reset all active scroll containers synchronously before paint
    const resetTop = () => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      const mainEl = document.querySelector('.workspace-main');
      if (mainEl) mainEl.scrollTop = 0;
    };

    if (!resolved.anchor) {
      resetTop();
    }

    // Toggle Section visibility
    document.querySelectorAll('.workspace-section').forEach(sec => {
      sec.classList.remove('active');
    });
    const target = document.getElementById(targetSectionId);
    if (target) {
      target.classList.add('active');
      if (!resolved.anchor) {
        resetTop();
        requestAnimationFrame(() => {
          if (navSeq === this._navSeq) resetTop();
        });
      } else {
        resetTop();
        requestAnimationFrame(() => {
          if (navSeq !== this._navSeq) return;
          const anchorEl = document.getElementById(resolved.anchor);
          if (anchorEl) {
            const headerEl = document.querySelector('.workspace-header');
            const headerH = headerEl ? headerEl.getBoundingClientRect().height : 48;
            const targetTop = window.scrollY + anchorEl.getBoundingClientRect().top - headerH - 14;
            window.scrollTo({ top: Math.max(0, targetTop), left: 0, behavior: 'auto' });
          } else {
            resetTop();
          }
        });
      }
    }

    // Update Navigation item active classes
    document.querySelectorAll('.nav-step-item').forEach(item => {
      item.classList.remove('active');
    });
    const exactNav = document.getElementById(`nav-${sectionId}`);
    const parentNav = document.getElementById(`nav-${targetSectionId}`);
    if (exactNav) {
      exactNav.classList.add('active');
    } else if (parentNav) {
      parentNav.classList.add('active');
    }

    // Update Bottom Navigation Stepper
    this.updateBottomStepper();
    this.updateSectionIndicators();

    // Trigger dynamic dashboard renderers and enforce top scroll after async data finishes (for top-anchored dashboards)
    if (targetSectionId === 'step-finalize-report') {
      this.renderReviewSection();
      if (!resolved.anchor) resetTop();
    } else if (targetSectionId === 'step-history') {
      Promise.resolve(this.renderHistorySection()).then(() => {
        if (navSeq === this._navSeq && !resolved.anchor) resetTop();
      });
    } else if (targetSectionId === 'step-users') {
      Promise.resolve(this.renderUsersSection()).then(() => {
        if (navSeq === this._navSeq && !resolved.anchor) resetTop();
      });
    } else if (targetSectionId === 'step-settings') {
      this.renderSettingsSection();
      if (!resolved.anchor) resetTop();
    }
  }

  nextSection() {
    const currentIndex = this.sections.indexOf(this.currentSection);
    if (currentIndex >= 0 && currentIndex < 2) {
      this.switchSection(this.sections[currentIndex + 1]);
    } else if (this.currentSection === 'step-finalize-report') {
      this.openReleaseModal();
    } else if (this.currentSection === 'step-history') {
      this.createNewCleanReport();
    } else if (this.currentSection === 'step-settings') {
      this.saveReportTemplateSetting();
    }
  }

  prevSection() {
    const currentIndex = this.sections.indexOf(this.currentSection);
    if (currentIndex > 0) {
      this.switchSection(this.sections[currentIndex - 1]);
    }
  }

  updateBottomStepper() {
    const currentIndex = this.sections.indexOf(this.currentSection);
    const indicator = document.getElementById('bottom-step-indicator');
    const prevBtn = document.getElementById('btn-step-prev');
    const nextBtn = document.getElementById('btn-step-next');

    const titles = {
      'step-report-asset': 'Stage 01 • Report & Asset Information',
      'step-technical-inspection': 'Stage 02 • Technical Inspection',
      'step-finalize-report': 'Stage 03 • Findings, Evidence & Final Report',
      'step-history': 'Archive • Saved Reports History',
      'step-users': 'Admin • User & Team Management',
      'step-settings': 'Settings • PDF Report Templates'
    };

    if (indicator) {
      if (this.currentSection === 'step-history' || this.currentSection === 'step-users' || this.currentSection === 'step-settings') {
        indicator.innerText = titles[this.currentSection] || '';
      } else {
        const stageNum = currentIndex + 1; // 1, 2, 3
        indicator.innerText = `Stage ${stageNum} of 3 • ${titles[this.currentSection] || ''}`;
      }
    }

    const pipsWrap = document.getElementById('footbar-pips');
    if (pipsWrap) {
      const pipNodes = pipsWrap.querySelectorAll('i');
      const activeCount = (this.currentSection === 'step-history' || this.currentSection === 'step-users' || this.currentSection === 'step-settings') ? 3 : Math.max(1, Math.min(3, currentIndex + 1));
      pipNodes.forEach((pip, idx) => {
        pip.classList.toggle('on', idx < activeCount);
      });
    }

    if (prevBtn) {
      prevBtn.style.visibility = currentIndex === 0 ? 'hidden' : 'visible';
    }

    if (nextBtn) {
      if (this.currentSection === 'step-finalize-report') {
        nextBtn.innerHTML = `✓ Official Release →`;
      } else if (this.currentSection === 'step-history') {
        nextBtn.innerHTML = `+ New Report →`;
      } else if (this.currentSection === 'step-users') {
        nextBtn.innerHTML = `+ Create User →`;
      } else if (this.currentSection === 'step-settings') {
        nextBtn.innerHTML = `💾 Save Template →`;
      } else {
        nextBtn.innerHTML = `Save & Continue →`;
      }
    }
  }

  // ==========================================
  // RENDER WORKSPACE STATE & DATA BINDINGS
  // ==========================================
  renderWorkspace() {
    const data = this.currentData || {};
    if (!data.meta) data.meta = {};
    const meta = data.meta;
    const gen = data.generalInfo || {};
    const turb = data.turbine || {};
    const lub = data.lubrication || {};
    const sum = data.summary || {};

    // Ensure Report Document Number is resolved and never blank
    const docNo = (meta.reportDocNo && meta.reportDocNo.trim() !== '' && meta.reportDocNo !== '—')
      ? meta.reportDocNo
      : (data.documentNumber || 'TWT-10826');
    meta.reportDocNo = docNo;
    data.documentNumber = docNo;

    // 1. Header Identity
    this.setElValue('hdr-report-no', docNo);
    this.updateHeaderTurbineBadge(turb.turbineNumber || '');

    // 2. Global Service Date Input
    const reportDate = meta.reportDate || gen.reportDate || '';
    this.setElValue('f-report-date-calendar', this.formatDateToISO(reportDate));

    // 3. Section 1: Report Details Inputs
    const prepBy = meta.preparedBy || gen.serviceEngineer || gen.inspectorName || gen.inspector || '';
    const relBy = meta.releasedBy || gen.reviewer || gen.reportReviewer || '';

    this.setElValue('f-doc-no', docNo);
    this.setElValue('rev-doc-no', docNo);
    this.setElValue('save-modal-doc-no', docNo);
    this.setElValue('f-meta-prepared', prepBy);
    this.setElValue('f-meta-released', relBy);
    this.setElValue('f-gearbox-nameplate', meta.gearboxPartNo || '');

    // 4. Section 2: Customer, Job & Turbine Specs
    this.setElValue('f-intervention-type', gen.interventionType || '');
    this.setElValue('f-customer-name', gen.customerName || '');
    this.setElValue('f-site-name', gen.siteName || '');
    this.setElValue('f-country', gen.country || '');
    this.setElValue('f-service-engineer', prepBy);
    this.setElValue('f-report-reviewer', relBy);
    this.setElValue('f-qs-notif', gen.qsNotification || '');
    this.setElValue('f-start-date-calendar', this.formatDateToISO(gen.startDate || gen.interventionStartDate || ''));
    this.setElValue('f-end-date-calendar', this.formatDateToISO(gen.endDate || gen.interventionEndDate || ''));

    this.setElValue('f-turbine-num', turb.turbineNumber || '');
    this.setElValue('f-pad-num', turb.padNumber || '');
    this.setElValue('f-turbine-type', turb.turbineType || '');
    this.setElValue('f-gearbox-part', meta.gearboxPartNo || '');
    this.setElValue('f-cust-serial', meta.customerSerialNo || '');
    this.setElValue('f-comm-date-calendar', this.formatDateToISO(turb.commissioningDate || ''));
    this.setElValue('f-prod-kwh', turb.totalProductionKwh || '');
    this.setElValue('f-run-hours', turb.runHours || '');
    this.setElValue('f-gen-name', turb.gen1Manufacturer || '');
    this.setElValue('f-turb-location', turb.turbineLocationType || '');
    this.setElValue('f-turb-logbook', turb.turbineLogbook || '');
    this.setElValue('f-status-before', turb.runStatusBefore || '');
    this.setElValue('f-status-arrival', turb.runStatusUponArrival || '');
    this.setElValue('f-status-after', turb.runStatusAfter || '');
    this.setElValue('f-cust-reported-status', turb.customerReportedStatus || '');
    this.setElValue('f-complaint-cat', gen.complaintCategory || '');
    this.setElValue('f-complaint-sev', gen.complaintSeverity || '');
    this.setElValue('f-scada-alarm', gen.scadaAlarmCode || '');
    this.setElValue('f-complaint-date-calendar', this.formatDateToISO(gen.complaintReportedDate || ''));
    this.setElValue('f-complaint', gen.customerComplaint || '');

    this.setElValue('f-work-status', gen.workExecutionStatus || '');
    this.setElValue('f-handover-clearance', gen.handoverClearance || '');
    this.setElValue('f-work-scope-cat', gen.workScopeCategory || '');
    this.setElValue('f-work-comp-date', this.formatDateToISO(gen.workCompletionDate || ''));
    this.setElValue('f-work-performed', gen.workPerformed || '');

    // 5. Section 3: Lubrication Inputs
    this.setElValue('f-oil-type', lub.gearboxOilType || '');
    this.setElValue('f-oil-level', lub.oilLevelAtInspection || '');
    this.setElValue('f-oil-cond', lub.oilCondition || '');
    this.setElValue('f-oil-cooler', lub.oilCoolerFunction || '');
    this.setElValue('f-debris-magnet', lub.debrisOnMagnet || '');
    this.setElValue('f-debris-filter', lub.debrisInFilter || '');
    this.setElValue('f-vibrations', lub.vibrations || '');
    this.setElValue('f-noise', lub.noise || '');
    this.setElValue('f-align-remarks', lub.remarksAlignment || '');
    this.setElValue('f-other-detection-oil', lub.otherDetectionOil || '');
    this.setElValue('f-breather', lub.breather || '');
    this.setElValue('f-last-oil-calendar', this.formatDateToISO(lub.dateLastOilChange || ''));
    this.setElValue('f-last-filter-calendar', this.formatDateToISO(lub.dateLastFilterChange || ''));
    this.setElValue('f-last-align-calendar', this.formatDateToISO(lub.dateLastAlignment || ''));

    // 6. Section 4: Work Scope Checklist
    this.renderWorkList();

    // 7. Section 5: Bearing Health Matrix Table
    this.renderBearingsTable();

    // 8. Section 6: Gear Health Matrix Table & Aux Tables
    this.renderGearsTable();
    this.renderAuxiliaryTables();

    // 9. Section 6 (New): Custom / Subsystem Inspection Table
    this.renderCustomInspectionsTable();

    // 9. Section 7: Photo Evidence Hub & Section Photo Strips
    this.renderSectionPhotos();
    this.renderPhotoGrid();

    // 10. Section 8: Summary & Signatures
    this.setElValue('f-bearing-remarks', data.bearingRemarks || '');
    this.setElValue('f-gear-remarks', data.gearRemarks || '');
    this.setElValue('f-summary-text', sum.summaryText || '');
    this.setElValue('f-rec-gearbox', sum.gearboxRecommendation || '');
    this.setElValue('f-further-jobs', sum.furtherJobs || '');
    this.setElValue('f-rec-oil', sum.lubricantRecommendation || '');
    this.setElValue('f-remarks', sum.generalRemarks || '');

    this.setElValue('sig-engineer-name', meta.preparedBy || gen.inspector || gen.inspectorName || '');
    this.setElValue('sig-reviewer-name', meta.releasedBy || gen.reviewer || gen.reportReviewer || '');

    this.renderSignaturesUI();

    // 11. Section 9: Review Section
    this.renderReviewSection();
    this.updateSectionIndicators();
  }

  setElValue(id, val) {
    const el = document.getElementById(id);
    if (!el) return;
    const safeVal = val !== undefined && val !== null ? val : '';
    if (el.tagName === 'SELECT') {
      if (safeVal) {
        let hasOpt = Array.from(el.options).some(opt => opt.value === safeVal);
        if (!hasOpt) {
          const newOpt = document.createElement('option');
          newOpt.value = safeVal;
          newOpt.text = safeVal;
          el.appendChild(newOpt);
        }
      }
      el.value = safeVal;
    } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      el.value = safeVal;
    } else {
      el.innerText = safeVal;
    }
  }

  // ==========================================
  // GLOBAL SERVICE / INSPECTION DATE SYSTEM
  // ==========================================
  onGlobalDateChange(isoVal) {
    if (!isoVal) return;
    const stdDate = this.formatDateToStandard(isoVal);

    if (!this.currentData.meta) this.currentData.meta = {};
    if (!this.currentData.generalInfo) this.currentData.generalInfo = {};
    if (!this.currentData.summary) this.currentData.summary = {};

    // Synchronize to all primary date locations
    this.currentData.meta.reportDate = stdDate;
    this.currentData.generalInfo.reportDate = stdDate;
    this.currentData.generalInfo.startDate = stdDate;
    this.currentData.generalInfo.endDate = stdDate;
    this.currentData.generalInfo.interventionStartDate = stdDate;
    this.currentData.generalInfo.interventionEndDate = stdDate;
    this.currentData.summary.signDate = stdDate;

    // Update DOM inputs
    this.setElValue('f-report-date-calendar', isoVal);
    this.setElValue('f-start-date-calendar', isoVal);
    this.setElValue('f-end-date-calendar', isoVal);
    this.setElValue('rev-date', stdDate);

    this.debouncedSaveAndRender();
    this.showToast(`📅 Master Report Date synchronized to ${stdDate}`);
  }

  setTodayAsGlobalDate() {
    const todayISO = this.getTodayDateISO();
    this.onGlobalDateChange(todayISO);
  }

  onDirectDateChange(dataPath, isoValue) {
    if (!isoValue) return;
    const stdDate = this.formatDateToStandard(isoValue);
    this.setObjectPath(this.currentData, dataPath, stdDate);
    this.debouncedSaveAndRender();
  }

  formatDateToStandard(isoDate) {
    if (!isoDate) return '';
    if (isoDate.includes('.')) return isoDate; // Already DD.MM.YYYY
    const parts = isoDate.split('-');
    if (parts.length === 3) {
      return `${parts[2]}.${parts[1]}.${parts[0]}`;
    }
    return isoDate;
  }

  formatDateToISO(stdDate) {
    if (!stdDate) return '';
    if (stdDate.includes('-') && stdDate.split('-')[0].length === 4) return stdDate; // Already YYYY-MM-DD
    const parts = stdDate.split('.');
    if (parts.length === 3) {
      return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
    return stdDate;
  }

  getTodayDateFormatted() {
    const now = new Date();
    return `${String(now.getDate()).padStart(2,'0')}.${String(now.getMonth()+1).padStart(2,'0')}.${now.getFullYear()}`;
  }

  getTodayDateISO() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  }

  // ==========================================
  // HISTORY & PERMANENT ARCHIVE CONTROLLER
  // ==========================================
  async renderHistorySection() {
    const container = document.getElementById('history-cards-container');
    if (!container) return;

    const totalCountEl = document.getElementById('history-stat-total');
    const releasedCountEl = document.getElementById('history-stat-released');
    const inProgCountEl = document.getElementById('history-stat-inprog');
    if (totalCountEl) totalCountEl.innerText = '—';
    if (releasedCountEl) releasedCountEl.innerText = '—';
    if (inProgCountEl) inProgCountEl.innerText = '—';

    container.innerHTML = `
      <div class="history-empty-state" style="padding: 36px 20px;">
        <div class="empty-state-title">Loading Saved Reports...</div>
        <div class="empty-state-desc">Fetching authorized service reports from Cloud Firestore.</div>
      </div>
    `;

    let reports = [];
    let isCloudActive = false;

    const uid = this.currentUser?.uid || window.firebaseService?.currentUser?.uid;
    const isAdmin = window.firebaseService?.isAdminUser?.() || (this.userProfile?.role || '').toLowerCase() === 'admin';
    // Fetch from canonical Cloud Firestore reports collection when authenticated & online
    if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline) {
      try {
        const cloudReports = await window.firebaseService.getAllReportsFromCloud();
        reports = Array.isArray(cloudReports) ? cloudReports : [];
        isCloudActive = true;
      } catch (err) {
        console.warn('Cloud reports query error:', err);
        const code = String(err?.code || '').toLowerCase();
        if (code.includes('permission-denied') || code === 'auth-not-ready') {
          container.innerHTML = `
            <div class="history-empty-state">
              <div class="empty-state-title" style="color:#dc2626;">Unable to Load Cloud Reports</div>
              <div class="empty-state-desc">${this._escapeHtml(err.message || 'Permission denied or session not ready. Please check permissions or retry.')}</div>
              <button type="button" class="btn btn-outline" onclick="app.renderHistorySection()">Retry</button>
            </div>
          `;
          return;
        }
        const allLocal = await ReportDB.getAllReports();
        reports = allLocal.filter(r => isAdmin || !uid || r.createdByUid === uid || r.status === 'Released');
      }
    } else {
      const allLocal = await ReportDB.getAllReports();
      reports = allLocal.filter(r => isAdmin || !uid || r.createdByUid === uid || r.status === 'Released');
    }

    // Update history badges and metrics strictly from the same fetched dataset
    const badge = document.getElementById('badge-step-history');
    if (badge) {
      badge.innerText = `${reports.length} Saved`;
    }
    const badgeHeader = document.getElementById('header-reports-count');
    if (badgeHeader) {
      badgeHeader.innerText = reports.length;
    }

    // Filter by search query if any
    const searchInput = document.getElementById('history-search-input');
    const query = (searchInput ? searchInput.value : '').toLowerCase().trim();

    const activeFilter = this.historyFilter || 'all'; // 'all', 'released', 'in_progress'
    const activeSort = this.historySort || 'latest'; // 'latest', 'date', 'turbine'

    let filtered = reports.filter(r => {
      if (query) {
        const repName = (r.reportName || r.metadata?.reportName || r.reportData?.meta?.reportName || '').toLowerCase();
        const doc = (r.documentNumber || r.docNo || '').toLowerCase();
        const turb = (r.turbineNumber || r.turbineId || '').toLowerCase();
        const cust = (r.customerName || r.customer || '').toLowerCase();
        const site = (r.siteName || '').toLowerCase();
        const gearbox = (r.gearboxSerialNumber || '').toLowerCase();
        const repDate = (r.reportDate || '').toLowerCase();
        const creator = (r.createdByName || r.auditMetadata?.createdByName || r.createdByUid || '').toLowerCase();
        const match = repName.includes(query) || doc.includes(query) || turb.includes(query) || cust.includes(query) || site.includes(query) || gearbox.includes(query) || repDate.includes(query) || creator.includes(query);
        if (!match) return false;
      }

      if (activeFilter === 'released') return r.status === 'Released';
      if (activeFilter === 'in_progress') return r.status !== 'Released';
      return true;
    });

    if (activeSort === 'date') {
      filtered.sort((a, b) => (b.reportDate || '').localeCompare(a.reportDate || ''));
    } else if (activeSort === 'turbine') {
      filtered.sort((a, b) => (a.turbineNumber || a.turbineId || '').localeCompare(b.turbineNumber || b.turbineId || ''));
    } else {
      filtered.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
    }

    if (totalCountEl) totalCountEl.innerText = reports.length;
    if (releasedCountEl) releasedCountEl.innerText = reports.filter(r => r.status === 'Released').length;
    if (inProgCountEl) inProgCountEl.innerText = reports.filter(r => r.status !== 'Released').length;

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="history-empty-state">
          <div class="empty-state-ico">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>
          </div>
          <div class="empty-state-title">No Reports Found</div>
          <div class="empty-state-desc">
            ${query ? 'No saved reports match your search query.' : 'There are no saved service reports in history. Create and save a report to permanently store it in Cloud Firestore.'}
          </div>
          <button type="button" class="btn btn-primary" onclick="app.createNewCleanReport()">
            <span>+ Create New Service Report</span>
          </button>
        </div>
      `;
      return;
    }

    const currentId = this.currentReportId;

    container.innerHTML = filtered.map(r => {
      const isActive = r.id === currentId;
      const isReleased = r.status === 'Released';
      const displayRepName = (r.reportName || r.metadata?.reportName || r.reportData?.meta?.reportName || '').trim();
      const ownerUid = r.createdByUid || r.auditMetadata?.createdByUid || '';
      const canDelete = isAdmin || !uid || !ownerUid || ownerUid === uid;
      const docNum = this._escapeHtml(r.documentNumber || r.docNo || 'TWT-10826');
      const creatorLabel = this._escapeHtml(r.createdByName || r.auditMetadata?.createdByName || r.createdByUid || 'Engineer');
      const modifiedDate = new Date(r.updatedAt || r.createdAt || Date.now());
      const modifiedText = isNaN(modifiedDate.getTime()) ? '—' : modifiedDate.toLocaleString();

      return `
        <div class="history-report-card ${isReleased ? 'is-released-card' : 'is-draft-card'} ${isActive ? 'is-active-card' : ''}">
          <div class="history-card-header">
            <div class="history-card-title-row">
              <div class="history-card-title-group">
                ${displayRepName ? `<span class="history-report-name">${this._escapeHtml(displayRepName)}</span>` : ''}
                <span class="history-doc-badge">${docNum}</span>
              </div>
              <div class="history-card-meta-badges">
                <span class="history-edition-badge">Edition ${this._escapeHtml(r.edition || 'A')}</span>
                <span class="report-lifecycle-badge ${isReleased ? 'badge-released' : 'badge-in-progress'}">
                  ${this._escapeHtml(r.status || 'Draft')}
                </span>
                ${isCloudActive ? '<span class="history-storage-pill history-storage-cloud">☁ Cloud</span>' : '<span class="history-storage-pill history-storage-local">Local</span>'}
                ${isActive ? '<span class="history-active-pill">● Active in Editor</span>' : ''}
              </div>
            </div>
            <div class="history-expiry-badge" title="Permanent Firestore Record (explicit delete only)">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              <span>Permanent Record</span>
            </div>
          </div>

          <div class="history-card-body">
            <div class="history-data-grid">
              <div class="history-data-item">
                <span class="history-data-label">Turbine Asset</span>
                <span class="history-data-val font-bold">${this._escapeHtml(r.turbineNumber || r.turbineId || 'N/A')}${r.turbineType ? ` (${this._escapeHtml(r.turbineType)})` : ''}</span>
              </div>
              <div class="history-data-item">
                <span class="history-data-label">Customer / Client</span>
                <span class="history-data-val">${this._escapeHtml(r.customerName || r.customer || 'N/A')}</span>
              </div>
              <div class="history-data-item">
                <span class="history-data-label">Site / Location</span>
                <span class="history-data-val">${this._escapeHtml(r.siteName || 'N/A')}</span>
              </div>
              <div class="history-data-item">
                <span class="history-data-label">Service Date</span>
                <span class="history-data-val font-mono">${this._escapeHtml(r.reportDate || 'N/A')}</span>
              </div>
              <div class="history-data-item">
                <span class="history-data-label">Gearbox / Serial</span>
                <span class="history-data-val font-mono">${this._escapeHtml(r.gearboxSerialNumber || r.padNumber || 'N/A')}</span>
              </div>
              <div class="history-data-item">
                <span class="history-data-label">Created By</span>
                <span class="history-data-val">${creatorLabel}</span>
              </div>
              <div class="history-data-item">
                <span class="history-data-label">Last Modified</span>
                <span class="history-data-val text-muted">${this._escapeHtml(modifiedText)}</span>
              </div>
            </div>
          </div>

          <div class="history-card-footer">
            <div class="history-actions-left">
              ${isActive ? `
                <button type="button" class="btn btn-primary btn-sm" onclick="app.switchSection('step-report-asset')">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
                  <span>Return to Editor</span>
                </button>
              ` : `
                <button type="button" class="btn btn-primary btn-sm" onclick="app.openHistoryReport('${r.id}')" title="Open and edit this report">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
                  <span>Edit</span>
                </button>
              `}
              <button type="button" class="btn btn-outline btn-sm" onclick="app.viewHistoryReport('${r.id}')" title="View saved report in preview modal">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                <span>View</span>
              </button>
              <button type="button" class="btn btn-outline btn-sm" onclick="app.downloadHistoryPDF('${r.id}')" title="Download Official PDF for this report">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                <span>PDF</span>
              </button>
              <button type="button" class="btn btn-outline btn-sm" onclick="app.duplicateHistoryReport('${r.id}')" title="Duplicate as new service report">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                <span>Duplicate</span>
              </button>
            </div>

            <div class="history-actions-right">
              ${canDelete ? `
                <button type="button" class="btn btn-outline btn-sm btn-text-danger" onclick="app.requestDeleteReport('${r.id}')" title="Permanently delete report from Firestore">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                  <span>Delete</span>
                </button>
              ` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  filterHistory(query) {
    this.renderHistorySection();
  }

  setHistoryFilter(filterType) {
    this.historyFilter = filterType;
    document.querySelectorAll('.history-filter-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-filter') === filterType);
    });
    this.renderHistorySection();
  }

  setHistorySort(sortType) {
    this.historySort = sortType;
    this.renderHistorySection();
  }

  async getReportRecordAnywhere(reportId) {
    if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline) {
      try {
        const cloudRecord = await window.firebaseService.getReportByIdFromCloud(reportId);
        if (cloudRecord) return cloudRecord;
      } catch (e) {
        console.warn('Cloud report fetch failed, fallback to local:', e);
      }
    }
    return await ReportDB.getReportById(reportId);
  }

  async viewHistoryReport(reportId) {
    const record = await this.getReportRecordAnywhere(reportId);
    if (!record) {
      this.showToast('Report not found in storage.');
      return;
    }

    const rawData = JSON.parse(JSON.stringify(record.reportData || record.data || record));
    ThendralReportStore.sanitizeReportData(rawData);
    if (!rawData.photos) rawData.photos = JSON.parse(JSON.stringify(record.photos || []));
    PhotoManager.populateSamplePhotos(rawData);

    const ownerUid = record.createdByUid || record.auditMetadata?.createdByUid || rawData.createdByUid || this.currentUser?.uid || '';
    await this.hydrateReportPhotosFromDB(rawData, reportId, ownerUid);

    this._viewingHistoryReportData = rawData;
    this.modalCurrentPage = 1;
    this.isEditPreviewMode = false;

    const editBtn = document.getElementById('btn-toggle-edit-preview');
    if (editBtn) editBtn.style.display = 'none';

    const modal = document.getElementById('report-modal');
    if (modal) modal.classList.add('active');

    const container = document.getElementById('report-preview-container');
    if (container) {
      const tplId = this.activeReportTemplate || this.getSavedReportTemplate();
      container.innerHTML = ReportTemplate.renderFullReport(rawData, tplId);
      container.classList.remove('edit-preview-active');
      this.applyZoom();
      this.updateModalPageSelector();
    }
  }

  async openHistoryReport(reportId) {
    const record = await this.getReportRecordAnywhere(reportId);
    if (!record) {
      this.showToast('Report not found in storage.');
      return;
    }

    // Only prompt unsaved changes if the active workspace has actual unsaved user modifications
    if (this._hasUnsavedEditorChanges && this.currentData && this.currentReportId && this.currentReportId !== reportId) {
      this.pendingOpenReportId = reportId;
      const modal = document.getElementById('unsaved-changes-modal');
      if (modal) {
        modal.classList.add('active');
        return;
      }
    }

    await this.loadReportRecordIntoWorkspace(record, { isHistoryEdit: true });
  }

  async confirmSaveAndOpenHistory() {
    if (this.currentData) {
      await this.syncActiveReportToDB();
      this._hasUnsavedEditorChanges = false;
    }
    const modal = document.getElementById('unsaved-changes-modal');
    if (modal) modal.classList.remove('active');

    if (this.pendingOpenReportId) {
      const record = await this.getReportRecordAnywhere(this.pendingOpenReportId);
      this.pendingOpenReportId = null;
      if (record) await this.loadReportRecordIntoWorkspace(record, { isHistoryEdit: true });
    }
  }

  async confirmDiscardAndOpenHistory() {
    const modal = document.getElementById('unsaved-changes-modal');
    if (modal) modal.classList.remove('active');
    this._hasUnsavedEditorChanges = false;
    this._isHistoryEditSession = false;

    if (this.pendingOpenReportId) {
      const record = await this.getReportRecordAnywhere(this.pendingOpenReportId);
      this.pendingOpenReportId = null;
      if (record) await this.loadReportRecordIntoWorkspace(record, { isHistoryEdit: true });
    }
  }

  closeUnsavedChangesModal() {
    const modal = document.getElementById('unsaved-changes-modal');
    if (modal) modal.classList.remove('active');
    this.pendingOpenReportId = null;
  }

  async loadReportRecordIntoWorkspace(record, options = {}) {
    const isHistoryEdit = !!(options && options.isHistoryEdit);
    const reportData = record.reportData || record.data || record;
    this.currentData = JSON.parse(JSON.stringify(reportData));
    ThendralReportStore.sanitizeReportData(this.currentData);
    this.currentReportId = record.id || record.reportId;

    // Preserve original creator ownership so Admin viewing/editing another user's draft never reassigns it
    const originalCreatorUid = record.createdByUid || record.auditMetadata?.createdByUid || this.currentData.createdByUid || '';
    const originalCreatorName = record.createdByName || record.auditMetadata?.createdByName || this.currentData.createdByName || '';
    if (originalCreatorUid) this.currentData.createdByUid = originalCreatorUid;
    if (originalCreatorName) this.currentData.createdByName = originalCreatorName;

    if (!this.currentData.meta) this.currentData.meta = {};
    const docNo = (this.currentData.meta.reportDocNo && this.currentData.meta.reportDocNo.trim() !== '' && this.currentData.meta.reportDocNo !== '—')
      ? this.currentData.meta.reportDocNo
      : (record.documentNumber || record.metadata?.reportDocNo || 'TWT-10826');
    this.currentData.meta.reportDocNo = docNo;
    this.currentData.documentNumber = docNo;
    const repName = (this.currentData.meta.reportName || this.currentData.reportName || record.reportName || record.metadata?.reportName || '').trim();
    if (repName) {
      this.currentData.meta.reportName = repName;
      this.currentData.reportName = repName;
    }

    if (!this.currentData.photos) {
      this.currentData.photos = JSON.parse(JSON.stringify(record.photos || []));
    }

    this._isHistoryEditSession = isHistoryEdit;
    this._hasUnsavedEditorChanges = false;

    // Restore photo mapping and ensure all photos have unique IDs (preserve all existing references & binaries)
    PhotoManager.populateSamplePhotos(this.currentData);

    // Merge any locally cached photo data from PhotoDB (strictly scoped by UID + reportId/photoId)
    const uid = originalCreatorUid || this.currentUser?.uid || this.currentData.createdByUid || '';
    const { missing: missingLocalPhotos } = await this.hydrateReportPhotosFromDB(this.currentData, this.currentReportId, uid);
    await this._persistReportPhotosToLocalDB(this.currentData, this.currentReportId, uid);

    this.saveDraftToLocalStorage(this.currentData, this.currentUser?.uid);
    this._editGeneration++;
    clearTimeout(this.saveTimeout);
    this.setSaveStatus('saved');

    this.renderWorkspace();
    this.renderPreview();
    this.updateSectionIndicators();
    this.switchSection('step-report-details');

    const docLabel = this.currentData.meta ? this.currentData.meta.reportDocNo : 'Report';
    if (missingLocalPhotos > 0) {
      this.showToast(`ℹ️ Opened ${docLabel}. ${missingLocalPhotos} historical image(s) without local binaries show category placeholders.`);
    } else {
      this.showToast(`✓ Opened Report: ${docLabel}`);
    }
  }

  async duplicateHistoryReport(reportId) {
    const record = await this.getReportRecordAnywhere(reportId);
    if (!record) return;

    let newDocNo = null;
    try {
      if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline) {
        newDocNo = await window.firebaseService.getNextGlobalReportNumber();
      }
    } catch (e) {}
    if (!newDocNo) {
      const allReps = await ReportDB.getAllReports();
      newDocNo = ReportIdManager.generateDocumentNumber(new Date(), allReps);
    }
    const newId = ReportIdManager.generateInternalReportId();
    const uid = this.currentUser?.uid || window.firebaseService?.currentUser?.uid || '';

    const copyData = JSON.parse(JSON.stringify(record.reportData || record.data || record));
    if (!copyData.meta) copyData.meta = {};
    copyData.meta.reportDocNo = newDocNo;
    copyData.meta.reportId = newId;
    copyData.meta.status = 'Draft';
    copyData.meta.edition = 'A';
    copyData.createdByUid = uid;

    const turb = copyData.turbine || {};
    const gen = copyData.generalInfo || {};

    const newRecord = {
      id: newId,
      reportId: newId,
      documentNumber: newDocNo,
      reportIdNumber: newId,
      edition: 'A',
      turbineNumber: turb.turbineNumber || 'CN18D064',
      turbineType: turb.turbineType || 'V110',
      gearboxSerialNumber: copyData.meta.customerSerialNo || turb.padNumber || '',
      customerName: gen.customerName || 'Vestas',
      siteName: gen.siteName || 'Bhuj',
      reportDate: copyData.meta.reportDate || this.getTodayDateFormatted(),
      status: 'Draft',
      createdByUid: uid,
      updatedByUid: uid,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      reportData: copyData
    };

    await ReportDB.saveReport(newRecord);
    if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline) {
      await window.firebaseService.saveReportToCloud(newRecord);
    }
    await this.renderHistorySection();
    this.updateReportsCountBadge();
    this.showToast(`📋 Duplicated report as ${newDocNo}`);
  }

  // ==========================================
  // TWO-STEP DELETE CONFIRMATION SAFETY
  // ==========================================
  async requestDeleteReport(reportId) {
    const record = await this.getReportRecordAnywhere(reportId);
    if (!record) {
      this.showToast('Report not found in storage.');
      return;
    }

    this.pendingDeleteReportId = reportId;

    const docNo = record.documentNumber || record.metadata?.reportDocNo || 'TWT-10826';
    const turb = record.turbineNumber || record.turbine?.turbineNumber || '—';
    const cust = record.customerName || record.customer?.customerName || record.generalInfo?.customerName || '—';
    const site = record.siteName || record.customer?.siteName || record.generalInfo?.siteName || '—';

    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.innerText = val;
    };

    setTxt('del-modal-doc-no', docNo);
    setTxt('del-modal-doc-no-2', docNo);
    setTxt('del-modal-turbine', turb);
    setTxt('del-modal-customer', cust);
    setTxt('del-modal-site', site);

    const s1 = document.getElementById('del-modal-step-1');
    const s2 = document.getElementById('del-modal-step-2');
    const errBox = document.getElementById('del-modal-error');
    if (errBox) {
      errBox.style.display = 'none';
      errBox.innerText = '';
    }
    if (s1) s1.style.display = 'block';
    if (s2) s2.style.display = 'none';

    const modal = document.getElementById('delete-confirm-modal');
    if (modal) modal.classList.add('active');
  }

  proceedDeleteStep2() {
    const s1 = document.getElementById('del-modal-step-1');
    const s2 = document.getElementById('del-modal-step-2');
    if (s1) s1.style.display = 'none';
    if (s2) s2.style.display = 'block';
  }

  closeDeleteModal() {
    if (this._isDeletingReport) return;
    const modal = document.getElementById('delete-confirm-modal');
    if (modal) modal.classList.remove('active');
    const errBox = document.getElementById('del-modal-error');
    if (errBox) {
      errBox.style.display = 'none';
      errBox.innerText = '';
    }
    this.pendingDeleteReportId = null;
  }

  async executeConfirmedDelete() {
    const reportId = this.pendingDeleteReportId;
    if (!reportId || this._isDeletingReport) return;

    this._isDeletingReport = true;
    const btn = document.getElementById('btn-del-final-confirm');
    const cancelBtn = document.getElementById('btn-del-cancel-2');
    const errBox = document.getElementById('del-modal-error');
    if (errBox) {
      errBox.style.display = 'none';
      errBox.innerText = '';
    }
    const origTxt = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner-icon"></span> Deleting...`;
    }
    if (cancelBtn) cancelBtn.disabled = true;

    try {
      // 1. Real Cloud Firestore Permanent Deletion (Must succeed before UI removes)
      if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline) {
        await window.firebaseService.deleteReportFromCloud(reportId);
      }

      // 2. Invalidate from Local Storage, ReportDB, and Temporary PhotoDB
      await ReportDB.deleteReport(reportId);
      if (typeof PhotoDB !== 'undefined' && typeof PhotoDB.deletePhotosByReport === 'function') {
        await PhotoDB.deletePhotosByReport(reportId);
      }
      const clearScopedDraftKeys = (uidKey) => {
        if (!uidKey) return;
        try {
          if (localStorage.getItem(`thendral_active_report_id_${uidKey}`) === reportId) {
            localStorage.removeItem(`thendral_active_report_id_${uidKey}`);
            localStorage.removeItem(`thendral_report_draft_${uidKey}`);
          }
        } catch (e) {}
      };
      clearScopedDraftKeys(this.currentUser?.uid || window.firebaseService?.currentUser?.uid);
      clearScopedDraftKeys(this.currentData?.createdByUid);
      if (localStorage.getItem('thendral_active_report_id') === reportId) {
        localStorage.removeItem('thendral_active_report_id');
        localStorage.removeItem('thendral_report_draft');
      }

      // 3. If currently active report was deleted, switch to remaining or create clean
      if (this.currentReportId === reportId) {
        const remaining = await ReportDB.getAllReports();
        const validRemaining = remaining.filter(r => !r.isDeleted && r.id !== reportId);
        if (validRemaining.length > 0) {
          await this.loadReportRecordIntoWorkspace(validRemaining[0]);
        } else {
          await this.createNewCleanReport({ skipConfirm: true, skipInitialCloudSave: true });
        }
      }

      this._isDeletingReport = false;
      this.closeDeleteModal();
      await this.renderHistorySection();
      this.updateReportsCountBadge();
      this.showToast('🗑️ Report permanently deleted from Cloud & Local Storage.');
    } catch (err) {
      console.error('Delete error:', err);
      const errMsg = err?.message || 'Firestore database error';
      if (errBox) {
        errBox.innerText = `Delete failed: ${errMsg}. Original report has been preserved.`;
        errBox.style.display = 'block';
      }
      this.showToast(`⚠️ Delete failed: ${errMsg}. Report was not removed.`);
    } finally {
      this._isDeletingReport = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origTxt;
      }
      if (cancelBtn) cancelBtn.disabled = false;
    }
  }

  // ==========================================
  // AUTHENTICATION MODAL CONTROLLER
  // ==========================================
  openAuthModal() {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    const isAuth = !!window.firebaseService?.currentUser;
    const profileView = document.getElementById('auth-profile-view');
    const formView = document.getElementById('auth-form-view');

    if (isAuth) {
      if (profileView) profileView.style.display = 'block';
      if (formView) formView.style.display = 'none';

      const user = window.firebaseService.currentUser;
      const profile = window.firebaseService.userProfile;
      const displayName = profile?.displayName || user.displayName || user.email.split('@')[0];
      const email = user.email || '';
      const role = profile?.role || 'engineer';
      const roleLabel = role === 'admin' ? 'Administrator' : role === 'reviewer' ? 'Technical Reviewer' : 'Lead Field Engineer';

      const nameEl = document.getElementById('auth-user-name');
      const emailEl = document.getElementById('auth-user-email');
      const roleEl = document.getElementById('auth-user-role');
      const avatarEl = document.getElementById('auth-user-avatar');

      if (nameEl) nameEl.innerText = displayName;
      if (emailEl) emailEl.innerText = email;
      if (roleEl) roleEl.innerText = roleLabel;
      if (avatarEl) avatarEl.innerText = displayName.charAt(0).toUpperCase() || '👤';
    } else {
      if (profileView) profileView.style.display = 'none';
      if (formView) formView.style.display = 'block';
      this.switchAuthTab('login');
    }

    const errBox = document.getElementById('auth-error-box');
    if (errBox) errBox.style.display = 'none';

    modal.classList.add('active');
  }

  closeAuthModal() {
    const modal = document.getElementById('auth-modal');
    if (modal) modal.classList.remove('active');
  }

  switchAuthTab(tab) {
    const tabLogin = document.getElementById('tab-auth-login');
    const tabRegister = document.getElementById('tab-auth-register');
    const groupName = document.getElementById('auth-group-name');
    const submitBtn = document.getElementById('btn-auth-submit');
    const titleEl = document.getElementById('auth-modal-title');
    const errBox = document.getElementById('auth-error-box');
    if (errBox) errBox.style.display = 'none';

    if (tab === 'register') {
      if (tabLogin) {
        tabLogin.style.background = 'transparent';
        tabLogin.style.color = 'var(--text-muted)';
      }
      if (tabRegister) {
        tabRegister.style.background = '#e0f2fe';
        tabRegister.style.color = '#0284c7';
      }
      if (groupName) groupName.style.display = 'block';
      if (submitBtn) submitBtn.innerText = 'Create Account & Sign In';
      if (titleEl) titleEl.innerText = 'Create Engineer Account';
    } else {
      if (tabRegister) {
        tabRegister.style.background = 'transparent';
        tabRegister.style.color = 'var(--text-muted)';
      }
      if (tabLogin) {
        tabLogin.style.background = '#e0f2fe';
        tabLogin.style.color = '#0284c7';
      }
      if (groupName) groupName.style.display = 'none';
      if (submitBtn) submitBtn.innerText = 'Sign In';
      if (titleEl) titleEl.innerText = 'Engineer Authorization';
    }
  }

  async handleAuthFormSubmit(e) {
    if (e) e.preventDefault();
    const emailInput = document.getElementById('auth-input-email');
    const passInput = document.getElementById('auth-input-password');
    const nameInput = document.getElementById('auth-input-name');
    const errBox = document.getElementById('auth-error-box');
    const submitBtn = document.getElementById('btn-auth-submit');

    const email = emailInput ? emailInput.value.trim() : '';
    const password = passInput ? passInput.value : '';
    const name = nameInput ? nameInput.value.trim() : '';

    if (!email || !password) return;

    const isRegister = document.getElementById('tab-auth-register')?.style?.background === 'rgb(224, 242, 254)' || document.getElementById('tab-auth-register')?.style?.background?.includes('e0f2fe');

    if (errBox) errBox.style.display = 'none';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerText = 'Authenticating...';
    }

    try {
      if (isRegister) {
        await window.firebaseService.signUp(email, password, name);
        this.showToast(`✓ Account created! Welcome, ${name || email}`);
      } else {
        await window.firebaseService.signIn(email, password);
        this.showToast(`✓ Signed in as ${email}`);
      }
      this.closeAuthModal();
      await this.syncActiveReportToDB();
      this.renderHistorySection();
    } catch (err) {
      console.warn('Authentication error:', err);
      if (errBox) {
        let msg = err.message || 'Authentication failed.';
        if (err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
          msg = 'Invalid email or password.';
        } else if (err.code === 'auth/email-already-in-use') {
          msg = 'An account already exists with this email address.';
        } else if (err.code === 'auth/weak-password') {
          msg = 'Password should be at least 6 characters.';
        }
        errBox.innerText = msg;
        errBox.style.display = 'block';
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerText = isRegister ? 'Create Account & Sign In' : 'Sign In';
      }
    }
  }

  updateHeaderTurbineBadge(turbineVal) {
    const cleanVal = String(turbineVal || '').trim();
    const hasVal = cleanVal !== '' && cleanVal !== '—' && cleanVal !== '-';
    const hdrTurb = document.getElementById('hdr-turbine-id');
    const hdrWtg = document.getElementById('hdr-wtg-tag');
    if (hdrTurb) {
      hdrTurb.innerText = hasVal ? cleanVal : '';
      hdrTurb.style.display = hasVal ? 'inline-flex' : 'none';
    }
    if (hdrWtg) {
      hdrWtg.style.display = hasVal ? 'inline-flex' : 'none';
    }
  }

  requestSignOut() {
    if (this._signingOut) return;
    const modal = document.getElementById('logout-confirm-modal');
    if (modal) {
      modal.classList.add('active');
    } else {
      this.handleSignOut();
    }
  }

  closeLogoutConfirmModal() {
    if (this._signingOut) return;
    const modal = document.getElementById('logout-confirm-modal');
    if (modal) modal.classList.remove('active');
  }

  async executeConfirmedSignOut() {
    if (this._signingOut) return;
    const confirmBtn = document.getElementById('btn-logout-confirm');
    const cancelBtn = document.getElementById('btn-logout-cancel');
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.innerText = 'Logging out...';
    }
    if (cancelBtn) cancelBtn.disabled = true;
    try {
      await this.handleSignOut();
    } finally {
      const modal = document.getElementById('logout-confirm-modal');
      if (modal) modal.classList.remove('active');
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerText = 'Logout';
      }
      if (cancelBtn) cancelBtn.disabled = false;
    }
  }

  async handleSignOut() {
    if (this._signingOut) return;
    this._signingOut = true;
    const logoutBtns = document.querySelectorAll('#btn-sidebar-logout, .btn-sidebar-logout, .btn-header-logout, #btn-header-logout');
    logoutBtns.forEach(b => {
      b.disabled = true;
      if (b.classList.contains('sidebar-logout-btn')) {
        b.innerHTML = `<span style="font-size:12px;">⏳</span>`;
      } else {
        b.innerHTML = `<span>⏳</span> <span class="logout-label">Signing out...</span>`;
      }
    });

    try {
      sessionStorage.removeItem('thendral_active_section');
      localStorage.removeItem('thendral_has_session');
      localStorage.removeItem('thendral_cached_role');
      document.documentElement.classList.remove('session-active', 'is-admin', 'is-engineer', 'is-reviewer');
      document.body.classList.remove('session-active', 'is-admin', 'is-engineer', 'is-reviewer');

      // Clear in-memory active report & timers only (preserve Firestore records, saved drafts, and PhotoDB)
      clearTimeout(this.saveTimeout);
      this._activeAuthUid = null;
      this._loadedDraftUid = null;
      this._activeDraftLoadPromise = null;
      this._hasUnsavedEditorChanges = false;
      this._isHistoryEditSession = false;
      this._viewingHistoryReportData = null;
      this.isAuthenticated = false;
      this.currentData = null;
      this.currentReportId = null;
      this.selectedPhotoId = null;

      // Clear input fields across the DOM
      const inputs = document.querySelectorAll('[data-path]');
      inputs.forEach(inp => {
        if (inp.type === 'checkbox' || inp.type === 'radio') {
          inp.checked = false;
        } else {
          inp.value = '';
        }
      });
    } catch (e) {}

    this.closeAuthModal();

    try {
      if (window.firebaseService) {
        await window.firebaseService.signOut();
      }
      this.onAuthStateChanged(null, null);
      this.showToast('✓ Signed out of Firebase Session successfully.');
    } catch (err) {
      console.error('[AUTH_SIGNOUT_ERROR]', err);
      this.showToast(`⚠️ Sign out notice: ${err.message || 'Session terminated'}`);
      this.onAuthStateChanged(null, null);
    } finally {
      this._signingOut = false;
      try {
        history.replaceState(null, '', window.location.pathname);
        window.scrollTo(0, 0);
        const ls = document.getElementById('login-landing-screen');
        if (ls) ls.scrollTop = 0;
      } catch (e) {}
      logoutBtns.forEach(b => {
        b.disabled = false;
        if (b.classList.contains('sidebar-logout-btn')) {
          b.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
              <polyline points="16 17 21 12 16 7"></polyline>
              <line x1="21" y1="12" x2="9" y2="12"></line>
            </svg>
          `;
        } else {
          b.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
              <polyline points="16 17 21 12 16 7"></polyline>
              <line x1="21" y1="12" x2="9" y2="12"></line>
            </svg>
            <span class="logout-label">Sign Out</span>
          `;
        }
      });
    }
  }

  async downloadHistoryPDF(reportId) {
    const record = await this.getReportRecordAnywhere(reportId);
    if (!record) return;

    const data = record.reportData || record.data || record;
    PhotoManager.populateSamplePhotos(data);

    // Re-hydrate any locally stored photo URLs from PhotoDB before rendering PDF
    const exportOwnerUid = record.createdByUid || record.auditMetadata?.createdByUid || data.createdByUid || this.currentUser?.uid || '';
    await this.hydrateReportPhotosFromDB(data, reportId, exportOwnerUid);

    // If this is currently loaded report, download directly
    if (reportId === this.currentReportId) {
      this.syncFormToCurrentData();
      const filename = `${data.meta.reportDocNo || 'TWT-10826'}_${data.meta.edition || 'A'}.pdf`;
      PDFExporter.downloadPDF('report-preview-container', filename);
      this.showToast(`📄 Generating PDF for ${data.meta.reportDocNo}...`);
      return;
    }

    // Render into temporary container for export
    let tempContainer = document.getElementById('temp-pdf-export-container');
    if (!tempContainer) {
      tempContainer = document.createElement('div');
      tempContainer.id = 'temp-pdf-export-container';
      tempContainer.style.position = 'fixed';
      tempContainer.style.left = '0';
      tempContainer.style.top = '0';
      tempContainer.style.width = '210mm';
      tempContainer.style.opacity = '0';
      tempContainer.style.pointerEvents = 'none';
      tempContainer.style.zIndex = '-9999';
      document.body.appendChild(tempContainer);
    }

    tempContainer.innerHTML = ReportTemplate.renderFullReport(data);
    this.showToast(`📄 Generating PDF for ${data.meta.reportDocNo || 'Report'}...`);

    setTimeout(async () => {
      const filename = `${(data.meta && data.meta.reportDocNo) || 'TWT-10826'}_${(data.meta && data.meta.edition) || 'A'}.pdf`;
      try {
        await PDFExporter.downloadPDF('temp-pdf-export-container', filename, { sourceData: data });
      } finally {
        if (tempContainer && tempContainer.parentNode) {
          tempContainer.innerHTML = '';
          tempContainer.parentNode.removeChild(tempContainer);
        }
      }
    }, 200);
  }

  createNewReportPrompt() {
    this.closeReportsManager();
    this.openTemplateModal();
  }

  // ==========================================
  // WORK SCOPE CHECKLIST UX
  // ==========================================
  renderWorkList() {
    const container = document.getElementById('dashboard-work-list');
    if (!container) return;
    const items = this.currentData.workPerformed || [];

    container.innerHTML = items.map((item, idx) => `
      <div class="work-item-row">
        <span class="work-num-pill">${idx + 1}</span>
        <input type="text" class="form-control" style="flex: 1; border: none; background: transparent; font-weight: 600;" value="${item}" oninput="app.updateWorkItem(${idx}, this.value)" onchange="app.updateWorkItem(${idx}, this.value)" placeholder="Enter maintenance task description...">
        <button type="button" class="btn-delete-item" onclick="app.removeWorkItem(${idx})" title="Remove task">✕</button>
      </div>
    `).join('');
  }

  addWorkItem() {
    if (!this.currentData.workPerformed) this.currentData.workPerformed = [];
    this.currentData.workPerformed.push(`${this.currentData.workPerformed.length + 1}. Inspection and maintenance activity`);
    this.renderWorkList();
    this.debouncedSaveAndRender();
  }

  removeWorkItem(index) {
    if (this.currentData.workPerformed) {
      this.currentData.workPerformed.splice(index, 1);
      this.renderWorkList();
      this.debouncedSaveAndRender();
    }
  }

  updateWorkItem(index, value) {
    if (this.currentData.workPerformed) {
      this.currentData.workPerformed[index] = value;
      this.debouncedSaveAndRender();
    }
  }

  // ======================================  // ==========================================
  static BEARING_FINDINGS_OPTIONS = [
    'No visual damage',
    'Accidental indents',
    'Axial hairline crack',
    'Axial line(s)',
    'Axial Ring Crack',
    'Black spot(s)',
    'Broken',
    'Burned',
    'Cage completely damaged',
    'Cage damage',
    'Circular wear lines',
    'Clips broken',
    'Corrosion',
    'Cracked',
    'Cracks',
    'Cracks on Roller end',
    'Creeping marks',
    'Discoloured',
    'Dismantling damage',
    'Electro-corrosion',
    'False brinelling',
    'Few indents',
    'Fluting marks',
    'Fretting corrosion',
    'Grey zone(s)',
    'Hitmark(s)',
    'Incidental indents',
    'Indent(s)',
    'Loose',
    'Macropitting',
    'Many indents',
    'Mat / Dull raceway',
    'Micropitting',
    'Mild wear',
    'Noisy',
    'Not applicable',
    'Other',
    'PAEK Cage Fracture',
    'Plastic Deformation',
    'Polishing',
    'Progressive spalling',
    'Rotating',
    'Scuffing line(s)',
    'See separate report',
    'Severe damage',
    'Shoulder Fracture',
    'Smearing',
    'Spalling',
    'Stand still marks',
    'Subsurface Fatigue',
    'Surface distress',
    'Surface Initiated Fatigue',
    'Unknown',
    'Wear'
  ];

  // ==========================================
  // BEARING INSPECTION MATRIX UX (INDUSTRIAL TABLE)
  // ==========================================
  renderBearingsTable() {
    const tbody = document.getElementById('bearing-inspection-tbody');
    if (!tbody) return;
    const bearings = this.currentData.bearingAssessment || [];
    const optionsList = this.constructor.BEARING_FINDINGS_OPTIONS || DashboardApp.BEARING_FINDINGS_OPTIONS;

    tbody.innerHTML = bearings.map((b, i) => {
      if (!b.id) b.id = `b_${i}_${(b.location || '').replace(/\s+/g, '_').toLowerCase()}`;
      const assessment = b.assessment || '';
      const decClass = assessment ? `dec-${assessment.toLowerCase().replace(/\s+/g, '-')}` : '';
      const severity = b.severity || '';
      const sevClass = severity ? `sev-${severity.toLowerCase()}` : '';
      const photos = (this.currentData.photos || []).filter(p => p && (p.inspectionItemId === b.id || p.slotId === b.id || p.id === b.id));
      const availablePhotos = photos.filter(p => this._isValidPhotoBinaryUrl(p.url));
      const missingPhotos = this._isHistoryEditSession ? photos.filter(p => !this._isValidPhotoBinaryUrl(p.url)) : [];
      const currentObs = b.observation || '';
      const isCustomObs = currentObs && !optionsList.includes(currentObs);

      const findingsOptionsHtml = `
        <option value="" ${!currentObs ? 'selected' : ''}>Select Finding</option>
        ${isCustomObs ? `<option value="${currentObs.replace(/"/g, '&quot;')}" selected>${currentObs} (Custom)</option>` : ''}
        ${optionsList.map(opt => `
          <option value="${opt.replace(/"/g, '&quot;')}" ${currentObs === opt ? 'selected' : ''}>${opt}</option>
        `).join('')}
      `;

      return `
        <tr id="row-${b.id}">
          <td>
            <input type="text" class="form-control font-semibold" value="${b.location || ''}" oninput="app.updateBearingField('${b.id}', 'location', this.value)" onchange="app.updateBearingField('${b.id}', 'location', this.value)" placeholder="Bearing Location">
          </td>
          <td>
            <select class="form-control font-semibold" onchange="app.updateBearingField('${b.id}', 'observation', this.value)">
              ${findingsOptionsHtml}
            </select>
          </td>
          <td>
            <select class="form-control decision-select ${decClass}" onchange="app.updateBearingField('${b.id}', 'assessment', this.value)">
              <option value="" ${!assessment ? 'selected' : ''}>Select Decision</option>
              <option value="Acceptable" ${assessment === 'Acceptable' ? 'selected' : ''}>✓ Acceptable</option>
              <option value="Caution" ${assessment === 'Caution' ? 'selected' : ''}>⚠️ Caution</option>
              <option value="Defect" ${assessment === 'Defect' ? 'selected' : ''}>❌ Defect</option>
              <option value="Reuse" ${assessment === 'Reuse' ? 'selected' : ''}>Reuse (Rework by hand)</option>
              <option value="Regrind" ${assessment === 'Regrind' ? 'selected' : ''}>Regrind (Teeth regrinding)</option>
              <option value="Rework" ${assessment === 'Rework' ? 'selected' : ''}>Rework (Surface rework)</option>
              <option value="Replace by Upgrade" ${assessment === 'Replace by Upgrade' ? 'selected' : ''}>Replace by Upgrade</option>
              <option value="Rework to Upgrade" ${assessment === 'Rework to Upgrade' ? 'selected' : ''}>Rework to Upgrade</option>
              <option value="Replace by Oversize" ${assessment === 'Replace by Oversize' ? 'selected' : ''}>Replace by Oversize</option>
              <option value="Oversize" ${assessment === 'Oversize' ? 'selected' : ''}>Oversize (Oversize bore)</option>
              <option value="Flip" ${assessment === 'Flip' ? 'selected' : ''}>Flip (Flank reversal)</option>
              <option value="Scrap" ${assessment === 'Scrap' ? 'selected' : ''}>Scrap (Replace by new part)</option>
              <option value="Scrap(Rework Gear)" ${assessment === 'Scrap(Rework Gear)' ? 'selected' : ''}>Scrap(Rework Gear)</option>
              <option value="std replacement part" ${assessment === 'std replacement part' ? 'selected' : ''}>std replacement part</option>
              <option value="Not Acceptable" ${assessment === 'Not Acceptable' || assessment === 'Not acceptable' ? 'selected' : ''}>✕ Not Acceptable</option>
              <option value="Monitor" ${assessment === 'Monitor' ? 'selected' : ''}>👁️ Monitor</option>
              <option value="Replace" ${assessment === 'Replace' ? 'selected' : ''}>🔄 Replace</option>
              <option value="Further Inspection Required" ${assessment === 'Further Inspection Required' ? 'selected' : ''}>🔍 Further Inspection</option>
            </select>
          </td>
          <td>
            <select class="form-control severity-select ${sevClass}" onchange="app.updateBearingField('${b.id}', 'severity', this.value)" aria-label="Severity for ${b.location || 'bearing entry'}">
              <option value="" ${!severity ? 'selected' : ''}>Select Severity</option>
              <option value="High" ${severity === 'High' ? 'selected' : ''}>🔴 High</option>
              <option value="Medium" ${severity === 'Medium' ? 'selected' : ''}>🟡 Medium</option>
              <option value="Low" ${severity === 'Low' ? 'selected' : ''}>🟢 Low</option>
            </select>
          </td>
          <td>
            ${(availablePhotos.length > 0 || missingPhotos.length > 0) ? `
              <div class="table-photos-cell-wrap">
                ${availablePhotos.map((p, pIdx) => `
                  <div class="table-photo-card" title="${(p.caption || p.label || 'Bearing Photo ' + (pIdx + 1)).replace(/"/g, '&quot;')}">
                    <img src="${p.url}" class="table-photo-thumb" onclick="app.openPreviewModalSingle('${p.url}')" alt="Photo ${pIdx + 1}">
                    <div class="table-photo-card-actions">
                      <button type="button" class="btn-micro" onclick="app.openEditPhotoModal('${p.photoId}', '${b.id}', '${(b.location || '').replace(/'/g, "\\'")}', '${(p.caption || '').replace(/'/g, "\\'")}')" title="Edit / Replace">✏️</button>
                      <button type="button" class="btn-micro btn-micro-danger" onclick="app.deletePhotoById('${p.photoId}')" title="Remove Photo">✕</button>
                    </div>
                  </div>
                `).join('')}
                ${missingPhotos.map(m => this.renderMissingPhotoPlaceholderTile(m, 'bearing-condition', b.id, b.location || 'Bearing Inspection', b.observation || b.location || 'Bearing Inspection')).join('')}
                <button type="button" class="btn-table-photo-add-more" onclick="app.openRowPhotoModal('bearing-condition', '${b.id}', '${(b.location || '').replace(/'/g, "\\'")}', '${(b.observation || '').replace(/'/g, "\\'")}', true)" title="Add another photo to this bearing">
                  +📷
                </button>
              </div>
            ` : `
              <button type="button" class="btn-table-photo-add" onclick="app.openRowPhotoModal('bearing-condition', '${b.id}', '${(b.location || '').replace(/'/g, "\\'")}', '${(b.observation || '').replace(/'/g, "\\'")}', true)">
                📷 + Photo
              </button>
            `}
          </td>
          <td style="text-align: center;">
            <button type="button" class="btn-delete-item" onclick="app.removeBearingRow('${b.id}')" title="Delete bearing row">✕</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  addBearingRow() {
    if (!this.currentData.bearingAssessment) this.currentData.bearingAssessment = [];
    const newId = `b_${Date.now()}`;
    this.currentData.bearingAssessment.push({
      id: newId,
      location: '',
      observation: '',
      assessment: '',
      severity: ''
    });
    this.renderBearingsTable();
    this.debouncedSaveAndRender();
    this.showToast('✓ Added new bearing row');
  }

  removeBearingRow(id) {
    if (this.currentData.bearingAssessment) {
      this.currentData.bearingAssessment = this.currentData.bearingAssessment.filter(b => b.id !== id);
      PhotoManager.removePhotoByItemId(this.currentData, id);
      this.renderBearingsTable();
      this.debouncedSaveAndRender();
      this.showToast('Bearing row deleted');
    }
  }

  updateBearingField(id, field, value) {
    const bearing = (this.currentData.bearingAssessment || []).find(b => b.id === id);
    if (bearing) {
      bearing[field] = value;
      if (field === 'assessment' || field === 'severity') {
        this.renderBearingsTable();
      }
      this.debouncedSaveAndRender();
      this.updateSectionIndicators();
    }
  }

  static GEAR_FINDINGS_OPTIONS = [
    'No visual damage',
    'Abrasive wear',
    'Adhesive wear',
    'Broken',
    'Broken teeth/tooth',
    'Case-Core Separation',
    'Corrosion',
    'Crack(s)',
    'Edge contact lines',
    'Fluting mark(s)',
    'Fretting corrosion',
    'Grinding temper',
    'Indent(s)',
    'Indents (result of plastic deformation / particles)',
    'Inner bore OOT',
    'Inner bore WT',
    'Loose',
    'Macropitting',
    'Material breakout',
    'Micropitting',
    'Noisy',
    'Not applicable',
    'Other',
    'Peeling of Nitrided Layer',
    'Plastic Deformation',
    'Polishing',
    'Rim Crack',
    'Root Fillet Yielding',
    'Root Fracture',
    'Scratches',
    'Scuffing',
    'Spalling/flaking',
    'Stand still marks',
    'Tooth Flank Fracture',
    'Tooth Interior Fatigue',
    'Tooth Root Fatigue',
    'Unknown',
    'Wear'
  ];

  // ==========================================
  // GEAR INSPECTION MATRIX UX (INDUSTRIAL TABLE)
  // ==========================================
  renderGearsTable() {
    const tbody = document.getElementById('gear-inspection-tbody');
    if (!tbody) return;
    const gears = this.currentData.gearAssessment || [];
    const optionsList = this.constructor.GEAR_FINDINGS_OPTIONS || DashboardApp.GEAR_FINDINGS_OPTIONS;

    tbody.innerHTML = gears.map((g, i) => {
      if (!g.id) g.id = `g_${i}_${(g.location || '').replace(/\s+/g, '_').toLowerCase()}`;
      const assessment = g.assessment || '';
      const decClass = assessment ? `dec-${assessment.toLowerCase().replace(/\s+/g, '-')}` : '';
      const severity = g.severity || '';
      const sevClass = severity ? `sev-${severity.toLowerCase()}` : '';
      const photos = (this.currentData.photos || []).filter(p => p && (p.inspectionItemId === g.id || p.slotId === g.id || p.id === g.id));
      const availablePhotos = photos.filter(p => this._isValidPhotoBinaryUrl(p.url));
      const missingPhotos = this._isHistoryEditSession ? photos.filter(p => !this._isValidPhotoBinaryUrl(p.url)) : [];
      const currentObs = g.observation || '';
      const isCustomObs = currentObs && !optionsList.includes(currentObs);

      const findingsOptionsHtml = `
        <option value="" ${!currentObs ? 'selected' : ''}>Select Finding</option>
        ${isCustomObs ? `<option value="${currentObs.replace(/"/g, '&quot;')}" selected>${currentObs} (Custom)</option>` : ''}
        ${optionsList.map(opt => `
          <option value="${opt.replace(/"/g, '&quot;')}" ${currentObs === opt ? 'selected' : ''}>${opt}</option>
        `).join('')}
      `;

      return `
        <tr id="row-${g.id}">
          <td>
            <input type="text" class="form-control font-semibold" value="${g.location || ''}" oninput="app.updateGearField('${g.id}', 'location', this.value)" onchange="app.updateGearField('${g.id}', 'location', this.value)" placeholder="Gear Mesh Stage">
          </td>
          <td>
            <select class="form-control font-semibold" onchange="app.updateGearField('${g.id}', 'observation', this.value)">
              ${findingsOptionsHtml}
            </select>
          </td>
          <td>
            <select class="form-control decision-select ${decClass}" onchange="app.updateGearField('${g.id}', 'assessment', this.value)">
              <option value="" ${!assessment ? 'selected' : ''}>Select Decision</option>
              <option value="Acceptable" ${assessment === 'Acceptable' ? 'selected' : ''}>✓ Acceptable</option>
              <option value="Caution" ${assessment === 'Caution' ? 'selected' : ''}>⚠️ Caution</option>
              <option value="Defect" ${assessment === 'Defect' ? 'selected' : ''}>❌ Defect</option>
              <option value="Reuse" ${assessment === 'Reuse' ? 'selected' : ''}>Reuse (Rework by hand)</option>
              <option value="Regrind" ${assessment === 'Regrind' ? 'selected' : ''}>Regrind (Teeth regrinding)</option>
              <option value="Rework" ${assessment === 'Rework' ? 'selected' : ''}>Rework (Surface rework)</option>
              <option value="Replace by Upgrade" ${assessment === 'Replace by Upgrade' ? 'selected' : ''}>Replace by Upgrade</option>
              <option value="Rework to Upgrade" ${assessment === 'Rework to Upgrade' ? 'selected' : ''}>Rework to Upgrade</option>
              <option value="Replace by Oversize" ${assessment === 'Replace by Oversize' ? 'selected' : ''}>Replace by Oversize</option>
              <option value="Oversize" ${assessment === 'Oversize' ? 'selected' : ''}>Oversize (Oversize bore)</option>
              <option value="Flip" ${assessment === 'Flip' ? 'selected' : ''}>Flip (Flank reversal)</option>
              <option value="Scrap" ${assessment === 'Scrap' ? 'selected' : ''}>Scrap (Replace by new part)</option>
              <option value="Scrap(Rework Gear)" ${assessment === 'Scrap(Rework Gear)' ? 'selected' : ''}>Scrap(Rework Gear)</option>
              <option value="std replacement part" ${assessment === 'std replacement part' ? 'selected' : ''}>std replacement part</option>
              <option value="Not Acceptable" ${assessment === 'Not Acceptable' || assessment === 'Not acceptable' ? 'selected' : ''}>✕ Not Acceptable</option>
              <option value="Monitor" ${assessment === 'Monitor' ? 'selected' : ''}>👁️ Monitor</option>
              <option value="Replace" ${assessment === 'Replace' ? 'selected' : ''}>🔄 Replace</option>
              <option value="Further Inspection Required" ${assessment === 'Further Inspection Required' ? 'selected' : ''}>🔍 Further Inspection</option>
            </select>
          </td>
          <td>
            <select class="form-control severity-select ${sevClass}" onchange="app.updateGearField('${g.id}', 'severity', this.value)" aria-label="Severity for ${g.location || 'gear entry'}">
              <option value="" ${!severity ? 'selected' : ''}>Select Severity</option>
              <option value="High" ${severity === 'High' ? 'selected' : ''}>🔴 High</option>
              <option value="Medium" ${severity === 'Medium' ? 'selected' : ''}>🟡 Medium</option>
              <option value="Low" ${severity === 'Low' ? 'selected' : ''}>🟢 Low</option>
            </select>
          </td>
          <td>
            ${(availablePhotos.length > 0 || missingPhotos.length > 0) ? `
              <div class="table-photos-cell-wrap">
                ${availablePhotos.map((p, pIdx) => `
                  <div class="table-photo-card" title="${(p.caption || p.label || 'Gear Photo ' + (pIdx + 1)).replace(/"/g, '&quot;')}">
                    <img src="${p.url}" class="table-photo-thumb" onclick="app.openPreviewModalSingle('${p.url}')" alt="Photo ${pIdx + 1}">
                    <div class="table-photo-card-actions">
                      <button type="button" class="btn-micro" onclick="app.openEditPhotoModal('${p.photoId}', '${g.id}', '${(g.location || '').replace(/'/g, "\\'")}', '${(p.caption || '').replace(/'/g, "\\'")}')" title="Edit / Replace">✏️</button>
                      <button type="button" class="btn-micro btn-micro-danger" onclick="app.deletePhotoById('${p.photoId}')" title="Remove Photo">✕</button>
                    </div>
                  </div>
                `).join('')}
                ${missingPhotos.map(m => this.renderMissingPhotoPlaceholderTile(m, 'gear-condition', g.id, g.location || 'Gear Inspection', g.observation || g.location || 'Gear Inspection')).join('')}
                <button type="button" class="btn-table-photo-add-more" onclick="app.openRowPhotoModal('gear-condition', '${g.id}', '${(g.location || '').replace(/'/g, "\\'")}', '${(g.observation || '').replace(/'/g, "\\'")}', true)" title="Add another photo to this gear">
                  +📷
                </button>
              </div>
            ` : `
              <button type="button" class="btn-table-photo-add" onclick="app.openRowPhotoModal('gear-condition', '${g.id}', '${(g.location || '').replace(/'/g, "\\'")}', '${(g.observation || '').replace(/'/g, "\\'")}', true)">
                📷 + Photo
              </button>
            `}
          </td>
          <td style="text-align: center;">
            <button type="button" class="btn-delete-item" onclick="app.removeGearRow('${g.id}')" title="Delete gear row">✕</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  addGearRow() {
    if (!this.currentData.gearAssessment) this.currentData.gearAssessment = [];
    const newId = `g_${Date.now()}`;
    this.currentData.gearAssessment.push({
      id: newId,
      location: '',
      observation: '',
      assessment: '',
      severity: ''
    });
    this.renderGearsTable();
    this.debouncedSaveAndRender();
    this.showToast('✓ Added new gear row');
  }

  removeGearRow(id) {
    if (this.currentData.gearAssessment) {
      this.currentData.gearAssessment = this.currentData.gearAssessment.filter(g => g.id !== id);
      PhotoManager.removePhotoByItemId(this.currentData, id);
      this.renderGearsTable();
      this.debouncedSaveAndRender();
      this.showToast('Gear row deleted');
    }
  }

  updateGearField(id, field, value) {
    const gear = (this.currentData.gearAssessment || []).find(g => g.id === id);
    if (gear) {
      gear[field] = value;
      if (field === 'assessment' || field === 'severity') {
        this.renderGearsTable();
      }
      this.debouncedSaveAndRender();
      this.updateSectionIndicators();
    }
  }

  // ==========================================
  // AUXILIARY COMPONENTS & SECTION PHOTOS
  // ==========================================
  renderAuxiliaryTables() {
    // 1. Bores
    const boreTbody = document.getElementById('bore-inspection-tbody');
    if (boreTbody) {
      const bores = this.currentData.boreAssessment || [];
      boreTbody.innerHTML = bores.map((b, i) => {
        if (!b.id) b.id = `bore_${i}_${(b.location || '').replace(/\s+/g, '_').toLowerCase()}`;
        const photo = PhotoManager.getPhotoByItemId(this.currentData.photos, b.id);
        return `
          <tr>
            <td class="font-semibold">${b.location}</td>
            <td><input type="text" class="form-control" value="${b.observation || ''}" oninput="app.updateAuxField('boreAssessment', '${b.id}', 'observation', this.value)" onchange="app.updateAuxField('boreAssessment', '${b.id}', 'observation', this.value)"></td>
            <td>
              <select class="form-control decision-select ${b.assessment ? 'dec-' + b.assessment.toLowerCase().replace(/\s+/g, '-') : ''}" onchange="app.updateAuxField('boreAssessment', '${b.id}', 'assessment', this.value)">
                <option value="" ${!b.assessment ? 'selected' : ''}>Select Decision</option>
                <option value="Acceptable" ${b.assessment === 'Acceptable' ? 'selected' : ''}>✓ Acceptable</option>
                <option value="Caution" ${b.assessment === 'Caution' ? 'selected' : ''}>⚠️ Caution</option>
                <option value="Not Acceptable" ${b.assessment === 'Not Acceptable' ? 'selected' : ''}>✕ Not Acceptable</option>
              </select>
            </td>
            <td>
              ${photo && this._isValidPhotoBinaryUrl(photo.url) ? `
                <div class="table-photos-cell-wrap">
                  <div class="table-photo-card">
                    <img src="${photo.url}" class="table-photo-thumb" onclick="app.openPreviewModalSingle('${photo.url}')">
                    <div class="table-photo-card-actions">
                      <button type="button" class="btn-micro" onclick="app.openEditPhotoModal('${photo.photoId}', '${b.id}', '${(b.location || '').replace(/'/g, "\\'")}', '${(photo.caption || '').replace(/'/g, "\\'")}')" title="Edit / Replace">✏️</button>
                      <button type="button" class="btn-micro btn-micro-danger" onclick="app.deletePhotoById('${photo.photoId}')" title="Remove Photo">✕</button>
                    </div>
                  </div>
                </div>
              ` : (this._isHistoryEditSession && photo ? this.renderMissingPhotoPlaceholderTile(photo, 'shafts-bores', b.id, b.location || 'Housing Bore', b.observation || b.location || 'Housing Bore') : `
                <button type="button" class="btn-table-photo-add" onclick="app.openRowPhotoModal('shafts-bores', '${b.id}', '${b.location}')">+ Photo</button>
              `)}
            </td>
          </tr>
        `;
      }).join('');
    }

    // 2. Shafts
    const shaftTbody = document.getElementById('shaft-inspection-tbody');
    if (shaftTbody) {
      const shafts = this.currentData.shaftAssessment || [];
      shaftTbody.innerHTML = shafts.map((s, i) => {
        if (!s.id) s.id = `shaft_${i}_${(s.location || '').replace(/\s+/g, '_').toLowerCase()}`;
        const photo = PhotoManager.getPhotoByItemId(this.currentData.photos, s.id);
        return `
          <tr>
            <td class="font-semibold">${s.location}</td>
            <td><input type="text" class="form-control" value="${s.observation || ''}" oninput="app.updateAuxField('shaftAssessment', '${s.id}', 'observation', this.value)" onchange="app.updateAuxField('shaftAssessment', '${s.id}', 'observation', this.value)"></td>
            <td>
              <select class="form-control decision-select ${s.assessment ? 'dec-' + s.assessment.toLowerCase().replace(/\s+/g, '-') : ''}" onchange="app.updateAuxField('shaftAssessment', '${s.id}', 'assessment', this.value)">
                <option value="" ${!s.assessment ? 'selected' : ''}>Select Decision</option>
                <option value="Acceptable" ${s.assessment === 'Acceptable' ? 'selected' : ''}>✓ Acceptable</option>
                <option value="Caution" ${s.assessment === 'Caution' ? 'selected' : ''}>⚠️ Caution</option>
                <option value="Not Acceptable" ${s.assessment === 'Not Acceptable' ? 'selected' : ''}>✕ Not Acceptable</option>
              </select>
            </td>
            <td>
              ${photo && this._isValidPhotoBinaryUrl(photo.url) ? `
                <div class="table-photos-cell-wrap">
                  <div class="table-photo-card">
                    <img src="${photo.url}" class="table-photo-thumb" onclick="app.openPreviewModalSingle('${photo.url}')">
                    <div class="table-photo-card-actions">
                      <button type="button" class="btn-micro" onclick="app.openEditPhotoModal('${photo.photoId}', '${s.id}', '${(s.location || '').replace(/'/g, "\\'")}', '${(photo.caption || '').replace(/'/g, "\\'")}')" title="Edit / Replace">✏️</button>
                      <button type="button" class="btn-micro btn-micro-danger" onclick="app.deletePhotoById('${photo.photoId}')" title="Remove Photo">✕</button>
                    </div>
                  </div>
                </div>
              ` : (this._isHistoryEditSession && photo ? this.renderMissingPhotoPlaceholderTile(photo, 'shafts-bores', s.id, s.location || 'Shaft / Journal', s.observation || s.location || 'Shaft / Journal') : `
                <button type="button" class="btn-table-photo-add" onclick="app.openRowPhotoModal('shafts-bores', '${s.id}', '${s.location}')">+ Photo</button>
              `)}
            </td>
          </tr>
        `;
      }).join('');
    }

    // 3. Section Photo Strips
    this.renderSectionPhotos();
  }

  // ==========================================
  // CUSTOM / SUBSYSTEM INSPECTIONS DASHBOARD
  // ==========================================
  static SUBSYSTEM_TYPES = [
    'Bearings',
    'Gears & Meshes',
    'Shafts & Couplings',
    'Housing & Structural Frame',
    'Lubrication & Distribution Pump',
    'Filtration & Magnetic Separation',
    'Seals, Gaskets & Bores',
    'Brake & Yaw Mechanism',
    'Sensors & Electrical Telemetry',
    'Generator Connection',
    'Other Subsystem'
  ];

  static SEVERITY_LEVELS = [
    'Normal',
    'Low',
    'Moderate',
    'High',
    'Critical'
  ];

  static DECISION_OPTIONS = [
    { value: 'Acceptable', label: '✓ Acceptable' },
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
    { value: 'Caution', label: '⚠️ Caution' },
    { value: 'Not Acceptable', label: '✕ Not Acceptable' },
    { value: 'Monitor', label: '👁️ Monitor' },
    { value: 'Replace', label: '🔄 Replace' },
    { value: 'Further Inspection Required', label: '🔍 Further Inspection' }
  ];

  renderCustomInspectionsTable() {
    const tbody = document.getElementById('custom-inspection-tbody');
    if (!tbody) return;
    const inspections = this.currentData.customInspections || [];
    const damageOptions = this.constructor.BEARING_FINDINGS_OPTIONS || DashboardApp.BEARING_FINDINGS_OPTIONS;

    // Also populate quick inspection damage select if needed
    const quickDamageSelect = document.getElementById('quick-insp-damage');
    if (quickDamageSelect && quickDamageSelect.options && quickDamageSelect.options.length === 0) {
      quickDamageSelect.innerHTML = damageOptions.map(opt => `<option value="${opt}">${opt}</option>`).join('');
    }

    if (inspections.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align: center; color: var(--text-muted); padding: 24px;">
            No custom inspection items logged yet. Use the Quick Inspection Logger above or click <strong>+ Add Inspection</strong>.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = inspections.map((item, i) => {
      if (!item.id) item.id = `insp_${i}_${Date.now()}`;
      const decision = item.decision || '';
      const decClass = decision ? `dec-${decision.toLowerCase().replace(/[\s()]+/g, '-')}` : '';
      const severity = item.severity || '';
      const sevClass = severity ? `sev-${severity.toLowerCase()}` : '';
      const photos = (this.currentData.photos || []).filter(p => p && (p.inspectionItemId === item.id || p.slotId === item.id || p.id === item.id));
      const availablePhotos = photos.filter(p => this._isValidPhotoBinaryUrl(p.url));
      const missingPhotos = this._isHistoryEditSession ? photos.filter(p => !this._isValidPhotoBinaryUrl(p.url)) : [];
      const isCustomDamage = item.damage && !damageOptions.includes(item.damage);

      return `
        <tr id="row-${item.id}">
          <td>
            <select class="form-control font-semibold" onchange="app.updateCustomInspectionField('${item.id}', 'conditionOf', this.value)">
              <option value="" ${!item.conditionOf ? 'selected' : ''}>Select Subsystem</option>
              ${DashboardApp.SUBSYSTEM_TYPES.map(sub => `
                <option value="${sub}" ${item.conditionOf === sub ? 'selected' : ''}>${sub}</option>
              `).join('')}
            </select>
          </td>
          <td>
            <input type="text" class="form-control font-semibold" value="${(item.location || '').replace(/"/g, '&quot;')}" oninput="app.updateCustomInspectionField('${item.id}', 'location', this.value)" onchange="app.updateCustomInspectionField('${item.id}', 'location', this.value)" placeholder="Component Location">
          </td>
          <td>
            <select class="form-control font-bold ${sevClass}" onchange="app.updateCustomInspectionField('${item.id}', 'severity', this.value)">
              <option value="" ${!item.severity ? 'selected' : ''}>Select Severity</option>
              ${DashboardApp.SEVERITY_LEVELS.map(sev => `
                <option value="${sev}" ${item.severity === sev ? 'selected' : ''}>${sev}</option>
              `).join('')}
            </select>
          </td>
          <td>
            <select class="form-control font-semibold" onchange="app.updateCustomInspectionField('${item.id}', 'damage', this.value)">
              <option value="" ${!item.damage ? 'selected' : ''}>Select Finding</option>
              ${isCustomDamage ? `<option value="${(item.damage || '').replace(/"/g, '&quot;')}" selected>${item.damage} (Custom)</option>` : ''}
              ${damageOptions.map(opt => `
                <option value="${opt}" ${item.damage === opt ? 'selected' : ''}>${opt}</option>
              `).join('')}
            </select>
          </td>
          <td>
            <select class="form-control decision-select ${decClass}" onchange="app.updateCustomInspectionField('${item.id}', 'decision', this.value)">
              <option value="" ${!decision ? 'selected' : ''}>Select Decision</option>
              ${DashboardApp.DECISION_OPTIONS.map(d => `
                <option value="${d.value}" ${decision === d.value ? 'selected' : ''}>${d.label}</option>
              `).join('')}
            </select>
          </td>
          <td>
            <input type="text" class="form-control" value="${(item.remark || '').replace(/"/g, '&quot;')}" oninput="app.updateCustomInspectionField('${item.id}', 'remark', this.value)" onchange="app.updateCustomInspectionField('${item.id}', 'remark', this.value)" placeholder="Engineering observations...">
          </td>
          <td>
            ${(availablePhotos.length > 0 || missingPhotos.length > 0) ? `
              <div class="table-photos-cell-wrap">
                ${availablePhotos.map((p, pIdx) => `
                  <div class="table-photo-card" title="${(p.caption || p.label || 'Inspection Photo ' + (pIdx + 1)).replace(/"/g, '&quot;')}">
                    <img src="${p.url}" class="table-photo-thumb" onclick="app.openPreviewModalSingle('${p.url}')" alt="Photo ${pIdx + 1}">
                    <div class="table-photo-card-actions">
                      <button type="button" class="btn-micro" onclick="app.openEditPhotoModal('${p.photoId}', '${item.id}', '${(item.conditionOf + ' - ' + item.location).replace(/'/g, "\\'")}', '${(p.caption || '').replace(/'/g, "\\'")}')" title="Edit / Replace">✏️</button>
                      <button type="button" class="btn-micro btn-micro-danger" onclick="app.deletePhotoById('${p.photoId}')" title="Remove Photo">✕</button>
                    </div>
                  </div>
                `).join('')}
                ${missingPhotos.map(m => this.renderMissingPhotoPlaceholderTile(m, 'custom-inspections', item.id, (item.conditionOf || 'Subsystem') + (item.location ? ' — ' + item.location : ''), item.remark || item.damage || 'Inspection Photo')).join('')}
                <button type="button" class="btn-table-photo-add-more" onclick="app.openRowPhotoModal('custom-inspections', '${item.id}', '${(item.conditionOf + ' - ' + item.location).replace(/'/g, "\\'")}', '${(item.remark || item.damage || '').replace(/'/g, "\\'")}', true)" title="Add another photo">
                  +📷
                </button>
              </div>
            ` : `
              <button type="button" class="btn-table-photo-add" onclick="app.openRowPhotoModal('custom-inspections', '${item.id}', '${(item.conditionOf + ' - ' + item.location).replace(/'/g, "\\'")}', '${(item.remark || item.damage || '').replace(/'/g, "\\'")}', true)">
                📷 + Photo
              </button>
            `}
          </td>
          <td style="text-align: center;">
            <button type="button" class="btn-delete-item" onclick="app.removeCustomInspectionRow('${item.id}')" title="Delete inspection item">✕</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  addNewInspectionItem() {
    if (!this.currentData.customInspections) this.currentData.customInspections = [];
    const newId = `insp_${Date.now()}`;
    this.currentData.customInspections.push({
      id: newId,
      conditionOf: '',
      location: '',
      severity: '',
      damage: '',
      decision: '',
      remark: ''
    });
    this.renderCustomInspectionsTable();
    this.debouncedSaveAndRender();
    this.showToast('✓ Added new inspection item');
  }

  submitQuickInspection() {
    const condition = document.getElementById('quick-insp-condition')?.value || 'Bearings';
    const location = document.getElementById('quick-insp-location')?.value || 'General Subsystem';
    const severity = document.getElementById('quick-insp-severity')?.value || 'Normal';
    const damage = document.getElementById('quick-insp-damage')?.value || 'No visual damage';
    const decision = document.getElementById('quick-insp-decision')?.value || 'Acceptable';
    const remark = document.getElementById('quick-insp-remark')?.value || 'Inspected and verified within operating standards.';

    if (!this.currentData.customInspections) this.currentData.customInspections = [];
    const newId = `insp_${Date.now()}`;
    this.currentData.customInspections.unshift({
      id: newId,
      conditionOf: condition,
      location: location,
      severity: severity,
      damage: damage,
      decision: decision,
      remark: remark
    });

    // Reset quick logger inputs
    const locEl = document.getElementById('quick-insp-location');
    const remEl = document.getElementById('quick-insp-remark');
    if (locEl) locEl.value = '';
    if (remEl) remEl.value = '';

    this.renderCustomInspectionsTable();
    this.debouncedSaveAndRender();
    this.updateSectionIndicators();
    this.showToast('✓ Inspection record added successfully');
  }

  removeCustomInspectionRow(id) {
    if (this.currentData.customInspections) {
      this.currentData.customInspections = this.currentData.customInspections.filter(item => item.id !== id);
      PhotoManager.removePhotoByItemId(this.currentData, id);
      this.renderCustomInspectionsTable();
      this.debouncedSaveAndRender();
      this.showToast('Inspection item deleted');
    }
  }

  updateCustomInspectionField(id, field, value) {
    const item = (this.currentData.customInspections || []).find(it => it.id === id);
    if (item) {
      item[field] = value;
      if (field === 'decision' || field === 'severity') {
        this.renderCustomInspectionsTable();
      }
      this.debouncedSaveAndRender();
      this.updateSectionIndicators();
    }
  }

  updateAuxField(arrayName, id, field, value) {
    const item = (this.currentData[arrayName] || []).find(x => x.id === id);
    if (item) {
      item[field] = value;
      this.debouncedSaveAndRender();
    }
  }

  _isValidPhotoBinaryUrl(url) {
    if (typeof url !== 'string') return false;
    const t = url.trim();
    if (!t || t === 'undefined' || t === 'null') return false;
    return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/i.test(t) || /^https?:\/\//i.test(t);
  }

  getHistoryPlaceholderMeta(photoOrSection = '', itemId = '', category = '', label = '') {
    if (photoOrSection && typeof photoOrSection === 'object' && typeof PhotoManager !== 'undefined' && typeof PhotoManager.getPhotoCategoryGroup === 'function') {
      const grp = PhotoManager.getPhotoCategoryGroup(photoOrSection);
      if (grp && grp.sortOrder === 3) return { themeClass: 'ph-theme-lubrication', categoryLabel: 'Oil / Lubrication', icon: '🛢️' };
      if (grp && grp.sortOrder === 4) return { themeClass: 'ph-theme-bearings', categoryLabel: 'Bearings', icon: '⚙️' };
      if (grp && grp.sortOrder === 5) return { themeClass: 'ph-theme-gears', categoryLabel: 'Gears', icon: '🔩' };
      if (grp && (grp.sortOrder === 1 || grp.sortOrder === 2)) return { themeClass: 'ph-theme-turbine', categoryLabel: 'Turbine', icon: '🪪' };
      if (grp && grp.sortOrder === 6) return { themeClass: 'ph-theme-shafts', categoryLabel: 'Shafts', icon: '🔧' };
      return { themeClass: 'ph-theme-custom', categoryLabel: 'Custom', icon: '📷' };
    }

    const sec = String(photoOrSection || '').toLowerCase();
    const id = String(itemId || '').toLowerCase();
    const cat = String(category || '').toLowerCase();
    const lbl = String(label || '').toLowerCase();

    if (sec === 'lubrication' || id.includes('oil') || id.includes('breather') || id.includes('magnet') || id.includes('filter') || cat.includes('lubricat') || lbl.includes('oil')) {
      return { themeClass: 'ph-theme-lubrication', categoryLabel: 'Oil / Lubrication', icon: '🛢️' };
    }
    if (sec === 'bearing-condition' || cat.includes('bearing') || id.startsWith('b_') || lbl.includes('bearing')) {
      return { themeClass: 'ph-theme-bearings', categoryLabel: 'Bearings', icon: '⚙️' };
    }
    if (sec === 'gear-condition' || cat.includes('gear') || id.startsWith('g_') || (lbl.includes('gear') && !lbl.includes('gearbox'))) {
      return { themeClass: 'ph-theme-gears', categoryLabel: 'Gears', icon: '🔩' };
    }
    if (sec === 'report-info' || sec === 'turbine-info' || sec === 'turbine-specs' || id.includes('gearbox_cover') || id.includes('gearbox_turbine') || id.includes('nameplate') || id.includes('turbine_tag') || id.includes('pad_number') || cat.includes('identif')) {
      return { themeClass: 'ph-theme-turbine', categoryLabel: 'Turbine', icon: '🪪' };
    }
    if (sec === 'shafts-bores' || id.startsWith('bore_') || id.startsWith('shaft_') || cat.includes('shaft') || cat.includes('bore')) {
      return { themeClass: 'ph-theme-shafts', categoryLabel: 'Shafts', icon: '🔧' };
    }
    return { themeClass: 'ph-theme-custom', categoryLabel: 'Custom', icon: '📷' };
  }

  renderMissingPhotoPlaceholderTile(photo, fallbackSectionId = '', fallbackItemId = '', fallbackLabel = '', fallbackCaption = '') {
    const meta = this.getHistoryPlaceholderMeta(photo, fallbackItemId, photo?.category, fallbackLabel);
    const pId = photo?.photoId || photo?.id || fallbackItemId || '';
    const itemId = photo?.slotId || photo?.inspectionItemId || fallbackItemId || pId;
    const displayLabel = (typeof PhotoManager !== 'undefined' && typeof PhotoManager.getPhotoDisplayName === 'function')
      ? PhotoManager.getPhotoDisplayName(photo, this.currentData?.customSlots || [])
      : (fallbackLabel || meta.categoryLabel);
    const resolvedLabel = (displayLabel && displayLabel !== 'Inspection Point') ? displayLabel : (fallbackLabel || meta.categoryLabel);
    const safePidJs = String(pId).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeItemJs = String(itemId).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeLabelJs = String(resolvedLabel).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeCapJs = String(photo?.caption || fallbackCaption || resolvedLabel).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    return `
      <div class="table-photo-placeholder ${meta.themeClass}" data-placeholder-slot="${this._escapeAttr(itemId)}" title="${this._escapeAttr(meta.categoryLabel + ': original image binary unavailable')}">
        <span style="font-size: 1rem; line-height: 1;">${meta.icon}</span>
        <div class="table-photo-placeholder-meta">
          <span class="table-photo-placeholder-cat">${meta.categoryLabel}</span>
          <span class="table-photo-placeholder-lbl">${this._escapeHtml(resolvedLabel)}</span>
        </div>
        <button type="button" class="table-photo-placeholder-btn" onclick="app.openEditPhotoModal('${safePidJs}', '${safeItemJs}', '${safeLabelJs}', '${safeCapJs}')">+ Add Photo</button>
      </div>
    `;
  }

  renderSectionPhotos() {
    const renderSectionSlot = (container, entries, sectionId, slotId, title, defaultCaption) => {
      if (!container) return;
      const available = entries.filter(p => this._isValidPhotoBinaryUrl(p.url));
      const missing = this._isHistoryEditSession ? entries.filter(p => !this._isValidPhotoBinaryUrl(p.url)) : [];
      if (available.length === 0 && missing.length === 0) {
        container.innerHTML = '';
        return;
      }
      container.innerHTML = available.map((p, idx) => `
        <div class="table-photo-card" title="${(p.caption || title + ' ' + (idx + 1)).replace(/"/g, '&quot;')}">
          <img src="${p.url}" class="table-photo-thumb" onclick="app.openPreviewModalSingle('${p.url}')" alt="${this._escapeAttr(title)} ${idx + 1}">
          <div class="table-photo-card-actions">
            <button type="button" class="btn-micro" onclick="app.openEditPhotoModal('${p.photoId}', '${p.slotId || slotId}', '${title.replace(/'/g, "\\'")}', '${(p.caption || defaultCaption).replace(/'/g, "\\'")}')" title="Edit / Replace">✏️</button>
            <button type="button" class="btn-micro btn-micro-danger" onclick="app.deletePhotoById('${p.photoId}')" title="Remove Photo">✕</button>
          </div>
        </div>
      `).join('') + missing.map(m => this.renderMissingPhotoPlaceholderTile(m, sectionId, slotId, title, defaultCaption)).join('') + `
        <button type="button" class="btn-table-photo-add-more" onclick="app.openRowPhotoModal('${sectionId}', '${slotId}', '${title.replace(/'/g, "\\'")}', '${defaultCaption.replace(/'/g, "\\'")}', true)" title="Add another ${this._escapeAttr(title)} photo">
          +📷
        </button>
      `;
    };

    const allPhotos = this.currentData.photos || [];

    // Section 1: Report Information - Gearbox photo (Cover Page only)
    renderSectionSlot(
      document.getElementById('gearbox-nameplate-photos-container'),
      allPhotos.filter(p => p && (
        p.slotId === 'slot_gearbox_cover' ||
        p.sectionId === 'report-info' ||
        (p.slotId === 'slot_gearbox_nameplate' && p.sectionId !== 'turbine-info' && p.sectionId !== 'turbine-specs')
      )),
      'report-info', 'slot_gearbox_cover', 'Gearbox', 'Gearbox'
    );

    // Section 2: Customer & Turbine - Gearbox Nameplate photo
    renderSectionSlot(
      document.getElementById('gearbox-turbine-photos-container'),
      allPhotos.filter(p => p && (
        p.slotId === 'slot_gearbox_turbine' ||
        p.slotId === 'slot_gearbox_evidence' ||
        (p.slotId === 'slot_gearbox_nameplate' && (p.sectionId === 'turbine-info' || p.sectionId === 'turbine-specs'))
      )),
      'turbine-info', 'slot_gearbox_turbine', 'Gearbox Nameplate', 'Gearbox Nameplate'
    );

    // Section 2: Turbine Number & WTG Pad Number photos
    [
      { containerId: 'turbine-number-photos-container', slotId: 'slot_turbine_tag', title: 'Turbine Number', defaultCaption: 'Turbine Nacelle Identification Tag' },
      { containerId: 'pad-number-photos-container', slotId: 'slot_pad_number', title: 'WTG Pad Number', defaultCaption: 'WTG Tower Foundation Pad Marker' }
    ].forEach(({ containerId, slotId, title, defaultCaption }) => {
      renderSectionSlot(
        document.getElementById(containerId),
        allPhotos.filter(p => p && (p.inspectionItemId === slotId || p.slotId === slotId || p.id === slotId)),
        'turbine-info', slotId, title, defaultCaption
      );
    });

    // Section 2: Customer Complaint & Work Performed multi-photos
    renderSectionSlot(
      document.getElementById('complaint-photos-container'),
      allPhotos.filter(p => p && (p.inspectionItemId === 'slot_customer_complaint' || p.slotId === 'slot_customer_complaint' || p.id === 'slot_customer_complaint')),
      'turbine-info', 'slot_customer_complaint', 'Customer Complaint / SCADA Proof', 'Customer complaint evidence / SCADA alarm log proof'
    );
    renderSectionSlot(
      document.getElementById('work-performed-photos-container'),
      allPhotos.filter(p => p && (p.inspectionItemId === 'slot_work_performed' || p.slotId === 'slot_work_performed' || p.id === 'slot_work_performed')),
      'turbine-info', 'slot_work_performed', 'Work Performed / Service Proof', 'Work execution proof / On-site service photo'
    );

    // Section 2: Turbine strip
    const turbStrip = document.getElementById('section-photos-turbine');
    if (turbStrip) {
      const photos = allPhotos.filter(p => p && this._isValidPhotoBinaryUrl(p.url) && (
        ((p.sectionId === 'turbine-info' || p.sectionId === 'turbine-specs' || (p.category && p.category.toLowerCase().includes('turbine'))) &&
        p.slotId !== 'slot_gearbox_cover' && p.sectionId !== 'report-info') ||
        p.slotId === 'slot_gearbox_turbine'
      ));
      turbStrip.innerHTML = photos.map(p => `
        <div class="section-photo-thumb-card">
          <img src="${p.url}" alt="${p.label || 'Turbine photo'}" onclick="app.openPreviewModalSingle('${p.url}')">
          <button type="button" class="section-photo-thumb-del" onclick="app.deletePhotoById('${p.photoId}')" title="Remove">✕</button>
        </div>
      `).join('');
    }

    // Section 3: Lubrication strip
    const lubStrip = document.getElementById('section-photos-lubrication');
    if (lubStrip) {
      const photos = allPhotos.filter(p => p && this._isValidPhotoBinaryUrl(p.url) && (p.sectionId === 'lubrication' || (p.category && p.category.toLowerCase().includes('lubricat')) || p.slotId === 'slot_oil_level' || p.slotId === 'slot_breather' || p.slotId === 'slot_magnet_debris'));
      lubStrip.innerHTML = photos.map(p => `
        <div class="section-photo-thumb-card">
          <img src="${p.url}" alt="${p.label || 'Lubrication photo'}" onclick="app.openPreviewModalSingle('${p.url}')">
          <button type="button" class="section-photo-thumb-del" onclick="app.deletePhotoById('${p.photoId}')" title="Remove">✕</button>
        </div>
      `).join('');
    }

    // Section 3: Oil Level, Breather, Magnetic Stick, Filter Housing
    [
      { containerId: 'oil-level-photos-container', slotId: 'slot_oil_level', title: 'Oil Level at Sight Glass', defaultCaption: 'Oil level verification at sight glass' },
      { containerId: 'breather-photos-container', slotId: 'slot_breather', title: 'Breather', defaultCaption: 'Gearbox Breather Inspection' },
      { containerId: 'magnet-debris-photos-container', slotId: 'slot_magnet_debris', title: 'Magnetic Stick Debris', defaultCaption: 'Debris inspection on magnetic stick / drain plug' },
      { containerId: 'filter-debris-photos-container', slotId: 'slot_filter_debris', title: 'Inline Filter Debris', defaultCaption: 'Inline filter element particle inspection' }
    ].forEach(({ containerId, slotId, title, defaultCaption }) => {
      renderSectionSlot(
        document.getElementById(containerId),
        allPhotos.filter(p => p && (p.inspectionItemId === slotId || p.slotId === slotId || p.id === slotId)),
        'lubrication', slotId, title, defaultCaption
      );
    });
  }

  markAllComponents(arrayName, status) {
    if (this.currentData[arrayName]) {
      this.currentData[arrayName].forEach(item => item.assessment = status);
      if (arrayName === 'bearingAssessment') this.renderBearingsTable();
      if (arrayName === 'gearAssessment') this.renderGearsTable();
      this.debouncedSaveAndRender();
      this.updateSectionIndicators();
      this.showToast(`All components marked as ${status}`);
    }
  }

  // ==========================================
  // ROW-LEVEL PHOTO MODAL HANDLER
  // ==========================================
  openRowPhotoModal(sectionId, itemId, label, defaultCaption = '', isNew = true, targetPhotoId = null) {
    this.activePhotoTarget = {
      sectionId: sectionId || 'general',
      itemId: itemId,
      label: label || 'Inspection Item',
      defaultCaption: defaultCaption,
      isNew: isNew,
      targetPhotoId: targetPhotoId
    };

    this._photoPreviewSeq = (this._photoPreviewSeq || 0) + 1;
    this._isAttachingModalPhoto = false;
    this.modalPhotoBase64 = null;
    this.modalPhotoBase64List = [];
    const modal = document.getElementById('add-photo-modal');
    const attachBtn = document.getElementById('btn-attach-modal-photo');
    if (attachBtn) attachBtn.disabled = false;
    const fileInput = document.getElementById('modal-photo-file-input');
    const previewWrap = document.getElementById('modal-photo-preview-wrap');
    const previewImg = document.getElementById('modal-photo-preview-img');
    const catSelect = document.getElementById('modal-photo-category-select');
    const captionInput = document.getElementById('modal-photo-caption');

    if (fileInput) fileInput.value = '';
    if (previewWrap) previewWrap.style.display = 'none';
    if (previewImg) previewImg.src = '';
    if (captionInput) captionInput.value = defaultCaption || label;

    // If editing/replacing a specific photo
    if (targetPhotoId) {
      const existingPhoto = (this.currentData.photos || []).find(p => p && (p.photoId === targetPhotoId || p.id === targetPhotoId));
      if (existingPhoto) {
        if (this._isValidPhotoBinaryUrl(existingPhoto.url)) {
          this.modalPhotoBase64 = existingPhoto.url;
          this.modalPhotoBase64List = [existingPhoto.url];
          if (previewImg) previewImg.src = existingPhoto.url;
          if (previewWrap) previewWrap.style.display = 'block';
        }
        if (captionInput) captionInput.value = existingPhoto.caption || defaultCaption || label;
      }
    }

    if (catSelect) {
      if (sectionId === 'bearing-condition') catSelect.value = 'Borescope Bearings';
      else if (sectionId === 'gear-condition') catSelect.value = 'Gear Teeth';
      else if (sectionId === 'lubrication') catSelect.value = 'Lubrication';
      else if (sectionId === 'turbine-info' || sectionId === 'report-info' || sectionId === 'turbine-specs') catSelect.value = 'Identification';
      else catSelect.value = 'Custom';
      this.onModalPhotoCategoryChange(catSelect.value);
    }

    if (modal) modal.classList.add('active');
  }

  openEditPhotoModal(photoId, itemId, label, caption = '') {
    const photo = (this.currentData.photos || []).find(p => p && p.photoId === photoId);
    const sectionId = photo ? photo.sectionId : 'bearing-condition';
    this.openRowPhotoModal(sectionId, itemId, label, caption || (photo ? photo.caption : ''), false, photoId);
  }

  async deletePhotoById(photoId) {
    if (!photoId || !this.currentData.photos) return;
    PhotoManager.removePhotoById(this.currentData, photoId);
    await PhotoDB.deletePhoto(photoId);
    this.renderBearingsTable();
    this.renderGearsTable();
    this.renderAuxiliaryTables();
    this.renderCustomInspectionsTable();
    this.renderSectionPhotos();
    this.renderPhotoGrid();
    this.debouncedSaveAndRender();
    this.updateSectionIndicators();
    this.showToast('✓ Photo evidence removed');
  }

  async clearRowPhoto(itemId) {
    if (this.currentData.photos) {
      this._photosDirty = true;
      PhotoManager.removePhotoByItemId(this.currentData, itemId);
      await PhotoDB.deletePhoto(itemId);
      this.renderBearingsTable();
      this.renderGearsTable();
      this.renderAuxiliaryTables();
      this.renderCustomInspectionsTable();
      this.renderSectionPhotos();
      this.renderPhotoGrid();
      this.debouncedSaveAndRender(false);
      this.updateSectionIndicators();
      this.showToast('Photo evidence removed.');
    }
  }

  openPreviewModalSingle(url) {
    const modal = document.getElementById('single-photo-preview-modal');
    if (!modal) {
      window.open(url, '_blank');
      return;
    }
    const img = document.getElementById('single-photo-preview-img');
    if (img) img.src = url;
    modal.classList.add('active');
  }

  closeSinglePhotoPreviewModal() {
    const modal = document.getElementById('single-photo-preview-modal');
    if (modal) modal.classList.remove('active');
    const img = document.getElementById('single-photo-preview-img');
    if (img) img.src = '';
  }

  // ==========================================
  // PHOTO EVIDENCE HUB (CONSOLIDATED ZERO EMPTY CARDS + MISSING HISTORY FALLBACK)
  // ==========================================
  renderPhotoGrid() {
    const container = document.getElementById('photo-evidence-container');
    if (!container) return;

    const allPhotos = (this.currentData.photos || []).filter(Boolean);
    const photos = allPhotos.filter(p => this._isValidPhotoBinaryUrl(p.url));
    const missingPhotos = this._isHistoryEditSession
      ? allPhotos.filter(p => !this._isValidPhotoBinaryUrl(p.url))
      : [];

    const countBadge = document.getElementById('photo-hub-count-badge');
    if (countBadge) {
      countBadge.innerText = `Photos Documented: ${photos.length}`;
    }

    const editBannerHtml = (this._isHistoryEditSession && missingPhotos.length > 0)
      ? `<div class="history-edit-session-banner">
           <span>ℹ️ ${missingPhotos.length} historical image binary(ies) are unavailable in this browser and are shown as category placeholders below. Upload a replacement image to restore visual evidence.</span>
         </div>`
      : '';

    if (photos.length === 0 && missingPhotos.length === 0) {
      container.innerHTML = `
        <div class="photo-empty-state-box">
          <div class="empty-state-icon">📷</div>
          <div class="empty-state-title">No Visual Evidence Photos Attached Yet</div>
          <div class="empty-state-text">
            Attach photos directly inside technical inspection sections (Turbine, Lubrication, Bearings, Gears) or add them here. Empty slots will not clutter the interface or the PDF report.
          </div>
          <div class="empty-state-actions">
            <button type="button" class="btn btn-primary" onclick="app.openAddPhotoModal()">
              + Add First Photo
            </button>
            <button type="button" class="btn btn-outline" onclick="CameraManager.openCameraModal(null, 'Live Photo Capture')">
              📷 Capture from Camera
            </button>
          </div>
        </div>
      `;
      return;
    }

    const placeholderCardsHtml = missingPhotos.map(m => {
      const meta = this.getHistoryPlaceholderMeta(m, m.slotId || m.inspectionItemId, m.category, m.label);
      const itemId = m.slotId || m.inspectionItemId || m.photoId || m.id || '';
      const pId = m.photoId || m.id || itemId;
      const pointName = PhotoManager.getPhotoDisplayName(m, this.currentData.customSlots || []);
      const safePidJs = String(pId || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const safeItemJs = String(itemId || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const safeLabelJs = String(pointName || meta.categoryLabel).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const safeCapJs = String(m.caption || pointName || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      return `
        <div class="hub-photo-placeholder-card ${meta.themeClass}" data-placeholder-slot="${this._escapeAttr(itemId)}">
          <div class="hub-photo-placeholder-preview">
            <span class="hub-photo-placeholder-icon">${meta.icon}</span>
            <span class="hub-photo-placeholder-badge">${meta.categoryLabel}</span>
            <div class="hub-photo-placeholder-title">${this._escapeHtml(pointName || meta.categoryLabel)}</div>
            <div class="hub-photo-placeholder-hint">Historical image binary unavailable</div>
          </div>
          <div class="photo-card-actions">
            <button type="button" class="btn btn-primary btn-sm" style="width: 100%; justify-content: center;" onclick="app.openEditPhotoModal('${safePidJs}', '${safeItemJs}', '${safeLabelJs}', '${safeCapJs}')">
              + Add / Replace Photo
            </button>
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = editBannerHtml + `
      <div class="attached-photos-grid">
        ${photos.map(p => {
          const pointName = PhotoManager.getPhotoDisplayName(p, this.currentData.customSlots || []);
          const itemId = p.inspectionItemId || p.slotId || p.photoId;
          const pId = p.photoId || p.id || itemId;
          const safePointAttr = String(pointName || '').replace(/"/g, '&quot;');
          const safePointJs = String(pointName || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
          const safeCaptionAttr = String(p.caption || '').replace(/"/g, '&quot;');
          const safeCaptionJs = String(p.caption || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
          const safeSecJs = String(p.sectionId || 'custom').replace(/'/g, "\\'");
          const safeItemJs = String(itemId || '').replace(/'/g, "\\'");
          const safePidJs = String(pId || '').replace(/'/g, "\\'");

          return `
          <div class="attached-photo-card" data-photo-id="${pId}">
            <div class="photo-preview-box">
              <img src="${p.url}" alt="${safePointAttr}" onclick="app.openPreviewModalSingle(this.src)">
            </div>
            <div class="photo-card-content">
              <div class="photo-card-title-row">
                <div class="photo-card-name">${pointName}</div>
              </div>
              <input type="text" class="photo-caption-input" value="${safeCaptionAttr}" oninput="app.updatePhotoCaption('${safePidJs}', this.value)" onchange="app.updatePhotoCaption('${safePidJs}', this.value)" placeholder="Enter observation / caption...">
            </div>
            <div class="photo-card-actions">
              <button type="button" class="btn btn-outline btn-sm" onclick="app.openEditPhotoModal('${safePidJs}', '${safeItemJs}', '${safePointJs}', '${safeCaptionJs}')">
                📁 Replace
              </button>
              <button type="button" class="btn btn-outline btn-sm btn-text-danger" onclick="app.deletePhotoById('${safePidJs}')">
                🗑️ Remove
              </button>
            </div>
          </div>
        `;
        }).join('')}
        ${placeholderCardsHtml}
      </div>
    `;
  }

  _escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  _escapeAttr(str) {
    return this._escapeHtml(str).replace(/"/g, '&quot;');
  }

  // Open Modal to Add / Attach Photo (General Hub)
  openAddPhotoModal(prefillSlotId = null) {
    this.activePhotoTarget = null;
    this._photoPreviewSeq = (this._photoPreviewSeq || 0) + 1;
    this._isAttachingModalPhoto = false;
    this.modalPhotoBase64 = null;
    this.modalPhotoBase64List = [];
    const modal = document.getElementById('add-photo-modal');
    const attachBtn = document.getElementById('btn-attach-modal-photo');
    if (attachBtn) attachBtn.disabled = false;
    const fileInput = document.getElementById('modal-photo-file-input');
    const previewWrap = document.getElementById('modal-photo-preview-wrap');
    const previewImg = document.getElementById('modal-photo-preview-img');
    const catSelect = document.getElementById('modal-photo-category-select');
    const captionInput = document.getElementById('modal-photo-caption');

    if (fileInput) fileInput.value = '';
    if (previewWrap) previewWrap.style.display = 'none';
    if (previewImg) previewImg.src = '';
    if (captionInput) captionInput.value = '';

    if (prefillSlotId) {
      const slot = PhotoManager.getSlotById(prefillSlotId, this.currentData.customSlots || []);
      if (slot) {
        catSelect.value = slot.category || 'Borescope Bearings';
        this.onModalPhotoCategoryChange(catSelect.value, slot.id);
        captionInput.value = slot.defaultCaption || slot.label;
      }
    } else {
      this.onModalPhotoCategoryChange(catSelect.value);
    }

    if (modal) modal.classList.add('active');
  }

  closeAddPhotoModal() {
    const modal = document.getElementById('add-photo-modal');
    if (modal) modal.classList.remove('active');
    this.activePhotoTarget = null;
    this._photoPreviewSeq = (this._photoPreviewSeq || 0) + 1;
    this._isAttachingModalPhoto = false;
    const attachBtn = document.getElementById('btn-attach-modal-photo');
    if (attachBtn) attachBtn.disabled = false;

    // MEMORY CLEANUP: Clear any pending base64 buffers and inputs
    this.modalPhotoBase64 = null;
    this.modalPhotoBase64List = null;
    const fileInput = document.getElementById('modal-photo-file-input');
    if (fileInput) fileInput.value = '';
    const previewImg = document.getElementById('modal-photo-preview-img');
    if (previewImg) previewImg.src = '';
    const previewWrap = document.getElementById('modal-photo-preview-wrap');
    if (previewWrap) previewWrap.style.display = 'none';
  }

  onModalPhotoCategoryChange(category, selectSlotId = null) {
    const slotSelect = document.getElementById('modal-photo-slot-select');
    const slotGroup = document.getElementById('modal-photo-slot-group');
    const customGroup = document.getElementById('modal-photo-custom-title-group');
    const captionInput = document.getElementById('modal-photo-caption');

    if (category === 'Custom') {
      if (slotGroup) slotGroup.style.display = 'none';
      if (customGroup) customGroup.style.display = 'block';
      if (captionInput && !captionInput.value) captionInput.placeholder = 'e.g. Brake Disc Wear observation';
      return;
    }

    if (slotGroup) slotGroup.style.display = 'block';
    if (customGroup) customGroup.style.display = 'none';

    const slots = PhotoManager.getSlotsByCategory(category, this.currentData.customSlots || []);
    if (slotSelect) {
      slotSelect.innerHTML = slots.map(s => `
        <option value="${s.id}" ${selectSlotId === s.id ? 'selected' : ''}>${s.label}</option>
      `).join('');

      if (slots.length > 0) {
        this.onModalPhotoSlotChange(slotSelect.value);
      }
    }
  }

  onModalPhotoSlotChange(slotId) {
    const slot = PhotoManager.getSlotById(slotId, this.currentData.customSlots || []);
    const captionInput = document.getElementById('modal-photo-caption');
    if (slot && captionInput && !captionInput.value) {
      captionInput.value = slot.defaultCaption || slot.label;
    }
  }

  async previewModalPhotoFile(fileOrFiles) {
    if (!fileOrFiles) return;
    const files = (fileOrFiles instanceof FileList || Array.isArray(fileOrFiles)) ? Array.from(fileOrFiles) : [fileOrFiles];
    if (files.length === 0) return;

    const seq = ++this._photoPreviewSeq;
    const attachBtn = document.getElementById('btn-attach-modal-photo');
    if (attachBtn) attachBtn.disabled = true;

    try {
      if (files.length > 4) {
        this.showToast(`⏳ Optimizing ${files.length} photos...`);
      }
      const processed = [];
      for (let i = 0; i < files.length; i++) {
        if (seq !== this._photoPreviewSeq) return;
        const b64 = await PhotoManager.processImageFile(files[i]);
        if (seq !== this._photoPreviewSeq) return;
        processed.push(b64);
        if (i % 3 === 2) {
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      if (seq !== this._photoPreviewSeq) return;
      this.modalPhotoBase64List = processed;
      this.modalPhotoBase64 = processed[0];

      const previewWrap = document.getElementById('modal-photo-preview-wrap');
      const previewImg = document.getElementById('modal-photo-preview-img');
      if (previewImg) previewImg.src = this.modalPhotoBase64;
      if (previewWrap) previewWrap.style.display = 'block';

      if (files.length > 1) {
        this.showToast(`📸 ${files.length} photos ready to attach`);
      }
    } catch (e) {
      alert('Failed to process image file(s).');
    } finally {
      if (seq === this._photoPreviewSeq && attachBtn) {
        attachBtn.disabled = false;
      }
    }
  }

  async confirmAttachModalPhoto() {
    if (this._isAttachingModalPhoto) return;
    const b64List = (this.modalPhotoBase64List && this.modalPhotoBase64List.length > 0) ? this.modalPhotoBase64List.slice() : (this.modalPhotoBase64 ? [this.modalPhotoBase64] : []);
    if (b64List.length === 0) {
      alert('Please select an image file first.');
      return;
    }

    this._isAttachingModalPhoto = true;
    const attachBtn = document.getElementById('btn-attach-modal-photo');
    if (attachBtn) attachBtn.disabled = true;

    try {
      const uid = this.currentUser?.uid || this.currentData?.createdByUid || '';
      const captionVal = (document.getElementById('modal-photo-caption')?.value || '').trim();
      const timestamp = CameraManager.getFormattedTimestamp ? CameraManager.getFormattedTimestamp() : new Date().toLocaleString('en-GB');

      if (this.activePhotoTarget) {
        // Row-Level Photo Target (Bearings, Gears, etc.)
        const isTargetEdit = !this.activePhotoTarget.isNew && this.activePhotoTarget.targetPhotoId;
        const targetLabel = this.activePhotoTarget.label;

        for (let i = 0; i < b64List.length; i++) {
          const photoMeta = {
            photoId: (isTargetEdit && i === 0) ? this.activePhotoTarget.targetPhotoId : PhotoManager.generateUniquePhotoId(),
            reportId: this.currentReportId,
            createdByUid: uid,
            sectionId: this.activePhotoTarget.sectionId,
            inspectionItemId: this.activePhotoTarget.itemId,
            slotId: this.activePhotoTarget.itemId,
            category: this.activePhotoTarget.sectionId === 'bearing-condition' ? 'Bearing Condition' : this.activePhotoTarget.sectionId === 'gear-condition' ? 'Gear Condition' : this.activePhotoTarget.sectionId === 'lubrication' ? 'Lubrication' : 'Turbine Identification',
            label: targetLabel,
            pointName: targetLabel,
            caption: (b64List.length > 1) ? `${captionVal || this.activePhotoTarget.defaultCaption || targetLabel} (${i + 1}/${b64List.length})` : (captionVal || this.activePhotoTarget.defaultCaption || targetLabel),
            url: b64List[i],
            timestamp: timestamp
          };

          const attached = PhotoManager.attachPhotoToItem(this.currentData, photoMeta, true);
          await this._savePhotoToLocalDB(attached, this.currentReportId, uid);
        }

        this.closeAddPhotoModal();
        this._photosDirty = true;
        this.renderBearingsTable();
        this.renderGearsTable();
        this.renderAuxiliaryTables();
        this.renderSectionPhotos();
        this.renderPhotoGrid();
        this.debouncedSaveAndRender(false);
        this.updateSectionIndicators();
        this.showToast(`✓ Attached ${b64List.length} photo(s) to ${targetLabel}`);
        return;
      }

      // General Category / Custom Photo
      const cat = document.getElementById('modal-photo-category-select')?.value || 'Custom';
      let slotId, label, caption;

      if (cat === 'Custom') {
        const customTitle = (document.getElementById('modal-photo-custom-title')?.value || '').trim() || 'Custom Inspection Point';
        slotId = 'custom_' + Date.now();
        label = customTitle;
        caption = captionVal || customTitle;

        if (!this.currentData.customSlots) this.currentData.customSlots = [];
        this.currentData.customSlots.push({
          id: slotId,
          category: 'Custom',
          tag: `CUSTOM_${this.currentData.customSlots.length + 1}`,
          label: customTitle,
          defaultCaption: caption,
          isCustom: true
        });
      } else {
        slotId = document.getElementById('modal-photo-slot-select')?.value || 'slot_general';
        const slot = PhotoManager.getSlotById(slotId, this.currentData.customSlots || []);
        label = slot ? slot.label : 'Inspection Point';
        caption = captionVal || (slot ? slot.defaultCaption : 'Inspection Photo');
      }

      for (let i = 0; i < b64List.length; i++) {
        const newRecord = {
          photoId: PhotoManager.generateUniquePhotoId(),
          reportId: this.currentReportId,
          createdByUid: uid,
          sectionId: 'general',
          inspectionItemId: slotId,
          category: cat,
          label: label,
          pointName: label,
          caption: (b64List.length > 1) ? `${caption} (${i + 1}/${b64List.length})` : caption,
          url: b64List[i],
          timestamp: timestamp
        };

        const attached = PhotoManager.attachPhotoToItem(this.currentData, newRecord, true);
        await this._savePhotoToLocalDB(attached, this.currentReportId, uid);
      }

      this.closeAddPhotoModal();
      this._photosDirty = true;
      this.renderBearingsTable();
      this.renderGearsTable();
      this.renderAuxiliaryTables();
      this.renderSectionPhotos();
      this.renderPhotoGrid();
      this.debouncedSaveAndRender(false);
      this.updateSectionIndicators();
      this.showToast(`✓ Attached ${b64List.length} photo(s) to ${label}`);
    } finally {
      this._isAttachingModalPhoto = false;
      if (attachBtn) attachBtn.disabled = false;
    }
  }

  // Batch Upload Multiple Inspection Photos
  async handleBatchUpload(fileList) {
    if (this._isBatchUploading || !fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const batchInput = document.getElementById('batch-photo-input');
    if (batchInput) batchInput.value = '';

    this._isBatchUploading = true;
    this.showToast(`⏳ Processing ${files.length} photo(s)...`);

    try {
      const uid = this.currentUser?.uid || this.currentData?.createdByUid || '';
      const timestamp = CameraManager.getFormattedTimestamp ? CameraManager.getFormattedTimestamp() : new Date().toLocaleString('en-GB');
      const addedPhotos = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const base64 = await PhotoManager.processImageFile(file);
          const cleanName = file.name ? file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ') : `Photo ${i + 1}`;
          const photoMeta = {
            photoId: PhotoManager.generateUniquePhotoId(),
            reportId: this.currentReportId,
            createdByUid: uid,
            sectionId: 'general',
            category: 'Custom',
            label: cleanName,
            pointName: cleanName,
            caption: cleanName,
            url: base64,
            timestamp: timestamp
          };

          const attached = PhotoManager.attachPhotoToItem(this.currentData, photoMeta, true);
          await this._savePhotoToLocalDB(attached, this.currentReportId, uid);
          addedPhotos.push(attached);

          if (i % 3 === 2) {
            await new Promise(resolve => setTimeout(resolve, 0));
          }
        } catch (err) {
          console.error('Error processing batch image file:', file.name, err);
        }
      }

      this._photosDirty = true;

      this.renderBearingsTable();
      this.renderGearsTable();
      this.renderAuxiliaryTables();
      this.renderSectionPhotos();
      this.renderPhotoGrid();
      this.debouncedSaveAndRender(false);
      this.updateSectionIndicators();
      this.showToast(`✓ Added ${addedPhotos.length} photo(s) locally`);
    } finally {
      this._isBatchUploading = false;
    }
  }

  // Real-Time Camera Snap & Attach Handler
  async onCameraCapture() {
    const snap = CameraManager.capturePhoto();
    if (!snap || !snap.url) return;

    const uid = this.currentUser?.uid || this.currentData?.createdByUid || '';
    const timestamp = snap.timestamp || (CameraManager.getFormattedTimestamp ? CameraManager.getFormattedTimestamp() : new Date().toLocaleString('en-GB'));
    const photoMeta = {
      reportId: this.currentReportId,
      createdByUid: uid,
      sectionId: 'general',
      inspectionItemId: snap.slotId || ('cam_' + Date.now()),
      category: 'General',
      label: 'Camera Capture',
      pointName: 'Camera Capture',
      caption: `Live Inspection Capture (${timestamp})`,
      url: snap.url,
      timestamp: timestamp
    };

    const attached = PhotoManager.attachPhotoToItem(this.currentData, photoMeta, true);
    await this._savePhotoToLocalDB(attached, this.currentReportId, uid);
    this._photosDirty = true;

    this.renderBearingsTable();
    this.renderGearsTable();
    this.renderAuxiliaryTables();
    this.renderSectionPhotos();
    this.renderPhotoGrid();
    this.debouncedSaveAndRender(false);
    this.updateSectionIndicators();
    this.showToast('✓ Photo captured and stored locally');
  }

  updatePhotoCaption(itemId, newCaption) {
    if (this.currentData.photos) {
      const photo = this.currentData.photos.find(p => p && (p.photoId === itemId || p.id === itemId || p.inspectionItemId === itemId || p.slotId === itemId));
      if (photo) {
        photo.caption = newCaption;
        this.debouncedSaveAndRender(false);
      }
    }
  }

  // ==========================================
  // REVIEW & QUALITY CHECK SCORECARD UX
  // ==========================================
  renderReviewSection() {
    const container = document.getElementById('review-scorecard-items');
    if (!container) return;

    const meta = this.currentData.meta || {};
    const turb = this.currentData.turbine || {};
    const gen = this.currentData.generalInfo || {};
    const lub = this.currentData.lubrication || {};
    const work = this.currentData.workPerformed || [];
    const bearings = this.currentData.bearingAssessment || [];
    const gears = this.currentData.gearAssessment || [];
    const customInspections = this.currentData.customInspections || [];
    const photos = (this.currentData.photos || []).filter(p => p && p.url);
    const sigs = this.currentData.signatures || {};
    const sum = this.currentData.summary || {};

    let bearingCautions = 0;
    let bearingDefects = 0;
    bearings.forEach(b => {
      const a = (b.assessment || '').toLowerCase();
      if (a.includes('caut') || a.includes('monitor')) bearingCautions++;
      if (a.includes('not') || a.includes('replace')) bearingDefects++;
    });

    let gearCautions = 0;
    let gearDefects = 0;
    gears.forEach(g => {
      const a = (g.assessment || '').toLowerCase();
      if (a.includes('caut') || a.includes('monitor')) gearCautions++;
      if (a.includes('not') || a.includes('replace')) gearDefects++;
    });

    const hasEngSig = !!(sigs.engineerSigUrl);
    const hasRevSig = !!(sigs.reviewerSigUrl);

    this.setElValue('rev-doc-no', meta.reportDocNo || 'TWT-10826');
    this.setElValue('rev-turbine-id', turb.turbineNumber ? `${turb.turbineNumber}${turb.padNumber ? ' (Pad: ' + turb.padNumber + ')' : ''}` : '—');
    this.setElValue('rev-customer', gen.customerName || '—');
    this.setElValue('rev-date', meta.reportDate || '—');
    this.setElValue('rev-prepared', meta.preparedBy || gen.inspector || gen.inspectorName || '—');
    this.setElValue('rev-released', meta.releasedBy || gen.reviewer || gen.reportReviewer || '—');

    const checkItems = [
      {
        sectionId: 'step-report-details',
        title: 'Report Setup & Identity',
        desc: `Doc #${meta.reportDocNo || 'None'} • Edition ${meta.edition || 'A'} • Date ${meta.reportDate || 'Unset'}`,
        status: meta.reportDocNo ? 'complete' : 'attention'
      },
      {
        sectionId: 'step-job-turbine',
        title: '2.1 Turbine / Absorption Information',
        desc: `Turbine ${turb.turbineNumber || 'None'} • Pad ${turb.padNumber || 'N/A'} • ${turb.turbineType || 'Type unassigned'}`,
        status: turb.turbineNumber ? 'complete' : 'attention'
      },
      {
        sectionId: 'step-lubrication',
        title: 'Lubrication & Operating Condition',
        desc: `${lub.gearboxOilType || 'Oil unassigned'} • Magnet: ${lub.debrisOnMagnet || 'Logged'}`,
        status: 'complete'
      },
      {
        sectionId: 'step-bearings',
        title: 'Condition of Bearings',
        desc: `${bearings.length} Bearings • ${bearingCautions} Caution(s), ${bearingDefects} Defect(s)`,
        status: 'complete'
      },
      {
        sectionId: 'step-gears',
        title: 'Condition of Gears & Auxiliaries',
        desc: `${gears.length} Mesh stages • ${gearCautions} Caution(s), ${gearDefects} Defect(s)`,
        status: 'complete'
      },
      {
        sectionId: 'step-inspections',
        title: 'New Inspection Hub',
        desc: `${customInspections.length} Subsystem & Component Inspection(s)`,
        status: 'complete'
      },
      {
        sectionId: 'step-photos',
        title: 'Photo Evidence Hub',
        desc: `${photos.length} Evidence photo(s) documented`,
        status: 'complete'
      },
      {
        sectionId: 'step-findings-signoff',
        title: '08. Executive Summary & Recommendations',
        desc: `Summary: ${sum.summaryText ? 'Logged' : 'Pending'} • Recommendation: ${sum.gearboxRecommendation ? 'Assigned' : 'Pending'}`,
        status: (sum.summaryText || sum.gearboxRecommendation) ? 'complete' : 'attention'
      },
      {
        sectionId: 'step-appendix',
        title: '10. Appendix - List of Definitions',
        desc: '17 Component abbreviations & 11 decision protocols defined',
        status: 'complete'
      }
    ];

    container.innerHTML = checkItems.map(item => `
      <div class="review-check-item" onclick="app.switchSection('${item.sectionId}')" title="Click to view and edit section">
        <div class="check-item-left">
          <span class="check-status-icon ${item.status === 'complete' ? 'text-success' : 'text-warning'}">
            ${item.status === 'complete' ? '✓' : '⚠️'}
          </span>
          <div>
            <div class="check-item-name">${item.title}</div>
            <div class="check-item-desc">${item.desc}</div>
          </div>
        </div>
        <span style="color: var(--primary); font-size: 0.8rem; font-weight: 700;">Edit →</span>
      </div>
    `).join('');

    const overallBadge = document.getElementById('review-overall-badge');
    if (overallBadge) {
      const isReady = !!meta.reportDocNo && !!turb.turbineNumber;
      overallBadge.innerText = isReady ? '✓ REPORT READY FOR RELEASE' : '⚠️ REPORT NEEDS ATTENTION';
      overallBadge.className = `report-lifecycle-badge ${isReady ? 'badge-ready' : 'badge-attention'}`;
    }
  }

  updateSectionIndicators() {
    let completedCount = 0;
    const workflowSections = ['step-report-asset', 'step-technical-inspection', 'step-finalize-report'];
    const total = workflowSections.length;

    // 1. Dashboard 01 Badge
    const badgeAsset = document.getElementById('badge-step-report-asset');
    if (badgeAsset) {
      const isComplete = !!(this.currentData?.meta?.reportDocNo && this.currentData?.generalInfo?.customerName);
      badgeAsset.innerText = isComplete ? '✓' : '●';
      badgeAsset.className = `step-state-badge ${isComplete ? 'state-complete' : 'state-current'}`;
      if (isComplete) completedCount++;
    }

    // 2. Dashboard 02 Badge
    const badgeTech = document.getElementById('badge-step-technical-inspection');
    if (badgeTech) {
      let cautions = (this.currentData?.bearingAssessment || []).filter(b => (b.assessment || '').includes('Caution') || (b.assessment || '').includes('Not')).length;
      if (cautions > 0) {
        badgeTech.innerText = `${cautions} ⚠️`;
        badgeTech.className = 'step-state-badge state-attention';
      } else {
        badgeTech.innerText = '✓';
        badgeTech.className = 'step-state-badge state-complete';
      }
      completedCount++;
    }

    // 3. Dashboard 03 Badge
    const badgeFinal = document.getElementById('badge-step-finalize-report');
    if (badgeFinal) {
      const photosCount = (this.currentData?.photos || []).filter(p => p && p.url).length;
      const isSigned = !!(this.currentData?.signatures?.engineer || this.currentData?.summary?.summaryText);
      badgeFinal.innerText = isSigned ? '✓' : `${photosCount} 📷`;
      badgeFinal.className = 'step-state-badge state-complete';
      completedCount++;
    }

    // 4. History Count Badge
    this.updateReportsCountBadge();

    // 5. Update Progress Bars (Sidebar + Top Global Header)
    const progressFill = document.getElementById('sidebar-progress-fill');
    const progressFraction = document.getElementById('sidebar-progress-fraction');
    const headerProgressFill = document.getElementById('header-progress-fill');
    const headerProgressFraction = document.getElementById('header-progress-fraction');
    const pct = Math.min(100, Math.round((completedCount / total) * 100));

    if (progressFill) progressFill.style.width = `${pct}%`;
    if (progressFraction) progressFraction.innerText = `${completedCount} / ${total} (${pct}%)`;
    if (headerProgressFill) headerProgressFill.style.width = `${pct}%`;
    if (headerProgressFraction) headerProgressFraction.innerText = `${completedCount}/${total} (${pct}%)`;
  }

  // ==========================================
  // AUTOSAVE, SYNC & GLOBAL EVENT LISTENERS
  // ==========================================
  attachGlobalListeners() {
    if (this._globalListenersAttached) return;
    this._globalListenersAttached = true;

    // 1. Delegated real-time event listeners on document for all [data-path] inputs
    document.addEventListener('input', (e) => {
      const target = e.target;
      if (!target || !target.getAttribute) return;
      const path = target.getAttribute('data-path');
      if (path && this.currentData) {
        this.setObjectPath(this.currentData, path, target.value);
        this.debouncedSaveAndRender(false);
      }
    });

    document.addEventListener('change', (e) => {
      const target = e.target;
      if (!target || !target.getAttribute) return;
      const path = target.getAttribute('data-path');
      if (path && this.currentData) {
        this.setObjectPath(this.currentData, path, target.value);
        this.debouncedSaveAndRender(false);
      }
    });

    // 3. Close dropdowns on outside click
    document.addEventListener('click', (e) => {
      const dropdownWrap = document.getElementById('options-dropdown-wrap');
      if (dropdownWrap && dropdownWrap.classList.contains('active')) {
        if (!dropdownWrap.contains(e.target)) {
          dropdownWrap.classList.remove('active');
        }
      }
    });

    // 4. Global Escape key to dismiss modals cleanly
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeLoginModal();
        this.closeReportModal();
        this.closeAddPhotoModal();
        this.closeDeleteModal();
        this.closeSaveModal();
        this.closeCreateUserModal();
        this.closeAuthModal();
        this.closeSinglePhotoPreviewModal();
      }
    });

    // 5. Prevent accidental trackpad pinch-zoom on wheel scroll inside workspace without ever blocking normal scroll
    if (!this._scrollZoomGuardAttached) {
      this._scrollZoomGuardAttached = true;
      window.addEventListener('wheel', (e) => {
        const isWorkspaceActive = document.documentElement.classList.contains('session-active') || (e.target && e.target.closest && e.target.closest('#workspace-layout'));
        const isPreviewModal = e.target && e.target.closest && e.target.closest('#report-modal');
        if (e.ctrlKey && isWorkspaceActive && !isPreviewModal) {
          e.preventDefault();
        }
      }, { passive: false });
      document.addEventListener('gesturestart', (e) => {
        const isWorkspaceActive = document.documentElement.classList.contains('session-active') || (e.target && e.target.closest && e.target.closest('#workspace-layout'));
        const isPreviewModal = e.target && e.target.closest && e.target.closest('#report-modal');
        if (isWorkspaceActive && !isPreviewModal) {
          e.preventDefault();
        }
      }, { passive: false });
      window.addEventListener('resize', () => {
        this.restoreSidebarState();
      });
    }
  }

  setObjectPath(obj, path, value) {
    if (!obj || !path) return;
    const parts = path.split('.');
    let curr = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!curr[parts[i]]) curr[parts[i]] = {};
      curr = curr[parts[i]];
    }
    curr[parts[parts.length - 1]] = value;

    if (path === 'meta.reportDocNo') {
      if (!value || value.trim() === '') {
        // Prevent accidental wiping of reportDocNo
        return;
      }
      curr[parts[parts.length - 1]] = value;
      if (obj) obj.documentNumber = value;
      this.setElValue('f-doc-no', value);
      this.setElValue('hdr-report-no', value);
      this.setElValue('rev-doc-no', value);
      this.setElValue('save-modal-doc-no', value);
    } else if (path === 'meta.preparedBy' || path === 'generalInfo.serviceEngineer' || path === 'generalInfo.inspectorName' || path === 'generalInfo.inspector') {
      if (!obj.meta) obj.meta = {};
      obj.meta.preparedBy = value;
      if (!obj.generalInfo) obj.generalInfo = {};
      obj.generalInfo.serviceEngineer = value;
      obj.generalInfo.inspectorName = value;
      obj.generalInfo.inspector = value;

      const el1 = document.getElementById('f-service-engineer');
      const el2 = document.getElementById('f-meta-prepared');
      const el3 = document.getElementById('sig-engineer-name');
      const el4 = document.getElementById('rev-prepared');
      const el5 = document.getElementById('modal-rel-prepared');

      if (el1 && el1.value !== value) el1.value = value;
      if (el2 && el2.value !== value) el2.value = value;
      if (el3 && el3.value !== value) el3.value = value;
      if (el4) el4.innerText = value || '—';
      if (el5 && el5.value !== value) el5.value = value;
    } else if (path === 'meta.releasedBy' || path === 'generalInfo.reportReviewer' || path === 'generalInfo.reviewer') {
      if (!obj.meta) obj.meta = {};
      obj.meta.releasedBy = value;
      if (!obj.generalInfo) obj.generalInfo = {};
      obj.generalInfo.reviewer = value;
      obj.generalInfo.reportReviewer = value;

      const el1 = document.getElementById('f-report-reviewer');
      const el2 = document.getElementById('f-meta-released');
      const el3 = document.getElementById('sig-reviewer-name');
      const el4 = document.getElementById('rev-released');
      const el5 = document.getElementById('modal-rel-released');

      if (el1 && el1.value !== value) el1.value = value;
      if (el2 && el2.value !== value) el2.value = value;
      if (el3 && el3.value !== value) el3.value = value;
      if (el4) el4.innerText = value || '—';
      if (el5 && el5.value !== value) el5.value = value;
    } else if (path === 'meta.gearboxPartNo') {
      const el1 = document.getElementById('f-gearbox-part');
      const el2 = document.getElementById('f-gearbox-nameplate');
      if (el1 && el1.value !== value) el1.value = value;
      if (el2 && el2.value !== value) el2.value = value;
    }
  }

  // ==========================================
  // SINGLE SOURCE OF TRUTH SYNCHRONIZER
  // ==========================================
  syncFormToCurrentData() {
    if (!this.currentData) return;

    // 1. Sync all active DOM inputs with [data-path]
    const inputs = document.querySelectorAll('[data-path]');
    inputs.forEach(input => {
      const path = input.getAttribute('data-path');
      if (path) {
        if (path === 'meta.reportDocNo' && (!input.value || input.value.trim() === '')) {
          // Never wipe reportDocNo if input is temporarily blank in DOM
          return;
        }
        const val = input.value;
        this.setObjectPath(this.currentData, path, val);
      }
    });

    // 2. Explicit scan for Prepared By & Released By inputs
    const prepInput = document.getElementById('f-meta-prepared') || document.getElementById('f-service-engineer') || document.getElementById('sig-engineer-name');
    if (prepInput) {
      this.setObjectPath(this.currentData, 'meta.preparedBy', prepInput.value);
    }
    const relInput = document.getElementById('f-meta-released') || document.getElementById('f-report-reviewer') || document.getElementById('sig-reviewer-name');
    if (relInput) {
      this.setObjectPath(this.currentData, 'meta.releasedBy', relInput.value);
    }

    // 2. Sync date inputs from picker calendars
    const reportDateCalendar = document.getElementById('f-report-date-calendar');
    if (reportDateCalendar && reportDateCalendar.value) {
      const stdDate = this.formatDateToStandard(reportDateCalendar.value);
      if (stdDate) {
        if (!this.currentData.meta) this.currentData.meta = {};
        this.currentData.meta.reportDate = stdDate;
      }
    }

    const startDateCalendar = document.getElementById('f-start-date-calendar');
    if (startDateCalendar && startDateCalendar.value) {
      const stdDate = this.formatDateToStandard(startDateCalendar.value);
      if (stdDate) {
        if (!this.currentData.generalInfo) this.currentData.generalInfo = {};
        this.currentData.generalInfo.startDate = stdDate;
      }
    }

    const endDateCalendar = document.getElementById('f-end-date-calendar');
    if (endDateCalendar && endDateCalendar.value) {
      const stdDate = this.formatDateToStandard(endDateCalendar.value);
      if (stdDate) {
        if (!this.currentData.generalInfo) this.currentData.generalInfo = {};
        this.currentData.generalInfo.endDate = stdDate;
      }
    }

    const commDateCalendar = document.getElementById('f-comm-date-calendar');
    if (commDateCalendar && commDateCalendar.value) {
      const stdDate = this.formatDateToStandard(commDateCalendar.value);
      if (stdDate) {
        if (!this.currentData.turbine) this.currentData.turbine = {};
        this.currentData.turbine.commissioningDate = stdDate;
      }
    }

    // 3. Sync signature canvases if drawn
    if (this.engSigPad && this.engSigPad.hasSignature && (!this.currentData.signatures || !this.currentData.signatures.engineerSigUrl || !this.currentData.signatures.engineerSigUrl.startsWith('data:image'))) {
      const engSig = this.engSigPad.getImageDataUrl();
      if (engSig) {
        if (!this.currentData.signatures) this.currentData.signatures = { engineerSigUrl: '', reviewerSigUrl: '' };
        this.currentData.signatures.engineerSigUrl = engSig;
      }
    }
    if (this.revSigPad && this.revSigPad.hasSignature && (!this.currentData.signatures || !this.currentData.signatures.reviewerSigUrl || !this.currentData.signatures.reviewerSigUrl.startsWith('data:image'))) {
      const revSig = this.revSigPad.getImageDataUrl();
      if (revSig) {
        if (!this.currentData.signatures) this.currentData.signatures = { engineerSigUrl: '', reviewerSigUrl: '' };
        this.currentData.signatures.reviewerSigUrl = revSig;
      }
    }

    // 4. Flush debounce timeout and write draft backup to localStorage.
    // NOTE: Do NOT call syncActiveReportToDB() here — callers are responsible for
    // cloud persistence. Calling it here causes a non-awaited concurrent Firestore
    // write alongside the caller's own awaited write (double-write race condition),
    // and produces a false 'Saved' indicator before the cloud write completes.
    clearTimeout(this.saveTimeout);
    this.saveDraftToLocalStorage(this.currentData, this.currentUser?.uid);
  }

  // ==========================================
  // DIGITAL SIGNATURES MANAGEMENT
  // ==========================================
  initSignaturePads() {
    if (typeof SignaturePad !== 'undefined') {
      const engCanvas = document.getElementById('sig-canvas-engineer');
      if (engCanvas && !this.engSigPad) {
        this.engSigPad = new SignaturePad('sig-canvas-engineer', null, (dataUrl) => {
          if (!this.currentData.signatures) this.currentData.signatures = { engineerSigUrl: '', reviewerSigUrl: '' };
          this.currentData.signatures.engineerSigUrl = dataUrl;
          this.renderSignaturesUI();
        });
      }
      const revCanvas = document.getElementById('sig-canvas-reviewer');
      if (revCanvas && !this.revSigPad) {
        this.revSigPad = new SignaturePad('sig-canvas-reviewer', null, (dataUrl) => {
          if (!this.currentData.signatures) this.currentData.signatures = { engineerSigUrl: '', reviewerSigUrl: '' };
          this.currentData.signatures.reviewerSigUrl = dataUrl;
          this.renderSignaturesUI();
        });
      }
    }
  }

  renderSignaturesUI() {
    if (this._isRenderingSignatures) return;
    this._isRenderingSignatures = true;
    try {
      this.initSignaturePads();

      const sigs = (this.currentData && this.currentData.signatures) || {};

      // Engineer Signature UI
      const engImg = document.getElementById('sig-preview-img-engineer');
      const engPh = document.getElementById('sig-placeholder-engineer');
      const engCanvas = document.getElementById('sig-canvas-engineer');

      if (sigs.engineerSigUrl) {
        if (engImg) {
          engImg.src = sigs.engineerSigUrl;
          engImg.style.display = 'block';
        }
        if (engPh) engPh.style.display = 'none';
        if (engCanvas) engCanvas.style.display = 'none';
      } else {
        if (engImg) {
          engImg.src = '';
          engImg.style.display = 'none';
        }
        if (engPh) engPh.style.display = 'block';
        if (engCanvas) {
          engCanvas.style.display = 'block';
          if (this.engSigPad) this.engSigPad.clear(true);
        }
      }

      // Reviewer Signature UI
      const revImg = document.getElementById('sig-preview-img-reviewer');
      const revPh = document.getElementById('sig-placeholder-reviewer');
      const revCanvas = document.getElementById('sig-canvas-reviewer');

      if (sigs.reviewerSigUrl) {
        if (revImg) {
          revImg.src = sigs.reviewerSigUrl;
          revImg.style.display = 'block';
        }
        if (revPh) revPh.style.display = 'none';
        if (revCanvas) revCanvas.style.display = 'none';
      } else {
        if (revImg) {
          revImg.src = '';
          revImg.style.display = 'none';
        }
        if (revPh) revPh.style.display = 'block';
        if (revCanvas) {
          revCanvas.style.display = 'block';
          if (this.revSigPad) this.revSigPad.clear(true);
        }
      }
    } finally {
      this._isRenderingSignatures = false;
    }
  }

  async onSignatureFileUpload(type, inputEl) {
    if (inputEl && inputEl.files && inputEl.files[0]) {
      try {
        const file = inputEl.files[0];
        const dataUrl = await PhotoManager.processImageFile(file, 400, 200, 0.95);
        if (!this.currentData.signatures) this.currentData.signatures = { engineerSigUrl: '', reviewerSigUrl: '' };
        if (type === 'engineer') {
          this.currentData.signatures.engineerSigUrl = dataUrl;
        } else {
          this.currentData.signatures.reviewerSigUrl = dataUrl;
        }
        this.renderSignaturesUI();
        this.debouncedSaveAndRender();

        // Cloud Storage upload
        if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline) {
          window.firebaseService.uploadSignatureToStorage(this.currentReportId, type, dataUrl).then(url => {
            if (url && url.startsWith('http')) {
              if (type === 'engineer') this.currentData.signatures.engineerSigUrl = url;
              else this.currentData.signatures.reviewerSigUrl = url;
              this.syncActiveReportToDB();
            }
          }).catch(e => console.warn('Signature storage notice:', e));
        }

        this.showToast(`✓ Uploaded ${type === 'engineer' ? 'Lead Engineer' : 'Reviewer'} signature`);
      } catch (err) {
        console.error('Signature upload error:', err);
      }
      inputEl.value = '';
    }
  }

  clearSignature(type) {
    if (!this.currentData.signatures) this.currentData.signatures = { engineerSigUrl: '', reviewerSigUrl: '' };
    if (type === 'engineer') {
      this.currentData.signatures.engineerSigUrl = '';
    } else {
      this.currentData.signatures.reviewerSigUrl = '';
    }
    this.renderSignaturesUI();
    this.debouncedSaveAndRender();
    this.showToast(`Cleared ${type === 'engineer' ? 'Lead Engineer' : 'Reviewer'} signature`);
  }

  debouncedSaveAndRender(shouldRenderPreview = true) {
    this._editGeneration = (this._editGeneration || 0) + 1;
    this._hasUnsavedEditorChanges = true;
    const scheduledGen = this._editGeneration;
    if (this.currentData) {
      this.currentData.localUpdatedAt = new Date().toISOString();
    }
    this.setSaveStatus('unsaved');
    clearTimeout(this.saveTimeout);
    // 600ms debounce prevents CPU and memory exhaustion while typing
    this.saveTimeout = setTimeout(async () => {
      if (scheduledGen !== this._editGeneration) return;
      this.setSaveStatus('saving');
      try {
        this.saveDraftToLocalStorage(this.currentData, this.currentUser?.uid);
        const result = await this.syncActiveReportToDB(null, { waitForPhotos: false });
        const isAuthUser = !!(window.firebaseService && window.firebaseService.currentUser);
        if (isAuthUser && (!result || !result.cloudSynced)) {
          this.setSaveStatus('error');
        } else if (scheduledGen === this._editGeneration) {
          this.setSaveStatus('saved');
          this._hasUnsavedEditorChanges = false;
        } else {
          this.setSaveStatus('unsaved');
        }

        // CRITICAL MEMORY OPTIMIZATION: Only render preview if explicitly requested AND modal is active
        const modal = document.getElementById('report-modal');
        const isModalVisible = modal && modal.classList.contains('active') && !this._viewingHistoryReportData;
        if (shouldRenderPreview && isModalVisible) {
          this.renderPreview();
        }
      } catch (err) {
        console.warn('Auto-save notice:', err);
        this.setSaveStatus('error');
      }
    }, 600);
  }

  setSaveStatus(status) {
    const indicator = document.getElementById('hdr-autosave-indicator');
    const text = document.getElementById('hdr-autosave-text');
    const dot = indicator ? indicator.querySelector('.autosave-dot') : null;
    if (indicator && text) {
      if (status === 'not_saved' || status === 'no_changes' || status === 'idle') {
        indicator.className = 'autosave-indicator not-saved';
        if (dot) dot.textContent = '○';
        text.innerText = 'Not Saved';
      } else if (status === 'unsaved') {
        indicator.className = 'autosave-indicator unsaved';
        if (dot) dot.textContent = '●';
        text.innerText = 'Unsaved Changes';
      } else if (status === 'saving') {
        indicator.className = 'autosave-indicator saving';
        if (dot) dot.textContent = '●';
        text.innerText = 'Saving...';
      } else if (status === 'error' || status === 'failed') {
        indicator.className = 'autosave-indicator error';
        if (dot) dot.textContent = '!';
        text.innerText = 'Save Failed';
      } else {
        indicator.className = 'autosave-indicator saved';
        if (dot) dot.textContent = '✓';
        text.innerText = 'All Changes Saved';
      }
    }
    this.setPreviewSaveStatus(status);
  }

  // ==========================================
  // OPTIONS DROPDOWN & PRESET TEMPLATES
  // ==========================================
  toggleOptionsDropdown(e) {
    if (e && typeof e.stopPropagation === 'function') {
      e.stopPropagation();
    }
    const wrap = document.getElementById('options-dropdown-wrap');
    if (wrap) wrap.classList.toggle('active');
  }

  triggerJSONImport() {
    if (document.getElementById('options-dropdown-wrap')) {
      document.getElementById('options-dropdown-wrap').classList.remove('active');
    }
    const fileInput = document.getElementById('json-file-input');
    if (fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  }

  exportCurrentReportJSON() {
    if (document.getElementById('options-dropdown-wrap')) {
      document.getElementById('options-dropdown-wrap').classList.remove('active');
    }
    this.syncFormToCurrentData();
    const meta = (this.currentData && this.currentData.meta) || {};
    const filename = `${meta.reportDocNo || 'TWT-10826'}_${meta.edition || 'A'}_backup.json`;
    PDFExporter.exportJSON(this.currentData, filename);
    this.showToast('✓ Report backup exported as JSON.');
  }

  printReportViaBrowserDialog() {
    const wrap = document.getElementById('options-dropdown-wrap');
    if (wrap) {
      wrap.classList.remove('active');
    }
    this.syncFormToCurrentData();
    this.renderPreview(true);
    window.print();
  }

  openTemplateModal() {
    if (document.getElementById('options-dropdown-wrap')) {
      document.getElementById('options-dropdown-wrap').classList.remove('active');
    }
    const modal = document.getElementById('template-modal');
    if (modal) modal.classList.add('active');
  }

  closeTemplateModal() {
    const modal = document.getElementById('template-modal');
    if (modal) modal.classList.remove('active');
  }

  async confirmLoadTemplate() {
    const templateSelect = document.getElementById('modal-template-select');
    if (!templateSelect) return;
    const templateId = templateSelect.value;
    if (SAMPLE_REPORTS[templateId]) {
      let newDocNo = null;
      try {
        if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline) {
          newDocNo = await window.firebaseService.getNextGlobalReportNumber();
        }
      } catch (e) {}
      if (!newDocNo) {
        try {
          const allReps = (typeof ReportDB !== 'undefined' && typeof ReportDB.getAllReports === 'function') ? await ReportDB.getAllReports() : [];
          newDocNo = (typeof ReportIdManager !== 'undefined') ? ReportIdManager.generateDocumentNumber(new Date(), allReps) : `TWT-${Date.now().toString().slice(-5)}`;
        } catch (e) {
          newDocNo = `TWT-${Date.now().toString().slice(-5)}`;
        }
      }
      const newReportId = (typeof ReportIdManager !== 'undefined') ? ReportIdManager.generateInternalReportId() : `rep_${Date.now()}`;
      const todayFormatted = (typeof ReportIdManager !== 'undefined') ? ReportIdManager.formatDateDDMMYYYY(new Date()) : new Date().toLocaleDateString('en-GB');

      this.currentData = JSON.parse(JSON.stringify(SAMPLE_REPORTS[templateId]));
      if (!this.currentData.signatures) {
        this.currentData.signatures = { engineerSigUrl: '', reviewerSigUrl: '' };
      }
      this.currentData.createdByUid = this.currentUser?.uid || '';
      this.currentData.meta.reportDocNo = newDocNo;
      this.currentData.meta.reportId = newReportId;
      this.currentData.meta.edition = 'A';
      this.currentData.meta.reportDate = todayFormatted;
      if (!this.currentData.generalInfo) this.currentData.generalInfo = {};
      this.currentData.generalInfo.startDate = todayFormatted;
      this.currentData.generalInfo.endDate = todayFormatted;

      if (typeof PhotoManager !== 'undefined' && typeof PhotoManager.populateSamplePhotos === 'function') {
        PhotoManager.populateSamplePhotos(this.currentData);
      }

      this.currentReportId = newReportId;
      this._isHistoryEditSession = false;
      this._hasUnsavedEditorChanges = false;
      this._editGeneration++;
      clearTimeout(this.saveTimeout);
      const res = await this.syncActiveReportToDB('Draft');
      const isAuthUser = !!(window.firebaseService && window.firebaseService.currentUser);
      this.setSaveStatus((isAuthUser && (!res || !res.cloudSynced)) ? 'error' : 'saved');

      this.saveDraftToLocalStorage(this.currentData, this.currentUser?.uid);
      this.closeTemplateModal();
      this.renderWorkspace();
      this.renderPreview();
      this.switchSection('step-report-asset');
      this.showToast(`Loaded Template: ${SAMPLE_REPORTS[templateId].meta?.templateName || templateId} (${newDocNo})`);
    }
  }

  async createNewCleanReport(options = {}) {
    const { skipConfirm = false, skipInitialCloudSave = false } = options || {};
    if (document.getElementById('options-dropdown-wrap')) {
      document.getElementById('options-dropdown-wrap').classList.remove('active');
    }
    if (skipConfirm || confirm('Create a new clean service report? The current report will remain safely saved in your Reports History.')) {
      // 1. Fetch global sequential document number from Firestore atomic counter or fallback
      let newDocNo = null;
      try {
        if (window.firebaseService && window.firebaseService.currentUser && window.firebaseService.isOnline) {
          newDocNo = await window.firebaseService.getNextGlobalReportNumber();
        }
      } catch (e) {}
      if (!newDocNo) {
        try {
          const allReps = (typeof ReportDB !== 'undefined' && typeof ReportDB.getAllReports === 'function') ? await ReportDB.getAllReports() : [];
          newDocNo = (typeof ReportIdManager !== 'undefined') ? ReportIdManager.generateDocumentNumber(new Date(), allReps) : `TWT-${Date.now().toString().slice(-5)}`;
        } catch (e) {
          newDocNo = `TWT-${Date.now().toString().slice(-5)}`;
        }
      }
      const newReportId = (typeof ReportIdManager !== 'undefined') ? ReportIdManager.generateInternalReportId() : `rep_${Date.now()}`;
      const todayFormatted = (typeof ReportIdManager !== 'undefined') ? ReportIdManager.formatDateDDMMYYYY(new Date()) : new Date().toLocaleDateString('en-GB');

      this.currentData = JSON.parse(JSON.stringify(SAMPLE_REPORTS.clean_blank_report || SAMPLE_REPORTS.borescope_inspection_v110));
      this.currentData.createdByUid = this.currentUser?.uid || '';
      const creatorNameInit = (window.firebaseService?.userProfile?.displayName) || (window.firebaseService?.currentUser?.displayName) || (window.firebaseService?.currentUser?.email) || '';
      if (creatorNameInit) this.currentData.createdByName = creatorNameInit;
      this.currentData.reportName = '';
      this.currentData.photos = [];
      this.currentData.signatures = { engineerSigUrl: '', reviewerSigUrl: '' };
      this.currentData.meta.reportDocNo = newDocNo;
      this.currentData.meta.reportId = newReportId;
      this.currentData.meta.reportName = '';
      this.currentData.meta.edition = 'A';
      this.currentData.meta.reportDate = todayFormatted;
      const engineerName = (window.firebaseService?.userProfile?.displayName) || (window.firebaseService?.currentUser?.displayName) || '';
      this.currentData.meta.preparedBy = engineerName;
      this.currentData.meta.releasedBy = '';
      this.currentData.meta.equipmentNo = '';
      this.currentData.meta.status = 'Draft';

      if (!this.currentData.generalInfo) this.currentData.generalInfo = {};
      this.currentData.generalInfo.startDate = todayFormatted;
      this.currentData.generalInfo.endDate = todayFormatted;
      this.currentData.generalInfo.inspector = engineerName;
      this.currentData.generalInfo.inspectorName = engineerName;
      this.currentData.generalInfo.serviceEngineer = engineerName;
      this.currentData.generalInfo.reviewer = '';
      this.currentData.generalInfo.reportReviewer = '';

      this.currentReportId = newReportId;
      this._isHistoryEditSession = false;
      this._hasUnsavedEditorChanges = false;
      this._editGeneration++;
      clearTimeout(this.saveTimeout);
      if (!skipInitialCloudSave) {
        const res = await this.syncActiveReportToDB('Draft');
        const isAuth = !!(window.firebaseService && window.firebaseService.currentUser);
        this.setSaveStatus((isAuth && (!res || !res.cloudSynced)) ? 'not_saved' : 'saved');
      } else {
        this.setSaveStatus('not_saved');
      }

      this.saveDraftToLocalStorage(this.currentData, this.currentUser?.uid);
      this.renderWorkspace();
      this.renderPreview();
      this.updateSectionIndicators();
      this.switchSection('step-report-asset');
      if (!skipConfirm) {
        this.showToast(`✓ Clean service report created: ${newDocNo}`);
      }
      return newDocNo;
    }
    return null;
  }

  // ==========================================
  // GENERATE REPORT -> ASK NAME -> SAVE -> NEW BLANK REPORT WORKFLOW
  // ==========================================
  openGenerateReportModal() {
    this.syncFormToCurrentData();
    const modal = document.getElementById('generate-report-name-modal');
    const input = document.getElementById('generate-report-name-input');
    const errEl = document.getElementById('generate-report-name-error');
    const docNoEl = document.getElementById('gen-modal-doc-no');

    const docNo = this.currentData?.meta?.reportDocNo || 'TWT-10826';
    if (docNoEl) docNoEl.innerText = docNo;
    if (errEl) {
      errEl.style.display = 'none';
      errEl.innerText = '';
    }
    if (input) {
      input.value = (this.currentData?.meta?.reportName || this.currentData?.reportName || '').trim();
    }
    if (modal) {
      modal.classList.add('active');
      setTimeout(() => { if (input) input.focus(); }, 40);
    }
  }

  closeGenerateReportModal() {
    if (this._isSavingNamedReport) return;
    const modal = document.getElementById('generate-report-name-modal');
    if (modal) modal.classList.remove('active');
  }

  async confirmNamedReportSave(event = null) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (this._isSavingNamedReport) return;

    const input = document.getElementById('generate-report-name-input');
    const errEl = document.getElementById('generate-report-name-error');
    const saveBtn = document.getElementById('btn-generate-report-save');

    const rawName = input ? input.value : '';
    const reportName = rawName.trim();
    if (!reportName) {
      if (errEl) {
        errEl.innerText = 'Report Name is required. Please enter a valid report name.';
        errEl.style.display = 'block';
      }
      if (input) input.focus();
      return;
    }

    if (errEl) {
      errEl.style.display = 'none';
      errEl.innerText = '';
    }

    this._isSavingNamedReport = true;
    const origBtnHtml = saveBtn ? saveBtn.innerHTML : '';
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = `<span class="spinner-icon"></span> Saving...`;
    }

    try {
      this.syncFormToCurrentData();
      if (!this.currentData.meta) this.currentData.meta = {};
      this.currentData.meta.reportName = reportName;
      this.currentData.reportName = reportName;
      if (!this.currentReportId) {
        this.currentReportId = (typeof ReportIdManager !== 'undefined') ? ReportIdManager.generateInternalReportId() : `rep_${Date.now()}`;
      }

      const meta = this.currentData.meta;
      const turb = this.currentData.turbine || {};
      const gen = this.currentData.generalInfo || {};
      const sessionUid = this.currentUser?.uid || this.currentData.createdByUid || '';
      const ownerUid = this.currentData.createdByUid || sessionUid;
      const ownerName = this.currentData.createdByName || this.userProfile?.displayName || this.currentUser?.displayName || this.currentUser?.email || 'Engineer';

      // Preserve original ownership and metadata; keep photos in IndexedDB only
      this.currentData.createdByUid = ownerUid;
      this.currentData.createdByName = ownerName;
      await this._persistReportPhotosToLocalDB(this.currentData, this.currentReportId, ownerUid);

      const record = {
        id: this.currentReportId,
        reportId: this.currentReportId,
        documentNumber: meta.reportDocNo || 'TWT-10826',
        reportName: reportName,
        reportIdNumber: meta.reportId || this.currentReportId,
        edition: meta.edition || 'A',
        turbineNumber: turb.turbineNumber || '',
        turbineType: turb.turbineType || '',
        gearboxSerialNumber: meta.customerSerialNo || turb.padNumber || '',
        customerName: gen.customerName || '',
        siteName: gen.siteName || '',
        reportDate: meta.reportDate || '',
        status: meta.status || 'Draft',
        createdByUid: ownerUid,
        createdByName: ownerName,
        updatedByUid: sessionUid,
        updatedAt: new Date().toISOString(),
        reportData: this.currentData
      };

      const isAuth = !!(window.firebaseService && window.firebaseService.currentUser);
      if (isAuth) {
        if (!window.firebaseService.isOnline) {
          throw new Error('Offline — cannot save permanently to Cloud Firestore without a network connection.');
        }
        // Must await confirmed Firestore write before resetting workspace or claiming success
        await window.firebaseService.saveReportToCloud(record);
      }

      await ReportDB.saveReport(record);
      this.saveDraftToLocalStorage(this.currentData, sessionUid);
      this._hasUnsavedEditorChanges = false;
      this.setSaveStatus('saved');

      this._isSavingNamedReport = false;
      this.closeGenerateReportModal();
      this.showToast('Report Saved Successfully');

      // Open a fresh blank report with the next report number only AFTER confirmed Firestore save
      await this.createNewCleanReport({ skipConfirm: true, skipInitialCloudSave: true });
      await this.updateReportsCountBadge();
      if (this.currentSection === 'step-history') {
        await this.renderHistorySection();
      }
    } catch (err) {
      console.error('[GENERATE_REPORT_SAVE_ERROR]', err);
      this.setSaveStatus('error');
      if (errEl) {
        errEl.innerText = `Save failed: ${err?.message || 'Firestore write failed'}. Your report data is preserved — please retry.`;
        errEl.style.display = 'block';
      }
      this.showToast(`⚠️ Save failed: ${err?.message || 'Please retry'}`);
    } finally {
      this._isSavingNamedReport = false;
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = origBtnHtml || '✓ Save';
      }
    }
  }

  async handleJSONImport(files) {
    if (files && files[0]) {
      try {
        const data = await PDFExporter.importJSON(files[0]);
        if (!data || typeof data !== 'object') {
          throw new Error('Invalid or corrupted JSON file format.');
        }
        this.currentData = data;
        if (typeof PhotoManager !== 'undefined' && typeof PhotoManager.populateSamplePhotos === 'function') {
          PhotoManager.populateSamplePhotos(this.currentData);
        }
        this.currentReportId = (data.meta && data.meta.reportId) || `rep_${Date.now()}`;
        this._isHistoryEditSession = false;
        this._hasUnsavedEditorChanges = false;
        await this.syncActiveReportToDB(data.meta?.status || 'In Progress');
        this.saveDraftToLocalStorage(this.currentData, this.currentUser?.uid);
        this.renderWorkspace();
        this.renderPreview();
        this.switchSection('step-report-asset');
        this.showToast(`✓ Successfully imported report: ${data.meta?.reportDocNo || 'Custom'}`);
      } catch (err) {
        console.error('Import error:', err);
        alert(`Failed to import JSON: ${err.message}`);
      }
    }
  }

  // ==========================================
  // RELEASE WORKFLOW & PREVIEW MODALS
  // ==========================================
  openReleaseModal() {
    const meta = this.currentData.meta || {};
    const gen = this.currentData.generalInfo || {};
    const reportDate = meta.reportDate || this.getTodayDateFormatted();
    this.setElValue('modal-rel-date-calendar', this.formatDateToISO(reportDate));
    this.setElValue('modal-rel-prepared', meta.preparedBy || gen.inspector || gen.inspectorName || '');
    this.setElValue('modal-rel-released', meta.releasedBy || gen.reviewer || gen.reportReviewer || '');
    this.setElValue('modal-rel-equipment', meta.equipmentNo || '');
    this.setElValue('modal-rel-edition', meta.edition || 'A');

    const modal = document.getElementById('release-modal');
    if (modal) modal.classList.add('active');
  }

  closeReleaseModal() {
    const modal = document.getElementById('release-modal');
    if (modal) modal.classList.remove('active');
  }

  setModalTodayDate() {
    const todayISO = this.getTodayDateISO();
    this.setElValue('modal-rel-date-calendar', todayISO);
  }

  async confirmReleaseAndDownload() {
    this.syncFormToCurrentData();

    const calEl = document.getElementById('modal-rel-date-calendar');
    const dateVal = calEl ? this.formatDateToStandard(calEl.value) : this.getTodayDateFormatted();
    const prepVal = document.getElementById('modal-rel-prepared').value;
    const relVal = document.getElementById('modal-rel-released').value;
    const eqVal = document.getElementById('modal-rel-equipment').value;
    const edVal = document.getElementById('modal-rel-edition').value;

    if (!this.currentData.meta) this.currentData.meta = {};
    this.currentData.meta.reportDate = dateVal;
    this.currentData.meta.preparedBy = prepVal;
    this.currentData.meta.releasedBy = relVal;
    this.currentData.meta.equipmentNo = eqVal;
    this.currentData.meta.edition = edVal;
    this.currentData.meta.status = 'Released';

    // Sync other related sections
    if (!this.currentData.generalInfo) this.currentData.generalInfo = {};
    this.currentData.generalInfo.inspectorName = prepVal;
    this.currentData.generalInfo.serviceEngineer = prepVal;
    this.currentData.generalInfo.reportReviewer = relVal;

    await this.syncActiveReportToDB('Released');
    this._hasUnsavedEditorChanges = false;

    this.closeReleaseModal();
    this.renderWorkspace();
    this.renderPreview(true);
    this.showToast('✓ Metadata authorized. Generating high-resolution PDF...');

    setTimeout(() => {
      const filename = `${this.currentData.meta.reportDocNo || 'TWT-10826'}_${this.currentData.meta.edition || 'A'}.pdf`;
      PDFExporter.downloadPDF('report-preview-container', filename);
    }, 200);
  }

  // Live PDF Preview Modal
  async openReportModal() {
    this._viewingHistoryReportData = null;
    this.syncFormToCurrentData();
    this.modalCurrentPage = 1;
    this.isEditPreviewMode = false;
    const btn = document.getElementById('btn-toggle-edit-preview');
    if (btn) {
      btn.style.display = '';
      btn.innerHTML = '✏️ Edit Preview';
      btn.classList.remove('btn-editing-active', 'btn-success');
      btn.classList.add('btn-outline');
    }
    const modal = document.getElementById('report-modal');
    if (modal) modal.classList.add('active');
    const uid = this.currentData?.createdByUid || this.currentUser?.uid || '';
    await this.hydrateReportPhotosFromDB(this.currentData, this.currentReportId, uid);
    this.renderPreview(true);
  }

  closeReportModal() {
    if (this.isEditPreviewMode) {
      this.toggleEditPreviewMode();
    }
    this._viewingHistoryReportData = null;
    const editBtn = document.getElementById('btn-toggle-edit-preview');
    if (editBtn) editBtn.style.display = '';
    const modal = document.getElementById('report-modal');
    if (modal) modal.classList.remove('active');
    
    // Immediate memory release: clear preview container DOM
    const container = document.getElementById('report-preview-container');
    if (container) {
      container.innerHTML = '';
      container._previewEditBound = false;
    }
  }

  renderPreview(force = false, templateOverride = null) {
    const modal = document.getElementById('report-modal');
    const isModalVisible = modal && modal.classList.contains('active');
    if (!isModalVisible && !force) {
      return;
    }

    const container = document.getElementById('report-preview-container');
    if (!container) return;
    try {
      const tplId = templateOverride || this.activeReportTemplate || this.getSavedReportTemplate();
      container.innerHTML = ReportTemplate.renderFullReport(this.currentData, tplId);
      if (this.isEditPreviewMode) {
        container.classList.add('edit-preview-active');
        this.initPreviewInlineEditing();
      } else {
        container.classList.remove('edit-preview-active');
      }
      this.applyZoom();
      this.updateModalPageSelector();
    } catch (err) {
      console.error('Preview render error:', err);
    }
  }

  // ==========================================
  // LIVE PDF PREVIEW INLINE EDITING WORKSPACE
  // ==========================================

  toggleEditPreviewMode() {
    const meta = (this.currentData && this.currentData.meta) || {};
    if (meta.status === 'Released') {
      alert('This report is officially Released and locked.\nTo make edits, please create a new Revision or duplicate the report from Reports History.');
      return;
    }

    this.isEditPreviewMode = !this.isEditPreviewMode;
    const btn = document.getElementById('btn-toggle-edit-preview');
    const container = document.getElementById('report-preview-container');

    if (this.isEditPreviewMode) {
      if (btn) {
        btn.innerHTML = '✓ Done Editing';
        btn.classList.add('btn-editing-active', 'btn-success');
        btn.classList.remove('btn-outline');
      }
      if (container) {
        container.classList.add('edit-preview-active');
      }
      this.initPreviewInlineEditing();
      this.showToast('✏️ Edit Preview Active: Click any field, caption, or decision to edit directly.');
    } else {
      if (btn) {
        btn.innerHTML = '✏️ Edit Preview';
        btn.classList.remove('btn-editing-active', 'btn-success');
        btn.classList.add('btn-outline');
      }
      if (container) {
        container.classList.remove('edit-preview-active');
      }
      this.showToast('✓ Preview locked to Read-Only mode.');
      this.renderWorkspace();
    }
  }

  initPreviewInlineEditing() {
    const container = document.getElementById('report-preview-container');
    if (!container) return;

    if (container._previewEditBound) return;
    container._previewEditBound = true;

    // Click handler for decisions and editable fields
    container.addEventListener('click', (e) => {
      if (!this.isEditPreviewMode) return;

      // 1. Decision toggle / cycle
      const decWrap = e.target.closest('[data-edit-decision]');
      if (decWrap) {
        e.preventDefault();
        e.stopPropagation();
        this.previewCycleDecision(decWrap.dataset.editDecision, decWrap);
        return;
      }

      // 2. Editable text field focus
      const editEl = e.target.closest('.preview-editable');
      if (editEl && !editEl.isContentEditable) {
        editEl.contentEditable = 'true';
        editEl.focus();
        editEl.classList.add('is-editing');
      }
    });

    // Live typing input handler
    container.addEventListener('input', (e) => {
      if (!this.isEditPreviewMode) return;
      const editEl = e.target.closest('.preview-editable');
      if (!editEl) return;

      this.setPreviewSaveStatus('saving');
      clearTimeout(this.previewSaveTimeout);
      this.previewSaveTimeout = setTimeout(() => {
        this.commitPreviewEdit(editEl, false);
      }, 400);
    });

    // Focusout / blur handler
    container.addEventListener('focusout', (e) => {
      if (!this.isEditPreviewMode) return;
      const editEl = e.target.closest('.preview-editable');
      if (editEl) {
        editEl.classList.remove('is-editing');
        editEl.contentEditable = 'false';
        this.commitPreviewEdit(editEl, true);
      }
    });

    // Keydown handler (Enter commits single line, Esc cancels)
    container.addEventListener('keydown', (e) => {
      if (!this.isEditPreviewMode) return;
      const editEl = e.target.closest('.preview-editable');
      if (!editEl) return;

      if (e.key === 'Enter' && editEl.dataset.editType !== 'textarea') {
        e.preventDefault();
        editEl.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        editEl.blur();
      }
    });
  }

  commitPreviewEdit(el, syncDashboard = true) {
    if (!el) return;

    if (el.dataset.editPath) {
      const path = el.dataset.editPath;
      const newVal = el.innerText.trim();
      this.setObjectPath(this.currentData, path, newVal);

      if (syncDashboard) {
        // Two-way synchronization with workspace dashboard form fields
        const matched = document.querySelectorAll(`[data-path="${path}"]`);
        matched.forEach(input => {
          if (input.value !== newVal) input.value = newVal;
        });

        // Sync header widgets if relevant
        if (path === 'meta.reportDocNo') {
          const hdrDoc = document.getElementById('hdr-report-no');
          if (hdrDoc) hdrDoc.innerText = newVal;
          const revDoc = document.getElementById('rev-doc-no');
          if (revDoc) revDoc.innerText = newVal;
        }
        if (path === 'turbine.turbineNumber') {
          this.updateHeaderTurbineBadge(newVal);
        }
      }

      this.debouncedSaveAndRender(false);
      this.setPreviewSaveStatus('saved');
    } else if (el.dataset.editPhotoId) {
      const photoId = el.dataset.editPhotoId;
      const newCaption = el.innerText.trim();
      PhotoManager.updatePhotoCaption(this.currentData, photoId, newCaption);
      this.renderPhotoGrid();
      this.debouncedSaveAndRender(false);
      this.setPreviewSaveStatus('saved');
    }
  }

  previewCycleDecision(decisionPath, wrapEl) {
    const decisions = ['Acceptable', 'Caution', 'Not Acceptable', 'Monitor', 'Replace', 'Further Inspection Required'];
    const currentVal = wrapEl.dataset.currentVal || 'Acceptable';
    const curIdx = decisions.findIndex(d => d.toLowerCase() === currentVal.toLowerCase());
    const nextIdx = (curIdx + 1) % decisions.length;
    const nextVal = decisions[nextIdx];

    this.setObjectPath(this.currentData, decisionPath, nextVal);
    wrapEl.dataset.currentVal = nextVal;
    wrapEl.innerHTML = ReportTemplate.renderStatusBadge(nextVal);

    // Sync dashboard tables & indicators
    this.renderBearingsTable();
    this.renderGearsTable();
    this.renderAuxiliaryTables();
    this.updateSectionIndicators();
    this.debouncedSaveAndRender(false);
    this.setPreviewSaveStatus('saved');
    this.showToast(`Updated assessment to: ${nextVal}`);
  }

  async previewDeletePhoto(photoId) {
    if (!photoId) return;
    if (confirm('Remove this photo evidence from the report? This will automatically reflow the photo gallery.')) {
      PhotoManager.removePhotoById(this.currentData, photoId);
      await PhotoDB.deletePhoto(photoId);

      // Re-render preview (preserving edit mode)
      this.renderPreview();
      
      // Update dashboard components
      this.renderPhotoGrid();
      this.renderBearingsTable();
      this.renderGearsTable();
      this.renderAuxiliaryTables();
      this.renderSectionPhotos();
      this.updateSectionIndicators();
      this.debouncedSaveAndRender(false);
      this.setPreviewSaveStatus('saved');
      this.showToast('🗑️ Photo removed and gallery reflowed.');
    }
  }

  previewReplacePhoto(photoId) {
    this.activePreviewReplacePhotoId = photoId;
    const fileInput = document.getElementById('preview-photo-replace-input');
    if (fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  }

  async onPreviewPhotoFileSelected(inputEl) {
    if (!inputEl || !inputEl.files || !inputEl.files[0] || !this.activePreviewReplacePhotoId) return;
    const file = inputEl.files[0];
    try {
      this.setPreviewSaveStatus('saving');
      const base64Url = await PhotoManager.processImageFile(file, 1000, 750, 0.80);
      const timestamp = new Date().toLocaleString('en-GB');

      const updatedPhoto = PhotoManager.replacePhotoById(this.currentData, this.activePreviewReplacePhotoId, base64Url, timestamp);
      if (updatedPhoto) {
        this._photosDirty = true;
        const uid = this.currentUser?.uid || this.currentData?.createdByUid || '';
        await this._savePhotoToLocalDB(updatedPhoto, this.currentReportId, uid);
      }

      this.renderPreview(true);
      this.renderPhotoGrid();
      this.renderBearingsTable();
      this.renderGearsTable();
      this.renderAuxiliaryTables();
      this.renderSectionPhotos();
      this.debouncedSaveAndRender(false);
      this.setPreviewSaveStatus('saved');
      this.showToast('✓ Photo replaced successfully in preview.');
    } catch (err) {
      console.error('Photo replacement error:', err);
      this.showToast('Error processing replacement image.');
    }
    inputEl.value = '';
    this.activePreviewReplacePhotoId = null;
  }

  setPreviewSaveStatus(status) {
    const indicator = document.getElementById('preview-save-indicator');
    if (!indicator) return;
    if (status === 'not_saved' || status === 'no_changes' || status === 'idle') {
      indicator.className = 'autosave-indicator not-saved';
      indicator.innerHTML = '<span>○</span> Not Saved';
    } else if (status === 'unsaved') {
      indicator.className = 'autosave-indicator unsaved';
      indicator.innerHTML = '<span>●</span> Unsaved Changes';
    } else if (status === 'saving') {
      indicator.className = 'autosave-indicator saving';
      indicator.innerHTML = '<span>●</span> Saving...';
    } else if (status === 'error' || status === 'failed') {
      indicator.className = 'autosave-indicator error';
      indicator.innerHTML = '<span>!</span> Save Failed';
    } else {
      indicator.className = 'autosave-indicator saved';
      indicator.innerHTML = '<span>✓</span> All Changes Saved';
    }
  }

  updateModalPageSelector() {
    const pages = document.querySelectorAll('.report-page');
    this.modalTotalPages = pages.length || 5;
    const select = document.getElementById('modal-page-select');
    if (!select) return;

    let optionsHtml = '';
    pages.forEach((page, idx) => {
      const pageNum = idx + 1;
      const subBar = page.querySelector('.header-sub-bar');
      const title = subBar ? subBar.innerText.trim() : (pageNum === 1 ? 'Cover Page' : `Page ${pageNum}`);
      const label = `Page ${pageNum}: ${title}`;
      optionsHtml += `<option value="${pageNum}" ${this.modalCurrentPage === pageNum ? 'selected' : ''}>${label}</option>`;
    });
    select.innerHTML = optionsHtml;
  }

  scrollModalToPage(pageNum) {
    if (pageNum < 1 || pageNum > this.modalTotalPages) return;
    this.modalCurrentPage = pageNum;
    const pageEl = document.getElementById(`report-page-${pageNum}`);
    if (pageEl) {
      pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    const select = document.getElementById('modal-page-select');
    if (select) select.value = pageNum;
  }

  nextModalPage() {
    if (this.modalCurrentPage < this.modalTotalPages) {
      this.scrollModalToPage(this.modalCurrentPage + 1);
    }
  }

  prevModalPage() {
    if (this.modalCurrentPage > 1) {
      this.scrollModalToPage(this.modalCurrentPage - 1);
    }
  }

  zoomIn() {
    this.zoomLevel = Math.min(1.6, this.zoomLevel + 0.1);
    this.applyZoom();
  }

  zoomOut() {
    this.zoomLevel = Math.max(0.4, this.zoomLevel - 0.1);
    this.applyZoom();
  }

  zoomReset() {
    this.zoomLevel = 1.0;
    this.applyZoom();
  }

  applyZoom() {
    const container = document.getElementById('report-preview-container');
    const zoomText = document.getElementById('zoom-val-text');
    if (container) container.style.transform = `scale(${this.zoomLevel})`;
    if (zoomText) zoomText.innerText = `${Math.round(this.zoomLevel * 100)}%`;
  }

  showToast(message) {
    let toast = document.getElementById('app-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'app-toast';
      toast.className = 'toast-notification';
      document.body.appendChild(toast);
    }
    toast.innerHTML = message;
    toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 2800);
  }

  // ==========================================
  // ADMIN USER MANAGEMENT METHODS (PRODUCTION GRADE)
  // ==========================================
  async renderUsersSection() {
    const tableBody = document.getElementById('users-table-body');
    const countDisplay = document.getElementById('users-count-display');

    // 1. Shimmer Skeleton Loading State
    const skeletonPlaceholder = '<span class="skeleton-box" style="width: 36px; height: 26px;"></span>';
    const setElHtml = (id, html) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = html;
    };

    setElHtml('users-stat-total', skeletonPlaceholder);
    setElHtml('users-stat-active', skeletonPlaceholder);
    setElHtml('users-stat-inactive', skeletonPlaceholder);
    setElHtml('users-stat-admins', skeletonPlaceholder);
    setElHtml('users-badge-total-pill', 'Loading...');
    if (countDisplay) countDisplay.innerText = 'Loading users...';

    if (tableBody) {
      tableBody.innerHTML = Array(4).fill(0).map(() => `
        <tr>
          <td>
            <div class="user-cell-wrap">
              <div class="skeleton-box" style="width: 36px; height: 36px; border-radius: 50%;"></div>
              <div>
                <div class="skeleton-box" style="width: 130px; height: 14px; margin-bottom: 5px;"></div>
                <div class="skeleton-box" style="width: 80px; height: 10px;"></div>
              </div>
            </div>
          </td>
          <td><div class="skeleton-box" style="width: 170px; height: 14px;"></div></td>
          <td><div class="skeleton-box" style="width: 85px; height: 22px; border-radius: 6px;"></div></td>
          <td><div class="skeleton-box" style="width: 75px; height: 22px; border-radius: 12px;"></div></td>
          <td><div class="skeleton-box" style="width: 80px; height: 14px;"></div></td>
          <td style="text-align: right;"><div class="skeleton-box" style="width: 140px; height: 28px; border-radius: 6px;"></div></td>
        </tr>
      `).join('');
    }

    try {
      if (!window.firebaseService) {
        const svcErr = new Error('Firebase Service is not available.');
        svcErr.code = 'firestore-unavailable';
        throw svcErr;
      }
      this.allCloudUsers = await window.firebaseService.getAllUsersFromCloud();

      // Compute exact counts from canonical Firestore dataset
      const total = this.allCloudUsers.length;
      const active = this.allCloudUsers.filter(u => (u.status || 'active').toLowerCase() === 'active').length;
      const inactive = this.allCloudUsers.filter(u => (u.status || '').toLowerCase() === 'inactive').length;
      const admins = this.allCloudUsers.filter(u => (u.role || '').toLowerCase() === 'admin').length;

      const setElTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerText = val;
      };

      setElTxt('users-stat-total', total);
      setElTxt('users-stat-active', active);
      setElTxt('users-stat-inactive', inactive);
      setElTxt('users-stat-admins', admins);
      setElTxt('users-badge-total-pill', `${total} account${total === 1 ? '' : 's'}`);

      this.renderUsersTable();
      this.populateTeamDatalists();
    } catch (err) {
      console.error('[USER_RENDER_ERROR] Error fetching users from Firestore:', err);
      const code = String(err?.code || '').toLowerCase();
      const isPermErr = code.includes('permission-denied') || code.includes('unauthenticated') || code === 'auth-not-ready';
      const isNetErr = code.includes('unavailable') || code.includes('network') || code.includes('deadline-exceeded') || navigator.onLine === false;
      const errTitle = isPermErr
        ? 'Permission Denied Loading Users'
        : (isNetErr ? 'Network Error Loading Users' : 'Failed to Load User Accounts');
      const errDesc = isPermErr
        ? this._escapeHtml(err?.message || 'Missing or insufficient permissions to read the Firestore users collection.')
        : (isNetErr
            ? 'Unable to reach Cloud Firestore due to a network error or timeout. Please verify your internet connection and retry.'
            : this._escapeHtml(err?.message || 'Unable to read canonical user records from Cloud Firestore.'));

      const setElDash = (id) => {
        const el = document.getElementById(id);
        if (el) el.innerText = '—';
      };
      setElDash('users-stat-total');
      setElDash('users-stat-active');
      setElDash('users-stat-inactive');
      setElDash('users-stat-admins');
      setElDash('users-badge-total-pill');
      if (countDisplay) countDisplay.innerText = errTitle;

      if (tableBody) {
        tableBody.innerHTML = `
          <tr>
            <td colspan="6">
              <div class="user-error-state" data-error-kind="${isPermErr ? 'permission-denied' : (isNetErr ? 'network-error' : 'unknown-error')}">
                <div class="user-state-icon" style="color: #dc2626; background: #fee2e2;">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="12" y1="8" x2="12" y2="12"></line>
                    <line x1="12" y1="16" x2="12.01" y2="16"></line>
                  </svg>
                </div>
                <div class="user-state-title">${errTitle}</div>
                <div class="user-state-desc">${errDesc}</div>
                <button type="button" class="btn btn-outline" onclick="app.renderUsersSection()">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="23 4 23 10 17 10"></polyline>
                    <polyline points="1 20 1 14 7 14"></polyline>
                    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
                  </svg>
                  <span>Retry</span>
                </button>
              </div>
            </td>
          </tr>
        `;
      }
    }
  }

  populateTeamDatalists() {
    const engDatalist = document.getElementById('team-engineers-datalist');
    const revDatalist = document.getElementById('team-reviewers-datalist');
    const users = this.allCloudUsers || [];

    if (engDatalist) {
      engDatalist.innerHTML = users
        .map(u => `<option value="${u.fullName || u.displayName || u.email}">${u.role ? `[${u.role.toUpperCase()}] ` : ''}${u.email || ''}</option>`)
        .join('');
    }

    if (revDatalist) {
      const reviewers = users.filter(u => ['reviewer', 'admin'].includes((u.role || '').toLowerCase()));
      revDatalist.innerHTML = (reviewers.length ? reviewers : users)
        .map(u => `<option value="${u.fullName || u.displayName || u.email}">${u.role ? `[${u.role.toUpperCase()}] ` : ''}${u.email || ''}</option>`)
        .join('');
    }
  }

  handleUsersSearch(query) {
    this.usersSearchQuery = (query || '').trim().toLowerCase();
    const clearBtn = document.getElementById('users-search-clear');
    if (clearBtn) {
      clearBtn.style.display = this.usersSearchQuery ? 'inline-block' : 'none';
    }
    this.renderUsersTable();
  }

  clearUsersSearch() {
    const input = document.getElementById('users-search-input');
    const clearBtn = document.getElementById('users-search-clear');
    if (input) input.value = '';
    if (clearBtn) clearBtn.style.display = 'none';
    this.usersSearchQuery = '';
    this.renderUsersTable();
  }

  setUsersRoleFilter(role) {
    this.usersRoleFilter = (role || 'all').toLowerCase();
    this.renderUsersTable();
  }

  setUsersStatusFilter(status) {
    this.usersStatusFilter = (status || 'all').toLowerCase();
    this.renderUsersTable();
  }

  resetUsersFilters() {
    const searchInput = document.getElementById('users-search-input');
    const roleSelect = document.getElementById('users-role-filter');
    const statusSelect = document.getElementById('users-status-filter');
    const clearBtn = document.getElementById('users-search-clear');

    if (searchInput) searchInput.value = '';
    if (roleSelect) roleSelect.value = 'all';
    if (statusSelect) statusSelect.value = 'all';
    if (clearBtn) clearBtn.style.display = 'none';

    this.usersSearchQuery = '';
    this.usersRoleFilter = 'all';
    this.usersStatusFilter = 'all';
    this.renderUsersTable();
  }

  renderUsersTable() {
    const tableBody = document.getElementById('users-table-body');
    const countDisplay = document.getElementById('users-count-display');
    if (!tableBody) return;

    let filtered = [...(this.allCloudUsers || [])];

    // Filter by Role
    if (this.usersRoleFilter && this.usersRoleFilter !== 'all') {
      filtered = filtered.filter(u => (u.role || '').toLowerCase() === this.usersRoleFilter);
    }

    // Filter by Status
    if (this.usersStatusFilter && this.usersStatusFilter !== 'all') {
      filtered = filtered.filter(u => (u.status || '').toLowerCase() === this.usersStatusFilter);
    }

    // Filter by Search Query (Name, Email, Role, UID)
    if (this.usersSearchQuery) {
      const q = this.usersSearchQuery;
      filtered = filtered.filter(u => {
        const name = (u.fullName || u.displayName || '').toLowerCase();
        const email = (u.email || '').toLowerCase();
        const role = (u.role || '').toLowerCase();
        const uid = (u.uid || '').toLowerCase();
        return name.includes(q) || email.includes(q) || role.includes(q) || uid.includes(q);
      });
    }

    // Update Footer Count
    if (countDisplay) {
      const totalCount = this.allCloudUsers.length;
      if (filtered.length === totalCount) {
        countDisplay.innerText = `Showing all ${totalCount} authorized account${totalCount === 1 ? '' : 's'}`;
      } else {
        countDisplay.innerText = `Showing ${filtered.length} of ${totalCount} account${totalCount === 1 ? '' : 's'}`;
      }
    }

    // Empty State Handling
    if (filtered.length === 0) {
      if (this.allCloudUsers.length === 0) {
        tableBody.innerHTML = `
          <tr>
            <td colspan="6">
              <div class="user-empty-state">
                <div class="user-state-icon">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
                    <circle cx="9" cy="7" r="4"></circle>
                  </svg>
                </div>
                <div class="user-state-title">No Users Found</div>
                <div class="user-state-desc">Create your first user to start managing team access and report workflows.</div>
                <button type="button" class="btn btn-primary btn-mgmt-create" onclick="app.openCreateUserModal()">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                  <span>Create First User</span>
                </button>
              </div>
            </td>
          </tr>
        `;
      } else {
        tableBody.innerHTML = `
          <tr>
            <td colspan="6">
              <div class="user-empty-state">
                <div class="user-state-icon">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="11" cy="11" r="8"></circle>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                  </svg>
                </div>
                <div class="user-state-title">No Matching Users</div>
                <div class="user-state-desc">No authorized accounts matched your current search and filter criteria.</div>
                <button type="button" class="btn btn-outline" onclick="app.resetUsersFilters()">
                  <span>Reset Filters</span>
                </button>
              </div>
            </td>
          </tr>
        `;
      }
      return;
    }

    const currentUid = window.firebaseService?.currentUser?.uid;

    tableBody.innerHTML = filtered.map(user => {
      const role = (user.role || 'engineer').toLowerCase();
      const status = (user.status || 'active').toLowerCase();
      const isSelf = user.uid === currentUid;
      const initial = (user.fullName || user.displayName || user.email || 'U')[0].toUpperCase();
      
      const roleBadgeClass = role === 'admin' ? 'role-admin' : role === 'reviewer' ? 'role-reviewer' : 'role-engineer';
      const roleIconSvg = role === 'admin' 
        ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>`
        : role === 'reviewer'
        ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`
        : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path></svg>`;
      const roleLabel = role === 'admin' ? 'Administrator' : role === 'reviewer' ? 'Reviewer' : 'Engineer';
      
      const statusBadgeClass = status === 'active' ? 'status-active' : 'status-inactive';
      const statusDotClass = status === 'active' ? 'active' : 'inactive';
      const statusLabel = status === 'active' ? 'Active' : 'Inactive';

      let createdFormatted = '—';
      if (user.createdAt) {
        const dt = user.createdAt.toDate ? user.createdAt.toDate() : new Date(user.createdAt);
        if (!isNaN(dt.getTime())) {
          createdFormatted = dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
        }
      }

      return `
        <tr>
          <td>
            <div class="user-cell-wrap">
              <div class="user-avatar-circle ${roleBadgeClass}">${initial}</div>
              <div>
                <div class="user-name-title">
                  <span>${user.fullName || user.displayName || 'Team Member'}</span>
                  ${isSelf ? '<span class="user-you-badge">You</span>' : ''}
                </div>
                <div class="user-uid-sub">${user.uid ? user.uid.substring(0, 10) + '...' : ''}</div>
              </div>
            </div>
          </td>
          <td>
            <span class="user-email-text">${user.email || '—'}</span>
          </td>
          <td>
            <span class="user-role-badge ${roleBadgeClass}">
              ${roleIconSvg}
              <span>${roleLabel}</span>
            </span>
          </td>
          <td>
            <span class="user-status-pill ${statusBadgeClass}">
              <span class="status-dot ${statusDotClass}"></span>
              <span>${statusLabel}</span>
            </span>
          </td>
          <td>
            <span style="font-size: 0.79rem; color: #64748b; font-weight: 550;">${createdFormatted}</span>
          </td>
          <td style="text-align: right;">
            <div class="user-action-btn-group">
              ${!isSelf ? `
                <button type="button" class="user-btn-action ${status === 'active' ? 'btn-toggle-deactivate' : 'btn-toggle-activate'}" onclick="app.handleToggleUserStatus('${user.uid}', '${status}', '${user.email}')" title="${status === 'active' ? 'Deactivate account access' : 'Activate account access'}">
                  ${status === 'active' ? `
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line></svg>
                    <span>Deactivate</span>
                  ` : `
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    <span>Activate</span>
                  `}
                </button>
                <button type="button" class="user-btn-action" onclick="app.handleEditUserRole('${user.uid}', '${role}', '${user.email}')" title="Change system role">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                  <span>Role</span>
                </button>
                <button type="button" class="user-btn-action btn-user-delete" onclick="app.handleDeleteUser('${user.uid}', '${user.email}')" title="Remove user from database">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                  <span>Delete</span>
                </button>
              ` : `
                <span class="active-session-pill">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                  <span>Active Admin</span>
                </span>
              `}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  openCreateUserModal() {
    const modal = document.getElementById('create-user-modal');
    const form = document.getElementById('create-user-form');
    const errBox = document.getElementById('create-user-error-box');
    if (form) form.reset();
    if (errBox) {
      errBox.style.display = 'none';
      errBox.innerText = '';
    }
    if (modal) modal.classList.add('active');
  }

  closeCreateUserModal() {
    const modal = document.getElementById('create-user-modal');
    if (modal) modal.classList.remove('active');
  }

  async submitCreateUser(e) {
    if (e && e.preventDefault) e.preventDefault();

    const fullNameInput = document.getElementById('new-user-fullname');
    const emailInput = document.getElementById('new-user-email');
    const passInput = document.getElementById('new-user-password');
    const roleSelect = document.getElementById('new-user-role');
    const statusSelect = document.getElementById('new-user-status');
    const errBox = document.getElementById('create-user-error-box');
    const submitBtn = document.getElementById('btn-submit-create-user');

    const fullName = fullNameInput ? fullNameInput.value.trim() : '';
    const email = emailInput ? emailInput.value.trim() : '';
    const password = passInput ? passInput.value.trim() : '';
    const role = roleSelect ? roleSelect.value : 'engineer';
    const status = statusSelect ? statusSelect.value : 'active';

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!fullName) {
      if (errBox) {
        errBox.innerText = 'Please enter the user full name.';
        errBox.style.display = 'flex';
      }
      return;
    }
    if (!email || !emailRegex.test(email)) {
      if (errBox) {
        errBox.innerText = 'Please enter a valid email address (e.g. engineer@thendral.com).';
        errBox.style.display = 'flex';
      }
      return;
    }
    if (!password || password.length < 6) {
      if (errBox) {
        errBox.innerText = 'Password must be at least 6 characters long.';
        errBox.style.display = 'flex';
      }
      return;
    }

    if (errBox) {
      errBox.style.display = 'none';
      errBox.innerText = '';
    }
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `<span>⏳ Creating in Firebase Auth...</span>`;
    }

    try {
      await window.firebaseService.adminCreateUser({
        email,
        password,
        fullName,
        role,
        status
      });

      this.showToast(`✓ Created authenticated user: ${email} [${role.toUpperCase()}]`);
      this.closeCreateUserModal();
      await this.renderUsersSection();
    } catch (err) {
      console.error('[USER_CREATE_ERROR]', err);
      if (errBox) {
        errBox.innerText = err.message || 'Failed to create user account.';
        errBox.style.display = 'flex';
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `<span>+</span> <span>Create User Account</span>`;
      }
    }
  }

  async handleToggleUserStatus(uid, currentStatus, email) {
    const newStatus = currentStatus === 'active' ? 'inactive' : 'active';
    const promptMsg = currentStatus === 'active'
      ? `Deactivate account for ${email}? The user will be blocked from signing in.`
      : `Re-activate account for ${email}?`;

    if (!confirm(promptMsg)) return;

    try {
      await window.firebaseService.updateUserStatusInCloud(uid, newStatus);
      this.showToast(`✓ Account for ${email} marked ${newStatus.toUpperCase()}`);
      await this.renderUsersSection();
    } catch (err) {
      console.error('Error toggling status:', err);
      this.showToast(`⚠️ Error: ${err.message}`);
    }
  }

  async handleEditUserRole(uid, currentRole, email) {
    const choice = prompt(`Change system role for ${email}:\nEnter "engineer", "reviewer", or "admin":`, currentRole);
    if (!choice) return;

    const cleanRole = choice.trim().toLowerCase();
    if (!['engineer', 'reviewer', 'admin'].includes(cleanRole)) {
      alert('Invalid role. Must be "engineer", "reviewer", or "admin".');
      return;
    }

    try {
      await window.firebaseService.updateUserRoleInCloud(uid, cleanRole);
      this.showToast(`✓ Role for ${email} updated to ${cleanRole.toUpperCase()}`);
      await this.renderUsersSection();
    } catch (err) {
      console.error('Error updating role:', err);
      this.showToast(`⚠️ Error: ${err.message}`);
    }
  }

  handleDeleteUser(uid, email) {
    if (!uid) return;
    const targetUser = (this.allCloudUsers || []).find(u => u && (u.uid === uid || u.id === uid));
    this.pendingDeleteUser = {
      uid,
      email: email || targetUser?.email || '—',
      fullName: targetUser?.fullName || targetUser?.displayName || email || 'User',
      role: (targetUser?.role || 'engineer').toUpperCase()
    };

    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.innerText = val;
    };
    setTxt('del-user-modal-name', this.pendingDeleteUser.fullName);
    setTxt('del-user-modal-email', this.pendingDeleteUser.email);
    setTxt('del-user-modal-role', this.pendingDeleteUser.role);

    const errBox = document.getElementById('del-user-modal-error');
    if (errBox) {
      errBox.style.display = 'none';
      errBox.innerText = '';
    }

    const modal = document.getElementById('user-delete-confirm-modal');
    if (modal) modal.classList.add('active');
  }

  closeUserDeleteModal() {
    if (this._isDeletingUser) return;
    const modal = document.getElementById('user-delete-confirm-modal');
    if (modal) modal.classList.remove('active');
    const errBox = document.getElementById('del-user-modal-error');
    if (errBox) {
      errBox.style.display = 'none';
      errBox.innerText = '';
    }
    this.pendingDeleteUser = null;
  }

  async executeConfirmedDeleteUser() {
    const target = this.pendingDeleteUser;
    if (!target || !target.uid || this._isDeletingUser) return;

    this._isDeletingUser = true;
    const btn = document.getElementById('btn-user-del-confirm');
    const cancelBtn = document.getElementById('btn-user-del-cancel');
    const errBox = document.getElementById('del-user-modal-error');
    if (errBox) {
      errBox.style.display = 'none';
      errBox.innerText = '';
    }
    const origTxt = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = 'Deleting...';
    }
    if (cancelBtn) cancelBtn.disabled = true;

    try {
      await window.firebaseService.deleteUserFromCloud(target.uid);
      this._isDeletingUser = false;
      this.closeUserDeleteModal();
      this.showToast(`✓ Removed user profile for ${target.email}`);
      await this.renderUsersSection();
    } catch (err) {
      console.error('Error deleting user:', err);
      const errMsg = err?.message || 'Permission denied or network error';
      if (errBox) {
        errBox.innerText = `Delete failed: ${errMsg}. User record was not removed.`;
        errBox.style.display = 'block';
      }
      this.showToast(`⚠️ Error: ${errMsg}`);
    } finally {
      this._isDeletingUser = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origTxt;
      }
      if (cancelBtn) cancelBtn.disabled = false;
    }
  }

  // ==========================================
  // SETTINGS: PDF REPORT TEMPLATE PREFERENCES
  // ==========================================
  getSavedReportTemplate() {
    const validIds = (typeof ReportTemplate !== 'undefined' && Array.isArray(ReportTemplate.TEMPLATES))
      ? ReportTemplate.TEMPLATES.map(t => t.id)
      : ['classic', 'midnight-copper', 'ocean-teal', 'indigo-sky'];
    try {
      if (typeof localStorage !== 'undefined') {
        const uid = this.currentUser?.uid || window.firebaseService?.currentUser?.uid || '';
        const scoped = uid ? localStorage.getItem(`thendral_pdf_template_${uid}`) : null;
        const stored = scoped || localStorage.getItem('thendral_pdf_template');
        if (stored && validIds.includes(stored)) {
          return stored;
        }
      }
    } catch (e) {}
    return 'classic';
  }

  restoreReportTemplateSetting() {
    const saved = this.getSavedReportTemplate();
    this.activeReportTemplate = saved;
    this.pendingReportTemplate = saved;
    if (this.currentSection === 'step-settings') {
      this.renderSettingsSection();
    }
  }

  renderSettingsSection() {
    const grid = document.getElementById('settings-template-grid');
    const statusBadge = document.getElementById('settings-template-status');
    const saveBtn = document.getElementById('btn-save-report-template');
    if (!grid || typeof ReportTemplate === 'undefined') return;

    const savedId = this.activeReportTemplate || this.getSavedReportTemplate();
    const selectedId = this.pendingReportTemplate || savedId;
    const templates = ReportTemplate.TEMPLATES || [];
    const savedObj = templates.find(t => t.id === savedId) || templates[0];
    const hasUnsaved = selectedId !== savedId;

    if (statusBadge) {
      statusBadge.className = hasUnsaved ? 'settings-template-status is-unsaved' : 'settings-template-status';
      statusBadge.textContent = hasUnsaved
        ? `Pending Save (Active: ${savedObj.name})`
        : `Active: ${savedObj.name}`;
    }

    if (saveBtn) {
      saveBtn.textContent = hasUnsaved ? '💾 Save Template' : '✓ Saved';
    }

    grid.innerHTML = templates.map(tpl => {
      const isSelected = tpl.id === selectedId;
      const isSaved = tpl.id === savedId;
      return `
        <div class="template-option-card ${isSelected ? 'is-selected' : ''}" onclick="app.selectReportTemplate('${tpl.id}')" role="button" tabindex="0">
          <div class="template-card-badges">
            <span class="template-concept-tag">${tpl.badge}</span>
            ${isSaved ? '<span class="template-active-pill">✓ Active</span>' : (isSelected ? '<span class="template-active-pill" style="background:#fffbeb;color:#b45309;border-color:#fde68a;">Selected</span>' : '')}
          </div>
          <div class="template-mini-mockup mock-${tpl.id}">
            <div class="tpl-mock-hdr">
              <span>THENDRAL</span>
              <span>A4</span>
            </div>
            <div class="tpl-mock-hero">SERVICE REPORT</div>
            <div class="tpl-mock-rows">
              <span class="lbl"></span><span></span>
              <span class="lbl"></span><span></span>
              <span class="lbl"></span><span></span>
            </div>
            <div class="tpl-mock-foot"></div>
          </div>
          <div class="template-swatches">
            ${tpl.swatches.map(hex => `<span class="template-swatch-dot" style="background:${hex};" title="${hex}"></span>`).join('')}
          </div>
          <div class="template-option-title">${tpl.name}</div>
          <div class="template-option-desc">${tpl.description}</div>
          <div class="template-option-actions">
            <button type="button" class="btn ${isSelected ? 'btn-primary' : 'btn-outline'} btn-sm" style="flex:1;" onclick="event.stopPropagation(); app.selectReportTemplate('${tpl.id}')">
              ${isSelected ? '✓ Selected' : 'Select'}
            </button>
            <button type="button" class="btn btn-outline btn-sm" onclick="event.stopPropagation(); app.previewReportTemplate('${tpl.id}')">
              👁️ Preview
            </button>
          </div>
        </div>
      `;
    }).join('');

    this.renderSettingsTemplatePreview(selectedId);
  }

  selectReportTemplate(templateId) {
    this.pendingReportTemplate = templateId;
    this.renderSettingsSection();
  }

  previewReportTemplate(templateId) {
    this.pendingReportTemplate = templateId;
    this.renderSettingsSection();
    const previewEl = document.getElementById('settings-template-live-preview');
    if (previewEl) {
      previewEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  renderSettingsTemplatePreview(templateId) {
    const container = document.getElementById('settings-template-live-preview');
    const subEl = document.getElementById('settings-preview-subtitle');
    if (!container || typeof ReportTemplate === 'undefined') return;

    const templates = ReportTemplate.TEMPLATES || [];
    const tplObj = templates.find(t => t.id === templateId) || templates[0];
    if (subEl) {
      subEl.textContent = `Previewing "${tplObj.name}" (${tplObj.badge}) using ${this.currentData ? 'your active report data' : 'sample report data'}`;
    }

    const previewData = this.currentData || (typeof SAMPLE_REPORTS !== 'undefined' ? SAMPLE_REPORTS.standard_gearbox_report || SAMPLE_REPORTS.clean_blank_report : null);
    if (!previewData) return;

    const fullHtml = ReportTemplate.renderFullReport(previewData, templateId);
    // Show first 2 pages (Cover + Technical Info) cleanly in the Settings live preview pane
    const tempWrap = document.createElement('div');
    tempWrap.innerHTML = fullHtml;
    const pages = Array.from(tempWrap.querySelectorAll('.report-page')).slice(0, 2);
    container.innerHTML = pages.map(p => p.outerHTML).join('');
  }

  openTemplateFullPreview(templateId = null) {
    const tplId = templateId || this.pendingReportTemplate || this.activeReportTemplate || 'classic';
    if (this.currentData) {
      this.syncFormToCurrentData();
    }
    const modal = document.getElementById('report-modal');
    if (modal) modal.classList.add('active');
    if (this.currentData) {
      this.renderPreview(true, tplId);
    } else if (typeof SAMPLE_REPORTS !== 'undefined') {
      const container = document.getElementById('report-preview-container');
      const previewData = SAMPLE_REPORTS.standard_gearbox_report || SAMPLE_REPORTS.clean_blank_report;
      if (container && previewData) {
        container.innerHTML = ReportTemplate.renderFullReport(previewData, tplId);
        this.applyZoom();
        this.updateModalPageSelector();
      }
    }
  }

  saveReportTemplateSetting() {
    const chosenId = this.pendingReportTemplate || this.activeReportTemplate || 'classic';
    const templates = (typeof ReportTemplate !== 'undefined' && ReportTemplate.TEMPLATES) || [];
    const chosenObj = templates.find(t => t.id === chosenId);
    if (!chosenObj) return;

    this.activeReportTemplate = chosenId;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('thendral_pdf_template', chosenId);
        const uid = this.currentUser?.uid || window.firebaseService?.currentUser?.uid || '';
        if (uid) {
          localStorage.setItem(`thendral_pdf_template_${uid}`, chosenId);
        }
      }
    } catch (e) {
      console.warn('Could not save report template preference:', e);
    }

    this.renderSettingsSection();
    this.renderPreview();
    this.showToast(`✓ Report template "${chosenObj.name}" saved.`);
  }
}

// Global App Instance
let app;
const App = DashboardApp;
if (typeof window !== 'undefined') {
  window.DashboardApp = DashboardApp;
  window.App = DashboardApp;
  window.addEventListener('DOMContentLoaded', () => {
    app = new DashboardApp();
    window.app = app;
  });
}
if (typeof module !== 'undefined') {
  module.exports = { DashboardApp, App: DashboardApp };
}
