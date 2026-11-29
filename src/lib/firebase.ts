import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { LeaderboardRecord, PilotProfileData } from '../../shared/types/game';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connectivity verification
export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testFirestoreConnection();

const VALID_CALLSIGN_RE = /^[a-zA-Z0-9_\- ]+$/;

export function sanitizeCallsign(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 24);
  if (cleaned.length >= 2 && VALID_CALLSIGN_RE.test(cleaned)) {
    return cleaned;
  }
  return 'ASTRION-PILOT';
}

export function createDefaultProfile(uid: string, callsign = 'VANGUARD-01'): PilotProfileData {
  return {
    uid,
    callsign: sanitizeCallsign(callsign),
    xp: 0,
    credits: 350,
    selectedShipId: 'vanguard',
    selectedLiveryId: 'astrion-cobalt',
    unlockedShips: ['vanguard'],
    unlockedLiveries: ['astrion-cobalt'],
    discoveredLocations: ['aurelia-prime'],
    kills: 0,
    deaths: 0,
    matchesPlayed: 0,
  };
}

export async function signInWithGoogle(): Promise<User | null> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (err) {
    console.warn('Google sign-in cancelled or blocked:', err);
    return null;
  }
}

export async function signOutPilot(): Promise<void> {
  await signOut(auth);
}

export function subscribeAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function loadOrCreatePilotProfile(user: User): Promise<PilotProfileData> {
  const uid = user.uid;
  const path = `pilots/${uid}`;
  const ref = doc(db, 'pilots', uid);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      return {
        uid,
        callsign: sanitizeCallsign(String(d.callsign || user.displayName || 'VANGUARD-01')),
        xp: Number(d.xp || 0),
        credits: Number(d.credits || 0),
        selectedShipId: d.selectedShipId || 'vanguard',
        selectedLiveryId: d.selectedLiveryId || 'astrion-cobalt',
        unlockedShips: Array.isArray(d.unlockedShips) && d.unlockedShips.length > 0 ? d.unlockedShips : ['vanguard'],
        unlockedLiveries:
          Array.isArray(d.unlockedLiveries) && d.unlockedLiveries.length > 0
            ? d.unlockedLiveries
            : ['astrion-cobalt'],
        discoveredLocations: Array.isArray(d.discoveredLocations) ? d.discoveredLocations : ['aurelia-prime'],
        kills: Number(d.kills || 0),
        deaths: Number(d.deaths || 0),
        matchesPlayed: Number(d.matchesPlayed || 0),
      };
    }

    const initial = createDefaultProfile(uid, user.displayName || 'VANGUARD-01');
    if (user.emailVerified) {
      await setDoc(ref, {
        ...initial,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return initial;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function savePilotProfile(profile: PilotProfileData): Promise<void> {
  const user = auth.currentUser;
  if (!user || user.uid !== profile.uid || !user.emailVerified) return;

  const pilotPath = `pilots/${profile.uid}`;
  const ref = doc(db, 'pilots', profile.uid);
  const sanitizedCallsign = sanitizeCallsign(profile.callsign);

  const boundedUnlockedShips = profile.unlockedShips.slice(0, 8);
  const boundedUnlockedLiveries = profile.unlockedLiveries.slice(0, 12);
  const boundedLocations = profile.discoveredLocations.slice(0, 32);

  try {
    await updateDoc(ref, {
      callsign: sanitizedCallsign,
      xp: Math.max(0, Math.min(10000000, Math.round(profile.xp))),
      credits: Math.max(0, Math.min(10000000, Math.round(profile.credits))),
      selectedShipId: profile.selectedShipId,
      selectedLiveryId: profile.selectedLiveryId,
      unlockedShips: boundedUnlockedShips,
      unlockedLiveries: boundedUnlockedLiveries,
      discoveredLocations: boundedLocations,
      kills: Math.max(0, Math.min(1000000, Math.round(profile.kills))),
      deaths: Math.max(0, Math.min(1000000, Math.round(profile.deaths))),
      matchesPlayed: Math.max(0, Math.min(1000000, Math.round(profile.matchesPlayed))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, pilotPath);
  }

  // Sync non-PII leaderboard entry
  const lbPath = `leaderboard/${profile.uid}`;
  const lbRef = doc(db, 'leaderboard', profile.uid);
  try {
    await setDoc(
      lbRef,
      {
        uid: profile.uid,
        callsign: sanitizedCallsign,
        xp: Math.max(0, Math.min(10000000, Math.round(profile.xp))),
        kills: Math.max(0, Math.min(1000000, Math.round(profile.kills))),
        shipId: profile.selectedShipId,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, lbPath);
  }
}

export async function fetchLeaderboard(): Promise<LeaderboardRecord[]> {
  if (!auth.currentUser) return [];
  const path = 'leaderboard';
  try {
    const q = query(collection(db, path), orderBy('xp', 'desc'), limit(12));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        uid: String(d.uid || docSnap.id),
        callsign: String(d.callsign || 'PILOT'),
        xp: Number(d.xp || 0),
        kills: Number(d.kills || 0),
        shipId: d.shipId || 'vanguard',
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
