import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';

import { publicClient } from '../api/client';
import {
  acknowledgeConsent, captureAttribution, clearMetaCookies, currentConsent, metaEnabled, META_PIXEL_ID,
  pendingWithdrawals, preference, removeWithdrawal, savePreference, subscribeToPreference,
} from './preferences';
import { revokePixelConsent, trackPageView } from './pixel';

const consentEndpoint = '/analytics/advertising-consent/';
type PreferenceSnapshot = 'undecided' | 'declined' | string;
const snapshot = (): PreferenceSnapshot => {
  const saved = preference();
  return saved ? saved.id ?? 'declined' : 'undecided';
};
export const useAdvertisingConsent = () => useSyncExternalStore(subscribeToPreference, currentConsent);

interface ConsentResponse {
  granted: boolean;
  pixel_id: string | null;
}

async function postConsent(id: string, granted: boolean) {
  const response = await publicClient.post<ConsentResponse>(consentEndpoint, { consent_id: id, granted });
  return response.data;
}

export default function AdvertisingPreferences() {
  const { pathname, search } = useLocation();
  const choice = useSyncExternalStore(subscribeToPreference, snapshot);
  const consent = useAdvertisingConsent();
  const [open, setOpen] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const lastPage = useRef('');
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    if (!consent) {
      revokePixelConsent();
      if (choice === 'declined') clearMetaCookies();
      lastPage.current = '';
    }
  }, [choice, consent]);

  useEffect(() => {
    let active = true;
    let lastConsentCheck = 0;
    const sync = async () => {
      for (const id of pendingWithdrawals()) {
        if (inFlight.current.has(id)) continue;
        inFlight.current.add(id);
        try {
          await postConsent(id, false);
          removeWithdrawal(id);
        } catch { /* Retry on the next connection or interval. */ }
        finally { inFlight.current.delete(id); }
      }
      if (!active || !metaEnabled || choice === 'undecided' || choice === 'declined'
        || Date.now() - lastConsentCheck < 300_000) return;
      lastConsentCheck = Date.now();
      try {
        const result = await postConsent(choice, true);
        if (active && preference()?.id === choice) {
          acknowledgeConsent(result.granted && result.pixel_id === META_PIXEL_ID ? choice : '');
        }
      } catch {
        lastConsentCheck = 0;
        if (active && preference()?.id === choice) acknowledgeConsent('');
      }
    };
    if (!metaEnabled && !pendingWithdrawals().length) return;
    void sync();
    window.addEventListener('online', sync);
    const retry = window.setInterval(sync, 60_000);
    return () => {
      active = false;
      window.removeEventListener('online', sync);
      window.clearInterval(retry);
    };
  }, [choice]);

  useEffect(() => {
    if (!consent) return;
    captureAttribution(consent);
    const page = pathname.replace(/\/$/, '') || '/';
    if (lastPage.current !== page) {
      lastPage.current = trackPageView() ? page : '';
    }
  }, [consent, pathname, search]);

  if (!metaEnabled || /^\/admin\/?$/i.test(pathname)) return null;
  const show = open || choice === 'undecided';
  const choose = (allowed: boolean) => {
    const id = savePreference(allowed);
    if (allowed && !id) {
      setStorageError(true);
      return;
    }
    // Attempt the withdrawal immediately even if browser storage is restricted.
    if (!allowed && id && !inFlight.current.has(id)) {
      inFlight.current.add(id);
      void postConsent(id, false).then(() => removeWithdrawal(id)).catch(() => undefined)
        .finally(() => inFlight.current.delete(id));
    }
    setStorageError(false);
    setOpen(false);
  };

  return <aside aria-label="Advertising privacy" className="fixed bottom-3 left-3 z-30 max-w-[calc(100%-1.5rem)] text-sm text-slate-100">
    {show ? <div className="max-w-md rounded-xl border border-slate-600 bg-[#111c2e] p-4 shadow-xl">
      <h2 className="font-bold text-white">Advertising preferences</h2>
      <p className="mt-2">You can allow Meta advertising measurement to help us understand which ads lead to signups and pass purchases. If you allow it, we share ad and browser identifiers, conversion details and hashed contact and account identifiers with Meta.</p>
      <p className="mt-2"><a href="/advertising-privacy.html" className="underline">Advertising privacy details</a></p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => choose(false)} className="min-h-[44px] rounded-md border border-slate-500 px-3 font-semibold">Decline advertising</button>
        <button type="button" onClick={() => choose(true)} className="min-h-[44px] rounded-md border border-slate-500 px-3 font-semibold">Allow advertising</button>
      </div>
      {storageError && <p role="status" className="mt-2">Advertising measurement stays off when your browser cannot save your choice.</p>}
    </div> : <button type="button" onClick={() => setOpen(true)}
      className="min-h-[44px] rounded-md border border-slate-600 bg-[#111c2e] px-3 font-semibold shadow">
      Advertising preferences
    </button>}
  </aside>;
}
