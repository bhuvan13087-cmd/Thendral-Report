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
    this._activePhotoUploads = new Map();
    this._bgUploadTimers = new Map();
    this._storageCooldownUntil = 0;
    this._lastStorageError = null;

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
        this.storage = firebase.storage();

        // Prevent Firebase Storage from hanging for the default 10-minute retry window
        try {
          if (this.storage) {
            if (typeof this.storage.setMaxUploadRetryTime === 'function') {
              this.storage.setMaxUploadRetryTime(4000);
            }
            if (typeof this.storage.setMaxOperationRetryTime === 'function') {
              this.storage.setMaxOperationRetryTime(4000);
            }
          }
        } catch (storageCfgErr) {}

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
    const fallbackProfile = {
      uid: user.uid,
      email: user.email || '',
      displayName: initialData.displayName || user.displayName || (user.email ? user.email.split('@')[0] : 'Admin'),
      role: 'admin',
      organization: 'Thendral Wind Tech LLP Dindigul',
      createdAt: now,
      lastLoginAt: now
    };

    if (!this.db) {
      console.warn('[AUTH_WARN] Firestore not initialized, returning memory profile');
      return fallbackProfile;
    }

    try {
      const userRef = this.db.collection('users').doc(user.uid);
      
      // 4-second timeout protection on Firestore read
      const timeoutPromise = new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Firestore read timeout after 4s')), 4000)
      );

      const snap = await Promise.race([userRef.get(), timeoutPromise]).catch(err => {
        console.warn('[AUTH_WARN] Firestore user lookup timed out or errored:', err.message);
        return null;
      });

      const serverTs = (typeof firebase !== 'undefined' && firebase.firestore?.FieldValue?.serverTimestamp)
        ? firebase.firestore.FieldValue.serverTimestamp()
        : now;

      if (snap && snap.exists) {
        const data = snap.data();
        console.log(`[AUTH_07_FIRESTORE_USER_READ_SUCCESS] Found existing profile for users/${user.uid}:`, data);
        console.log(`[AUTH_08_ROLE_RESOLVED] Role from Firestore: ${data.role || 'admin'}`);
        
        // Update lastLoginAt asynchronously without blocking
        userRef.update({ lastLoginAt: serverTs }).catch(updateErr => {
          console.warn('[AUTH_WARN] Background lastLoginAt update skipped:', updateErr.message);
        });

        return { ...data, lastLoginAt: now, status: data.status || 'active' };
      } else {
        const assignedRole = initialData.role || (user.email && user.email.toLowerCase().includes('admin') ? 'admin' : (user.email && user.email.toLowerCase().includes('reviewer') ? 'reviewer' : 'engineer'));
        const newProfile = {
          uid: user.uid,
          email: user.email || '',
          displayName: initialData.displayName || user.displayName || (user.email ? user.email.split('@')[0] : 'Admin'),
          role: assignedRole,
          status: 'active',
          organization: initialData.organization || 'Thendral Wind Tech LLP Dindigul',
          createdAt: serverTs,
          lastLoginAt: serverTs
        };

        console.log(`[AUTH_07_FIRESTORE_USER_READ_SUCCESS] Creating new profile for users/${user.uid} with role: ${assignedRole}`);
        console.log(`[AUTH_08_ROLE_RESOLVED] Role assigned: ${assignedRole}`);

        // Write new profile to Firestore (with catch so it never throws on network lag)
        userRef.set(newProfile).then(() => {
          console.log(`✓ Synchronized new profile in Firestore: users/${user.uid}`);
        }).catch(setErr => {
          console.warn('[AUTH_WARN] Could not write profile to Firestore:', setErr.message);
        });

        return {
          ...newProfile,
          createdAt: now,
          lastLoginAt: now
        };
      }
    } catch (err) {
      console.warn('[AUTH_ERROR] Error fetching user profile from Firestore:', err);
      console.log(`[AUTH_08_ROLE_RESOLVED] Using fallback authorized profile for UID: ${user.uid}`);
      return fallbackProfile;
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
    if (!this.db) return [];

    try {
      console.log('[USER_FETCH_START] Fetching all user profiles from Firestore collection users...');
      const snapshot = await this.db.collection('users').get();
      const users = [];
      snapshot.forEach(doc => {
        const data = doc.data();
        users.push({
          id: doc.id,
          uid: doc.id,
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
      console.warn('[USER_FETCH_WARN] Error fetching users from Firestore:', err.message);
      return [];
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

  getPhotoUploadErrorMessage(err) {
    if (!err) return 'Cloud Storage upload failed';
    const code = String(err.code || '').toLowerCase();
    const msg = String(err.message || '').toLowerCase();
    if (
      code.includes('retry-limit-exceeded') ||
      msg.includes('retry-limit-exceeded') ||
      msg.includes('404') ||
      msg.includes('not found') ||
      msg.includes('timed out')
    ) {
      return 'Cloud Storage bucket unavailable (storage/retry-limit-exceeded) — enable Firebase Storage in Firebase Console';
    }
    if (code.includes('unauthorized') || code.includes('unauthenticated') || msg.includes('403')) {
      return 'Cloud Storage permission denied — verify storage.rules and login session';
    }
    return err.message || 'Cloud Storage upload failed';
  }

  // ==========================================
  // CLOUD FIRESTORE REPORT PERSISTENCE
  // ==========================================
  async uploadPendingPhotosForReport(reportId, photos, options = {}) {
    if (!this.storage || !this.currentUser || !Array.isArray(photos) || photos.length === 0) {
      return { uploaded: 0, failed: 0 };
    }

    if (options.bypassCooldown) {
      this._storageCooldownUntil = 0;
    }

    const pending = photos.filter(p =>
      p && p.url && typeof p.url === 'string' && p.url.startsWith('data:image') && !(p.cloudUrl && p.cloudUrl.startsWith('http'))
    );
    if (pending.length === 0) {
      return { uploaded: 0, failed: 0 };
    }

    // Circuit breaker: if Storage recently timed out / was unreachable, skip blocking remaining chunks
    if (this._storageCooldownUntil && Date.now() < this._storageCooldownUntil) {
      const cachedMsg = this._lastStorageError?.message || 'Cloud Storage temporarily unavailable (retry cooldown active)';
      pending.forEach(p => {
        p.uploadStatus = 'failed';
        p.uploadError = cachedMsg;
        window.app?.updatePhotoUploadUI?.(p.photoId || p.id, p);
      });
      return { uploaded: 0, failed: pending.length, error: cachedMsg };
    }

    let uploaded = 0;
    let failed = 0;
    let lastError = '';
    const CHUNK_SIZE = 3;
    const startedAt = Date.now();
    const MAX_BATCH_WAIT_MS = 16000;

    for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
      // Only enforce short batch deadline when nothing has succeeded yet (prevents long hang on dead Storage)
      if (uploaded === 0 && (Date.now() - startedAt > MAX_BATCH_WAIT_MS)) {
        const remaining = pending.slice(i);
        const timeoutMsg = lastError || 'Cloud Storage upload batch timed out';
        remaining.forEach(p => {
          p.uploadStatus = 'failed';
          p.uploadError = timeoutMsg;
          window.app?.updatePhotoUploadUI?.(p.photoId || p.id, p);
        });
        failed += remaining.length;
        break;
      }

      const chunk = pending.slice(i, i + CHUNK_SIZE);
      await Promise.all(chunk.map(async (photo) => {
        const photoId = photo.photoId || photo.id || `p_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        photo.photoId = photoId;
        photo.id = photo.id || photoId;
        photo.uploadStatus = 'uploading';
        photo.uploadProgress = 0;
        photo.uploadError = '';
        window.app?.updatePhotoUploadUI?.(photoId, photo);

        let chunkErrMsg = '';
        try {
          const downloadUrl = await this.uploadPhotoToStorage(
            reportId,
            photoId,
            photo.url,
            (pct) => {
              photo.uploadProgress = pct;
              if (window.app && window.app.uploadProgressMap) {
                window.app.uploadProgressMap.set(photoId, pct);
              }
              window.app?.updatePhotoUploadUI?.(photoId, photo);
            },
            (errMsg) => {
              chunkErrMsg = errMsg;
            }
          );
          if (downloadUrl && downloadUrl.startsWith('http')) {
            photo.cloudUrl = downloadUrl;
            photo.storagePath = `reports/${reportId}/photos/${photoId}.jpg`;
            photo.uploadStatus = 'uploaded';
            photo.uploadProgress = 100;
            photo.uploadError = '';
            uploaded++;
            if (window.app && window.app.currentData && Array.isArray(window.app.currentData.photos)) {
              const livePhoto = window.app.currentData.photos.find(p => p && (p.photoId === photoId || p.id === photoId));
              if (livePhoto) {
                livePhoto.cloudUrl = downloadUrl;
                livePhoto.storagePath = photo.storagePath;
                livePhoto.uploadStatus = 'uploaded';
                livePhoto.uploadProgress = 100;
                livePhoto.uploadError = '';
              }
            }
            window.app?.updatePhotoUploadUI?.(photoId, photo);
            if (window.PhotoDB && typeof window.PhotoDB.savePhoto === 'function') {
              window.PhotoDB.savePhoto({ id: photoId, ...photo, cloudUrl: downloadUrl }).catch(() => {});
            }
          } else {
            const errText = chunkErrMsg || this._lastStorageError?.message || 'Cloud Storage upload did not return a download URL';
            photo.uploadStatus = 'failed';
            photo.uploadError = errText;
            lastError = errText;
            failed++;
            window.app?.updatePhotoUploadUI?.(photoId, photo);
          }
        } catch (err) {
          const errText = this.getPhotoUploadErrorMessage(err);
          photo.uploadStatus = 'failed';
          photo.uploadError = errText;
          lastError = errText;
          failed++;
          window.app?.updatePhotoUploadUI?.(photoId, photo);
          console.warn(`Photo ${photoId} cloud upload failed (preserved locally):`, err);
        }
      }));

      // If the very first chunk completely failed (Storage unprovisioned/offline/CORS), trip short cooldown
      if (i === 0 && uploaded === 0 && failed > 0) {
        this._storageCooldownUntil = Date.now() + 60000;
        const remaining = pending.slice(CHUNK_SIZE);
        const errText = lastError || this._lastStorageError?.message || 'Cloud Storage bucket unavailable';
        remaining.forEach(p => {
          p.uploadStatus = 'failed';
          p.uploadError = errText;
          window.app?.updatePhotoUploadUI?.(p.photoId || p.id, p);
        });
        failed += remaining.length;
        break;
      }
    }

    return { uploaded, failed, error: lastError };
  }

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
    
    // Preserve immutable Document Number (never overwrite an assigned number)
    const rawExistingDocNo = existingDoc?.documentNumber || existingDoc?.metadata?.reportDocNo;
    const rawCandidateDocNo = reportRecord.documentNumber || meta.reportDocNo;
    const docNumber = (rawExistingDocNo && rawExistingDocNo !== '—')
      ? rawExistingDocNo
      : ((rawCandidateDocNo && rawCandidateDocNo !== '—') ? rawCandidateDocNo : 'TWT-10826');
    if (meta) meta.reportDocNo = docNumber;

    const resolvedStatus = reportRecord.status || meta.status || existingDoc?.status || 'Draft';
    const isReleased = String(resolvedStatus).toLowerCase() === 'released';

    // Upload pending photos to Firebase Storage before saving Firestore metadata when waitForPhotos !== false
    let photoUploadSummary = { uploaded: 0, failed: 0 };
    if (options.waitForPhotos !== false && this.storage && this.currentUser && Array.isArray(rawData.photos)) {
      photoUploadSummary = await this.uploadPendingPhotosForReport(reportId, rawData.photos);
    }

    // Clean sanitized reportData to prevent Firestore rejecting undefined values
    const sanitizedData = JSON.parse(JSON.stringify(rawData));
    sanitizedData.createdByUid = createdByUid;
    if (!sanitizedData.meta) sanitizedData.meta = {};
    sanitizedData.meta.reportDocNo = docNumber;

    // Use Cloud Storage URLs in the Firestore copy so Firestore stores canonical metadata + ordering
    if (Array.isArray(sanitizedData.photos)) {
      let hasPendingBase64 = false;
      sanitizedData.photos.forEach((photo, idx) => {
        if (!photo) return;
        if (typeof photo.orderIndex !== 'number') photo.orderIndex = idx;
        if (photo.cloudUrl && typeof photo.cloudUrl === 'string' && photo.cloudUrl.startsWith('http')) {
          photo.url = photo.cloudUrl;
          photo.uploadStatus = 'uploaded';
        } else if (photo.url && typeof photo.url === 'string' && photo.url.startsWith('data:image')) {
          hasPendingBase64 = true;
        }
      });

      if (hasPendingBase64 && options.waitForPhotos === false && this.storage && this.currentUser && Array.isArray(rawData.photos)) {
        this.queueBackgroundPhotoUploads(reportId, rawData.photos);
      }
    }

    // Upload any signatures to Cloud Storage if in Base64 (bounded with short timeout)
    if (this.storage && this.currentUser && sanitizedData.signatures) {
      if (sanitizedData.signatures.engineerSigUrl && sanitizedData.signatures.engineerSigUrl.startsWith('data:image')) {
        try {
          const sigUrl = await this.uploadSignatureToStorage(reportId, 'engineer', sanitizedData.signatures.engineerSigUrl);
          if (sigUrl && sigUrl.startsWith('http')) {
            sanitizedData.signatures.engineerSigUrl = sigUrl;
            if (window.app && window.app.currentData && window.app.currentData.signatures) {
              window.app.currentData.signatures.engineerSigUrl = sigUrl;
            }
          }
        } catch (e) {}
      }
      if (sanitizedData.signatures.reviewerSigUrl && sanitizedData.signatures.reviewerSigUrl.startsWith('data:image')) {
        try {
          const revUrl = await this.uploadSignatureToStorage(reportId, 'reviewer', sanitizedData.signatures.reviewerSigUrl);
          if (revUrl && revUrl.startsWith('http')) {
            sanitizedData.signatures.reviewerSigUrl = revUrl;
            if (window.app && window.app.currentData && window.app.currentData.signatures) {
              window.app.currentData.signatures.reviewerSigUrl = revUrl;
            }
          }
        } catch (e) {}
      }
    }

    const reportDoc = {
      reportId: reportId,
      documentNumber: docNumber,
      edition: reportRecord.edition || meta.edition || existingDoc?.edition || 'A',
      status: resolvedStatus,
      templateId: meta.templateId || 'borescope_inspection_v110',

      metadata: {
        reportDocNo: docNumber,
        reportId: reportId,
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
        expiresAt: reportRecord.expiresAt || existingDoc?.expiresAt || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      },

      // Direct Top-Level Audit fields
      createdByUid: createdByUid,
      createdByName: createdByName,
      updatedByUid: this.currentUser.uid,
      updatedByName: this.userProfile?.displayName || this.currentUser.displayName || this.currentUser.email || 'Admin',
      createdAt: createdAt,
      updatedAt: now,
      releasedAt: reportRecord.releasedAt || existingDoc?.releasedAt || (reportRecord.status === 'Released' ? now : null),
      expiresAt: reportRecord.expiresAt || existingDoc?.expiresAt || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      isDeleted: false,
      isShared: isReleased,
      visibility: isReleased ? 'team' : 'private'
    };

    // Safety check: ensure Firestore 1MB document limit is never exceeded
    // Threshold 650KB JSON leaves safe headroom for UTF-8 encoding and Firestore field overhead.
    try {
      const docJson = JSON.stringify(reportDoc);
      if (docJson.length > 650000) {
        // Strip heavy base64 strings from Firestore document (stored in Cloud Storage & local IndexedDB)
        if (Array.isArray(reportDoc.photos)) {
          reportDoc.photos = reportDoc.photos.map(p => {
            if (p && p.cloudUrl && p.cloudUrl.startsWith('http')) {
              return { ...p, url: p.cloudUrl };
            }
            if (p && p.url && p.url.startsWith('data:image')) {
              return { ...p, url: '' };
            }
            return p;
          });
        }
        if (reportDoc.reportData && Array.isArray(reportDoc.reportData.photos)) {
          reportDoc.reportData.photos = reportDoc.photos;
        }
        // If still over threshold due to base64 signatures, strip inline signature data URIs from Firestore copy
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
      }
    } catch (e) {}

    this.lastSaveUploadSummary = photoUploadSummary;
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
    if (!this.db || !this.currentUser || !this.auth?.currentUser) return [];

    try {
      const uid = this.currentUser.uid;
      if (this.auth.currentUser.uid !== uid) return [];
      const reportsRef = this.db.collection('reports');
      const merged = new Map();
      const collect = (snap) => {
        if (!snap) return;
        snap.forEach((doc) => {
          const mapped = this._mapCloudReportDoc(doc);
          if (mapped) merged.set(mapped.id, mapped);
        });
      };

      // Admin can inspect all users' drafts + released reports when Firestore rules allow isAdmin()
      if (this.isAdminUser()) {
        try {
          const adminSnap = await reportsRef.get();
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
        reportsRef.where('createdByUid', '==', uid).get(),
        reportsRef.where('status', '==', 'Released').get().catch(() => null)
      ]);

      collect(ownSnap);
      collect(releasedSnap);

      const list = Array.from(merged.values());
      list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
      return list;
    } catch (err) {
      console.warn('Error fetching cloud reports:', err);
      return [];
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
        const d = snap.data();
        if (d.isDeleted === true) return null;
        return {
          id: d.reportId || snap.id,
          reportId: d.reportId || snap.id,
          documentNumber: d.documentNumber || d.metadata?.reportDocNo || 'TWT-10826',
          edition: d.edition || d.metadata?.edition || 'A',
          status: d.status || 'Draft',
          turbineNumber: d.turbine?.turbineNumber || '',
          turbineType: d.turbine?.turbineType || '',
          gearboxSerialNumber: d.metadata?.customerSerialNo || '',
          customerName: d.customer?.customerName || '',
          siteName: d.customer?.siteName || '',
          reportDate: d.metadata?.reportDate || '',
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
          expiresAt: d.expiresAt,
          createdByUid: d.createdByUid,
          createdByName: d.createdByName,
          reportData: d.reportData || d
        };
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

    const docRef = this.db.collection('reports').doc(reportId);
    
    // Check if document exists before deleting
    const snap = await docRef.get();
    if (snap.exists) {
      await docRef.delete();
      console.log(`✓ Permanently deleted report from Cloud Firestore: reports/${reportId}`);
    } else {
      console.log(`Report reports/${reportId} was not found in Firestore (already deleted).`);
    }
    return true;
  }

  // ==========================================
  // FIREBASE CLOUD STORAGE (PHOTOS & SIGNATURES)
  // ==========================================
  queueBackgroundPhotoUploads(reportId, photos) {
    if (!this.storage || !this.currentUser || !this.isOnline || !reportId || !Array.isArray(photos)) return;

    const ownerUid = this.currentUser.uid;
    const existingTimer = this._bgUploadTimers.get(reportId);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(async () => {
      this._bgUploadTimers.delete(reportId);
      if (!this.currentUser || this.currentUser.uid !== ownerUid) return;

      const { uploaded } = await this.uploadPendingPhotosForReport(reportId, photos);

      // If any background uploads succeeded, sync the lightweight cloud URLs back to Firestore
      if (uploaded > 0 && this.db && this.currentUser && this.currentUser.uid === ownerUid) {
        try {
          const livePhotos = (window.app && window.app.currentReportId === reportId && window.app.currentData && Array.isArray(window.app.currentData.photos))
            ? window.app.currentData.photos
            : photos;
          const cloudPhotos = livePhotos.map((p, idx) => {
            if (!p) return p;
            const copy = { ...p };
            if (typeof copy.orderIndex !== 'number') copy.orderIndex = idx;
            if (copy.cloudUrl && copy.cloudUrl.startsWith('http')) {
              copy.url = copy.cloudUrl;
              copy.uploadStatus = 'uploaded';
            } else if (copy.url && copy.url.startsWith('data:image')) {
              copy.url = '';
            }
            return copy;
          });
          await this._withTimeout(
            this.db.collection('reports').doc(reportId).set({
              photos: cloudPhotos,
              reportData: { photos: cloudPhotos }
            }, { merge: true }),
            12000,
            'Firestore background photo URL sync'
          );
        } catch (syncErr) {
          console.warn('Background Firestore photo URL patch notice:', syncErr);
        }
      }
    }, 350);

    this._bgUploadTimers.set(reportId, timer);
  }

  async uploadPhotoToStorage(reportId, photoId, base64DataUrl, onProgress = null, onError = null) {
    if (!this.storage || !base64DataUrl || !base64DataUrl.startsWith('data:image')) {
      if (typeof onProgress === 'function') onProgress(100);
      return base64DataUrl; // Return as-is if storage unavailable or already a URL
    }
    if (!this.currentUser) {
      if (typeof onProgress === 'function') onProgress(100);
      return base64DataUrl; // Fallback to local data URL if unauthenticated
    }

    const cleanReportId = reportId || 'rep_draft';
    const cleanPhotoId = photoId || `p_${Date.now()}`;
    const dedupKey = `${cleanReportId}::${cleanPhotoId}`;

    // Deduplicate concurrent uploads of the exact same photo
    if (this._activePhotoUploads.has(dedupKey)) {
      return this._activePhotoUploads.get(dedupKey);
    }

    const uploadPromise = (async () => {
      let uploadTask = null;
      try {
        const path = `reports/${cleanReportId}/photos/${cleanPhotoId}.jpg`;
        const storageRef = this.storage.ref(path);

        // Convert Base64 data URL to Blob
        const byteString = atob(base64DataUrl.split(',')[1]);
        const mimeString = base64DataUrl.split(',')[0].split(':')[1].split(';')[0];
        const ab = new ArrayBuffer(byteString.length);
        const ia = new Uint8Array(ab);
        for (let i = 0; i < byteString.length; i++) {
          ia[i] = byteString.charCodeAt(i);
        }
        const blob = new Blob([ab], { type: mimeString });

        uploadTask = storageRef.put(blob, {
          contentType: mimeString,
          customMetadata: {
            reportId: cleanReportId,
            photoId: cleanPhotoId,
            uploadedBy: this.currentUser.uid,
            uploadedAt: new Date().toISOString()
          }
        });

        if (typeof onProgress === 'function') {
          uploadTask.on('state_changed', (snapshot) => {
            if (snapshot.totalBytes > 0) {
              const progress = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
              onProgress(progress);
            }
          });
        }

        // Enforce a 6s timeout so unreachable/unprovisioned Storage never hangs Save
        await this._withTimeout(uploadTask, 6000, 'Photo storage upload');
        const downloadURL = await this._withTimeout(uploadTask.snapshot.ref.getDownloadURL(), 5000, 'Photo download URL');
        this._lastStorageError = null;
        if (typeof onProgress === 'function') onProgress(100);
        return downloadURL;
      } catch (err) {
        if (uploadTask && typeof uploadTask.cancel === 'function') {
          try { uploadTask.cancel(); } catch (e) {}
        }
        const friendlyErr = this.getPhotoUploadErrorMessage(err);
        this._lastStorageError = {
          code: err?.code || 'unknown',
          message: friendlyErr,
          raw: err?.message || '',
          at: Date.now()
        };
        if (typeof onError === 'function') onError(friendlyErr, err);
        console.warn('Storage upload warning, fallback to Base64 data URL:', friendlyErr, err);
        return base64DataUrl;
      } finally {
        this._activePhotoUploads.delete(dedupKey);
      }
    })();

    this._activePhotoUploads.set(dedupKey, uploadPromise);
    return uploadPromise;
  }

  async uploadSignatureToStorage(reportId, sigType, base64DataUrl) {
    if (!this.storage || !base64DataUrl || !base64DataUrl.startsWith('data:image')) {
      return base64DataUrl;
    }
    if (!this.currentUser) {
      return base64DataUrl;
    }

    let uploadTask = null;
    try {
      const cleanReportId = reportId || 'rep_draft';
      const path = `reports/${cleanReportId}/signatures/${sigType}_${Date.now()}.png`;
      const storageRef = this.storage.ref(path);

      const byteString = atob(base64DataUrl.split(',')[1]);
      const mimeString = base64DataUrl.split(',')[0].split(':')[1].split(';')[0];
      const ab = new ArrayBuffer(byteString.length);
      const ia = new Uint8Array(ab);
      for (let i = 0; i < byteString.length; i++) {
        ia[i] = byteString.charCodeAt(i);
      }
      const blob = new Blob([ab], { type: mimeString });

      uploadTask = storageRef.put(blob, {
        contentType: mimeString,
        customMetadata: {
          reportId: cleanReportId,
          sigType: sigType,
          uploadedBy: this.currentUser.uid,
          uploadedAt: new Date().toISOString()
        }
      });

      const snap = await this._withTimeout(uploadTask, 10000, 'Signature storage upload');
      const downloadURL = await this._withTimeout(snap.ref.getDownloadURL(), 5000, 'Signature download URL');
      return downloadURL;
    } catch (err) {
      if (uploadTask && typeof uploadTask.cancel === 'function') {
        try { uploadTask.cancel(); } catch (e) {}
      }
      console.warn('Signature storage upload warning:', err);
      return base64DataUrl;
    }
  }
}

const firebaseService = new FirebaseService();
window.firebaseService = firebaseService;
