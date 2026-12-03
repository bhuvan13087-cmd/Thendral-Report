/**
 * Thendral Wind Turbine Service Report Suite - Firebase Cloud Service Layer
 * Services:
 * - Firebase Authentication (Email/Password & Session Management)
 * - Cloud Firestore Database (Multi-Report Cloud Persistence & Multi-Tenant Isolation)
 * - Firebase Cloud Storage (Optimized Photo & Signature Storage)
 * - Offline-First Hybrid Sync (Firestore + IndexedDB fallback)
 */

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyDtqtuDIBvqU57PSeg62fjBZKIvJdVzjaw",
  authDomain: "tnfl2-439c583f.firebaseapp.com",
  projectId: "tnfl2-439c583f",
  storageBucket: "tnfl2-439c583f.firebasestorage.app",
  messagingSenderId: "932017204911",
  appId: "1:932017204911:web:f9f7e694dd490665b3ae5a"
};

class FirebaseService {
  constructor() {
    this.app = null;
    this.auth = null;
    this.db = null;
    this.storage = null;
    this.currentUser = null;
    this.userProfile = null;
    this.isInitialized = false;
    this.isOnline = navigator.onLine;
    this.authListeners = [];
    this.isAuthResolved = false;
    this._resolveAuth = null;
    this.authResolvedPromise = new Promise((resolve) => {
      this._resolveAuth = resolve;
    });

    this.init();
  }

