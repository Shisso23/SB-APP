import React, { useState } from 'react';
import { providerLabel } from '../../services/access';
import { getAdminPaymentGateways, setAdminPaymentGatewayEnabled } from '../../services/admin';
import type { AdminPaymentGateway } from '../../services/admin/types';
import { Badge, Feedback, Panel } from './admin-ui';
import useAdminResource from './useAdminResource';

function GatewayControls({ initial }: { initial: AdminPaymentGateway[] }) {
  const [gateways, setGateways] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();

  const toggle = async ({ provider, enabled }: AdminPaymentGateway) => {
    if (saving) return;
    const name = providerLabel(provider);
    setSaving(true);
    setFeedback(undefined);
    try {
      const { data } = await setAdminPaymentGatewayEnabled(provider, !enabled);
      setGateways(data.gateways);
      setFeedback({ message: `${name} gateway settings saved.` });
    } catch {
      setFeedback({ message: `Could not update ${name}. Try again.`, error: true });
    } finally {
      setSaving(false);
    }
  };

  return <>
    <ul className="ax-row-list" aria-busy={saving}>
      {gateways.map(gateway => {
        const { provider, enabled, configured } = gateway;
        const name = providerLabel(provider);
        const action = enabled ? 'Turn off' : 'Turn on';
        return <li key={provider}>
          <div>
            <strong className="mr-2">{name}</strong>
            <Badge state={enabled ? 'active' : 'inactive'} label={enabled ? 'On' : 'Off'} />
            {enabled && !configured && <p className="ax-muted mt-1 text-xs">Unavailable until the gateway is configured on the backend.</p>}
          </div>
          <button type="button" className="ax-button" aria-label={`${action} ${name}`} disabled={saving}
            onClick={() => void toggle(gateway)}>{action}</button>
        </li>;
      })}
    </ul>
    {feedback && <Feedback error={feedback.error}>{feedback.message}</Feedback>}
  </>;
}

export default function AdminPaymentGateways() {
  const [attempt, retry] = useState(0);
  const { data, error, loading } = useAdminResource(String(attempt), getAdminPaymentGateways);
  return <Panel title="Payment gateways" subtitle="Control which gateways customers can use for new checkouts. Payments already started can still be verified.">
    {loading && <Feedback>Loading payment gateways…</Feedback>}
    {error && <>
      <Feedback error>Could not load payment gateways.</Feedback>
      <button type="button" className="ax-button mt-3" onClick={() => retry(value => value + 1)}>Retry loading gateways</button>
    </>}
    {data && <GatewayControls initial={data.gateways} />}
  </Panel>;
}
