import React, { useState } from 'react';
import { getAdminHistoryVisibility, saveAdminHistoryVisibility } from '../../services/admin';
import type { OfficialHistoryVisibility } from '../../services/official/types';
import { Feedback, Panel } from './admin-ui';
import useAdminResource from './useAdminResource';

const sections = [
  { key: 'showPreviousPicks', label: 'Show Previous Picks' },
  { key: 'showPredictionHistory', label: 'Show Prediction History' },
] as const;

function VisibilityForm({ initial }: { initial: OfficialHistoryVisibility }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const changes: Partial<OfficialHistoryVisibility> = {};
  sections.forEach(({ key }) => {
    if (draft[key] !== saved[key]) changes[key] = draft[key];
  });
  const unchanged = Object.keys(changes).length === 0;

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (unchanged || status === 'saving') return;
    setStatus('saving');
    try {
      const { data } = await saveAdminHistoryVisibility(changes);
      setSaved(data);
      setDraft(data);
      setStatus('saved');
    } catch {
      setStatus('error');
    }
  };

  return <form onSubmit={submit}>
    <fieldset disabled={status === 'saving'} aria-label="Visible customer tabs" className="flex flex-wrap gap-3">
      {sections.map(({ key, label }) => <label key={key} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold">
        <input type="checkbox" role="switch" className="h-4 w-4 accent-teal-700" checked={draft[key]}
          onChange={event => { setDraft({ ...draft, [key]: event.target.checked }); setStatus('idle'); }} />
        {label}
      </label>)}
    </fieldset>
    <button type="submit" className="ax-button ax-primary mt-3" disabled={unchanged || status === 'saving'}>
      {status === 'saving' ? 'Saving…' : 'Save visibility'}
    </button>
    {status === 'saved' && <div className="mt-3"><Feedback>Visibility saved.</Feedback></div>}
    {status === 'error' && <div className="mt-3"><Feedback error>Visibility could not be saved. Try again.</Feedback></div>}
  </form>;
}

export default function AdminHistoryVisibility({ revision }: { revision: number }) {
  const [attempt, retry] = useState(0);
  const visibility = useAdminResource(`${revision}:${attempt}`, getAdminHistoryVisibility);
  return <Panel title="Customer tab visibility" subtitle="Choose which tabs customers see under Results & Daily Picks. Today’s Picks is always visible.">
    {visibility.loading && <Feedback>Loading tab visibility…</Feedback>}
    {visibility.error && <>
      <Feedback error>Tab visibility could not be loaded.</Feedback>
      <button type="button" className="ax-button mt-3" onClick={() => retry(value => value + 1)}>Try again</button>
    </>}
    {visibility.data && <VisibilityForm initial={visibility.data} />}
  </Panel>;
}
