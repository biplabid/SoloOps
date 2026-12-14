import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CloudCog, ExternalLink, FolderOpen, HeartPulse, Link2, Unlink } from 'lucide-react';
import { api } from '../lib/api';
import { longDate } from '../lib/format';
import { useAction, useDocuments, useDrive } from '../lib/queries';
import { useToast } from '../ui/toast';
import { Badge, Button, Card, CardHead, Empty, ErrorBox, PageHead, Spinner } from '../ui/kit';

export function SettingsPage() {
  const drive = useDrive();
  const docs = useDocuments();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api.get<{ status: string; db: { ok: boolean; latencyMs?: number } }>('/health/ready'),
    retry: false,
  });

  useEffect(() => {
    if (params.get('drive') === 'connected') {
      toast('Google Drive connected', 'ok');
      setParams({}, { replace: true });
    }
  }, [params, setParams, toast]);

  const connect = useAction(() => api.get<{ url: string }>('/drive/auth/url'), { invalidate: [] });
  const disconnect = useAction(() => api.del('/drive'), { invalidate: [['drive']], success: 'Drive disconnected' });
  const d = drive.data;

  return (
    <div className="space-y-4">
      <PageHead title="Settings" sub="Integrations and system status" />

      <Card>
        <CardHead
          icon={<CloudCog className="h-4 w-4" />}
          title="Google Drive"
          sub="Invoices, tailored CVs and receipts are filed under SoloOps/ in your Drive"
          right={d && <Badge tone={d.connected ? 'good' : d.configured ? 'warn' : 'muted'}>{d.connected ? 'Connected' : d.configured ? 'Not connected' : 'Not configured'}</Badge>}
        />
        {drive.isLoading ? (
          <Spinner />
        ) : drive.error ? (
          <ErrorBox error={drive.error} onRetry={() => drive.refetch()} />
        ) : d && !d.configured ? (
          <p className="rounded-md bg-slate-50 p-3 text-[13px] text-ink-2">
            The server has no Google OAuth client yet. Set <code className="font-mono">GOOGLE_CLIENT_ID</code>, <code className="font-mono">GOOGLE_CLIENT_SECRET</code>,{' '}
            <code className="font-mono">GOOGLE_REDIRECT_URI</code> and <code className="font-mono">DRIVE_TOKEN_KEY</code> on the Cloud Run service (see the deploy guide), then come back here.
          </p>
        ) : d ? (
          <div className="space-y-3">
            {d.connected ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-emerald-50 p-3 text-[13px]">
                <span>
                  Signed in as <b>{d.googleEmail}</b>
                  {d.connectedAt && <span className="text-ink-3"> · since {longDate(d.connectedAt)}</span>}
                </span>
                <Button variant="danger" icon={<Unlink className="h-4 w-4" />} busy={disconnect.isPending} onClick={() => confirm('Disconnect Google Drive? Existing files stay in Drive.') && disconnect.mutate(undefined)}>
                  Disconnect
                </Button>
              </div>
            ) : (
              <Button
                variant="primary"
                icon={<Link2 className="h-4 w-4" />}
                busy={connect.isPending}
                onClick={() => connect.mutate(undefined, { onSuccess: (r) => (window.location.href = r.url) })}
              >
                Connect Google Drive
              </Button>
            )}
            {d.warning && <p className="text-[12px] text-amber-700">{d.warning}</p>}
            {d.lastError && !d.lastError.startsWith('pending_state:') && <p className="text-[12px] text-rose-700">Last error: {d.lastError}</p>}
            {d.folders.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {d.folders.map((f) => (
                  <a key={f.driveFolderId} href={`https://drive.google.com/drive/folders/${f.driveFolderId}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-1 font-mono text-[11px] text-ink-2 hover:bg-slate-200">
                    <FolderOpen className="h-3.5 w-3.5" /> {f.path}
                  </a>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </Card>

      <Card>
        <CardHead title="Documents" sub="Everything SoloOps has generated or stored" />
        {docs.isLoading ? (
          <Spinner />
        ) : docs.data?.items.length ? (
          <ul className="divide-y divide-line">
            {docs.data.items.map((doc) => (
              <li key={doc.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{doc.filename}</div>
                  <div className="truncate font-mono text-[11px] text-ink-3">
                    {doc.kind.replace('_', ' ')} · {longDate(doc.createdAt)}
                    {doc.driveFolderPath ? ` · ${doc.driveFolderPath}` : ''}
                  </div>
                  {doc.error && <div className="truncate text-[11px] text-rose-700">{doc.error}</div>}
                </div>
                <Badge tone={doc.state === 'stored' ? 'good' : doc.state === 'failed' ? 'bad' : 'warn'}>{doc.state}</Badge>
                {doc.webViewLink && (
                  <a href={doc.webViewLink} target="_blank" rel="noreferrer" className="text-brand" aria-label="Open in Drive">
                    <ExternalLink className="h-4 w-4" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No documents yet">Use "Drive" on an invoice or tailored CV to store it.</Empty>
        )}
      </Card>

      <Card>
        <CardHead icon={<HeartPulse className="h-4 w-4" />} title="System" />
        <div className="space-y-1.5 text-[13px]">
          <div className="flex justify-between">
            <span className="text-ink-3">API</span>
            <Badge tone={health.data?.status === 'ready' ? 'good' : 'bad'}>{health.data?.status ?? (health.isLoading ? 'checking' : 'unavailable')}</Badge>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-3">Database latency</span>
            <span className="font-mono">{health.data?.db.latencyMs !== undefined ? `${health.data.db.latencyMs} ms` : '—'}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ink-3">Access</span>
            <span>Google Identity-Aware Proxy</span>
          </div>
        </div>
      </Card>
    </div>
  );
}