  _withTimeout(promise, ms, label = 'Operation') {
    let timerId = null;
    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
      }, ms);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
      if (timerId) clearTimeout(timerId);
    });
  }

  init() {
    try {
      if (typeof firebase !== 'undefined' && !this.isInitialized) {
        if (!firebase.apps.length) {
          this.app = firebase.initializeApp(FIREBASE_CONFIG);
        } else {
          this.app = firebase.app();
        }

        this.auth = firebase.auth();
        this.db = firebase.firestore();
        this.storage = null;

        // Enforce persistent browser session (IndexedDB / LocalStorage)
        try {
          if (this.auth && firebase.auth.Auth && firebase.auth.Auth.Persistence) {
            this.auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch((err) => {
              console.warn('[AUTH_WARN] Could not set explicit LOCAL persistence:', err);
            });
          }
        } catch (persErr) {
          console.warn('[AUTH_WARN] Auth persistence init warning:', persErr);
        }

        // Enable offline persistence for Firestore if available
        try {
          this.db.enablePersistence({ synchronizeTabs: true }).catch((err) => {
            if (err.code === 'failed-precondition') {
              console.warn('Firestore persistence failed: Multiple tabs open');
            } else if (err.code === 'unimplemented') {
              console.warn('Firestore persistence not supported by browser');
            }
          });
        } catch (e) {
          // Persistence setup catch
        }

        this.setupAuthStateListener();
        this.setupNetworkListeners();
        this.isInitialized = true;
        console.log('✓ Firebase Service initialized successfully with project:', FIREBASE_CONFIG.projectId);
      }
    } catch (err) {
      console.warn('Firebase initialization warning:', err);
    }
  }

  setupNetworkListeners() {
    window.addEventListener('online', () => {
      this.isOnline = true;
      if (window.app && typeof window.app.updateCloudSyncBadge === 'function') {
        window.app.updateCloudSyncBadge('online');
      }
    });
    window.addEventListener('offline', () => {
      this.isOnline = false;
      if (window.app && typeof window.app.updateCloudSyncBadge === 'function') {
        window.app.updateCloudSyncBadge('offline');
      }
    });
  }

  // ==========================================
  // AUTHENTICATION & USER PROFILE
  // ==========================================
  setupAuthStateListener() {
    if (!this.auth) return;
    this.auth.onAuthStateChanged(async (user) => {
      this.currentUser = user;
      if (user) {
        console.log(`[AUTH_04_AUTH_CURRENT_USER] onAuthStateChanged user detected: ${user.uid} (${user.email})`);
        
        // Immediate synchronous profile construction to prevent UI render blocking
        const cachedProfile = this.getCachedProfile(user.uid);
        this.userProfile = cachedProfile || {
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Engineer'),
          role: (user.email && user.email.toLowerCase().includes('reviewer'))
            ? 'reviewer'
            : (user.email && user.email.toLowerCase().includes('admin') ? 'admin' : 'engineer'),
          organization: 'Thendral Wind Tech LLP Dindigul'
        };

        try {
          localStorage.setItem('thendral_has_session', 'true');
        } catch (e) {}

        this.isAuthResolved = true;
        if (this._resolveAuth) {
          this._resolveAuth({ user: this.currentUser, profile: this.userProfile });
        }

        // Notify listeners immediately (0ms latency!)
        this.authListeners.forEach((callback) => {
          try {
            callback(this.currentUser, this.userProfile);
          } catch (e) {
            console.error('[AUTH_ERROR] Error in auth listener callback:', e);
          }
        });

        // Background synchronization with Firestore profile
        this.fetchOrCreateUserProfile(user).then((fullProfile) => {
          if (fullProfile) {
            this.userProfile = fullProfile;
            this.cacheProfile(user.uid, fullProfile);
            this.authListeners.forEach((callback) => {
              try {
                callback(this.currentUser, this.userProfile);
              } catch (e) {}
            });
          }
        }).catch((err) => {
          console.warn('[AUTH_WARN] Background profile fetch:', err);
        });

      } else {
        this.currentUser = null;
        this.userProfile = null;
        this.isAuthResolved = true;
        try {
          localStorage.removeItem('thendral_has_session');
          localStorage.removeItem('thendral_cached_role');
        } catch (e) {}

        if (this._resolveAuth) {
          this._resolveAuth({ user: null, profile: null });
        }

        this.authListeners.forEach((callback) => {
          try {
            callback(null, null);
          } catch (e) {
            console.error('[AUTH_ERROR] Error in auth listener callback:', e);
          }
        });
      }
    });
  }

  getCachedProfile(uid) {
    try {
      const raw = localStorage.getItem(`thendral_user_profile_${uid}`);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  cacheProfile(uid, profile) {
    try {
      localStorage.setItem(`thendral_user_profile_${uid}`, JSON.stringify(profile));
    } catch (e) {}
  }

  onAuthStateChanged(callback) {
    if (typeof callback === 'function') {
      this.authListeners.push(callback);
      // ONLY invoke callback immediately if Firebase has ALREADY resolved the auth state
      if (this.isAuthResolved) {
        callback(this.currentUser, this.userProfile);
      }
    }
  }

  async waitForAuth() {
    if (this.isAuthResolved) {
      return { user: this.currentUser, profile: this.userProfile };
    }
    return this.authResolvedPromise;
  }

  async signIn(email, password) {
    if (!this.auth) throw new Error('Firebase Auth is not initialized');
    console.log(`[AUTH_02_FIREBASE_AUTH_START] Calling signInWithEmailAndPassword for: ${email}`);
    
    const cred = await this.auth.signInWithEmailAndPassword(email.trim(), password);
    console.log(`[AUTH_03_FIREBASE_AUTH_SUCCESS] Firebase Auth successfully authenticated user`);
    console.log(`[AUTH_04_AUTH_CURRENT_USER] currentUser: ${cred.user?.email}`);
    console.log(`[AUTH_05_UID_RESOLVED] UID: ${cred.user?.uid}`);

    this.currentUser = cred.user;
    this.userProfile = await this.fetchOrCreateUserProfile(cred.user);
    return { user: this.currentUser, profile: this.userProfile };
  }

  async signUp(email, password, displayName = '', role = 'engineer') {
    if (!this.auth) throw new Error('Firebase Auth is not initialized');
    const cred = await this.auth.createUserWithEmailAndPassword(email.trim(), password);
    if (displayName && cred.user.updateProfile) {
      await cred.user.updateProfile({ displayName: displayName.trim() });
    }
    this.currentUser = cred.user;
    this.userProfile = await this.fetchOrCreateUserProfile(cred.user, {
      displayName: displayName.trim() || email.split('@')[0],
      role: role || 'engineer'
    });
    return { user: this.currentUser, profile: this.userProfile };
  }

  async signOut() {
    if (!this.auth) return;
    console.log('[AUTH_SIGNOUT] Signing out of Firebase Auth...');
    try {
      localStorage.removeItem('thendral_has_session');
      localStorage.removeItem('thendral_cached_role');
      if (this.currentUser) {
        localStorage.removeItem(`thendral_user_profile_${this.currentUser.uid}`);
      }
    } catch (e) {}
    await this.auth.signOut();
    this.currentUser = null;
    this.userProfile = null;
  }

  async fetchOrCreateUserProfile(user, initialData = {}) {
    if (!user) return null;
    console.log(`[AUTH_06_FIRESTORE_USER_READ_START] Reading users/${user.uid} from Firestore...`);

    const now = new Date().toISOString();
    const cachedProfile = this.getCachedProfile(user.uid);
    const inferredRole = initialData.role || (user.email && user.email.toLowerCase().includes('reviewer') ? 'reviewer' : 'engineer');
    const safeFallbackProfile = cachedProfile || {
      uid: user.uid,
      email: user.email || '',
      displayName: initialData.displayName || user.displayName || (user.email ? user.email.split('@')[0] : 'Engineer'),
      role: inferredRole,
      status: 'active',
      organization: 'Thendral Wind Tech LLP Dindigul',
      createdAt: now,
      lastLoginAt: now
    };

    if (!this.db) {
      console.warn('[AUTH_WARN] Firestore not initialized, returning safe cached/memory profile');
      return safeFallbackProfile;
    }

    try {
      const userRef = this.db.collection('users').doc(user.uid);

      // Distinguish read errors/timeouts cleanly from genuinely non-existent documents
      const snap = await this._withTimeout(userRef.get(), 8000, 'Firestore user profile read');

      const serverTs = (typeof firebase !== 'undefined' && firebase.firestore?.FieldValue?.serverTimestamp)
        ? firebase.firestore.FieldValue.serverTimestamp()
        : now;

      if (snap && snap.exists) {
        const data = snap.data() || {};
        const normalizedRole = String(data.role || 'engineer').trim().toLowerCase();
        console.log(`[AUTH_07_FIRESTORE_USER_READ_SUCCESS] Found existing profile for users/${user.uid}:`, data);
        console.log(`[AUTH_08_ROLE_RESOLVED] Role from Firestore: ${normalizedRole}`);

        // Update lastLoginAt asynchronously without blocking
        userRef.update({ lastLoginAt: serverTs }).catch(updateErr => {
          console.warn('[AUTH_WARN] Background lastLoginAt update skipped:', updateErr.message);
        });

        const resolved = { ...data, uid: data.uid || user.uid, role: normalizedRole, lastLoginAt: now, status: data.status || 'active' };
        this.cacheProfile(user.uid, resolved);
        return resolved;
      } else {
        // Missing Firestore users/{uid} document: self-create only allowed least-privilege 'engineer' role under firestore.rules
        const selfCreateRole = initialData.role || (user.email && user.email.toLowerCase().includes('reviewer') ? 'reviewer' : 'engineer');
        const newProfile = {
          uid: user.uid,
          email: user.email || '',
          displayName: initialData.displayName || user.displayName || (user.email ? user.email.split('@')[0] : 'Engineer'),
          role: selfCreateRole === 'admin' ? 'engineer' : selfCreateRole,
          status: 'active',
          organization: initialData.organization || 'Thendral Wind Tech LLP Dindigul',
          createdAt: serverTs,
          lastLoginAt: serverTs
        };

        console.log(`[AUTH_07_FIRESTORE_USER_MISSING] No Firestore document users/${user.uid}; attempting safe profile creation with role: ${newProfile.role}`);
        try {
          await userRef.set(newProfile);
          console.log(`✓ Synchronized new profile in Firestore: users/${user.uid}`);
        } catch (setErr) {
          console.warn('[AUTH_WARN] Could not write new profile to Firestore:', setErr.message);
        }

        return {
          ...newProfile,
          createdAt: now,
          lastLoginAt: now
        };
      }
    } catch (err) {
      console.warn('[AUTH_ERROR] Error fetching user profile from Firestore:', err);
      return safeFallbackProfile;
    }
  }

  // ==========================================
  // ADMIN USER MANAGEMENT
  // ==========================================
  async adminCreateUser({ email, password, fullName, role = 'engineer', status = 'active' }) {
    if (!this.auth || !this.db) {
      throw new Error('Firebase services are not initialized.');
    }
    const currentRole = (this.userProfile?.role || window.app?.userProfile?.role || '').toLowerCase();
    if (currentRole !== 'admin') {
      throw new Error('Unauthorized: Only administrators have permission to create team users.');
    }

    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanPassword = (password || '').trim();
    const cleanName = (fullName || '').trim() || cleanEmail.split('@')[0];
    const cleanRole = (role || 'engineer').toLowerCase();
    const cleanStatus = (status || 'active').toLowerCase();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Please enter a valid email address.');
    }
    if (!cleanPassword || cleanPassword.length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }
    const validRoles = ['admin', 'engineer', 'reviewer'];
    if (!validRoles.includes(cleanRole)) {
      throw new Error('Invalid role specified. Must be admin, engineer, or reviewer.');
    }

    console.log(`[USER_CREATE_START] Admin initiating real Firebase user creation for: ${cleanEmail}`);

    // Create Firebase Auth user via secondary app instance to preserve current admin login session
    const tempAppName = 'ThendralUserCreator_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    let tempApp = null;
    let newUid = null;

    try {
      tempApp = firebase.initializeApp(FIREBASE_CONFIG, tempAppName);
      const tempAuth = tempApp.auth();

      const userCred = await tempAuth.createUserWithEmailAndPassword(cleanEmail, cleanPassword);
      newUid = userCred.user.uid;
      console.log(`[USER_AUTH_CREATED] Created Firebase Auth user with UID: ${newUid}`);

      if (cleanName && userCred.user.updateProfile) {
        await userCred.user.updateProfile({ displayName: cleanName });
      }

      await tempAuth.signOut();
      await tempApp.delete();
      tempApp = null;
    } catch (authErr) {
      if (tempApp) {
        try { await tempApp.delete(); } catch(e) {}
      }
      console.error('[USER_AUTH_ERROR] Error creating Firebase Auth user:', authErr);
      if (authErr.code === 'auth/email-already-in-use') {
        throw new Error(`The email address "${cleanEmail}" is already registered in Firebase Authentication.`);
      } else if (authErr.code === 'auth/invalid-email') {
        throw new Error('The email address format is invalid.');
      } else if (authErr.code === 'auth/weak-password') {
        throw new Error('The password is too weak. Please use at least 6 characters.');
      }
      throw new Error(authErr.message || 'Failed to create Firebase Authentication user.');
    }

    // Now write the Firestore document in users/{newUid}
    try {
      const now = new Date().toISOString();
      const serverTs = (typeof firebase !== 'undefined' && firebase.firestore?.FieldValue?.serverTimestamp)
        ? firebase.firestore.FieldValue.serverTimestamp()
        : now;

      const userDoc = {
        uid: newUid,
        email: cleanEmail,
        displayName: cleanName,
        fullName: cleanName,
        role: cleanRole,
        status: cleanStatus,
        organization: 'Thendral Wind Tech LLP Dindigul',
        createdAt: serverTs,
        updatedAt: serverTs,
        createdBy: this.currentUser ? this.currentUser.uid : 'admin_initial',
        createdByEmail: this.currentUser ? (this.currentUser.email || '') : 'admin@thendral.com'
      };

      await this.db.collection('users').doc(newUid).set(userDoc);
      console.log(`[USER_FIRESTORE_SUCCESS] Created Firestore document users/${newUid}`);
      
      return {
        ...userDoc,
        createdAt: now,
        updatedAt: now
      };
    } catch (fsErr) {
      console.error('[USER_FIRESTORE_ERROR] Error creating Firestore user document:', fsErr);
      throw new Error(`User authentication account created (${newUid}), but Firestore profile creation failed: ${fsErr.message}`);
    }
  }

  async getAllUsersFromCloud() {
    if (this.auth && !this.isAuthResolved) {
      await this.waitForAuth();
    }
    if (!this.db) {
      const err = new Error('Cloud Firestore is not initialized.');
      err.code = 'firestore-unavailable';
      throw err;
    }
    if (!this.currentUser || !this.auth?.currentUser) {
      const err = new Error('Authentication session is not ready. Please sign in and retry.');
      err.code = 'auth-not-ready';
      throw err;
    }

    // Prefer verified server Admin SDK endpoint when configured, else read canonical Firestore users collection directly
    if (this.isAdminUser() && typeof fetch === 'function' && this.auth?.currentUser) {
      try {
        const token = await this.auth.currentUser.getIdToken();
        const resp = await this._withTimeout(fetch('/api/admin/users', {
          headers: { 'Authorization': `Bearer ${token}` }
        }), 8000, 'Admin users fetch');
        const ctype = resp.headers?.get('content-type') || '';
        if (resp.ok && ctype.includes('application/json')) {
          const payload = await resp.json();
          if (Array.isArray(payload.users)) {
            return payload.users;
          }
        }
        if (resp.status === 401 || resp.status === 403) {
          const errBody = await resp.json().catch(() => ({}));
          const authErr = new Error(errBody.error || 'Admin authorization denied');
          authErr.code = 'permission-denied';
          throw authErr;
        }
      } catch (apiErr) {
        if (apiErr?.code === 'permission-denied') throw apiErr;
      }
    }

    try {
      console.log('[USER_FETCH_START] Fetching all user profiles from canonical Firestore collection users...');
      let snapshot = await this._withTimeout(
        this.db.collection('users').get(),
        10000,
        'Firestore users fetch'
      );

      // Avoid stale empty offline persistence cache hiding newly created/existing cloud users when online
      if (this.isOnline && snapshot && snapshot.metadata?.fromCache && snapshot.empty) {
        snapshot = await this._withTimeout(
          this.db.collection('users').get({ source: 'server' }),
          10000,
          'Firestore server users fetch'
        );
      }

      const users = [];
      snapshot.forEach(doc => {
        const data = doc.data() || {};
        users.push({
          id: doc.id,
          uid: data.uid || doc.id,
          ...data
        });
      });

      // Sort by createdAt desc
      users.sort((a, b) => {
        const tA = (a.createdAt?.toDate ? a.createdAt.toDate() : new Date(a.createdAt || 0)).getTime();
        const tB = (b.createdAt?.toDate ? b.createdAt.toDate() : new Date(b.createdAt || 0)).getTime();
        return tB - tA;
      });

      console.log(`[USER_FETCH_SUCCESS] Fetched ${users.length} users from Firestore.`);
      return users;
    } catch (err) {
      const code = String(err?.code || '').toLowerCase();
      console.warn('[USER_FETCH_WARN] Error fetching users from Firestore:', code || err?.message);

      let detailMessage = err?.message || 'Unable to load users from Firestore.';
      if (code.includes('permission-denied')) {
        try {
          const uid = this.auth.currentUser.uid;
          const ownSnap = await this.db.collection('users').doc(uid).get({ source: 'server' }).catch(() => this.db.collection('users').doc(uid).get());
          if (!ownSnap || !ownSnap.exists) {
            detailMessage = `Missing Firestore profile document users/${uid} for signed-in account (${this.auth.currentUser.email || uid}). Create document users/${uid} with role "admin" in Firestore Console.`;
          } else {
            const docData = ownSnap.data() || {};
            const actualRole = String(docData.role || '(missing)');
            if (actualRole.trim().toLowerCase() !== 'admin') {
              detailMessage = `Firestore document users/${uid} currently has role "${actualRole}" instead of "admin". Update role to "admin" in Firestore Console.`;
            } else {
              detailMessage = `Firestore document users/${uid} has role "${actualRole}", so live Firestore Security Rules on project ${FIREBASE_CONFIG.projectId} are outdated or rejecting collection listing on /users. Deploy firestore.rules to Firebase.`;
            }
          }
        } catch (diagErr) {}
      }

      const wrapped = new Error(detailMessage);
      wrapped.code = code || (navigator.onLine === false || !this.isOnline ? 'unavailable' : 'firestore-error');
      throw wrapped;
    }
  }

  async updateUserStatusInCloud(uid, newStatus) {
    if (!this.db || !this.currentUser) throw new Error('Not authenticated');
    const role = (this.userProfile?.role || window.app?.userProfile?.role || '').toLowerCase();
    if (role !== 'admin') throw new Error('Unauthorized: Admin access required');

    const cleanStatus = (newStatus || 'active').toLowerCase();
    const serverTs = (typeof firebase !== 'undefined' && firebase.firestore?.FieldValue?.serverTimestamp)
      ? firebase.firestore.FieldValue.serverTimestamp()
      : new Date().toISOString();

    await this.db.collection('users').doc(uid).update({
      status: cleanStatus,
      updatedAt: serverTs
    });
    console.log(`[USER_STATUS_UPDATED] Set users/${uid} status to ${cleanStatus}`);
  }

  async updateUserRoleInCloud(uid, newRole) {
    if (!this.db || !this.currentUser) throw new Error('Not authenticated');
    const role = (this.userProfile?.role || window.app?.userProfile?.role || '').toLowerCase();
    if (role !== 'admin') throw new Error('Unauthorized: Admin access required');

    const cleanRole = (newRole || 'engineer').toLowerCase();
    const serverTs = (typeof firebase !== 'undefined' && firebase.firestore?.FieldValue?.serverTimestamp)
      ? firebase.firestore.FieldValue.serverTimestamp()
      : new Date().toISOString();

    await this.db.collection('users').doc(uid).update({
      role: cleanRole,
      updatedAt: serverTs
    });
    console.log(`[USER_ROLE_UPDATED] Set users/${uid} role to ${cleanRole}`);
  }

  async deleteUserFromCloud(uid) {
    if (!this.db || !this.currentUser) throw new Error('Not authenticated');
    const role = (this.userProfile?.role || window.app?.userProfile?.role || '').toLowerCase();
    if (role !== 'admin') throw new Error('Unauthorized: Admin access required');
    if (this.currentUser.uid === uid) throw new Error('You cannot delete your own Administrator account.');

    await this.db.collection('users').doc(uid).delete();
    console.log(`[USER_DELETED] Deleted users/${uid} from Firestore`);
  }

  // ==========================================
  // GLOBAL ATOMIC SEQUENTIAL REPORT NUMBERING
  // ==========================================
  async getNextGlobalReportNumber() {
    if (!this.db || !this.currentUser) {
      return null;
    }
    try {
      const counterRef = this.db.collection('counters').doc('twt_reports');

      // Find highest visible existing sequence number in case counter doc is uninitialized or behind
      let minBaseSeq = 10825;
      try {
        const existing = await this.getAllReportsFromCloud();
        (existing || []).forEach(r => {
          const docNo = r.documentNumber || r.metadata?.reportDocNo || '';
          if (typeof docNo === 'string' && docNo.startsWith('TWT-')) {
            const num = parseInt(docNo.replace('TWT-', '').split(/[-_]/)[0], 10);
            if (!isNaN(num) && num >= 10826 && num < 300000 && num > minBaseSeq) {
              minBaseSeq = num;
            }
          }
        });
      } catch (scanErr) {}

      const newNum = await this._withTimeout(this.db.runTransaction(async (transaction) => {
        const counterDoc = await transaction.get(counterRef);
        let currentSeq = minBaseSeq;
        if (counterDoc.exists) {
          const data = counterDoc.data();
          if (typeof data.lastNumber === 'number' && data.lastNumber >= 10825) {
            currentSeq = Math.max(data.lastNumber, minBaseSeq);
          }
        }
        const nextSeq = currentSeq + 1;
        transaction.set(counterRef, {
          lastNumber: nextSeq,
          lastAssignedAt: new Date().toISOString(),
          lastAssignedByUid: this.currentUser.uid,
          lastAssignedByName: this.userProfile?.displayName || this.currentUser.displayName || 'Engineer'
        }, { merge: true });
        return nextSeq;
      }), 8000, 'Global report number transaction');
      return `TWT-${newNum}`;
    } catch (err) {
      console.warn('Firestore atomic counter transaction warning (using collision-safe fallback):', err);
      // When counters collection is inaccessible (e.g. rules not yet deployed or offline),
      // generate a collision-safe TWT-XXXXX number rather than repeating TWT-10826 across users.
      const timeSuffix = 11000 + Math.floor((Date.now() % 86400000) / 1000) % 88000;
      const randJitter = Math.floor(Math.random() * 90);
      return `TWT-${timeSuffix + randJitter}`;
    }
  }

  // ==========================================
  // CLOUD FIRESTORE REPORT PERSISTENCE
  // ==========================================
  async saveReportToCloud(reportRecord, options = {}) {
    if (!this.db) throw new Error('Firestore is not initialized');
    if (!this.currentUser) throw new Error('User must be authenticated to save report to Cloud');

    const reportId = reportRecord.id || reportRecord.reportId || `rep_${Date.now()}`;
    const rawData = reportRecord.reportData || reportRecord.data || reportRecord;
    const meta = (rawData && rawData.meta) || {};
    const turb = (rawData && rawData.turbine) || {};
    const gen = (rawData && rawData.generalInfo) || {};
    const now = new Date().toISOString();

    const docRef = this.db.collection('reports').doc(reportId);
    let existingDoc = null;
    try {
      const snap = await this._withTimeout(docRef.get(), 4000, 'Firestore metadata read');
      if (snap && snap.exists) existingDoc = snap.data();
    } catch (e) {
      // Offline/read timeout fallback
    }

    // Preserve original creator & creation timestamp if updating existing report
    const createdByUid = existingDoc?.createdByUid || reportRecord.createdByUid || reportRecord.auditMetadata?.createdByUid || this.currentUser.uid;
    const createdByName = existingDoc?.createdByName || reportRecord.createdByName || reportRecord.auditMetadata?.createdByName || this.userProfile?.displayName || this.currentUser.displayName || this.currentUser.email || 'Engineer';
    const createdAt = existingDoc?.createdAt || reportRecord.createdAt || reportRecord.auditMetadata?.createdAt || now;
    const resolvedReportName = typeof (reportRecord.reportName || meta.reportName || rawData.reportName) === 'string'
      ? (reportRecord.reportName || meta.reportName || rawData.reportName).trim()
      : (typeof existingDoc?.reportName === 'string' ? existingDoc.reportName : '');
    
    // Preserve immutable Document Number (never overwrite an assigned number)
    const rawExistingDocNo = existingDoc?.documentNumber || existingDoc?.metadata?.reportDocNo;
    const rawCandidateDocNo = reportRecord.documentNumber || meta.reportDocNo;
    const docNumber = (rawExistingDocNo && rawExistingDocNo !== '—')
      ? rawExistingDocNo
      : ((rawCandidateDocNo && rawCandidateDocNo !== '—') ? rawCandidateDocNo : 'TWT-10826');
    if (meta) {
      meta.reportDocNo = docNumber;
      if (resolvedReportName) meta.reportName = resolvedReportName;
    }

    const resolvedStatus = reportRecord.status || meta.status || existingDoc?.status || 'Draft';
    const isReleased = String(resolvedStatus).toLowerCase() === 'released';

    // Clean sanitized reportData to prevent Firestore rejecting undefined values
    const sanitizedData = JSON.parse(JSON.stringify(rawData));
    sanitizedData.createdByUid = createdByUid;
    sanitizedData.createdByName = createdByName;
    if (!sanitizedData.meta) sanitizedData.meta = {};
    sanitizedData.meta.reportDocNo = docNumber;
    if (resolvedReportName) {
      sanitizedData.meta.reportName = resolvedReportName;
      sanitizedData.reportName = resolvedReportName;
    }

    // Images use temporary browser IndexedDB storage only:
    // keep ordered photo metadata in Firestore without Base64 binaries or Storage URLs.
    if (Array.isArray(sanitizedData.photos)) {
      sanitizedData.photos = sanitizedData.photos
        .filter(Boolean)
        .map((photo, idx) => {
          const clean = { ...photo };
          clean.orderIndex = typeof clean.orderIndex === 'number' ? clean.orderIndex : idx;
          clean.storageMode = 'local-temp';
          clean.url = '';
          delete clean.cloudUrl;
          delete clean.storagePath;
          delete clean.uploadStatus;
          delete clean.uploadProgress;
          delete clean.uploadError;
          return clean;
        });
    }

    const reportDoc = {
      reportId: reportId,
      documentNumber: docNumber,
      reportName: resolvedReportName,
      edition: reportRecord.edition || meta.edition || existingDoc?.edition || 'A',
      status: resolvedStatus,
      templateId: meta.templateId || 'borescope_inspection_v110',

      metadata: {
        reportDocNo: docNumber,
        reportId: reportId,
        reportName: resolvedReportName,
        edition: meta.edition || reportRecord.edition || 'A',
        reportDate: meta.reportDate || reportRecord.reportDate || '',
        preparedBy: meta.preparedBy || this.userProfile?.displayName || this.currentUser.displayName || '',
        releasedBy: meta.releasedBy || '',
        gearboxPartNo: meta.gearboxPartNo || '',
        customerSerialNo: meta.customerSerialNo || '',
        equipmentNo: meta.equipmentNo || turb.turbineNumber || '',
        companyName: meta.companyName || 'THENDRAL WIND SERVICES',
        companyAddress: meta.companyAddress || 'Thendral Wind Tech LLP Dindigul',
        companyPhone: meta.companyPhone || '+91 4254 30 6000',
        companyEmail: meta.companyEmail || 'service.wind@thendral.com',
        companyWeb: meta.companyWeb || 'www.thendralwind.com'
      },

      customer: {
        customerName: gen.customerName || '',
        siteName: gen.siteName || '',
        contactPerson: gen.contactPerson || ''
      },

      generalInfo: sanitizedData.generalInfo || {},
      turbine: sanitizedData.turbine || turb || {},
      gearbox: sanitizedData.gearbox || {},
      lubrication: sanitizedData.lubrication || {},
      technicalMatrix: {
        bearingAssessment: sanitizedData.bearingAssessment || sanitizedData.bearings || [],
        bearingRemarks: sanitizedData.bearingRemarks || '',
        gearAssessment: sanitizedData.gearAssessment || sanitizedData.gears || [],
        gearRemarks: sanitizedData.gearRemarks || '',
        auxHousingBores: sanitizedData.auxHousingBores || [],
        auxShaftsJournals: sanitizedData.auxShaftsJournals || [],
        auxPlanetCarrier: sanitizedData.auxPlanetCarrier || []
      },
      customInspections: sanitizedData.customInspections || [],
      summary: sanitizedData.summary || {},
      signatures: sanitizedData.signatures || {},
      photos: sanitizedData.photos || [],
      reportData: sanitizedData,

      // Explicit Audit Metadata object standard
      auditMetadata: {
        createdByUid: createdByUid,
        createdByName: createdByName,
        createdAt: createdAt,
        updatedByUid: this.currentUser.uid,
        updatedByName: this.userProfile?.displayName || this.currentUser.displayName || this.currentUser.email || 'Admin',
        updatedAt: now,
        releasedAt: reportRecord.releasedAt || existingDoc?.releasedAt || (reportRecord.status === 'Released' ? now : null),
        expiresAt: null
      },

      // Direct Top-Level Audit fields
      createdByUid: createdByUid,
      createdByName: createdByName,
      updatedByUid: this.currentUser.uid,
      updatedByName: this.userProfile?.displayName || this.currentUser.displayName || this.currentUser.email || 'Admin',
      createdAt: createdAt,
      updatedAt: now,
      releasedAt: reportRecord.releasedAt || existingDoc?.releasedAt || (reportRecord.status === 'Released' ? now : null),
      expiresAt: null,
      isDeleted: false,
      isShared: isReleased,
      visibility: isReleased ? 'team' : 'private'
    };

    // Safety check: ensure Firestore 1MB document limit is never exceeded
    // Threshold 750KB JSON leaves safe headroom for UTF-8 encoding and Firestore field overhead.
    try {
      if (JSON.stringify(reportDoc).length > 750000) {
        if (reportDoc.signatures) {
          if (reportDoc.signatures.engineerSigUrl && reportDoc.signatures.engineerSigUrl.startsWith('data:image')) {
            reportDoc.signatures.engineerSigUrl = '';
          }
          if (reportDoc.signatures.reviewerSigUrl && reportDoc.signatures.reviewerSigUrl.startsWith('data:image')) {
            reportDoc.signatures.reviewerSigUrl = '';
          }
        }
        if (reportDoc.reportData && reportDoc.reportData.signatures) {
          reportDoc.reportData.signatures = reportDoc.signatures;
        }
      }
    } catch (e) {}

    // If Admin is editing an existing report (especially another user's report) and secure backend Admin API is available, persist via server-verified endpoint first
    if (this.isAdminUser() && existingDoc && typeof fetch === 'function' && this.auth?.currentUser) {
      try {
        const token = await this.auth.currentUser.getIdToken();
        const resp = await this._withTimeout(fetch(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify(reportDoc)
        }), 15000, 'Admin SDK report update');
        if (resp.ok) {
          return reportId;
        }
        if (resp.status === 401 || resp.status === 403) {
          const errBody = await resp.json().catch(() => ({}));
          throw new Error(errBody.error || 'Admin authorization denied');
        }
        // Static hosting or unconfigured backend (404/405/501/503) falls through cleanly to Firestore SDK guarded by firestore.rules
      } catch (apiErr) {
        if (String(apiErr?.message || '').toLowerCase().includes('authorization')) {
          throw apiErr;
        }
      }
    }

    await this._withTimeout(docRef.set(reportDoc, { merge: true }), 15000, 'Firestore report save');
    return reportId;
  }

  _mapCloudReportDoc(doc) {
    const d = doc.data();
    if (!d || d.isDeleted === true) return null;

    const gen = d.generalInfo || {};
    const cust = d.customer || {};
    return {
      id: d.reportId || doc.id,
      reportId: d.reportId || doc.id,
      documentNumber: d.documentNumber || d.metadata?.reportDocNo || 'TWT-10826',
      reportName: d.reportName || d.metadata?.reportName || d.reportData?.meta?.reportName || '',
      edition: d.edition || d.metadata?.edition || 'A',
      status: d.status || 'Draft',
      turbineNumber: d.turbine?.turbineNumber || '',
      turbineType: d.turbine?.turbineType || '',
      gearboxSerialNumber: d.metadata?.customerSerialNo || d.gearbox?.serialNumber || '',
      customerName: cust.customerName || gen.customerName || '',
      siteName: cust.siteName || gen.siteName || '',
      reportDate: d.metadata?.reportDate || d.reportDate || '',
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      expiresAt: d.expiresAt,
      createdByUid: d.createdByUid,
      createdByName: d.createdByName,
      auditMetadata: d.auditMetadata,
      reportData: d.reportData || d
    };
  }

  isAdminUser() {
    const role = (this.userProfile?.role || window.app?.userProfile?.role || '').toLowerCase();
    return role === 'admin';
  }

  async getAllReportsFromCloud() {
    if (this.auth && !this.isAuthResolved) {
      await this.waitForAuth();
    }
    if (!this.db || !this.currentUser || !this.auth?.currentUser) {
      const err = new Error('Authentication session is not ready for report query.');
      err.code = 'auth-not-ready';
      throw err;
    }

    try {
      const uid = this.currentUser.uid;
      if (this.auth.currentUser.uid !== uid) {
        const err = new Error('Authenticated UID mismatch.');
        err.code = 'auth-not-ready';
        throw err;
      }
      const reportsRef = this.db.collection('reports');
      const merged = new Map();
      const collect = (snap) => {
        if (!snap) return;
        snap.forEach((doc) => {
          const mapped = this._mapCloudReportDoc(doc);
          if (mapped) merged.set(mapped.id, mapped);
        });
      };

      // Admin can inspect all users' drafts + released reports (prefer verified Admin SDK backend when active, else Firestore rules isAdmin())
      if (this.isAdminUser()) {
        if (typeof fetch === 'function' && this.auth?.currentUser) {
          try {
            const token = await this.auth.currentUser.getIdToken();
            const resp = await this._withTimeout(fetch('/api/admin/reports', {
              headers: { 'Authorization': `Bearer ${token}` }
            }), 8000, 'Admin reports fetch');
            const ctype = resp.headers?.get('content-type') || '';
            if (resp.ok && ctype.includes('application/json')) {
              const payload = await resp.json();
              if (Array.isArray(payload.reports)) {
                return payload.reports
                  .filter(d => d && d.isDeleted !== true)
                  .map(d => this._mapCloudReportDoc({ id: d.reportId || d.id, data: () => d }))
                  .filter(Boolean);
              }
            }
          } catch (apiErr) {}
        }
        try {
          let adminSnap = await this._withTimeout(reportsRef.get(), 10000, 'Admin reports query');
          if (this.isOnline && adminSnap && adminSnap.metadata?.fromCache && adminSnap.empty) {
            adminSnap = await this._withTimeout(reportsRef.get({ source: 'server' }), 10000, 'Admin server reports query');
          }
          collect(adminSnap);
          const list = Array.from(merged.values());
          list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
          return list;
        } catch (adminErr) {
          console.warn('Admin full reports query fallback to standard queries:', adminErr?.code || adminErr?.message);
        }
      }

      // Compliant queries matching strict Firestore security rules:
      // 1. All reports owned by current user (private drafts + released)
      // 2. All released shared team reports
      const [ownSnap, releasedSnap] = await Promise.all([
        this._withTimeout(reportsRef.where('createdByUid', '==', uid).get(), 10000, 'User reports query'),
        reportsRef.where('status', '==', 'Released').get().catch(() => null)
      ]);

      collect(ownSnap);
      collect(releasedSnap);

      const list = Array.from(merged.values());
      list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
      return list;
    } catch (err) {
      console.warn('Error fetching cloud reports:', err);
      const wrapped = new Error(err?.message || 'Unable to fetch reports from Cloud Firestore.');
      wrapped.code = String(err?.code || '').toLowerCase() || (navigator.onLine === false || !this.isOnline ? 'unavailable' : 'firestore-error');
      throw wrapped;
    }
  }

  async getUserLatestDraftFromCloud(userId = null) {
    const uid = userId || this.currentUser?.uid;
    if (!this.db || !uid) return null;

    try {
      const reportsRef = this.db.collection('reports');
      // Query by user's UID (single index query, 100% reliable without custom composite indexes)
      const snap = await reportsRef
        .where('createdByUid', '==', uid)
        .get();

      if (snap.empty) return null;

      const userReports = [];
      snap.forEach((doc) => {
        const d = doc.data();
        if (d && d.isDeleted !== true) {
          userReports.push({
            id: d.reportId || doc.id,
            ...d,
            reportData: d.reportData || d
          });
        }
      });

      if (userReports.length === 0) return null;

      // Prioritize active in-progress drafts, otherwise take most recent report
      const drafts = userReports.filter(r => (r.status || '').toLowerCase() !== 'released');
      const listToPickFrom = drafts.length > 0 ? drafts : userReports;

      // Sort by updatedAt descending to get the most recently updated draft
      listToPickFrom.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
      return listToPickFrom[0];
    } catch (err) {
      console.warn('[FIRESTORE_USER_DRAFT_NOTICE] Could not fetch user draft from cloud:', err);
      return null;
    }
  }

  listenToReports(callback) {
    if (!this.db || !this.currentUser || typeof callback !== 'function') return () => {};

    try {
      const uid = this.currentUser.uid;
      const reportsRef = this.db.collection('reports');
      let unsubMain = null;
      let unsubOwn = null;
      let unsubReleased = null;

      const subscribeStandard = () => {
        const ownMap = new Map();
        const releasedMap = new Map();

        const emitMerged = () => {
          const merged = new Map([...releasedMap, ...ownMap]);
          const list = Array.from(merged.values());
          list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
          callback(list);
        };

        unsubOwn = reportsRef.where('createdByUid', '==', uid).onSnapshot((snap) => {
          ownMap.clear();
          snap.forEach((doc) => {
            const mapped = this._mapCloudReportDoc(doc);
            if (mapped) ownMap.set(mapped.id, mapped);
          });
          emitMerged();
        }, (err) => {
          console.warn('Real-time own reports listener warning:', err);
        });

        unsubReleased = reportsRef.where('status', '==', 'Released').onSnapshot((snap) => {
          releasedMap.clear();
          snap.forEach((doc) => {
            const mapped = this._mapCloudReportDoc(doc);
            if (mapped) releasedMap.set(mapped.id, mapped);
          });
          emitMerged();
        }, (err) => {
          console.warn('Real-time released reports listener warning:', err);
        });
      };

      if (this.isAdminUser()) {
        unsubMain = reportsRef.onSnapshot((snap) => {
          const allMap = new Map();
          snap.forEach((doc) => {
            const mapped = this._mapCloudReportDoc(doc);
            if (mapped) allMap.set(mapped.id, mapped);
          });
          const list = Array.from(allMap.values());
          list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
          callback(list);
        }, (err) => {
          console.warn('Admin full reports listener warning, falling back to standard listeners:', err?.code || err?.message);
          if (unsubMain) { try { unsubMain(); } catch (e) {} unsubMain = null; }
          if (!unsubOwn) subscribeStandard();
        });
      } else {
        subscribeStandard();
      }

      return () => {
        try { if (unsubMain) unsubMain(); } catch (e) {}
        try { if (unsubOwn) unsubOwn(); } catch (e) {}
        try { if (unsubReleased) unsubReleased(); } catch (e) {}
      };
    } catch (e) {
      console.warn('Error setting up report listener:', e);
      return () => {};
    }
  }

  async getReportByIdFromCloud(reportId) {
    if (!this.db || !reportId) return null;
    try {
      const docRef = this.db.collection('reports').doc(reportId);
      const snap = await docRef.get();
      if (snap.exists) {
        return this._mapCloudReportDoc(snap);
      }
      return null;
    } catch (err) {
      console.warn('Error getting cloud report by ID:', err);
      return null;
    }
  }

  async deleteReportFromCloud(reportId) {
    if (!this.db || !reportId) throw new Error('Firestore is not initialized or invalid reportId');
    if (!this.currentUser) throw new Error('User must be authenticated to delete report from Cloud');

    // If Admin deletes and secure backend Admin SDK endpoint is active, execute server-verified delete
    if (this.isAdminUser() && typeof fetch === 'function' && this.auth?.currentUser) {
      try {
        const token = await this.auth.currentUser.getIdToken();
        const resp = await this._withTimeout(fetch(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        }), 12000, 'Admin SDK report delete');
        const ctype = resp.headers?.get('content-type') || '';
        if (resp.ok && ctype.includes('application/json')) {
          return true;
        }
        if (resp.status === 401 || resp.status === 403) {
          const errBody = await resp.json().catch(() => ({}));
          throw new Error(errBody.error || 'Admin authorization denied');
        }
        // Static server / 503 unconfigured falls through cleanly to Firestore SDK guarded by firestore.rules
      } catch (apiErr) {
        if (String(apiErr?.message || '').toLowerCase().includes('authorization')) {
          throw apiErr;
        }
      }
    }

    const docRef = this.db.collection('reports').doc(reportId);
    const snap = await docRef.get();
    if (snap.exists) {
      await docRef.delete();
      console.log(`✓ Permanently deleted report from Cloud Firestore: reports/${reportId}`);
    } else {
      console.log(`Report reports/${reportId} was not found in Firestore (already deleted).`);
    }
    return true;
  }

}

const firebaseService = new FirebaseService();
window.firebaseService = firebaseService;
